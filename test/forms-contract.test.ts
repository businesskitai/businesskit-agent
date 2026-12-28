// test/forms-contract.test.ts
// E2E contract tests for businesskit-agent `form_*` MCP tools against SQLite.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { __setDbClientForTest, setActiveProfileId } from '../src/db.js';
import { dispatchTool } from '../src/tools/index.js';

test('TS form_* tools create/update forms, list/inspect submissions, compute summary analytics, and sync leads to CRM', async () => {
  const client = createClient({ url: ':memory:' });
  await client.execute(`
    CREATE TABLE forms (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      media_id TEXT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      archived_at INTEGER,
      thank_you_settings TEXT,
      collection_id TEXT,
      description TEXT,
      image_url TEXT,
      background TEXT,
      layout TEXT DEFAULT 'classic',
      email_notification INTEGER NOT NULL DEFAULT 1,
      accepting_responses INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    )
  `);
  await client.execute(`
    CREATE TABLE questions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'short_text',
      title TEXT NOT NULL,
      label TEXT,
      description TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      options TEXT,
      embed_url TEXT,
      required INTEGER NOT NULL DEFAULT 0,
      settings TEXT,
      image_url TEXT,
      button_text TEXT,
      placeholder TEXT,
      ai_follow_up INTEGER NOT NULL DEFAULT 0
    )
  `);
  await client.execute(`
    CREATE TABLE submissions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      answers TEXT,
      last_question_index INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      device TEXT,
      os TEXT,
      browser TEXT,
      referrer TEXT,
      city TEXT,
      country TEXT,
      timezone TEXT,
      ip_address TEXT,
      user_agent TEXT,
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT,
      started_at INTEGER,
      submitted_at INTEGER,
      duration_ms INTEGER,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    )
  `);
  await client.execute(`
    CREATE TABLE form_analytics (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL UNIQUE,
      views INTEGER NOT NULL DEFAULT 0,
      visits INTEGER NOT NULL DEFAULT 0,
      starts INTEGER NOT NULL DEFAULT 0,
      partials INTEGER NOT NULL DEFAULT 0,
      submissions INTEGER NOT NULL DEFAULT 0,
      avg_completion_ms INTEGER
    )
  `);
  await client.execute(`
    CREATE TABLE crm_contacts (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT,
      email TEXT,
      phone TEXT,
      company TEXT,
      job_title TEXT,
      website TEXT,
      notes TEXT,
      tags TEXT DEFAULT '[]',
      status TEXT DEFAULT 'lead',
      outreach_status TEXT DEFAULT 'new',
      source TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      last_activity_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
    )
  `);
  await client.execute(`
    CREATE TABLE crm_activities (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      type TEXT NOT NULL,
      direction TEXT,
      sender TEXT,
      subject TEXT,
      body TEXT,
      metadata TEXT,
      approval_status TEXT,
      occurred_at INTEGER,
      created_at INTEGER,
      idempotency_key TEXT UNIQUE
    )
  `);

  __setDbClientForTest(client as any, 'p_forms_e2e');
  setActiveProfileId('p_forms_e2e');

  // 1. form_create
  const created = await dispatchTool('form_create', {
    title: 'Developer OSS Waitlist',
    slug: 'oss-waitlist',
    published: true,
    thank_you_title: 'Application received',
    thank_you_message: 'We will review within 48h.',
    questions: [
      { id: 'q_name', title: 'Full Name', type: 'short_text', required: true },
      { id: 'q_email', title: 'Work Email', type: 'email', required: true },
      { id: 'q_role', title: 'Role', type: 'single_select', options: ['Founder', 'Engineer', 'Designer'] },
      { id: 'q_nps', title: 'Likelihood to recommend', type: 'nps' },
    ],
  });
  assert.equal(created.status, 'created');
  assert.equal(created.slug, 'oss-waitlist');
  assert.equal(created.question_count, 4);
  assert.equal(created.published, true);

  // 2. form_list & form_get
  const listed = await dispatchTool('form_list', { published: true });
  assert.equal(listed.total, 1);
  assert.equal(listed.forms[0].question_count, 4);

  const fetched = await dispatchTool('form_get', { form_id: 'oss-waitlist' });
  assert.equal(fetched.form.title, 'Developer OSS Waitlist');
  assert.equal(fetched.questions.length, 4);

  // Seed analytics & submissions
  const now = Math.floor(Date.now() / 1000);
  await client.execute({
    sql: `INSERT INTO form_analytics (id, form_id, views, visits, starts, partials, submissions, avg_completion_ms)
          VALUES ('fa_1', ?, 100, 80, 50, 2, 2, 42000)`,
    args: [created.form_id],
  });
  await client.execute({
    sql: `INSERT INTO submissions (id, form_id, answers, status, device, country, utm_source, submitted_at, duration_ms, created_at)
          VALUES ('sub_1', ?, ?, 'completed', 'desktop', 'US', 'github', ?, 35000, ?)`,
    args: [
      created.form_id,
      JSON.stringify({ q_name: 'Ada Lovelace', q_email: 'ada@example.org', q_role: 'Engineer', q_nps: 10 }),
      now - 100,
      now - 100,
    ],
  });
  await client.execute({
    sql: `INSERT INTO submissions (id, form_id, answers, status, device, country, utm_source, submitted_at, duration_ms, created_at)
          VALUES ('sub_2', ?, ?, 'completed', 'mobile', 'IN', 'x', ?, 49000, ?)`,
    args: [
      created.form_id,
      JSON.stringify({ q_name: 'Linus Torvalds', q_email: 'linus@example.org', q_role: 'Founder', q_nps: 8 }),
      now - 50,
      now - 50,
    ],
  });

  // 3. form_list_submissions & form_get_submission
  const subs = await dispatchTool('form_list_submissions', { form_id: 'oss-waitlist', search: 'Ada' });
  assert.equal(subs.total, 1);
  assert.equal(subs.submissions[0].qa_pairs.length, 4);

  const singleSub = await dispatchTool('form_get_submission', { submission_id: 'sub_1' });
  assert.equal(singleSub.form.slug, 'oss-waitlist');
  assert.equal(singleSub.submission.device, 'desktop');

  // 4. form_get_summary
  const summary = await dispatchTool('form_get_summary', { form_id: created.form_id });
  assert.equal(summary.overview.views, 100);
  assert.equal(summary.overview.starts, 50);
  assert.equal(summary.overview.completed_submissions, 2);
  assert.equal(summary.overview.start_rate_pct, 50);
  assert.equal(summary.overview.completion_rate_pct, 4);
  assert.equal(summary.segments.by_device.desktop, 1);
  assert.equal(summary.segments.by_utm_source.github, 1);
  const npsQ = summary.questions.find((q: any) => q.question_id === 'q_nps');
  assert.equal(npsQ.avg, 9);
  assert.equal(npsQ.nps.score, 50); // 1 promoter (10), 1 passive (8), 0 detractors => 50

  // 5. form_submission_to_crm (create & idempotent update)
  const crm1 = await dispatchTool('form_submission_to_crm', {
    submission_id: 'sub_1',
    tags: ['oss-contributor'],
  });
  assert.equal(crm1.crm_status, 'created');
  assert.equal(crm1.email, 'ada@example.org');
  assert.deepEqual(crm1.tags, ['form:oss-waitlist', 'oss-contributor']);

  const crm2 = await dispatchTool('form_submission_to_crm', {
    submission_id: 'sub_1',
    tags: ['reviewed'],
  });
  assert.equal(crm2.crm_status, 'updated_existing');
  assert.equal(crm2.contact_id, crm1.contact_id);

  // 6. form_update
  const updated = await dispatchTool('form_update', {
    form_id: created.form_id,
    accepting_responses: false,
    description: 'Closed for review',
  });
  assert.equal(updated.status, 'updated');
  assert.ok(updated.updated_fields.includes('accepting_responses'));

  // 7. component_create auto-creates backing native form + wires action & data-bk-form-* attributes
  await client.execute(`
    CREATE TABLE user_components (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      name TEXT NOT NULL,
      thumbnail_url TEXT,
      html TEXT,
      css TEXT,
      js TEXT,
      ts TEXT,
      schema TEXT,
      source TEXT DEFAULT 'user',
      type TEXT,
      collection TEXT DEFAULT 'Custom',
      is_primary INTEGER DEFAULT 0,
      is_global INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    )
  `);

  const compRes = await dispatchTool('component_create', {
    name: 'Beta Signup Component',
    collection: 'Lead Capture',
    html: '<section class="beta"><form><input name="full_name" required /><input name="work_email" type="email" required /><button type="submit">Join</button></form></section>',
  });
  assert.equal(compRes.success, true);
  assert.equal(compRes.form.auto_created, true);
  assert.equal(compRes.form.published, true);
  assert.equal(compRes.form.question_count, 2);

  const compFetched = await dispatchTool('component_get', {
    component_id: compRes.component.id,
  });
  assert.ok(compFetched.component.html.includes(`data-bk-form-id="${compRes.form.id}"`));
  assert.ok(compFetched.component.html.includes(`data-bk-form-slug="${compRes.form.slug}"`));
  assert.ok(compFetched.component.html.includes(`action="/api/forms/${compRes.form.slug}/submit"`));
});

