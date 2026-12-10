// src/worker-tick.ts
// Off-device headless Inbox automation runner for cron / Cloudflare / worker triggers.
// Operates directly against the shared UserDB (Turso) via db.ts without touching desktop UI.

import { execute, generateId, getActiveProfileId, query, setActiveProfileId } from './db.js';

export interface OffDeviceTickSummary {
  profileId: string;
  skippedDisabled: boolean;
  wokenSnoozed: number;
  prefilteredTriaged: number;
  staleNudged: number;
  digestCreated: boolean;
}

async function getConfigVal(profileId: string, key: string): Promise<string | null> {
  const rows = await query<{ config_val: string }>(
    'SELECT config_val FROM crm_config WHERE profile_id = ? AND config_key = ? LIMIT 1',
    [profileId, key]
  );
  return rows[0]?.config_val ?? null;
}

async function setConfigVal(profileId: string, key: string, value: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await execute('DELETE FROM crm_config WHERE profile_id = ? AND config_key = ?', [profileId, key]);
  await execute(
    'INSERT INTO crm_config (id, profile_id, config_key, config_val, updated_at) VALUES (?, ?, ?, ?, ?)',
    [generateId('cfg'), profileId, key, value, now]
  );
}

function isAutomatedPrefilter(fromAddr: string, subject: string, body: string): boolean {
  const from = fromAddr.toLowerCase();
  const subj = subject.toLowerCase();
  const txt = body.toLowerCase();
  return (
    from.includes('noreply@') ||
    from.includes('no-reply@') ||
    from.includes('donotreply@') ||
    from.includes('mailer-daemon@') ||
    txt.includes('list-unsubscribe') ||
    txt.includes('unsubscribe') ||
    subj.includes('newsletter')
  );
}

