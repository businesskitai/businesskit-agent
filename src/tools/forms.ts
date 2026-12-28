// src/tools/forms.ts
// Forms, Questions, Submissions, Funnel & Question Analytics, and CRM Lead Sync Tools
// Kept in 1:1 parity with src-tauri/src/commands/agents/tools/forms.rs.

import { query, execute, generateId } from '../db.js';
import type { ToolDefinition, ToolContext } from './types.js';

function nowTs(): number {
  return Math.floor(Date.now() / 1000);
}

function slugify(input: string): string {
  const clean = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || `form-${generateId('f').slice(-6)}`;
}

function parseJsonOpt(raw: unknown): any {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function valueToDisplayStrings(val: any): string[] {
  if (val === null || val === undefined) return [];
  if (typeof val === 'boolean') return [val ? 'Yes' : 'No'];
  if (typeof val === 'number') return [String(val)];
  if (typeof val === 'string') {
    const t = val.trim();
    return t ? [t] : [];
  }
  if (Array.isArray(val)) {
    return val.flatMap(valueToDisplayStrings).filter(Boolean);
  }
  if (typeof val === 'object') {
    if (val.label !== undefined) return valueToDisplayStrings(val.label);
    if (val.value !== undefined) return valueToDisplayStrings(val.value);
    return [JSON.stringify(val)];
  }
  return [];
}

async function resolveForm(profileId: string, formRef: string) {
  const r = String(formRef || '').trim();
  if (!r) throw new Error('Missing required field: form_id');
  const rows = await query<any>(
    `SELECT id, title, slug, description, COALESCE(published, 0) AS published,
            COALESCE(hidden, 0) AS hidden, COALESCE(archived, 0) AS archived, layout,
            COALESCE(email_notification, 1) AS email_notification,
            COALESCE(accepting_responses, 1) AS accepting_responses,
            thank_you_settings, created_at, updated_at
     FROM forms
     WHERE profile_id = ? AND (id = ? OR LOWER(slug) = LOWER(?))
     LIMIT 1`,
    [profileId, r, r]
  );
  if (rows.length === 0) {
    throw new Error(`Form not found for identifier: ${r}`);
  }
  return rows[0];
}

async function ensureUniqueSlug(
  profileId: string,
  baseSlug: string,
  excludeFormId?: string
): Promise<string> {
  const clean = slugify(baseSlug);
  let candidate = clean;
  for (let attempt = 0; attempt < 20; attempt++) {
    const rows = excludeFormId
      ? await query<{ id: string }>(
          'SELECT id FROM forms WHERE profile_id = ? AND LOWER(slug) = LOWER(?) AND id != ? LIMIT 1',
          [profileId, candidate, excludeFormId]
        )
      : await query<{ id: string }>(
          'SELECT id FROM forms WHERE profile_id = ? AND LOWER(slug) = LOWER(?) LIMIT 1',
          [profileId, candidate]
        );
    if (rows.length === 0) return candidate;
    candidate = `${clean}-${attempt + 2}`;
  }
  return `${clean}-${generateId('s').slice(-4)}`;
}

async function loadQuestions(formId: string) {
  return query<any>(
    `SELECT id, type, title, label, description, COALESCE(position, 0) AS position,
            options, COALESCE(required, 0) AS required, settings, placeholder, button_text
     FROM questions
     WHERE form_id = ?
     ORDER BY position ASC, id ASC`,
    [formId]
  );
}

async function insertQuestionsForForm(formId: string, questions: any[]): Promise<number> {
  for (let idx = 0; idx < questions.length; idx++) {
    const q = questions[idx];
    if (!q || typeof q !== 'object') {
      throw new Error('Each question must be an object');
    }
    const title = String(q.title || '').trim();
    if (!title) {
      throw new Error(`Question at index ${idx} is missing a non-empty title`);
    }
    const qid = q.id && String(q.id).trim() ? String(q.id).trim() : generateId('q');
    const qtype = String(q.type || q.question_type || 'short_text').trim() || 'short_text';
    const label = q.label ? String(q.label).trim() || null : null;
    const description = q.description ? String(q.description).trim() || null : null;
    const required = q.required ? 1 : 0;
    const optionsStr =
      q.options !== undefined && q.options !== null
        ? typeof q.options === 'string'
          ? q.options
          : JSON.stringify(q.options)
        : null;
    const settingsStr =
      q.settings !== undefined && q.settings !== null
        ? typeof q.settings === 'string'
          ? q.settings
          : JSON.stringify(q.settings)
        : null;
    const placeholder = q.placeholder ? String(q.placeholder).trim() || null : null;
    const buttonText = q.button_text ? String(q.button_text).trim() || null : null;
    const pos = typeof q.position === 'number' ? Math.trunc(q.position) : idx;

    await execute(
      `INSERT INTO questions
       (id, form_id, type, title, label, description, position, options, required, settings, placeholder, button_text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [qid, formId, qtype, title, label, description, pos, optionsStr, required, settingsStr, placeholder, buttonText]
    );
  }
  return questions.length;
}

function labelAnswers(answersVal: any, questions: any[]) {
  if (!answersVal || typeof answersVal !== 'object' || Array.isArray(answersVal)) {
    return [];
  }
  const byId = new Map<string, any>();
  for (const q of questions) {
    byId.set(q.id, q);
  }
  const seen = new Set<string>();
  const labeled: any[] = [];
  for (const q of questions) {
    if (Object.prototype.hasOwnProperty.call(answersVal, q.id)) {
      seen.add(q.id);
      labeled.push({
        question_id: q.id,
        title: q.title,
        type: q.type,
        answer: answersVal[q.id],
      });
    }
  }
  for (const [k, v] of Object.entries(answersVal)) {
    if (!seen.has(k)) {
      const meta = byId.get(k);
      labeled.push({
        question_id: k,
        title: meta?.title || k,
        type: meta?.type || 'unknown',
        answer: v,
      });
    }
  }
  return labeled;
}

export interface ComponentBackingFormResult {
  wiredHtml: string;
  formId: string;
  slug: string;
  published: boolean;
  questionCount: number;
  autoCreated: boolean;
}

function extractHtmlAttr(tag: string, attr: string): string | null {
  const re = new RegExp(`(?:^|\\s)${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>/]+))`, 'i');
  const m = tag.match(re);
  if (!m) return null;
  const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
  return val || null;
}

function hasHtmlBoolAttr(tag: string, attr: string): boolean {
  const re = new RegExp(`(?:^|\\s)${attr}(?:\\s|=|>|/)`, 'i');
  return re.test(tag);
}

function humanizeFieldName(raw: string): string {
  const cleaned = raw.replace(/[_-]+/g, ' ').trim();
  if (!cleaned) return 'Response';
  return cleaned
    .split(/\s+/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

function extractQuestionsFromFormHtml(html: string): { isForm: boolean; questions: any[] } {
  const hasFormTag = /<form\b/i.test(html);
  const questions: any[] = [];
  const seen = new Set<string>();
  const tagRe = /<(input|textarea|select)\b[^>]*>/gi;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(html)) !== null) {
    const kind = m[1].toLowerCase();
    const tag = m[0];
    const rawType = (extractHtmlAttr(tag, 'type') || '').toLowerCase();
    if (kind === 'input' && ['hidden', 'submit', 'button', 'reset', 'image'].includes(rawType)) {
      continue;
    }

    const rawKey =
      extractHtmlAttr(tag, 'name') ||
      extractHtmlAttr(tag, 'data-field') ||
      extractHtmlAttr(tag, 'id') ||
      extractHtmlAttr(tag, 'placeholder') ||
      `field_${questions.length + 1}`;
    const dedupeKey = rawKey.toLowerCase();
    if (rawType === 'radio' && seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    let qtype = 'short_text';
    if (kind === 'textarea') qtype = 'long_text';
    else if (kind === 'select') qtype = 'dropdown';
    else if (rawType === 'email') qtype = 'email';
    else if (rawType === 'url') qtype = 'url';
    else if (rawType === 'tel') qtype = 'phone';
    else if (rawType === 'number' || rawType === 'range') qtype = 'number';
    else if (rawType === 'date' || rawType === 'datetime-local') qtype = 'date';
    else if (rawType === 'radio') qtype = 'single_select';
    else if (rawType === 'checkbox') qtype = 'checkbox';

    const placeholder = extractHtmlAttr(tag, 'placeholder');
    const title =
      placeholder && rawKey.startsWith('field_') ? placeholder : humanizeFieldName(rawKey);

    questions.push({
      title,
      label: rawKey,
      type: qtype,
      required: hasHtmlBoolAttr(tag, 'required'),
      placeholder,
    });
  }

  return { isForm: hasFormTag && questions.length > 0, questions };
}

function wireFormHtml(html: string, formId: string, slug: string): string {
  return html.replace(/<form\b([^>]*)>/i, (full, attrs) => {
    let next = attrs || '';
    if (!/\bdata-bk-form-id\b/i.test(next)) {
      next += ` data-bk-form-id="${formId}"`;
    }
    if (!/\bdata-bk-form-slug\b/i.test(next)) {
      next += ` data-bk-form-slug="${slug}"`;
    }
    const action = extractHtmlAttr(full, 'action') || '';
    if (!action || action === '#') {
      if (/\baction\s*=/i.test(next)) {
        next = next.replace(/\baction\s*=\s*(?:"[^"]*"|'[^']*')/i, `action="/api/forms/${slug}/submit"`);
      } else {
        next += ` action="/api/forms/${slug}/submit"`;
      }
    }
    if (!/\bmethod\s*=/i.test(next)) {
      next += ' method="POST"';
    }
    return `<form${next}>`;
  });
}

export async function ensureBackingFormForComponent(
  profileId: string,
  componentName: string,
  html: string,
  args: Record<string, any>
): Promise<ComponentBackingFormResult | null> {
  if (typeof args.form_id === 'string' && args.form_id.trim()) {
    const form = await resolveForm(profileId, args.form_id.trim());
    const questions = await loadQuestions(form.id);
    return {
      wiredHtml: wireFormHtml(html, form.id, form.slug),
      formId: form.id,
      slug: form.slug,
      published: Number(form.published) === 1,
      questionCount: questions.length,
      autoCreated: false,
    };
  }

  if (args.auto_create_form === false) {
    return null;
  }

  const explicitQuestions = Array.isArray(args.form_questions) ? args.form_questions : null;
  const extracted = extractQuestionsFromFormHtml(html);
  const hasExplicit = Boolean(explicitQuestions && explicitQuestions.length > 0);
  if (!hasExplicit && !extracted.isForm) {
    return null;
  }

  const questionsToInsert =
    hasExplicit && explicitQuestions
      ? explicitQuestions
      : extracted.questions.length > 0
        ? extracted.questions
        : [{ title: 'Email', label: 'email', type: 'email', required: true }];

  const formTitle =
    typeof args.form_title === 'string' && args.form_title.trim()
      ? args.form_title.trim()
      : componentName;
  const desiredSlug =
    typeof args.form_slug === 'string' && args.form_slug.trim() ? args.form_slug.trim() : formTitle;
  const slug = await ensureUniqueSlug(profileId, desiredSlug);
  const published = args.form_published === false ? 0 : 1;

  const formId = generateId('form');
  const now = nowTs();
  const thankYouSettings = JSON.stringify({
    title: 'Thank you!',
    message: 'Your submission has been received.',
  });

  await execute(
    `INSERT INTO forms
     (id, profile_id, title, slug, description, published, accepting_responses,
      email_notification, layout, thank_you_settings, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 1, 'classic', ?, ?, ?)`,
    [
      formId,
      profileId,
      formTitle,
      slug,
      `Native submission form backing component '${componentName}'`,
      published,
      thankYouSettings,
      now,
      now,
    ]
  );

  const questionCount = await insertQuestionsForForm(formId, questionsToInsert);
  return {
    wiredHtml: wireFormHtml(html, formId, slug),
    formId,
    slug,
    published: published === 1,
    questionCount,
    autoCreated: true,
  };
}

export const formsTools: ToolDefinition[] = [
  {
    name: 'form_list',
    domain: 'forms',
    description: 'List forms with question counts, submission counts, and view/start stats.',
    inputSchema: {
      type: 'object',
      properties: {
        published: { type: 'boolean', description: 'Optional filter for published (true) or draft (false) forms' },
        include_archived: { type: 'boolean', description: 'Include archived forms (default false)' },
        search: { type: 'string', description: 'Search title, slug, or description' },
        limit: { type: 'integer', description: 'Max forms to return (default 50, max 200)' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const includeArchived = Boolean(args.include_archived);
      const publishedOpt = typeof args.published === 'boolean' ? args.published : undefined;
      const searchOpt = args.search ? String(args.search).trim() : '';
      const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);

      const conds = ['f.profile_id = ?'];
      const params: any[] = [ctx.profileId];

      if (!includeArchived) {
        conds.push('COALESCE(f.archived, 0) = 0');
      }
      if (publishedOpt !== undefined) {
        conds.push('COALESCE(f.published, 0) = ?');
        params.push(publishedOpt ? 1 : 0);
      }
      if (searchOpt) {
        const like = `%${searchOpt}%`;
        conds.push(
          "(LOWER(f.title) LIKE LOWER(?) OR LOWER(f.slug) LIKE LOWER(?) OR LOWER(COALESCE(f.description,'')) LIKE LOWER(?))"
        );
        params.push(like, like, like);
      }
      params.push(limit);

      const rows = await query<any>(
        `SELECT f.id, f.title, f.slug, f.description, COALESCE(f.published, 0) AS published,
                COALESCE(f.accepting_responses, 1) AS accepting_responses,
                COALESCE(f.hidden, 0) AS hidden, COALESCE(f.archived, 0) AS archived,
                f.layout, f.created_at, f.updated_at,
                (SELECT COUNT(*) FROM questions q WHERE q.form_id = f.id) AS question_count,
                (SELECT COUNT(*) FROM submissions s WHERE s.form_id = f.id) AS submission_count,
                COALESCE(a.views, 0) AS views, COALESCE(a.starts, 0) AS starts,
                COALESCE(a.submissions, 0) AS analytics_submissions
         FROM forms f
         LEFT JOIN form_analytics a ON a.form_id = f.id
         WHERE ${conds.join(' AND ')}
         ORDER BY COALESCE(f.updated_at, f.created_at, 0) DESC
         LIMIT ?`,
        params
      );

      const forms = rows.map((r) => ({
        id: r.id,
        title: r.title,
        slug: r.slug,
        description: r.description ?? null,
        published: Number(r.published) === 1,
        accepting_responses: Number(r.accepting_responses) === 1,
        hidden: Number(r.hidden) === 1,
        archived: Number(r.archived) === 1,
        layout: r.layout || 'classic',
        created_at: r.created_at ?? null,
        updated_at: r.updated_at ?? null,
        question_count: Number(r.question_count || 0),
        submission_count: Math.max(Number(r.submission_count || 0), Number(r.analytics_submissions || 0)),
        views: Number(r.views || 0),
        starts: Number(r.starts || 0),
      }));

      return {
        forms,
        total: forms.length,
        active_profile: ctx.profileId,
      };
    },
  },
  {
    name: 'form_get',
    domain: 'forms',
    description:
      'Get full details of a form (by ID or slug), including ordered questions, options, settings, analytics, and optional recent submissions.',
    inputSchema: {
      type: 'object',
      properties: {
        form_id: { type: 'string', description: 'Form ID or slug' },
        include_recent_submissions: {
          type: 'boolean',
          description: 'Include up to 5 recent submission previews (default false)',
        },
      },
      required: ['form_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const form = await resolveForm(ctx.profileId, String(args.form_id || ''));
      const questions = await loadQuestions(form.id);

      const qList = questions.map((q) => ({
        id: q.id,
        type: q.type || 'text',
        title: q.title,
        label: q.label ?? null,
        description: q.description ?? null,
        position: Number(q.position || 0),
        required: Number(q.required) === 1,
        options: parseJsonOpt(q.options),
        settings: parseJsonOpt(q.settings),
        placeholder: q.placeholder ?? null,
        button_text: q.button_text ?? null,
      }));

      const aRows = await query<any>(
        `SELECT COALESCE(views, 0) AS views, COALESCE(visits, 0) AS visits,
                COALESCE(starts, 0) AS starts, COALESCE(partials, 0) AS partials,
                COALESCE(submissions, 0) AS submissions, avg_completion_ms
         FROM form_analytics WHERE form_id = ? LIMIT 1`,
        [form.id]
      );
      const analytics =
        aRows.length > 0
          ? {
              views: Number(aRows[0].views || 0),
              visits: Number(aRows[0].visits || 0),
              starts: Number(aRows[0].starts || 0),
              partials: Number(aRows[0].partials || 0),
              submissions: Number(aRows[0].submissions || 0),
              avg_completion_ms: aRows[0].avg_completion_ms ?? null,
            }
          : { views: 0, visits: 0, starts: 0, partials: 0, submissions: 0, avg_completion_ms: null };

      const out: Record<string, any> = {
        form: {
          id: form.id,
          title: form.title,
          slug: form.slug,
          description: form.description ?? null,
          published: Number(form.published) === 1,
          hidden: Number(form.hidden) === 1,
          archived: Number(form.archived) === 1,
          layout: form.layout || 'classic',
          email_notification: Number(form.email_notification) === 1,
          accepting_responses: Number(form.accepting_responses) === 1,
          thank_you_settings: parseJsonOpt(form.thank_you_settings),
          created_at: form.created_at ?? null,
          updated_at: form.updated_at ?? null,
        },
        questions: qList,
        question_count: qList.length,
        analytics,
      };

      if (args.include_recent_submissions) {
        const sRows = await query<any>(
          `SELECT id, answers, status, submitted_at, created_at, duration_ms
           FROM submissions WHERE form_id = ?
           ORDER BY COALESCE(submitted_at, created_at, 0) DESC LIMIT 5`,
          [form.id]
        );
        out.recent_submissions = sRows.map((s) => {
          const ansVal = parseJsonOpt(s.answers);
          return {
            id: s.id,
            status: s.status || 'completed',
            submitted_at: s.submitted_at ?? null,
            created_at: s.created_at ?? null,
            duration_ms: s.duration_ms ?? null,
            qa_pairs: labelAnswers(ansVal, questions),
          };
        });
      }

      return out;
    },
  },
  {
    name: 'form_create',
    domain: 'forms',
    description: 'Create a new form with optional ordered questions, layout, slug, and thank-you settings.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Form title' },
        slug: { type: 'string', description: 'Optional URL slug (auto-generated from title if omitted)' },
        description: { type: 'string', description: 'Optional form intro/description' },
        published: { type: 'boolean', description: 'Publish form immediately (default false)' },
        accepting_responses: { type: 'boolean', description: 'Whether form accepts responses (default true)' },
        layout: {
          type: 'string',
          enum: ['classic', 'conversational', 'compact'],
          description: "Form layout style (default 'classic')",
        },
        email_notification: { type: 'boolean', description: 'Send email notification on new submissions (default true)' },
        thank_you_title: { type: 'string', description: 'Custom thank-you heading' },
        thank_you_message: { type: 'string', description: 'Custom thank-you message' },
        questions: {
          type: 'array',
          description: 'Ordered list of form questions',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              type: {
                type: 'string',
                description:
                  'Question type: short_text, long_text, email, url, phone, number, multiple_choice, single_select, multi_select, dropdown, checkbox, rating, nps, yes_no, date',
              },
              label: { type: 'string' },
              description: { type: 'string' },
              required: { type: 'boolean' },
              options: { description: 'Choice options array (strings or objects)' },
              placeholder: { type: 'string' },
              button_text: { type: 'string' },
              settings: { type: 'object' },
            },
            required: ['title'],
          },
        },
      },
      required: ['title'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const title = String(args.title || '').trim();
      if (!title) throw new Error('Missing required field: title');

      const desiredSlug = args.slug && String(args.slug).trim() ? String(args.slug).trim() : title;
      const slug = await ensureUniqueSlug(ctx.profileId, desiredSlug);
      const description = args.description ? String(args.description).trim() || null : null;
      const published = args.published === true ? 1 : 0;
      const accepting = args.accepting_responses === false ? 0 : 1;
      const emailNotification = args.email_notification === false ? 0 : 1;
      const layout = String(args.layout || 'classic').trim() || 'classic';

      const tyTitle = args.thank_you_title ? String(args.thank_you_title).trim() : '';
      const tyMessage = args.thank_you_message ? String(args.thank_you_message).trim() : '';
      const thankYouSettings =
        tyTitle || tyMessage
          ? JSON.stringify({
              title: tyTitle || 'Thank you!',
              message: tyMessage || 'Your response has been recorded.',
            })
          : null;

      const formId = generateId('form');
      const now = nowTs();

      await execute(
        `INSERT INTO forms
         (id, profile_id, title, slug, description, published, accepting_responses,
          email_notification, layout, thank_you_settings, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          formId,
          ctx.profileId,
          title,
          slug,
          description,
          published,
          accepting,
          emailNotification,
          layout,
          thankYouSettings,
          now,
          now,
        ]
      );

      const questionCount = Array.isArray(args.questions)
        ? await insertQuestionsForForm(formId, args.questions)
        : 0;

      return {
        form_id: formId,
        title,
        slug,
        published: published === 1,
        accepting_responses: accepting === 1,
        question_count: questionCount,
        status: 'created',
      };
    },
  },
  {
    name: 'form_update',
    domain: 'forms',
    description: "Update a form's metadata, publish/archive state, or replace its ordered questions list.",
    inputSchema: {
      type: 'object',
      properties: {
        form_id: { type: 'string', description: 'Form ID or slug' },
        title: { type: 'string' },
        slug: { type: 'string' },
        description: { type: 'string' },
        published: { type: 'boolean' },
        accepting_responses: { type: 'boolean' },
        hidden: { type: 'boolean' },
        archived: { type: 'boolean' },
        layout: { type: 'string', enum: ['classic', 'conversational', 'compact'] },
        email_notification: { type: 'boolean' },
        thank_you_settings: { type: 'object' },
        questions: {
          type: 'array',
          description: 'Full replacement list of ordered questions for this form',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              type: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
              required: { type: 'boolean' },
              options: {},
              placeholder: { type: 'string' },
              button_text: { type: 'string' },
              settings: { type: 'object' },
            },
            required: ['title'],
          },
        },
      },
      required: ['form_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const form = await resolveForm(ctx.profileId, String(args.form_id || ''));
      const updates: string[] = [];
      const updatedFields: string[] = [];
      const params: any[] = [];
      let finalSlug = form.slug;

      if (typeof args.title === 'string' && args.title.trim()) {
        updates.push('title = ?');
        params.push(args.title.trim());
        updatedFields.push('title');
      }
      if (typeof args.slug === 'string' && args.slug.trim()) {
        finalSlug = await ensureUniqueSlug(ctx.profileId, args.slug.trim(), form.id);
        updates.push('slug = ?');
        params.push(finalSlug);
        updatedFields.push('slug');
      }
      if (typeof args.description === 'string') {
        updates.push('description = ?');
        params.push(args.description.trim());
        updatedFields.push('description');
      }
      if (typeof args.layout === 'string' && args.layout.trim()) {
        updates.push('layout = ?');
        params.push(args.layout.trim());
        updatedFields.push('layout');
      }
      for (const key of ['published', 'accepting_responses', 'hidden', 'email_notification'] as const) {
        if (typeof args[key] === 'boolean') {
          updates.push(`${key} = ?`);
          params.push(args[key] ? 1 : 0);
          updatedFields.push(key);
        }
      }
      if (typeof args.archived === 'boolean') {
        updates.push('archived = ?', 'archived_at = ?');
        params.push(args.archived ? 1 : 0, args.archived ? nowTs() : null);
        updatedFields.push('archived');
      }
      if (args.thank_you_settings !== undefined && args.thank_you_settings !== null) {
        updates.push('thank_you_settings = ?');
        params.push(
          typeof args.thank_you_settings === 'string'
            ? args.thank_you_settings
            : JSON.stringify(args.thank_you_settings)
        );
        updatedFields.push('thank_you_settings');
      }

      if (updatedFields.length > 0 || Array.isArray(args.questions)) {
        updates.push('updated_at = ?');
        params.push(nowTs(), form.id, ctx.profileId);
        await execute(
          `UPDATE forms SET ${updates.join(', ')} WHERE id = ? AND profile_id = ?`,
          params
        );
      }

      let questionCount = 0;
      if (Array.isArray(args.questions)) {
        await execute('DELETE FROM questions WHERE form_id = ?', [form.id]);
        updatedFields.push('questions');
        questionCount = await insertQuestionsForForm(form.id, args.questions);
      } else {
        questionCount = (await loadQuestions(form.id)).length;
      }

      return {
        form_id: form.id,
        slug: finalSlug,
        updated_fields: updatedFields,
        question_count: questionCount,
        status: updatedFields.length === 0 ? 'no_changes' : 'updated',
      };
    },
  },
  {
    name: 'form_list_submissions',
    domain: 'forms',
    description:
      'List submissions for a form with question-labeled answers, status/time filters, search, and pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        form_id: { type: 'string', description: 'Form ID or slug' },
        status: {
          type: 'string',
          enum: ['all', 'completed', 'partial'],
          description: 'Filter by submission status (default all)',
        },
        search: { type: 'string', description: 'Search answer text, country, or utm_source' },
        since_days: { type: 'integer', description: 'Only return submissions from the last N days' },
        limit: { type: 'integer', description: 'Max submissions to return (default 50, max 200)' },
        offset: { type: 'integer', description: 'Pagination offset (default 0)' },
      },
      required: ['form_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const form = await resolveForm(ctx.profileId, String(args.form_id || ''));
      const questions = await loadQuestions(form.id);

      const statusOpt = args.status ? String(args.status).trim() : '';
      const searchOpt = args.search ? String(args.search).trim() : '';
      const sinceDays = args.since_days ? Number(args.since_days) : 0;
      const limit = Math.min(Math.max(Number(args.limit) || 50, 1), 200);
      const offset = Math.max(Number(args.offset) || 0, 0);

      const conds = ['form_id = ?'];
      const params: any[] = [form.id];

      if (statusOpt && statusOpt !== 'all') {
        conds.push("LOWER(COALESCE(status, 'completed')) = LOWER(?)");
        params.push(statusOpt);
      }
      if (sinceDays > 0) {
        conds.push('COALESCE(submitted_at, created_at, 0) >= ?');
        params.push(nowTs() - Math.trunc(sinceDays) * 86400);
      }
      if (searchOpt) {
        const like = `%${searchOpt}%`;
        conds.push(
          "(LOWER(COALESCE(answers, '')) LIKE LOWER(?) OR LOWER(COALESCE(country, '')) LIKE LOWER(?) OR LOWER(COALESCE(utm_source, '')) LIKE LOWER(?))"
        );
        params.push(like, like, like);
      }

      const where = conds.join(' AND ');
      const countRows = await query<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM submissions WHERE ${where}`, params);
      const total = Number(countRows[0]?.cnt || 0);

      const rows = await query<any>(
        `SELECT id, answers, COALESCE(status, 'completed') AS status, device, country, utm_source,
                submitted_at, created_at, duration_ms
         FROM submissions WHERE ${where}
         ORDER BY COALESCE(submitted_at, created_at, 0) DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );

      const submissions = rows.map((r) => {
        const ansVal = parseJsonOpt(r.answers);
        return {
          id: r.id,
          status: r.status || 'completed',
          device: r.device ?? null,
          country: r.country ?? null,
          utm_source: r.utm_source ?? null,
          submitted_at: r.submitted_at ?? null,
          created_at: r.created_at ?? null,
          duration_ms: r.duration_ms ?? null,
          answers: ansVal,
          qa_pairs: labelAnswers(ansVal, questions),
        };
      });

      return {
        form: { id: form.id, title: form.title, slug: form.slug },
        submissions,
        returned: submissions.length,
        total,
        limit,
        offset,
      };
    },
  },
  {
    name: 'form_get_submission',
    domain: 'forms',
    description:
      'Get full details of a single form submission including question-matched Q&A pairs, UTM attribution, device/geo metadata, and timing.',
    inputSchema: {
      type: 'object',
      properties: {
        submission_id: { type: 'string', description: 'Submission ID' },
      },
      required: ['submission_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const subId = String(args.submission_id || '').trim();
      if (!subId) throw new Error('Missing required field: submission_id');

      const rows = await query<any>(
        `SELECT s.id, s.form_id, s.answers, s.last_question_index, COALESCE(s.status, 'completed') AS status,
                s.device, s.os, s.browser, s.referrer, s.city, s.country, s.timezone,
                s.utm_source, s.utm_medium, s.utm_campaign, s.started_at, s.submitted_at, s.duration_ms, s.created_at,
                f.title AS form_title, f.slug AS form_slug
         FROM submissions s
         JOIN forms f ON f.id = s.form_id
         WHERE s.id = ? AND f.profile_id = ?
         LIMIT 1`,
        [subId, ctx.profileId]
      );
      if (rows.length === 0) throw new Error(`Submission not found: ${subId}`);

      const r = rows[0];
      const questions = await loadQuestions(r.form_id);
      const ansVal = parseJsonOpt(r.answers);

      return {
        submission: {
          id: r.id,
          form_id: r.form_id,
          status: r.status || 'completed',
          last_question_index: r.last_question_index ?? null,
          device: r.device ?? null,
          os: r.os ?? null,
          browser: r.browser ?? null,
          referrer: r.referrer ?? null,
          city: r.city ?? null,
          country: r.country ?? null,
          timezone: r.timezone ?? null,
          utm_source: r.utm_source ?? null,
          utm_medium: r.utm_medium ?? null,
          utm_campaign: r.utm_campaign ?? null,
          started_at: r.started_at ?? null,
          submitted_at: r.submitted_at ?? null,
          duration_ms: r.duration_ms ?? null,
          created_at: r.created_at ?? null,
          answers: ansVal,
          qa_pairs: labelAnswers(ansVal, questions),
        },
        form: {
          id: r.form_id,
          title: r.form_title,
          slug: r.form_slug,
        },
      };
    },
  },
  {
    name: 'form_get_summary',
    domain: 'forms',
    description:
      'Analyze form performance and summary analytics: funnel conversion rates (views/starts/completions), device/country/UTM breakdowns, average duration, and per-question choice distributions, numeric/NPS scores, or sample text responses.',
    inputSchema: {
      type: 'object',
      properties: {
        form_id: { type: 'string', description: 'Form ID or slug' },
        since_days: { type: 'integer', description: 'Optional rolling window in days for submission aggregation' },
        sample_limit: {
          type: 'integer',
          description: 'Max text response samples per open-ended question (default 10, max 50)',
        },
      },
      required: ['form_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const form = await resolveForm(ctx.profileId, String(args.form_id || ''));
      const questions = await loadQuestions(form.id);
      const sinceDays = args.since_days && Number(args.since_days) > 0 ? Math.trunc(Number(args.since_days)) : null;
      const sampleLimit = Math.min(Math.max(Number(args.sample_limit) || 10, 1), 50);

      const aRows = await query<any>(
        `SELECT COALESCE(views, 0) AS views, COALESCE(visits, 0) AS visits,
                COALESCE(starts, 0) AS starts, COALESCE(partials, 0) AS partials,
                COALESCE(submissions, 0) AS submissions, avg_completion_ms
         FROM form_analytics WHERE form_id = ? LIMIT 1`,
        [form.id]
      );
      const a = aRows[0] || {};
      const views = Number(a.views || 0);
      const visits = Number(a.visits || 0);
      const starts = Number(a.starts || 0);
      const analyticsPartials = Number(a.partials || 0);
      const analyticsSubs = Number(a.submissions || 0);
      const analyticsAvgMs = a.avg_completion_ms ?? null;

      const subParams: any[] = [form.id];
      let sinceSql = '';
      if (sinceDays) {
        sinceSql = ' AND COALESCE(submitted_at, created_at, 0) >= ?';
        subParams.push(nowTs() - sinceDays * 86400);
      }
      const sRows = await query<any>(
        `SELECT answers, COALESCE(status, 'completed') AS status, device, country, utm_source, referrer,
                duration_ms, COALESCE(submitted_at, created_at, 0) AS ts
         FROM submissions
         WHERE form_id = ?${sinceSql}
         ORDER BY COALESCE(submitted_at, created_at, 0) DESC`,
        subParams
      );

      const now = nowTs();
      const cutoff7 = now - 7 * 86400;
      const cutoff30 = now - 30 * 86400;
      let totalRows = 0;
      let completedCount = 0;
      let partialCount = 0;
      let recent7d = 0;
      let recent30d = 0;
      let durSum = 0;
      let durCnt = 0;

      const byDevice: Record<string, number> = {};
      const byCountry: Record<string, number> = {};
      const byUtm: Record<string, number> = {};
      const byReferrer: Record<string, number> = {};
      const parsedAnswers: Record<string, any>[] = [];

      const inc = (map: Record<string, number>, key: string | null | undefined) => {
        const k = key ? String(key).trim() : '';
        if (k) map[k] = (map[k] || 0) + 1;
      };

      for (const r of sRows) {
        totalRows += 1;
        if (String(r.status || 'completed').toLowerCase() === 'partial') {
          partialCount += 1;
        } else {
          completedCount += 1;
        }
        const ts = Number(r.ts || 0);
        if (ts >= cutoff7) recent7d += 1;
        if (ts >= cutoff30) recent30d += 1;
        if (r.duration_ms && Number(r.duration_ms) > 0) {
          durSum += Number(r.duration_ms);
          durCnt += 1;
        }
        inc(byDevice, r.device);
        inc(byCountry, r.country);
        inc(byUtm, r.utm_source);
        inc(byReferrer, r.referrer);

        const parsed = parseJsonOpt(r.answers);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedAnswers.push(parsed);
        }
      }

      const effectiveCompleted = Math.max(completedCount, sinceDays ? 0 : analyticsSubs);
      const effectivePartials = Math.max(partialCount, sinceDays ? 0 : analyticsPartials);
      const avgMs = durCnt > 0 ? Math.trunc(durSum / durCnt) : analyticsAvgMs;
      const startRatePct = views > 0 ? Math.round((starts / views) * 1000) / 10 : 0;
      const completionRatePct =
        starts > 0
          ? Math.round((effectiveCompleted / starts) * 1000) / 10
          : views > 0
            ? Math.round((effectiveCompleted / views) * 1000) / 10
            : 0;

      const numericTypes = new Set(['rating', 'nps', 'number', 'scale']);
      const choiceTypes = new Set([
        'multiple_choice',
        'single_select',
        'multi_select',
        'dropdown',
        'checkbox',
        'yes_no',
        'select',
        'radio',
      ]);

      const questionSummaries = questions.map((q) => {
        const qt = String(q.type || '').toLowerCase();
        const values: any[] = [];
        for (const ansMap of parsedAnswers) {
          const v = ansMap[q.id];
          if (v === null || v === undefined) continue;
          if (typeof v === 'string' && !v.trim()) continue;
          if (Array.isArray(v) && v.length === 0) continue;
          values.push(v);
        }
        const responseCount = values.length;
        const base: Record<string, any> = {
          question_id: q.id,
          title: q.title,
          type: q.type,
          response_count: responseCount,
          response_rate_pct: totalRows > 0 ? Math.round((responseCount / totalRows) * 1000) / 10 : 0,
        };

        if (numericTypes.has(qt)) {
          const nums: number[] = [];
          const dist: Record<string, number> = {};
          let promoters = 0;
          let passives = 0;
          let detractors = 0;
          for (const v of values) {
            const n = typeof v === 'number' ? v : Number(String(v).trim());
            if (!Number.isFinite(n)) continue;
            nums.push(n);
            const k = Number.isInteger(n) ? String(n) : n.toFixed(1);
            dist[k] = (dist[k] || 0) + 1;
            if (qt === 'nps') {
              if (n >= 9) promoters += 1;
              else if (n >= 7) passives += 1;
              else detractors += 1;
            }
          }
          if (nums.length > 0) {
            const sum = nums.reduce((acc, x) => acc + x, 0);
            base.avg = Math.round((sum / nums.length) * 100) / 100;
            base.min = Math.min(...nums);
            base.max = Math.max(...nums);
            base.distribution = dist;
            if (qt === 'nps') {
              base.nps = {
                score: Math.round(((promoters - detractors) / nums.length) * 100),
                promoters,
                passives,
                detractors,
              };
            }
          }
        } else if (choiceTypes.has(qt)) {
          const counts: Record<string, number> = {};
          for (const v of values) {
            for (const s of valueToDisplayStrings(v)) {
              counts[s] = (counts[s] || 0) + 1;
            }
          }
          base.choices = Object.keys(counts)
            .sort()
            .map((opt) => ({
              option: opt,
              count: counts[opt],
              percentage: responseCount > 0 ? Math.round((counts[opt] / responseCount) * 1000) / 10 : 0,
            }));
        } else {
          base.sample_responses = values.slice(0, sampleLimit).map((v) => valueToDisplayStrings(v).join(', '));
        }

        return base;
      });

      return {
        form: {
          id: form.id,
          title: form.title,
          slug: form.slug,
          published: Number(form.published) === 1,
          accepting_responses: Number(form.accepting_responses) === 1,
        },
        since_days: sinceDays,
        overview: {
          views,
          visits,
          starts,
          completed_submissions: effectiveCompleted,
          partial_submissions: effectivePartials,
          total_submissions_in_window: totalRows,
          recent_7d: recent7d,
          recent_30d: recent30d,
          start_rate_pct: startRatePct,
          completion_rate_pct: completionRatePct,
          avg_completion_ms: avgMs,
        },
        segments: {
          by_device: byDevice,
          by_country: byCountry,
          by_utm_source: byUtm,
          by_referrer: byReferrer,
        },
        questions: questionSummaries,
      };
    },
  },
  {
    name: 'form_submission_to_crm',
    domain: 'forms',
    description:
      'Promote or link a form submission to a CRM contact (creating or updating by email), apply form/custom tags, and log a structured Q&A note on the contact timeline.',
    inputSchema: {
      type: 'object',
      properties: {
        submission_id: { type: 'string', description: 'Submission ID to promote to CRM' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional CRM tags to apply in addition to form:<slug>',
        },
        status: { type: 'string', description: "CRM contact status if created (default 'lead')" },
        notes: { type: 'string', description: 'Optional additional agent note' },
      },
      required: ['submission_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const subId = String(args.submission_id || '').trim();
      if (!subId) throw new Error('Missing required field: submission_id');

      const status = args.status && String(args.status).trim() ? String(args.status).trim() : 'lead';
      const extraNotes = args.notes ? String(args.notes).trim() : '';
      const reqTags = Array.isArray(args.tags)
        ? args.tags.map((t: any) => String(t || '').trim()).filter(Boolean)
        : [];

      const rows = await query<any>(
        `SELECT s.id, s.form_id, s.answers, f.title AS form_title, f.slug AS form_slug
         FROM submissions s
         JOIN forms f ON f.id = s.form_id
         WHERE s.id = ? AND f.profile_id = ?
         LIMIT 1`,
        [subId, ctx.profileId]
      );
      if (rows.length === 0) throw new Error(`Submission not found: ${subId}`);

      const subRow = rows[0];
      const formId = subRow.form_id;
      const formTitle = subRow.form_title;
      const formSlug = subRow.form_slug;
      const questions = await loadQuestions(formId);
      const qaPairs = labelAnswers(parseJsonOpt(subRow.answers), questions);

      let email: string | null = null;
      let name: string | null = null;
      let phone: string | null = null;
      let company: string | null = null;
      let jobTitle: string | null = null;
      let website: string | null = null;
      const summaryLines: string[] = [];

      for (const item of qaPairs) {
        const display = valueToDisplayStrings(item.answer).join(', ');
        if (!display) continue;
        summaryLines.push(`- ${item.title}: ${display}`);
        const lt = String(item.title || '').toLowerCase();
        const ltype = String(item.type || '').toLowerCase();

        if (!email && (ltype === 'email' || lt.includes('email') || (display.includes('@') && display.includes('.')))) {
          email = display.toLowerCase();
        } else if (!name && (lt.includes('full name') || lt === 'name' || lt.includes('your name'))) {
          name = display;
        } else if (!phone && (ltype === 'phone' || lt.includes('phone') || lt.includes('whatsapp'))) {
          phone = display;
        } else if (
          !company &&
          (lt.includes('company') || lt.includes('organization') || lt.includes('startup') || lt.includes('university') || lt.includes('school'))
        ) {
          company = display;
        } else if (!jobTitle && (lt.includes('role') || lt.includes('title') || lt.includes('position'))) {
          jobTitle = display;
        } else if (
          !website &&
          (ltype === 'url' || lt.includes('website') || lt.includes('github') || lt.includes('linkedin') || lt.includes('url'))
        ) {
          website = display;
        }
      }

      if (!name) {
        name = email ? email.split('@')[0] : `Form Respondent (${formSlug})`;
      }
      const parts = name.split(/\s+/);
      const firstName = parts[0] || name;
      const lastName = parts.length > 1 ? parts.slice(1).join(' ') : null;

      const allTags: string[] = [`form:${formSlug}`];
      for (const t of reqTags) {
        if (!allTags.some((x) => x.toLowerCase() === t.toLowerCase())) {
          allTags.push(t);
        }
      }

      const lines = [`Form submission (${formTitle} / #${subId}):`, ...summaryLines];
      if (extraNotes) lines.push(`Agent note: ${extraNotes}`);
      const cappedNote = lines.join('\n').slice(0, 1000);

      let existing: { id: string; tags?: string } | null = null;
      if (email) {
        const cRows = await query<{ id: string; tags?: string }>(
          'SELECT id, tags FROM crm_contacts WHERE profile_id = ? AND archived = 0 AND LOWER(email) = LOWER(?) LIMIT 1',
          [ctx.profileId, email]
        );
        if (cRows.length > 0) existing = cRows[0];
      }

      let contactId: string;
      let crmStatus: 'created' | 'updated_existing';
      if (existing) {
        contactId = existing.id;
        crmStatus = 'updated_existing';
        let mergedTags: string[] = [];
        try {
          if (existing.tags) mergedTags = JSON.parse(existing.tags);
        } catch {
          mergedTags = [];
        }
        if (!Array.isArray(mergedTags)) mergedTags = [];
        for (const t of allTags) {
          if (!mergedTags.some((x) => String(x).toLowerCase() === t.toLowerCase())) {
            mergedTags.push(t);
          }
        }
        await execute(
          "UPDATE crm_contacts SET tags = ?, last_activity_at = strftime('%s','now'), updated_at = strftime('%s','now') WHERE id = ? AND profile_id = ?",
          [JSON.stringify(mergedTags), contactId, ctx.profileId]
        );
      } else {
        contactId = generateId('ct');
        crmStatus = 'created';
        await execute(
          `INSERT INTO crm_contacts
           (id, profile_id, first_name, last_name, email, phone, company, job_title, website, notes, tags,
            status, outreach_status, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, strftime('%s','now'), strftime('%s','now'))`,
          [
            contactId,
            ctx.profileId,
            firstName,
            lastName,
            email,
            phone,
            company,
            jobTitle,
            website,
            cappedNote,
            JSON.stringify(allTags),
            status,
            `form:${formSlug}`,
          ]
        );
      }

      const actId = generateId('act');
      const now = nowTs();
      const meta = JSON.stringify({
        author: 'agent',
        form_id: formId,
        form_slug: formSlug,
        submission_id: subId,
      });

      await execute(
        `INSERT OR IGNORE INTO crm_activities
         (id, profile_id, contact_id, type, direction, sender, subject, body, metadata,
          approval_status, occurred_at, created_at, idempotency_key)
         VALUES (?, ?, ?, 'note', 'inbound', 'agent', ?, ?, ?, 'auto_sent', ?, ?, ?)`,
        [
          actId,
          ctx.profileId,
          contactId,
          `Submitted form: ${formTitle}`,
          cappedNote,
          meta,
          now,
          now,
          `form_sub_${subId}`,
        ]
      );

      return {
        contact_id: contactId,
        submission_id: subId,
        form_id: formId,
        form_slug: formSlug,
        name,
        email,
        tags: allTags,
        crm_status: crmStatus,
        activity_logged: true,
      };
    },
  },
];