test('UI DomainSelector, CommandSelector, and AgentToolsPicker include forms domain, tools, and slash commands', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');

  const agentCommandsSrc = readFileSync(
    resolve(process.cwd(), '../src/components/agents/agent-commands.ts'),
    'utf8'
  );
  assert.ok(agentCommandsSrc.includes("{ id: \"forms\", name: \"Forms & Analytics\", shortName: \"Forms\" }"));
  assert.ok(agentCommandsSrc.includes("{ id: \"forms\", name: \"Forms\" }"));
  for (const slash of ['/forms', '/create-form', '/form-submissions', '/form-analytics']) {
    assert.ok(agentCommandsSrc.includes(`slash: "${slash}"`), `Missing slash command ${slash} in agent-commands.ts`);
  }

  const pickerSrc = readFileSync(
    resolve(process.cwd(), '../src/components/agents/AgentToolsPicker.tsx'),
    'utf8'
  );
  assert.ok(pickerSrc.includes('forms:   { label: "Forms & Analytics"'));
  for (const toolName of [
    'form_list',
    'form_get',
    'form_create',
    'form_update',
    'form_list_submissions',
    'form_get_submission',
    'form_get_summary',
    'form_submission_to_crm',
  ]) {
    assert.ok(pickerSrc.includes(`name: "${toolName}"`), `Missing ${toolName} in AgentToolsPicker.tsx`);
  }
});