export async function runOffDeviceInboxTick(explicitProfileId?: string): Promise<OffDeviceTickSummary> {
  if (explicitProfileId) {
    setActiveProfileId(explicitProfileId);
  }
  const profileId = explicitProfileId || (await getActiveProfileId());
  const now = Math.floor(Date.now() / 1000);

  const jobsFlag = await getConfigVal(profileId, 'inbox.jobs_enabled');
  if (jobsFlag === 'false' || jobsFlag === '0') {
    return {
      profileId,
      skippedDisabled: true,
      wokenSnoozed: 0,
      prefilteredTriaged: 0,
      staleNudged: 0,
      digestCreated: false,
    };
  }

  // 1. Wake due snoozed threads based on latest message direction
  const dueSnoozed = await query<{ id: string }>(
    `SELECT id FROM inbox_threads
     WHERE profile_id = ? AND state = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ?
     LIMIT 50`,
    [profileId, now]
  );
  let wokenSnoozed = 0;
  for (const th of dueSnoozed) {
    const latest = await query<{ direction: string }>(
      'SELECT direction FROM inbox_messages WHERE thread_id = ? ORDER BY received_at DESC LIMIT 1',
      [th.id]
    );
    const nextState = latest[0]?.direction === 'out' ? 'awaiting' : 'needs_reply';
    await execute(
      `UPDATE inbox_threads
       SET state = ?, snoozed_until = NULL, is_unread = 1, updated_by = 'agent_worker', updated_at = ?
       WHERE id = ? AND profile_id = ?`,
      [nextState, now, th.id, profileId]
    );
    wokenSnoozed++;
  }

  // 2. Zero-LLM deterministic newsletter/automated triage
  const untriaged = await query<{
    id: string;
    from_addr: string;
    subject: string | null;
    body_text: string | null;
    snippet: string | null;
  }>(
    `SELECT t.id, m.from_addr, COALESCE(m.subject, t.subject) AS subject, m.body_text, m.snippet
     FROM inbox_threads t
     JOIN inbox_messages m ON m.id = (
       SELECT m2.id FROM inbox_messages m2
       WHERE m2.thread_id = t.id AND m2.direction = 'in'
       ORDER BY m2.received_at DESC LIMIT 1
     )
     WHERE t.profile_id = ?
       AND (t.state = 'none' OR t.category IS NULL)
       AND NOT EXISTS (
         SELECT 1 FROM inbox_messages h WHERE h.thread_id = t.id AND h.screen_status IN ('suspicious', 'blocked')
       )
     ORDER BY t.last_message_at DESC LIMIT 25`,
    [profileId]
  );
  let prefilteredTriaged = 0;
  for (const row of untriaged) {
    const body = row.body_text || row.snippet || '';
    const subj = row.subject || '';
    if (isAutomatedPrefilter(row.from_addr, subj, body)) {
      await execute(
        `UPDATE inbox_threads
         SET category = COALESCE(category, 'newsletter'),
             state = CASE WHEN state = 'none' THEN 'done' ELSE state END,
             agent_summary = COALESCE(NULLIF(agent_summary, ''), ?),
             updated_by = 'agent_worker', updated_at = ?
         WHERE id = ? AND profile_id = ?`,
        [`Automated/newsletter message from ${row.from_addr}`, now, row.id, profileId]
      );
      prefilteredTriaged++;
    }
  }

  // 3. Stale waiting-on-reply nudges (default 3 days)
  const staleDaysRaw = Number((await getConfigVal(profileId, 'inbox.stale_days')) ?? '3');
  const staleDays = Number.isFinite(staleDaysRaw) && staleDaysRaw >= 1 ? Math.floor(staleDaysRaw) : 3;
  const cutoff = now - staleDays * 86_400;
  const staleRows = await query<{ id: string; subject: string | null; last_message_at: number }>(
    `SELECT t.id, t.subject, t.last_message_at
     FROM inbox_threads t
     JOIN inbox_messages lm ON lm.id = (
       SELECT m2.id FROM inbox_messages m2 WHERE m2.thread_id = t.id ORDER BY m2.received_at DESC LIMIT 1
     )
     WHERE t.profile_id = ? AND t.state IN ('none', 'awaiting') AND t.last_message_at <= ?
       AND lm.direction = 'out' AND lm.send_status = 'sent'
     ORDER BY t.last_message_at ASC LIMIT 10`,
    [profileId, cutoff]
  );
  let staleNudged = 0;
  for (const row of staleRows) {
    await execute(
      "UPDATE inbox_threads SET state = 'awaiting', updated_by = 'agent_worker', updated_at = ? WHERE id = ? AND profile_id = ?",
      [now, row.id, profileId]
    );
    const idem = `stale:${row.id}:${row.last_message_at}`;
    const exists = await query('SELECT 1 FROM agent_tasks WHERE idempotency_key = ? LIMIT 1', [idem]);
    if (exists.length === 0) {
      await execute(
        `INSERT OR IGNORE INTO agent_tasks
         (id, agent_id, profile_id, title, output, status, task_type, source_id, idempotency_key, is_read, completed_at, created_at, updated_at)
         VALUES (?, 'inbox', ?, ?, ?, 'completed', 'inbox_stale_nudge', ?, ?, 0, ?, ?, ?)`,
        [
          generateId('task'),
          profileId,
          `Waiting on reply (${staleDays}d+): ${row.subject || '(No subject)'}`,
          JSON.stringify({ thread_id: row.id, sources: [`inbox:${row.id}`] }),
          row.id,
          idem,
          now,
          now,
          now,
        ]
      );
      staleNudged++;
    }
  }

  // 4. Daily digest (once per UTC day after digest_hour, respecting inbox.digest_enabled)
  let digestCreated = false;
  const digestEnabledVal = await getConfigVal(profileId, 'inbox.digest_enabled');
  const digestEnabled = digestEnabledVal === null || (digestEnabledVal.trim() !== 'false' && digestEnabledVal.trim() !== '0');
  const dt = new Date();
  const digestHourRaw = Number((await getConfigVal(profileId, 'inbox.digest_hour')) ?? '9');
  const digestHour = Number.isFinite(digestHourRaw) && digestHourRaw >= 0 && digestHourRaw <= 23 ? digestHourRaw : 9;
  const todayStr = dt.toISOString().slice(0, 10);
  const lastDigestDate = await getConfigVal(profileId, 'inbox.last_digest_date');
  if (digestEnabled && dt.getUTCHours() >= digestHour && lastDigestDate !== todayStr) {
    const dayAgo = now - 86_400;
    const countRows = await query<{ nr: number; aw: number; dr: number; hd: number; ap: number; ov: number; r24: number }>(
      `SELECT
        (SELECT COUNT(*) FROM inbox_threads WHERE profile_id = ? AND state = 'needs_reply') AS nr,
        (SELECT COUNT(*) FROM inbox_threads WHERE profile_id = ? AND state = 'awaiting') AS aw,
        (SELECT COUNT(*) FROM inbox_messages WHERE profile_id = ? AND direction = 'out' AND author = 'agent' AND send_status = 'draft') AS dr,
        (SELECT COUNT(*) FROM inbox_messages WHERE profile_id = ? AND direction = 'in' AND screen_status IN ('suspicious', 'blocked')) AS hd,
        (SELECT COUNT(*) FROM agent_tasks WHERE profile_id = ? AND agent_id = 'inbox' AND status = 'awaiting_approval') AS ap,
        (SELECT COUNT(*) FROM agent_tasks WHERE profile_id = ? AND agent_id = 'inbox' AND task_type IN ('inbox_stale_nudge', 'inbox_needs_reply_reminder') AND is_read = 0) AS ov,
        (SELECT COUNT(*) FROM inbox_rule_executions WHERE profile_id = ? AND is_dry_run = 0 AND matched = 1 AND created_at >= ?) AS r24`,
      [profileId, profileId, profileId, profileId, profileId, profileId, profileId, dayAgo]
    );
    const c = countRows[0] ?? { nr: 0, aw: 0, dr: 0, hd: 0, ap: 0, ov: 0, r24: 0 };
    await setConfigVal(profileId, 'inbox.last_digest_date', todayStr);
    if (Number(c.nr) + Number(c.aw) + Number(c.dr) + Number(c.hd) + Number(c.ap) + Number(c.ov) > 0) {
      await execute(
        `INSERT OR IGNORE INTO agent_tasks
         (id, agent_id, profile_id, title, output, status, task_type, idempotency_key, is_read, completed_at, created_at, updated_at)
         VALUES (?, 'inbox', ?, ?, ?, 'completed', 'digest', ?, 0, ?, ?, ?)`,
        [
          generateId('task'),
          profileId,
          `Daily Inbox Digest (${todayStr})`,
          `Daily Inbox Digest (${todayStr}): ${c.nr} To Reply, ${c.aw} Awaiting Reply, ${c.ov} Overdue Aging, ${c.dr} AI Draft(s), ${c.ap} Approval(s), ${c.hd} Held Message(s) · ${c.r24} rule execution(s) in last 24h.`,
          `inbox_digest:${profileId}:${todayStr}`,
          now,
          now,
          now,
        ]
      );
      digestCreated = true;
    }
  }

  await setConfigVal(profileId, 'inbox.last_run_at', String(now));
  return {
    profileId,
    skippedDisabled: false,
    wokenSnoozed,
    prefilteredTriaged,
    staleNudged,
    digestCreated,
  };
}

export interface OffDeviceSocialTickSummary {
  profileId: string;
  skippedDisabled: boolean;
  optedOutMarked: number;
  prefilteredTriaged: number;
  postsLabeled: number;
  digestCreated: boolean;
}

function isSimpleSocialReaction(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return true;
  if (['ok', 'okay', 'thx', 'thanks', 'thank you', 'ty', 'cool', 'nice', 'great', '❤️', '🙏', '👍', '🔥', '👏', '💯'].includes(t)) {
    return true;
  }
  return Array.from(t).length <= 3 && !/[a-z0-9?]/i.test(t);
}

function deterministicPostLabel(content: string): string {
  const txt = content.toLowerCase();
  if (txt.includes('launch') || txt.includes('introducing') || txt.includes('announcing')) return 'announcement';
  if (txt.includes('discount') || txt.includes('% off') || txt.includes('buy') || txt.includes('pricing')) return 'promotional';
  if (txt.includes('how to') || txt.includes('guide') || txt.includes('tip') || txt.includes('thread')) return 'educational';
  if (txt.includes('?')) return 'engagement';
  return 'educational';
}

export async function runOffDeviceSocialTick(explicitProfileId?: string): Promise<OffDeviceSocialTickSummary> {
  if (explicitProfileId) {
    setActiveProfileId(explicitProfileId);
  }
  const profileId = explicitProfileId || (await getActiveProfileId());
  const now = Math.floor(Date.now() / 1000);

  const jobsFlag = await getConfigVal(profileId, 'social.jobs_enabled');
  if (jobsFlag === 'false' || jobsFlag === '0') {
    return {
      profileId,
      skippedDisabled: true,
      optedOutMarked: 0,
      prefilteredTriaged: 0,
      postsLabeled: 0,
      digestCreated: false,
    };
  }

  // 1. Honor opt-out keywords & zero-LLM social inbox prefilter
  const unprocessed = await query<{
    id: string;
    account_id: string;
    sender_platform_id: string | null;
    sender_username: string | null;
    content: string | null;
    opt_out_kw: string;
  }>(
    `SELECT m.id, m.account_id, m.sender_platform_id, m.sender_username, m.content,
            COALESCE(NULLIF(TRIM(a.dm_opt_out_keyword), ''), 'STOP') AS opt_out_kw
     FROM social_messages m
     LEFT JOIN social_accounts a ON a.id = m.account_id
     WHERE m.profile_id = ? AND m.is_own = 0 AND COALESCE(m.agent_processed, 0) = 0
     ORDER BY m.received_at ASC LIMIT 40`,
    [profileId]
  );

  let optedOutMarked = 0;
  let prefilteredTriaged = 0;
  for (const row of unprocessed) {
    const body = String(row.content || '').trim();
    const kw = String(row.opt_out_kw || 'STOP').trim();
    if (body && body.toLowerCase() === kw.toLowerCase()) {
      await execute(
        `UPDATE social_sequence_enrollments
         SET opted_out = 1, status = 'opted_out', opted_out_at = ?, opted_out_reason = 'keyword_stop', updated_at = ?
         WHERE profile_id = ? AND status = 'active' AND COALESCE(opted_out, 0) = 0
           AND ((? IS NOT NULL AND ? != '' AND contact_platform_id = ?)
             OR (? IS NOT NULL AND ? != '' AND LOWER(TRIM(REPLACE(COALESCE(contact_username, ''), '@', ''))) = LOWER(TRIM(REPLACE(?, '@', '')))))`,
        [
          now,
          now,
          profileId,
          row.sender_platform_id,
          row.sender_platform_id,
          row.sender_platform_id,
          row.sender_username,
          row.sender_username,
          row.sender_username,
        ]
      );
      await execute(
        `UPDATE social_messages
         SET agent_processed = 1, agent_suggested_action = 'opt_out', approval_status = 'auto_sent', updated_at = ?
         WHERE id = ? AND profile_id = ?`,
        [now, row.id, profileId]
      );
      optedOutMarked++;
    } else if (isSimpleSocialReaction(body)) {
      await execute(
        `UPDATE social_messages
         SET agent_processed = 1, agent_suggested_action = 'none', approval_status = 'auto_sent', updated_at = ?
         WHERE id = ? AND profile_id = ?`,
        [now, row.id, profileId]
      );
      prefilteredTriaged++;
    }
  }

  // 2. Deterministic post labeling for unlabeled published posts
  const unlabeled = await query<{ id: string; content: string | null }>(
    `SELECT id, content FROM social_posts
     WHERE profile_id = ? AND status = 'published' AND COALESCE(ai_labeled, 0) = 0
     LIMIT 25`,
    [profileId]
  );
  let postsLabeled = 0;
  for (const p of unlabeled) {
    const lbl = deterministicPostLabel(String(p.content || ''));
    await execute(
      `UPDATE social_posts
       SET ai_labeled = 1, ai_label = COALESCE(ai_label, ?), updated_at = ?
       WHERE id = ? AND profile_id = ?`,
      [lbl, now, p.id, profileId]
    );
    postsLabeled++;
  }

  // 3. Daily Social Brief once per UTC day when pending activity exists
  let digestCreated = false;
  const dt = new Date();
  const todayStr = dt.toISOString().slice(0, 10);
  const lastBriefDate = await getConfigVal(profileId, 'social.last_brief_date');
  if (lastBriefDate !== todayStr) {
    const [c] = await query<{ pd: number; pr: number; ur: number; uh: number }>(
      `SELECT
        (SELECT COUNT(*) FROM social_posts WHERE profile_id = ? AND approval_status = 'pending' AND COALESCE(hidden, 0) = 0) AS pd,
        (SELECT COUNT(*) FROM social_messages WHERE profile_id = ? AND approval_status = 'pending') AS pr,
        (SELECT COUNT(*) FROM social_conversations WHERE profile_id = ? AND status = 'open' AND unread_count > 0) AS ur,
        (SELECT COUNT(*) FROM social_accounts WHERE profile_id = ? AND is_active = 1 AND token_status != 'valid') AS uh`,
      [profileId, profileId, profileId, profileId]
    );
    await setConfigVal(profileId, 'social.last_brief_date', todayStr);
    const total = Number(c?.pd || 0) + Number(c?.pr || 0) + Number(c?.ur || 0) + Number(c?.uh || 0);
    if (total > 0) {
      await execute(
        `INSERT OR IGNORE INTO agent_tasks
         (id, agent_id, profile_id, title, output, status, task_type, idempotency_key, is_read, completed_at, created_at, updated_at)
         VALUES (?, 'social', ?, ?, ?, 'completed', 'daily_brief', ?, 0, ?, ?, ?)`,
        [
          generateId('sbrief'),
          profileId,
          `Social Daily Brief — ${todayStr}`,
          `Social Daily Brief (${todayStr}): ${c.pd} pending post draft(s), ${c.pr} pending reply draft(s), ${c.ur} unread thread(s), ${c.uh} unhealthy account(s).`,
          `social_daily_brief:${todayStr}:${profileId}`,
          now,
          now,
          now,
        ]
      );
      digestCreated = true;
    }
  }

  await setConfigVal(profileId, 'social.last_run_at', String(now));
  return {
    profileId,
    skippedDisabled: false,
    optedOutMarked,
    prefilteredTriaged,
    postsLabeled,
    digestCreated,
  };
}
