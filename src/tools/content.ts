// src/tools/content.ts
// Content / CMS MCP Tools: Multi-hub CMS publishing, collections, ordering, and soft-archive lifecycle.
// Never performs physical DELETE FROM — content_delete and collection_delete always soft-archive (`archived = 1`).

import { execute, generateId, query } from '../db.js';
import { isMissingColumnError } from './approval-audit.js';
import type { ToolDefinition, ToolContext } from './types.js';

interface CanonicalCmsHub {
  id: string;
  slug: string;
  title: string;
  description: string;
  category_id: string;
}

const CANONICAL_CMS_HUBS: CanonicalCmsHub[] = [
  { id: 'cc55cc55-0001-4000-8000-000000000032', slug: 'docs', title: 'Docs', description: 'Documentation and Support', category_id: 'cat_32' },
  { id: 'cc55cc55-0001-4000-8000-000000000035', slug: 'blog', title: 'Blog', description: 'Read the latest blog', category_id: 'cat_35' },
  { id: 'cc55cc55-0001-4000-8000-000000000036', slug: 'guides', title: 'Guides', description: 'Share guides to your subscribers', category_id: 'cat_36' },
  { id: 'cc55cc55-0001-4000-8000-000000000037', slug: 'notes', title: 'Notes', description: 'Share Notes with audience', category_id: 'cat_37' },
  { id: 'cc55cc55-0001-4000-8000-000000000020', slug: 'n', title: 'Newsletter', description: 'Newsletter subscriptions', category_id: 'cat_20' },
  { id: 'cc55cc55-0001-4000-8000-000000000038', slug: 'skills', title: 'Skills', description: 'Highlight your Skills', category_id: 'cat_38' },
  { id: 'cc55cc55-0001-4000-8000-000000000039', slug: 'prompt', title: 'Prompt', description: 'Share AI Prompts', category_id: 'cat_39' },
  { id: 'cc55cc55-0001-4000-8000-000000000040', slug: 'compare', title: 'Compare', description: 'Compare options', category_id: 'cat_40' },
  { id: 'cc55cc55-0001-4000-8000-000000000041', slug: 'alternative', title: 'Alternative', description: 'List alternatives', category_id: 'cat_41' },
  { id: 'cc55cc55-0001-4000-8000-000000000002', slug: 'tools', title: 'Tools', description: 'Tools and Resources', category_id: 'cat_2' },
  { id: 'cc55cc55-0001-4000-8000-000000000051', slug: 'ai-tools', title: 'AI Tools', description: 'AI tools and software', category_id: 'cat_51' },
  { id: 'cc55cc55-0001-4000-8000-000000000046', slug: 'videos', title: 'Videos', description: 'Video content and library', category_id: 'cat_46' },
  { id: 'cc55cc55-0001-4000-8000-000000000048', slug: 'podcast', title: 'Podcast', description: 'Podcast episodes and shows', category_id: 'cat_48' },
  { id: 'cc55cc55-0001-4000-8000-000000000045', slug: 'posts', title: 'Posts', description: 'Short posts and updates', category_id: 'cat_45' },
  { id: 'cc55cc55-0001-4000-8000-000000000052', slug: 'changelog', title: 'Changelog', description: 'Product updates and release notes', category_id: 'cat_52' },
  { id: 'cc55cc55-0001-4000-8000-000000000053', slug: 'use-cases', title: 'Use Cases', description: 'Real-world use cases and workflows', category_id: 'cat_53' },
  { id: 'cc55cc55-0001-4000-8000-000000000054', slug: 'solutions', title: 'Solutions', description: 'Industry and role-based solutions', category_id: 'cat_54' },
];

const TYPE_ALIASES: Record<string, string> = {
  '': 'blog',
  blog: 'blog',
  post: 'blog',
  article: 'blog',
  articles: 'blog',
  'blog-post': 'blog',
  blog_post: 'blog',
  doc: 'docs',
  docs: 'docs',
  documentation: 'docs',
  help: 'docs',
  'help-center': 'docs',
  help_center: 'docs',
  kb: 'docs',
  'knowledge-base': 'docs',
  guide: 'guides',
  guides: 'guides',
  tutorial: 'guides',
  tutorials: 'guides',
  howto: 'guides',
  'how-to': 'guides',
  walkthrough: 'guides',
  playbook: 'guides',
  note: 'notes',
  notes: 'notes',
  til: 'notes',
  memo: 'notes',
  changelog: 'changelog',
  changelogs: 'changelog',
  'release-notes': 'changelog',
  'use-case': 'use-cases',
  'use-cases': 'use-cases',
  use_cases: 'use-cases',
  usecases: 'use-cases',
  solution: 'solutions',
  solutions: 'solutions',
  n: 'n',
  newsletter: 'n',
  newsletters: 'n',
  digest: 'n',
  issue: 'n',
  skill: 'skills',
  skills: 'skills',
  prompt: 'prompt',
  prompts: 'prompt',
  compare: 'compare',
  comparison: 'compare',
  comparisons: 'compare',
  vs: 'compare',
  alternative: 'alternative',
  alternatives: 'alternative',
  tool: 'tools',
  tools: 'tools',
  resource: 'tools',
  resources: 'tools',
  'ai-tool': 'ai-tools',
  'ai-tools': 'ai-tools',
  video: 'videos',
  videos: 'videos',
  podcast: 'podcast',
  podcasts: 'podcast',
  episode: 'podcast',
  episodes: 'podcast',
  'short-post': 'posts',
  'short-posts': 'posts',
  posts: 'posts',
  micro: 'posts',
};

const AGENT_USER_ID = 'a1b2c3d4-0001-4000-8000-000000000001';

function slugifyClean(input: string): string {
  const s = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.length > 80 ? s.slice(0, 80).replace(/-+$/, '') : s;
}

function optionalStr(args: Record<string, any>, keys: string[]): string | undefined {
  for (const k of keys) {
    if (typeof args[k] === 'string' && args[k].trim()) {
      return args[k].trim();
    }
  }
  return undefined;
}

function parseBoolFlag(v: unknown): number | undefined {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v !== 0 ? 1 : 0;
  if (typeof v === 'string') {
    const l = v.trim().toLowerCase();
    if (['true', '1', 'yes', 'publish', 'published', 'live'].includes(l)) return 1;
    if (['false', '0', 'no', 'draft', 'unpublished'].includes(l)) return 0;
  }
  return undefined;
}

function parseOrderInt(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && v.trim() && /^-?\d+$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

function computeWordsAndTime(html: string): [number, number] {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return [0, 0];
  const words = text.split(' ').length;
  return [words, Math.max(1, Math.ceil(words / 200))];
}

function ensureHtmlBody(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (/<(p|h1|h2|h3|h4|div|ul|ol|pre|blockquote|table|img|video|iframe|hr)\b/i.test(t)) return t;
  return t
    .split(/\n\n+/)
    .map((b) => `<p>${b.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

function normalizeAdditionalDetails(raw: unknown): string {
  const out: Array<{ key: string; value: string }> = [];
  if (typeof raw === 'string') {
    try {
      return normalizeAdditionalDetails(JSON.parse(raw));
    } catch {
      return '[]';
    }
  }
  if (Array.isArray(raw)) {
    for (const el of raw) {
      if (el && typeof el === 'object') {
        const key = String((el as any).key ?? (el as any).label ?? (el as any).name ?? '').trim();
        const value = String((el as any).value ?? '').trim();
        if (key || value) out.push({ key, value });
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (k.trim()) out.push({ key: k.trim(), value: String(v ?? '').trim() });
    }
  }
  return JSON.stringify(out);
}

function normalizeFaqs(raw: unknown): string {
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t) return '{}';
    try {
      JSON.parse(t);
      return t;
    } catch {
      return '{}';
    }
  }
  if (raw && (Array.isArray(raw) || typeof raw === 'object')) {
    return JSON.stringify(raw);
  }
  return '{}';
}

function buildPublicUrlHint(cmsSlug: string, slug: string, colSlug?: string | null): string {
  if (cmsSlug === 'docs' || cmsSlug === 'guides') {
    return `/${cmsSlug}/${colSlug && colSlug.trim() ? colSlug.trim() : 'general'}/${slug}`;
  }
  return `/${cmsSlug}/${slug}`;
}

async function resolveCmsHub(profileId: string, requestedType?: string): Promise<CanonicalCmsHub> {
  const raw = (requestedType || 'blog').trim();
  const normalized = TYPE_ALIASES[raw.toLowerCase()] || raw.toLowerCase();

  for (const needle of [normalized, raw]) {
    if (!needle) continue;
    const rows = await query<any>(
      `SELECT id, slug, title, COALESCE(category_id, '') AS category_id
       FROM cms
       WHERE (profile_id = ? OR profile_id IS NULL)
         AND (LOWER(id) = LOWER(?) OR LOWER(slug) = LOWER(?) OR LOWER(title) = LOWER(?) OR LOWER(category_id) = LOWER(?))
       ORDER BY CASE WHEN profile_id = ? THEN 0 ELSE 1 END
       LIMIT 1`,
      [profileId, needle, needle, needle, needle, profileId]
    );
    if (rows.length > 0) {
      const r = rows[0];
      const canonical = CANONICAL_CMS_HUBS.find((c) => c.slug === r.slug || c.id === r.id);
      return {
        id: r.id,
        slug: r.slug,
        title: r.title,
        description: canonical?.description || '',
        category_id: r.category_id || canonical?.category_id || 'cat_35',
      };
    }
  }

  const canonical = CANONICAL_CMS_HUBS.find(
    (c) =>
      c.slug.toLowerCase() === normalized ||
      c.id.toLowerCase() === normalized ||
      c.title.toLowerCase() === normalized ||
      c.category_id.toLowerCase() === normalized
  );
  if (canonical) return canonical;
  throw new Error(`Unknown content_type '${raw}'`);
}

async function ensureUniqueContentSlug(
  profileId: string,
  categoryId: string,
  baseSlug: string,
  excludeId?: string
): Promise<string> {
  const clean = slugifyClean(baseSlug) || `item-${generateId('x').slice(-6)}`;
  let candidate = clean;
  for (let i = 1; i <= 25; i++) {
    const rows = await query<{ id: string }>(
      `SELECT id FROM content WHERE profile_id = ? AND category_id = ? AND slug = ? AND (? IS NULL OR id != ?) LIMIT 1`,
      [profileId, categoryId, candidate, excludeId ?? null, excludeId ?? null]
    );
    if (rows.length === 0) return candidate;
    candidate = `${clean}-${i + 1}`;
  }
  return `${clean}-${generateId('x').slice(-6)}`;
}

async function ensureUniqueCollectionSlug(
  profileId: string,
  baseSlug: string,
  cmsSlug: string,
  excludeId?: string
): Promise<string> {
  const clean = slugifyClean(baseSlug) || `col-${generateId('c').slice(-5)}`;
  let candidate = clean;
  for (let i = 1; i <= 25; i++) {
    const rows = await query<{ id: string }>(
      `SELECT id FROM collections WHERE (profile_id = ? OR profile_id IS NULL) AND slug = ? AND (? IS NULL OR id != ?) LIMIT 1`,
      [profileId, candidate, excludeId ?? null, excludeId ?? null]
    );
    if (rows.length === 0) return candidate;
    candidate = i === 1 && cmsSlug && !clean.endsWith(cmsSlug) ? `${clean}-${cmsSlug}` : `${clean}-${i + 1}`;
  }
  return `${clean}-${generateId('c').slice(-5)}`;
}

async function findExistingCollection(
  profileId: string,
  needle: string,
  categoryId?: string,
  cmsSlug?: string
): Promise<{ id: string; title: string; slug: string }> {
  const trimmed = needle.trim();
  if (!trimmed) throw new Error('Collection ID, slug, or title cannot be empty');
  const rows = await query<any>(
    `SELECT id, title, slug
     FROM collections
     WHERE (profile_id = ? OR profile_id IS NULL)
       AND (id = ? OR LOWER(slug) = LOWER(?) OR LOWER(title) = LOWER(?))
       AND (? IS NULL OR category_id = ? OR LOWER(COALESCE(category_slug, '')) = LOWER(COALESCE(?, '')))
     ORDER BY CASE WHEN id = ? THEN 0 WHEN LOWER(slug) = LOWER(?) THEN 1 ELSE 2 END,
              CASE WHEN profile_id = ? THEN 0 ELSE 1 END
     LIMIT 1`,
    [
      profileId,
      trimmed,
      trimmed,
      trimmed,
      categoryId ?? null,
      categoryId ?? null,
      cmsSlug ?? null,
      trimmed,
      trimmed,
      profileId,
    ]
  );
  if (rows.length === 0) throw new Error(`Collection '${trimmed}' not found for this profile`);
  return { id: rows[0].id, title: rows[0].title, slug: rows[0].slug };
}

async function resolveOrCreateCollection(
  profileId: string,
  categoryId: string,
  cmsSlug: string,
  colArg: string,
  parentId?: string,
  colOrder?: number
): Promise<{ id: string; title: string; slug: string }> {
  const trimmed = colArg.trim();
  const rows = await query<any>(
    `SELECT id, title, slug, parent_id
     FROM collections
     WHERE (profile_id = ? OR profile_id IS NULL)
       AND COALESCE(archived, 0) = 0
       AND COALESCE(is_active, 1) = 1
       AND (id = ? OR LOWER(slug) = LOWER(?) OR LOWER(title) = LOWER(?))
       AND (category_id = ? OR LOWER(COALESCE(category_slug, '')) = LOWER(?) OR (category_id IS NULL AND category_slug IS NULL))
     ORDER BY CASE WHEN category_id = ? THEN 0 ELSE 1 END,
              CASE WHEN profile_id = ? THEN 0 ELSE 1 END
     LIMIT 1`,
    [profileId, trimmed, trimmed, trimmed, categoryId, cmsSlug, categoryId, profileId]
  );

  if (rows.length > 0) {
    const row = rows[0];
    if (parentId && !row.parent_id && parentId !== row.id) {
      await execute(`UPDATE collections SET parent_id = ? WHERE id = ?`, [parentId, row.id]);
    }
    if (colOrder !== undefined) {
      await execute(`UPDATE collections SET order_index = ?, sort_order = ? WHERE id = ?`, [colOrder, colOrder, row.id]);
    }
    return { id: row.id, title: row.title, slug: row.slug };
  }

  if (trimmed.startsWith('col_') && !trimmed.includes(' ')) {
    throw new Error(`Collection with ID '${trimmed}' not found for hub '${cmsSlug}'`);
  }

  const colId = generateId('col');
  const uniqueSlug = await ensureUniqueCollectionSlug(profileId, trimmed, cmsSlug);
  const ord = colOrder ?? 0;
  await execute(
    `INSERT INTO collections (id, profile_id, parent_id, title, slug, category_id, category_slug, is_active, archived, sort_order, order_index, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
    [colId, profileId, parentId ?? null, trimmed, uniqueSlug, categoryId, cmsSlug, ord, ord]
  );
  return { id: colId, title: trimmed, slug: uniqueSlug };
}

async function findContentRow(
  profileId: string,
  target: string,
  contentTypeHint?: string,
  includeArchived = false
): Promise<{ id: string; category_id: string; hub_slug: string }> {
  const hintHub = contentTypeHint ? await resolveCmsHub(profileId, contentTypeHint) : undefined;
  const rows = await query<any>(
    `SELECT a.id, COALESCE(a.category_id, '') AS category_id, COALESCE(h.slug, '') AS hub_slug
     FROM content a
     LEFT JOIN cms h ON h.id = a.cms_id
     WHERE a.profile_id = ?
       AND (? = 1 OR COALESCE(a.archived, 0) = 0)
       AND (a.id = ? OR LOWER(a.slug) = LOWER(?))
       AND (? IS NULL OR a.cms_id = ? OR a.category_id = ?)
     ORDER BY CASE WHEN a.id = ? THEN 0 ELSE 1 END, a.updated_at DESC
     LIMIT 1`,
    [
      profileId,
      includeArchived ? 1 : 0,
      target,
      target,
      hintHub?.id ?? null,
      hintHub?.id ?? null,
      hintHub?.category_id ?? null,
      target,
    ]
  );
  if (rows.length === 0) throw new Error(`Content entry '${target}' not found for this profile`);
  return { id: rows[0].id, category_id: rows[0].category_id, hub_slug: rows[0].hub_slug };
}

export const contentTools: ToolDefinition[] = [
  {
    name: 'blog_post_create',
    domain: 'content',
    description:
      'Create or publish a rich HTML blog post, newsletter, docs article, guide, or custom CMS entry. NEVER pass Markdown or <h1> in body_html.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Title of the blog post, newsletter, doc, or guide' },
        subtitle: { type: 'string', description: 'Optional subtitle or tagline.' },
        body_html: {
          type: 'string',
          description:
            'Clean semantic HTML body supporting all blocks (<h2>, <h3>, <p>, lists, taskList, tables, pre data-filename, info-card, steps, accordion-group, kbd, images, video embeds). NEVER Markdown or <h1>.',
        },
        content_type: {
          type: 'string',
          description: "Target hub slug: 'blog' (default), 'n' (newsletter), 'docs', 'guides', or custom CMS slug.",
        },
        cms_id: { type: 'string', description: 'Optional target CMS UUID.' },
        collection: { type: 'string', description: 'Collection name, slug, or ID for Docs/Guides.' },
        collection_parent: { type: 'string', description: 'Optional parent collection name, slug, or ID when auto-creating a child collection.' },
        collection_order: { type: 'integer', description: 'Optional order_index/sort_order for the resolved or newly created collection.' },
        parent_collection_order: { type: 'integer', description: 'Optional order_index/sort_order for the parent collection.' },
        slug: { type: 'string', description: 'Optional custom URL slug.' },
        excerpt: { type: 'string', description: '1-2 sentence teaser summary.' },
        ai_summary: { type: 'string', description: 'Concise TL;DR summary.' },
        hero_image_url: { type: 'string', description: 'Optional cover/hero image URL.' },
        media_id: { type: 'string', description: 'Optional Media Library item ID.' },
        cta_button_text: { type: 'string', description: 'Optional CTA button label.' },
        cta_button_url: { type: 'string', description: 'Optional CTA button URL.' },
        additional_details: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              value: { type: 'string' },
            },
          },
        },
        faqs: { type: 'array', items: { type: 'object' } },
        seo_title: { type: 'string', description: 'Optional SEO meta title.' },
        seo_description: { type: 'string', description: 'Optional SEO meta description.' },
        seo_keywords: { type: 'string', description: 'Optional SEO keywords.' },
        date: { type: 'string', description: 'Optional display/publication date.' },
        order_index: { type: 'integer', description: 'Optional sort order position.' },
        status: { type: 'string', enum: ['draft', 'publish', 'published'], default: 'draft' },
        published: { type: 'boolean', description: 'Publish immediately (true) or draft (false).' },
        hidden: { type: 'boolean', default: false },
        hide_author: { type: 'boolean', default: false },
      },
      required: ['title', 'body_html'],
    },
    handler: async (args, ctx: ToolContext) => {
      const title = optionalStr(args, ['title']);
      const rawBody = optionalStr(args, ['body_html', 'html', 'content', 'body_or_brief', 'body']);
      if (!title) throw new Error('Missing required field: title');
      if (!rawBody) throw new Error('Missing required field: body_html');

      const hub = await resolveCmsHub(ctx.profileId, optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type', 'hub']));
      const bodyHtml = ensureHtmlBody(rawBody);
      const [wordCount, readingTimeMins] = computeWordsAndTime(bodyHtml);
      const cleanSlug = await ensureUniqueContentSlug(ctx.profileId, hub.category_id, optionalStr(args, ['slug']) || title);

      const parentArg = optionalStr(args, ['collection_parent', 'parent_collection', 'parent_id']);
      const parentOrd = parseOrderInt(args.parent_collection_order ?? args.collection_parent_order);
      const resolvedParent = parentArg
        ? await resolveOrCreateCollection(ctx.profileId, hub.category_id, hub.slug, parentArg, undefined, parentOrd)
        : undefined;

      const colArg = optionalStr(args, ['collection', 'collection_id']);
      const colOrd = parseOrderInt(args.collection_order ?? args.collection_order_index);
      const resolvedCol = colArg
        ? await resolveOrCreateCollection(ctx.profileId, hub.category_id, hub.slug, colArg, resolvedParent?.id, colOrd)
        : undefined;

      const postId = generateId('post');
      const published = parseBoolFlag(args.published) ?? parseBoolFlag(args.status) ?? 0;
      const hidden = parseBoolFlag(args.hidden) ?? 0;
      const hideAuthor = parseBoolFlag(args.hide_author) ?? 0;
      const orderIndex = parseOrderInt(args.order_index ?? args.order) ?? 0;
      const subtitle = optionalStr(args, ['subtitle']) ?? null;
      const excerpt = optionalStr(args, ['excerpt', 'description']) ?? null;
      const aiSummary = optionalStr(args, ['ai_summary']) ?? null;
      const date = optionalStr(args, ['date']) ?? null;

      await execute(
        `INSERT INTO content
           (id, cms_id, category_id, collection_id, profile_id, user_id, updated_by, media_id,
            slug, title, subtitle, excerpt, content, hero_image_url, cta_button_text, cta_button_url,
            additional_details, sections, hide_default_sections, published, hidden, archived,
            hide_author, faqs, ai_summary, seo_title, seo_description, seo_keywords, date,
            word_count, reading_time_mins, order_index, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?, ?, ?,
                 ?, '[]', 0, ?, ?, 0,
                 ?, ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
        [
          postId,
          hub.id,
          hub.category_id,
          resolvedCol?.id ?? null,
          ctx.profileId,
          AGENT_USER_ID,
          AGENT_USER_ID,
          optionalStr(args, ['media_id']) ?? null,
          cleanSlug,
          title,
          subtitle,
          excerpt,
          bodyHtml,
          optionalStr(args, ['hero_image_url']) ?? null,
          optionalStr(args, ['cta_button_text']) ?? null,
          optionalStr(args, ['cta_button_url']) ?? null,
          normalizeAdditionalDetails(args.additional_details),
          published,
          hidden,
          hideAuthor,
          normalizeFaqs(args.faqs ?? args.faq),
          aiSummary,
          optionalStr(args, ['seo_title']) ?? null,
          optionalStr(args, ['seo_description', 'description']) ?? null,
          optionalStr(args, ['seo_keywords']) ?? null,
          date,
          wordCount,
          readingTimeMins,
          orderIndex,
        ]
      );

      return {
        id: postId,
        post_id: postId,
        cms_id: hub.id,
        cms_slug: hub.slug,
        category_id: hub.category_id,
        collection_id: resolvedCol?.id ?? null,
        collection_title: resolvedCol?.title ?? null,
        collection_slug: resolvedCol?.slug ?? null,
        title,
        subtitle,
        slug: cleanSlug,
        status: published === 1 ? 'published' : 'draft',
        order_index: orderIndex,
        date,
        word_count: wordCount,
        reading_time_mins: readingTimeMins,
        public_url_hint: buildPublicUrlHint(hub.slug, cleanSlug, resolvedCol?.slug),
      };
    },
  },
  {
    name: 'content_list',
    domain: 'content',
    description:
      'List existing blog posts, newsletters, docs, guides, custom hub entries (with title, slug, description, order_index, and pagination) plus collections for the profile.',
    inputSchema: {
      type: 'object',
      properties: {
        content_type: { type: 'string', description: "Optional hub slug filter (e.g. 'blog', 'n', 'docs', 'guides')." },
        cms_id: { type: 'string', description: 'Optional target CMS UUID filter.' },
        collection: { type: 'string', description: 'Optional collection ID, slug, or title filter.' },
        search: { type: 'string', description: 'Optional substring filter matching title, slug, excerpt, or seo_description.' },
        published_only: { type: 'boolean', description: 'If true, return only published entries.', default: false },
        include_archived: { type: 'boolean', default: false },
        limit: { type: 'integer', description: 'Maximum rows to return (default 50, max 500).' },
        offset: { type: 'integer', description: 'Pagination offset (default 0).' },
      },
    },
    handler: async (args, ctx: ToolContext) => {
      const filterType = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type', 'hub']);
      const hub = filterType ? await resolveCmsHub(ctx.profileId, filterType) : undefined;
      const colArg = optionalStr(args, ['collection', 'collection_id', 'collection_slug']);
      const resolvedCol = colArg ? await findExistingCollection(ctx.profileId, colArg, hub?.category_id, hub?.slug) : undefined;
      const search = optionalStr(args, ['search', 'query', 'q']);
      const searchLike = search ? `%${search.toLowerCase()}%` : null;
      const pubFlag = parseBoolFlag(args.published_only) === 1 ? 1 : 0;
      const archFlag = parseBoolFlag(args.include_archived) === 1 ? 1 : 0;
      const limit = Math.min(Math.max(Number(args.limit || 50), 1), 500);
      const offset = Math.max(Number(args.offset || 0), 0);

      const countRows = await query<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM content a
         WHERE a.profile_id = ?
           AND (? = 1 OR COALESCE(a.archived, 0) = 0)
           AND (? IS NULL OR a.cms_id = ? OR a.category_id = ?)
           AND (? = 0 OR a.published = 1)
           AND (? IS NULL OR a.collection_id = ?)
           AND (? IS NULL OR LOWER(a.title) LIKE ? OR LOWER(a.slug) LIKE ? OR LOWER(COALESCE(a.excerpt, '')) LIKE ? OR LOWER(COALESCE(a.seo_description, '')) LIKE ?)`,
        [
          ctx.profileId,
          archFlag,
          hub?.id ?? null,
          hub?.id ?? null,
          hub?.category_id ?? null,
          pubFlag,
          resolvedCol?.id ?? null,
          resolvedCol?.id ?? null,
          searchLike,
          searchLike,
          searchLike,
          searchLike,
          searchLike,
        ]
      );
      const total = Number(countRows[0]?.cnt || 0);

      const rows = await query<any>(
        `SELECT a.id, a.title, a.slug, a.subtitle, a.excerpt, a.seo_title, a.seo_description,
                a.ai_summary, a.published, a.hidden, COALESCE(a.archived, 0) AS archived,
                a.word_count, a.reading_time_mins, a.cms_id, a.category_id, a.collection_id,
                a.date, a.created_at, a.updated_at, h.slug AS cms_slug,
                c.title AS collection_title, c.slug AS collection_slug,
                COALESCE(a.order_index, 0) AS order_index
         FROM content a
         LEFT JOIN cms h ON h.id = a.cms_id
         LEFT JOIN collections c ON c.id = a.collection_id
         WHERE a.profile_id = ?
           AND (? = 1 OR COALESCE(a.archived, 0) = 0)
           AND (? IS NULL OR a.cms_id = ? OR a.category_id = ?)
           AND (? = 0 OR a.published = 1)
           AND (? IS NULL OR a.collection_id = ?)
           AND (? IS NULL OR LOWER(a.title) LIKE ? OR LOWER(a.slug) LIKE ? OR LOWER(COALESCE(a.excerpt, '')) LIKE ? OR LOWER(COALESCE(a.seo_description, '')) LIKE ?)
         ORDER BY COALESCE(a.order_index, 0) ASC, a.created_at ASC, a.title ASC
         LIMIT ? OFFSET ?`,
        [
          ctx.profileId,
          archFlag,
          hub?.id ?? null,
          hub?.id ?? null,
          hub?.category_id ?? null,
          pubFlag,
          resolvedCol?.id ?? null,
          resolvedCol?.id ?? null,
          searchLike,
          searchLike,
          searchLike,
          searchLike,
          searchLike,
          limit,
          offset,
        ]
      );

      const items = rows.map((r) => {
        const effSlug = r.cms_slug || 'blog';
        const description = (typeof r.seo_description === 'string' && r.seo_description.trim()) || r.excerpt || null;
        return {
          id: r.id,
          title: r.title,
          slug: r.slug,
          subtitle: r.subtitle ?? null,
          description,
          excerpt: r.excerpt ?? null,
          seo_title: r.seo_title ?? null,
          seo_description: r.seo_description ?? null,
          ai_summary: r.ai_summary ?? null,
          cms_slug: r.cms_slug ?? null,
          cms_id: r.cms_id ?? null,
          category_id: r.category_id ?? null,
          collection_id: r.collection_id ?? null,
          collection_title: r.collection_title ?? null,
          collection_slug: r.collection_slug ?? null,
          status: r.published === 1 ? 'published' : 'draft',
          archived: Boolean(r.archived),
          order_index: Number(r.order_index || 0),
          hidden: Boolean(r.hidden),
          word_count: r.word_count ?? null,
          reading_time_mins: r.reading_time_mins ?? null,
          date: r.date ?? null,
          created_at: r.created_at,
          updated_at: r.updated_at,
          public_url_hint: buildPublicUrlHint(effSlug, r.slug, r.collection_slug),
        };
      });

      const collections = await query<any>(
        `SELECT id, title, slug, category_id, category_slug, parent_id, COALESCE(order_index, sort_order, 0) AS order_index, sort_order
         FROM collections
         WHERE (profile_id = ? OR profile_id IS NULL)
           AND COALESCE(archived, 0) = 0
           AND COALESCE(is_active, 1) = 1
           AND (? IS NULL OR category_id = ? OR LOWER(COALESCE(category_slug, '')) = LOWER(?))
         ORDER BY COALESCE(order_index, sort_order, 0) ASC, title ASC
         LIMIT 500`,
        [ctx.profileId, hub?.category_id ?? null, hub?.category_id ?? null, hub?.slug ?? null]
      );

      const hasMore = offset + items.length < total;
      return {
        total,
        count: items.length,
        limit,
        offset,
        has_more: hasMore,
        next_offset: hasMore ? offset + items.length : null,
        filtered_content_type: hub?.slug ?? null,
        items,
        collections: collections.map((c) => ({
          id: c.id,
          title: c.title,
          slug: c.slug,
          category_id: c.category_id ?? null,
          category_slug: c.category_slug ?? null,
          parent_id: c.parent_id ?? null,
          order_index: Number(c.order_index || 0),
          sort_order: Number(c.sort_order ?? c.order_index ?? 0),
        })),
      };
    },
  },
  {
    name: 'content_get',
    domain: 'content',
    description:
      'Fetch full HTML content and metadata for an existing blog post, newsletter, doc, guide, or custom hub entry by ID or slug.',
    inputSchema: {
      type: 'object',
      properties: {
        content_id_or_slug: { type: 'string', description: "Content ID (e.g. 'post_...') or URL slug." },
        content_type: { type: 'string', description: 'Optional hub slug filter.' },
        cms_id: { type: 'string', description: 'Optional target CMS UUID filter.' },
        include_archived: { type: 'boolean', default: false },
      },
      required: ['content_id_or_slug'],
    },
    handler: async (args, ctx: ToolContext) => {
      const target = optionalStr(args, ['content_id_or_slug', 'id', 'slug', 'post_id']);
      if (!target) throw new Error('Missing required field: content_id_or_slug');
      const hint = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type']);
      const includeArchived = parseBoolFlag(args.include_archived) === 1;
      const found = await findContentRow(ctx.profileId, target, hint, includeArchived);

      const rows = await query<any>(
        `SELECT a.id, a.cms_id, a.category_id, a.collection_id, a.slug, a.title, a.subtitle,
                a.excerpt, a.content, a.hero_image_url, a.media_id, a.cta_button_text, a.cta_button_url,
                a.additional_details, a.faqs, a.ai_summary, a.seo_title, a.seo_description, a.seo_keywords,
                a.date, a.published, a.hidden, COALESCE(a.archived, 0) AS archived, a.hide_author,
                a.word_count, a.reading_time_mins, a.created_at, a.updated_at,
                h.slug AS cms_slug, c.title AS collection_title, c.slug AS collection_slug,
                COALESCE(a.order_index, 0) AS order_index
         FROM content a
         LEFT JOIN cms h ON h.id = a.cms_id
         LEFT JOIN collections c ON c.id = a.collection_id
         WHERE a.id = ? AND a.profile_id = ? LIMIT 1`,
        [found.id, ctx.profileId]
      );
      if (rows.length === 0) throw new Error(`Content entry '${target}' not found`);
      const r = rows[0];
      let additionalDetails: any = [];
      let faqs: any = {};
      try { additionalDetails = JSON.parse(r.additional_details || '[]'); } catch {}
      try { faqs = JSON.parse(r.faqs || '{}'); } catch {}
      const effSlug = r.cms_slug || 'blog';
      return {
        id: r.id,
        cms_id: r.cms_id ?? null,
        cms_slug: r.cms_slug ?? null,
        category_id: r.category_id ?? null,
        collection_id: r.collection_id ?? null,
        collection_title: r.collection_title ?? null,
        collection_slug: r.collection_slug ?? null,
        slug: r.slug,
        title: r.title,
        subtitle: r.subtitle ?? null,
        description: (typeof r.seo_description === 'string' && r.seo_description.trim()) || r.excerpt || null,
        excerpt: r.excerpt ?? null,
        content: r.content ?? null,
        hero_image_url: r.hero_image_url ?? null,
        media_id: r.media_id ?? null,
        cta_button_text: r.cta_button_text ?? null,
        cta_button_url: r.cta_button_url ?? null,
        additional_details: additionalDetails,
        faqs,
        ai_summary: r.ai_summary ?? null,
        seo_title: r.seo_title ?? null,
        seo_description: r.seo_description ?? null,
        seo_keywords: r.seo_keywords ?? null,
        date: r.date ?? null,
        status: r.published === 1 ? 'published' : 'draft',
        published: r.published === 1,
        archived: Boolean(r.archived),
        order_index: Number(r.order_index || 0),
        hidden: Boolean(r.hidden),
        hide_author: Boolean(r.hide_author),
        word_count: r.word_count ?? null,
        reading_time_mins: r.reading_time_mins ?? null,
        created_at: r.created_at,
        updated_at: r.updated_at,
        public_url_hint: buildPublicUrlHint(effSlug, r.slug, r.collection_slug),
      };
    },
  },
  {
    name: 'content_update',
    domain: 'content',
    description:
      'Update an existing blog post, newsletter, doc, guide, or custom hub entry (HTML body, title, subtitle, slug, collection, order_index, publish/archive status, CTA, SEO, FAQs, or additional_details).',
    inputSchema: {
      type: 'object',
      properties: {
        content_id_or_slug: { type: 'string', description: 'Target content ID or URL slug.' },
        content_type: { type: 'string' },
        cms_id: { type: 'string' },
        move_to_content_type: { type: 'string' },
        move_to_cms_id: { type: 'string' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        slug: { type: 'string' },
        body_html: { type: 'string' },
        collection: { type: 'string' },
        collection_parent: { type: 'string' },
        collection_order: { type: 'integer' },
        parent_collection_order: { type: 'integer' },
        excerpt: { type: 'string' },
        ai_summary: { type: 'string' },
        hero_image_url: { type: 'string' },
        media_id: { type: 'string' },
        cta_button_text: { type: 'string' },
        cta_button_url: { type: 'string' },
        additional_details: { type: 'array', items: { type: 'object' } },
        faqs: { type: 'array', items: { type: 'object' } },
        seo_title: { type: 'string' },
        seo_description: { type: 'string' },
        seo_keywords: { type: 'string' },
        date: { type: 'string' },
        order_index: { type: 'integer' },
        status: { type: 'string', enum: ['draft', 'publish', 'published'] },
        published: { type: 'boolean' },
        hidden: { type: 'boolean' },
        hide_author: { type: 'boolean' },
        archived: { type: 'boolean' },
      },
      required: ['content_id_or_slug'],
    },
    handler: async (args, ctx: ToolContext) => {
      const target = optionalStr(args, ['content_id_or_slug', 'id', 'slug', 'post_id']);
      if (!target) throw new Error('Missing required field: content_id_or_slug');
      const hint = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type']);
      const allowArchived = args.archived !== undefined || parseBoolFlag(args.include_archived) === 1;
      const existing = await findContentRow(ctx.profileId, target, hint, allowArchived);

      const moveType = optionalStr(args, ['move_to_content_type', 'target_content_type', 'move_to_cms_slug', 'move_to_cms_id']);
      const targetHub = moveType ? await resolveCmsHub(ctx.profileId, moveType) : undefined;
      const effCatId = targetHub?.category_id || existing.category_id || 'cat_35';
      const effHubSlug = targetHub?.slug || existing.hub_slug || 'blog';

      const newSlugRaw = optionalStr(args, ['slug']);
      const newSlug = newSlugRaw ? await ensureUniqueContentSlug(ctx.profileId, effCatId, newSlugRaw, existing.id) : null;
      const rawBody = optionalStr(args, ['body_html', 'html', 'content', 'body_or_brief', 'body']);
      const newBody = rawBody ? ensureHtmlBody(rawBody) : null;
      const [newWc, newRt] = newBody ? computeWordsAndTime(newBody) : [null, null];

      const parentArg = optionalStr(args, ['collection_parent', 'parent_collection', 'parent_id']);
      const parentOrd = parseOrderInt(args.parent_collection_order ?? args.collection_parent_order);
      const resolvedParent = parentArg
        ? await resolveOrCreateCollection(ctx.profileId, effCatId, effHubSlug, parentArg, undefined, parentOrd)
        : undefined;
      const colArg = optionalStr(args, ['collection', 'collection_id']);
      const colOrd = parseOrderInt(args.collection_order ?? args.collection_order_index);
      const newCol = colArg
        ? await resolveOrCreateCollection(ctx.profileId, effCatId, effHubSlug, colArg, resolvedParent?.id, colOrd)
        : undefined;

      const newOrd = parseOrderInt(args.order_index ?? args.order) ?? null;
      const newPub = parseBoolFlag(args.published) ?? parseBoolFlag(args.status) ?? null;
      const newHidden = parseBoolFlag(args.hidden) ?? null;
      const newHideAuthor = parseBoolFlag(args.hide_author) ?? null;
      const newArchived = parseBoolFlag(args.archived) ?? null;

      const contentUpdateSql = (withVersion: boolean) => `UPDATE content SET
           updated_by         = ?,
           cms_id             = COALESCE(?, cms_id),
           category_id        = COALESCE(?, category_id),
           collection_id      = COALESCE(?, collection_id),
           title              = COALESCE(?, title),
           subtitle           = COALESCE(?, subtitle),
           slug               = COALESCE(?, slug),
           content            = COALESCE(?, content),
           word_count         = COALESCE(?, word_count),
           reading_time_mins  = COALESCE(?, reading_time_mins),
           excerpt            = COALESCE(?, excerpt),
           ai_summary         = COALESCE(?, ai_summary),
           hero_image_url     = COALESCE(?, hero_image_url),
           media_id           = COALESCE(?, media_id),
           cta_button_text    = COALESCE(?, cta_button_text),
           cta_button_url     = COALESCE(?, cta_button_url),
           additional_details = COALESCE(?, additional_details),
           faqs               = COALESCE(?, faqs),
           seo_title          = COALESCE(?, seo_title),
           seo_description    = COALESCE(?, seo_description),
           seo_keywords       = COALESCE(?, seo_keywords),
           date               = COALESCE(?, date),
           published          = COALESCE(?, published),
           hidden             = COALESCE(?, hidden),
           hide_author        = COALESCE(?, hide_author),
           archived           = COALESCE(?, archived),
           archived_at        = CASE WHEN ? = 1 THEN strftime('%s','now') WHEN ? = 0 THEN NULL ELSE archived_at END,
           order_index        = COALESCE(?, order_index),${withVersion ? '\n           content_version    = COALESCE(content_version, 1) + 1,' : ''}
           updated_at         = strftime('%Y-%m-%dT%H:%M:%SZ','now')
         WHERE id = ? AND profile_id = ?`;
      const contentUpdateParams = [
        AGENT_USER_ID,
        targetHub?.id ?? null,
        targetHub?.category_id ?? null,
        newCol?.id ?? null,
        optionalStr(args, ['title']) ?? null,
        optionalStr(args, ['subtitle']) ?? null,
        newSlug,
        newBody,
        newWc,
        newRt,
        optionalStr(args, ['excerpt', 'description']) ?? null,
        optionalStr(args, ['ai_summary']) ?? null,
        optionalStr(args, ['hero_image_url']) ?? null,
        optionalStr(args, ['media_id']) ?? null,
        optionalStr(args, ['cta_button_text']) ?? null,
        optionalStr(args, ['cta_button_url']) ?? null,
        args.additional_details !== undefined ? normalizeAdditionalDetails(args.additional_details) : null,
        args.faqs !== undefined || args.faq !== undefined ? normalizeFaqs(args.faqs ?? args.faq) : null,
        optionalStr(args, ['seo_title']) ?? null,
        optionalStr(args, ['seo_description', 'description']) ?? null,
        optionalStr(args, ['seo_keywords']) ?? null,
        optionalStr(args, ['date']) ?? null,
        newPub,
        newHidden,
        newHideAuthor,
        newArchived,
        newArchived,
        newArchived,
        newOrd,
        existing.id,
        ctx.profileId,
      ];
      try {
        await execute(contentUpdateSql(true), contentUpdateParams);
      } catch (err) {
        if (!isMissingColumnError(err, 'content_version')) throw err;
        await execute(contentUpdateSql(false), contentUpdateParams);
      }

      const getDef = contentTools.find((t) => t.name === 'content_get')!;
      const updated = await getDef.handler({ content_id_or_slug: existing.id, include_archived: true }, ctx);
      return {
        updated: true,
        id: updated.id,
        post_id: updated.id,
        cms_slug: updated.cms_slug,
        collection_id: updated.collection_id,
        collection_title: updated.collection_title,
        title: updated.title,
        subtitle: updated.subtitle,
        slug: updated.slug,
        status: updated.status,
        archived: updated.archived,
        order_index: updated.order_index,
        word_count: updated.word_count,
        reading_time_mins: updated.reading_time_mins,
        public_url_hint: updated.public_url_hint,
      };
    },
  },
  {
    name: 'content_delete',
    domain: 'content',
    description:
      'Soft-archive one or more content entries (sets archived = 1 and published = 0, never hard-deletes) by ID or slug.',
    inputSchema: {
      type: 'object',
      properties: {
        content_id_or_slug: { type: 'string' },
        content_ids: { type: 'array', items: { type: 'string' } },
        content_type: { type: 'string' },
      },
    },
    handler: async (args, ctx: ToolContext) => {
      const hint = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type']);
      const targets: string[] = [];
      const single = optionalStr(args, ['content_id_or_slug', 'id', 'slug', 'post_id']);
      if (single) targets.push(single);
      if (Array.isArray(args.content_ids)) {
        for (const item of args.content_ids) {
          if (typeof item === 'string' && item.trim() && !targets.includes(item.trim())) {
            targets.push(item.trim());
          }
        }
      }
      if (targets.length === 0) throw new Error('Missing required field: content_id_or_slug or content_ids');

      const ids: string[] = [];
      for (const target of targets) {
        const found = await findContentRow(ctx.profileId, target, hint, true);
        await execute(
          `UPDATE content
           SET archived = 1,
               published = 0,
               archived_at = COALESCE(archived_at, strftime('%s','now')),
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'),
               updated_by = ?
           WHERE id = ? AND profile_id = ?`,
          [AGENT_USER_ID, found.id, ctx.profileId]
        );
        ids.push(found.id);
      }

      return { deleted: true, archived: true, count: ids.length, ids };
    },
  },
  {
    name: 'content_reorder',
    domain: 'content',
    description: 'Bulk-reorder content entries (update order_index and optionally move between collections).',
    inputSchema: {
      type: 'object',
      properties: {
        content_type: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              content_id_or_slug: { type: 'string' },
              order_index: { type: 'integer' },
              collection: { type: 'string' },
            },
            required: ['content_id_or_slug', 'order_index'],
          },
        },
      },
      required: ['items'],
    },
    handler: async (args, ctx: ToolContext) => {
      const items = Array.isArray(args.items) ? args.items : Array.isArray(args.orders) ? args.orders : [];
      if (items.length === 0) throw new Error('Missing required non-empty array: items');
      const hint = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type']);
      const updated: Array<{ id: string; order_index: number; collection_id: string | null }> = [];

      for (const entry of items) {
        const target = String(entry?.content_id_or_slug ?? entry?.id ?? entry?.slug ?? '').trim();
        const orderIndex = parseOrderInt(entry?.order_index ?? entry?.order);
        if (!target) throw new Error('Each reorder item must include content_id_or_slug, id, or slug');
        if (orderIndex === undefined) throw new Error(`Missing integer order_index for '${target}'`);

        const found = await findContentRow(ctx.profileId, target, hint, true);
        const colArg = typeof (entry?.collection ?? entry?.collection_id) === 'string'
          ? String(entry.collection ?? entry.collection_id).trim()
          : '';
        const nextCol = colArg
          ? await findExistingCollection(ctx.profileId, colArg, found.category_id || undefined, found.hub_slug || undefined)
          : undefined;

        await execute(
          `UPDATE content
           SET order_index = ?,
               collection_id = COALESCE(?, collection_id),
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'),
               updated_by = ?
           WHERE id = ? AND profile_id = ?`,
          [orderIndex, nextCol?.id ?? null, AGENT_USER_ID, found.id, ctx.profileId]
        );
        updated.push({ id: found.id, order_index: orderIndex, collection_id: nextCol?.id ?? null });
      }

      return { reordered: true, updated_count: updated.length, items: updated };
    },
  },
  {
    name: 'collection_list',
    domain: 'content',
    description: 'List all content collections and subcollections (with parent_id, order_index, sort_order, and item_count).',
    inputSchema: {
      type: 'object',
      properties: {
        content_type: { type: 'string' },
        parent_id: { type: 'string' },
        include_archived: { type: 'boolean', default: false },
        limit: { type: 'integer' },
        offset: { type: 'integer', default: 0 },
      },
    },
    handler: async (args, ctx: ToolContext) => {
      const filterType = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'type', 'hub']);
      const hub = filterType ? await resolveCmsHub(ctx.profileId, filterType) : undefined;
      const parentArg = optionalStr(args, ['parent_id', 'parent']);
      const parent = parentArg ? await findExistingCollection(ctx.profileId, parentArg, hub?.category_id, hub?.slug) : undefined;
      const includeArchived = parseBoolFlag(args.include_archived) === 1 ? 1 : 0;
      const limit = Math.min(Math.max(Number(args.limit || 200), 1), 500);
      const offset = Math.max(Number(args.offset || 0), 0);

      const rows = await query<any>(
        `SELECT c.id, c.profile_id, c.parent_id, c.title, c.slug, c.description, c.icon,
                c.category_id, c.category_slug, COALESCE(c.order_index, c.sort_order, 0) AS ord,
                c.sort_order, COALESCE(c.archived, 0) AS archived,
                (SELECT COUNT(*) FROM content a WHERE a.collection_id = c.id AND a.profile_id = ? AND COALESCE(a.archived, 0) = 0) AS item_count
         FROM collections c
         WHERE (c.profile_id = ? OR c.profile_id IS NULL)
           AND (? = 1 OR COALESCE(c.archived, 0) = 0)
           AND (? IS NULL OR c.category_id = ? OR LOWER(COALESCE(c.category_slug, '')) = LOWER(?))
           AND (? IS NULL OR c.parent_id = ?)
         ORDER BY COALESCE(c.parent_id, '') ASC, ord ASC, c.title ASC
         LIMIT ? OFFSET ?`,
        [
          ctx.profileId,
          ctx.profileId,
          includeArchived,
          hub?.category_id ?? null,
          hub?.category_id ?? null,
          hub?.slug ?? null,
          parent?.id ?? null,
          parent?.id ?? null,
          limit,
          offset,
        ]
      );

      const collections = rows.map((r) => ({
        id: r.id,
        profile_id: r.profile_id ?? null,
        parent_id: r.parent_id ?? null,
        title: r.title,
        slug: r.slug,
        description: r.description ?? null,
        icon: r.icon ?? null,
        category_id: r.category_id ?? null,
        category_slug: r.category_slug ?? null,
        order_index: Number(r.ord || 0),
        sort_order: Number(r.sort_order ?? r.ord ?? 0),
        archived: Boolean(r.archived),
        item_count: Number(r.item_count || 0),
      }));

      return { count: collections.length, filtered_content_type: hub?.slug ?? null, collections };
    },
  },
  {
    name: 'collection_create',
    domain: 'content',
    description: 'Create a new CMS collection or subcollection with explicit order_index and sort_order.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        slug: { type: 'string' },
        content_type: { type: 'string' },
        parent_id: { type: 'string' },
        description: { type: 'string' },
        icon: { type: 'string' },
        order_index: { type: 'integer', default: 0 },
      },
      required: ['title'],
    },
    handler: async (args, ctx: ToolContext) => {
      const title = optionalStr(args, ['title', 'name']);
      if (!title) throw new Error('Missing required field: title');
      const hub = await resolveCmsHub(ctx.profileId, optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'category_id', 'type', 'hub']) || 'docs');
      const parentArg = optionalStr(args, ['parent_id', 'parent', 'collection_parent']);
      const parent = parentArg ? await findExistingCollection(ctx.profileId, parentArg, hub.category_id, hub.slug) : undefined;
      const uniqueSlug = await ensureUniqueCollectionSlug(ctx.profileId, optionalStr(args, ['slug']) || title, hub.slug);
      const ord = parseOrderInt(args.order_index ?? args.order ?? args.sort_order) ?? 0;
      const colId = generateId('col');

      await execute(
        `INSERT INTO collections
           (id, profile_id, parent_id, title, slug, description, icon, sort_order, order_index,
            category_id, category_slug, is_active, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
        [
          colId,
          ctx.profileId,
          parent?.id ?? null,
          title,
          uniqueSlug,
          optionalStr(args, ['description']) ?? null,
          optionalStr(args, ['icon']) ?? null,
          ord,
          ord,
          hub.category_id,
          hub.slug,
        ]
      );

      return {
        created: true,
        id: colId,
        parent_id: parent?.id ?? null,
        title,
        slug: uniqueSlug,
        description: optionalStr(args, ['description']) ?? null,
        icon: optionalStr(args, ['icon']) ?? null,
        category_id: hub.category_id,
        category_slug: hub.slug,
        order_index: ord,
        sort_order: ord,
      };
    },
  },
  {
    name: 'collection_update',
    domain: 'content',
    description: "Update a collection's title, slug, parent_id, description, icon, order_index/sort_order, or archive status.",
    inputSchema: {
      type: 'object',
      properties: {
        collection_id_or_slug: { type: 'string' },
        content_type: { type: 'string' },
        title: { type: 'string' },
        slug: { type: 'string' },
        parent_id: { type: ['string', 'null'] },
        description: { type: 'string' },
        icon: { type: 'string' },
        order_index: { type: 'integer' },
        archived: { type: 'boolean' },
      },
      required: ['collection_id_or_slug'],
    },
    handler: async (args, ctx: ToolContext) => {
      const target = optionalStr(args, ['collection_id_or_slug', 'id', 'slug', 'collection']);
      if (!target) throw new Error('Missing required field: collection_id_or_slug');
      const typeArg = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'category_id', 'type']);
      const hintHub = typeArg ? await resolveCmsHub(ctx.profileId, typeArg) : undefined;
      const existing = await findExistingCollection(ctx.profileId, target, hintHub?.category_id, hintHub?.slug);

      const newSlugRaw = optionalStr(args, ['slug']);
      const newSlug = newSlugRaw ? await ensureUniqueCollectionSlug(ctx.profileId, newSlugRaw, hintHub?.slug || '', existing.id) : null;
      const newOrd = parseOrderInt(args.order_index ?? args.order ?? args.sort_order) ?? null;
      const newArchived = parseBoolFlag(args.archived) ?? null;

      const rawParent = args.parent_id !== undefined ? args.parent_id : args.parent;
      const clearParent = rawParent === null || (typeof rawParent === 'string' && !rawParent.trim());
      let newParentId: string | null = null;
      if (!clearParent) {
        const pArg = optionalStr(args, ['parent_id', 'parent', 'collection_parent']);
        if (pArg) {
          const p = await findExistingCollection(ctx.profileId, pArg, hintHub?.category_id, hintHub?.slug);
          if (p.id === existing.id) throw new Error('A collection cannot be its own parent');
          newParentId = p.id;
        }
      }

      const collectionUpdateSql = (withVersion: boolean) => `UPDATE collections SET
           profile_id    = ?,
           parent_id     = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(?, parent_id) END,
           title         = COALESCE(?, title),
           slug          = COALESCE(?, slug),
           description   = COALESCE(?, description),
           icon          = COALESCE(?, icon),
           category_id   = COALESCE(?, category_id),
           category_slug = COALESCE(?, category_slug),
           order_index   = COALESCE(?, order_index),
           sort_order    = COALESCE(?, sort_order),
           archived      = COALESCE(?, archived),
           is_active     = CASE WHEN ? = 1 THEN 0 WHEN ? = 0 THEN 1 ELSE is_active END,
           archived_at   = CASE WHEN ? = 1 THEN strftime('%s','now') WHEN ? = 0 THEN NULL ELSE archived_at END,${withVersion ? '\n           content_version = COALESCE(content_version, 1) + 1,' : ''}
           updated_at    = strftime('%Y-%m-%dT%H:%M:%SZ','now')
         WHERE id = ? AND (profile_id = ? OR profile_id IS NULL)`;
      const collectionUpdateParams = [
        ctx.profileId,
        clearParent ? 1 : 0,
        newParentId,
        optionalStr(args, ['title', 'name']) ?? null,
        newSlug,
        optionalStr(args, ['description']) ?? null,
        optionalStr(args, ['icon']) ?? null,
        hintHub?.category_id ?? null,
        hintHub?.slug ?? null,
        newOrd,
        newOrd,
        newArchived,
        newArchived,
        newArchived,
        newArchived,
        newArchived,
        existing.id,
        ctx.profileId,
      ];
      try {
        await execute(collectionUpdateSql(true), collectionUpdateParams);
      } catch (err) {
        if (!isMissingColumnError(err, 'content_version')) throw err;
        await execute(collectionUpdateSql(false), collectionUpdateParams);
      }

      const rows = await query<any>(
        `SELECT id, parent_id, title, slug, description, icon, category_id, category_slug, COALESCE(order_index, sort_order, 0) AS ord, sort_order, COALESCE(archived, 0) AS archived
         FROM collections WHERE id = ? LIMIT 1`,
        [existing.id]
      );
      const r = rows[0];
      return {
        updated: true,
        id: r.id,
        parent_id: r.parent_id ?? null,
        title: r.title,
        slug: r.slug,
        description: r.description ?? null,
        icon: r.icon ?? null,
        category_id: r.category_id ?? null,
        category_slug: r.category_slug ?? null,
        order_index: Number(r.ord || 0),
        sort_order: Number(r.sort_order ?? r.ord ?? 0),
        archived: Boolean(r.archived),
      };
    },
  },
  {
    name: 'collection_reorder',
    domain: 'content',
    description: 'Bulk-reorder collections and subcollections (updates order_index, sort_order, and optional parent_id).',
    inputSchema: {
      type: 'object',
      properties: {
        content_type: { type: 'string' },
        orders: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              collection_id_or_slug: { type: 'string' },
              order_index: { type: 'integer' },
              parent_id: { type: 'string' },
            },
            required: ['collection_id_or_slug', 'order_index'],
          },
        },
      },
      required: ['orders'],
    },
    handler: async (args, ctx: ToolContext) => {
      const orders = Array.isArray(args.orders) ? args.orders : Array.isArray(args.items) ? args.items : [];
      if (orders.length === 0) throw new Error('Missing required non-empty array: orders');
      const typeArg = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'category_id', 'type']);
      const hintHub = typeArg ? await resolveCmsHub(ctx.profileId, typeArg) : undefined;
      const updated: Array<{ id: string; order_index: number; sort_order: number; parent_id: string | null }> = [];

      for (const entry of orders) {
        const target = String(entry?.collection_id_or_slug ?? entry?.id ?? entry?.slug ?? '').trim();
        const orderIndex = parseOrderInt(entry?.order_index ?? entry?.order ?? entry?.sort_order);
        if (!target) throw new Error('Each reorder entry must include collection_id_or_slug, id, or slug');
        if (orderIndex === undefined) throw new Error(`Missing integer order_index for collection '${target}'`);

        const col = await findExistingCollection(ctx.profileId, target, hintHub?.category_id, hintHub?.slug);
        const pArg = typeof (entry?.parent_id ?? entry?.parent) === 'string'
          ? String(entry.parent_id ?? entry.parent).trim()
          : '';
        const parent = pArg
          ? await findExistingCollection(ctx.profileId, pArg, hintHub?.category_id, hintHub?.slug)
          : undefined;

        await execute(
          `UPDATE collections
           SET profile_id = ?, order_index = ?, sort_order = ?, parent_id = COALESCE(?, parent_id), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
           WHERE id = ? AND (profile_id = ? OR profile_id IS NULL)`,
          [ctx.profileId, orderIndex, orderIndex, parent?.id ?? null, col.id, ctx.profileId]
        );
        updated.push({ id: col.id, order_index: orderIndex, sort_order: orderIndex, parent_id: parent?.id ?? null });
      }

      return { reordered: true, updated_count: updated.length, orders: updated };
    },
  },
  {
    name: 'collection_delete',
    domain: 'content',
    description: 'Soft-archive a collection (sets archived = 1 and is_active = 0, never hard-deletes), optionally reassigning its content items and child collections.',
    inputSchema: {
      type: 'object',
      properties: {
        collection_id_or_slug: { type: 'string' },
        content_type: { type: 'string' },
        reassign_to: { type: 'string' },
        force: { type: 'boolean', default: false },
      },
      required: ['collection_id_or_slug'],
    },
    handler: async (args, ctx: ToolContext) => {
      const target = optionalStr(args, ['collection_id_or_slug', 'id', 'slug', 'collection']);
      if (!target) throw new Error('Missing required field: collection_id_or_slug');
      const force = parseBoolFlag(args.force) === 1;
      const typeArg = optionalStr(args, ['content_type', 'cms_slug', 'cms_id', 'category_id', 'type']);
      const hintHub = typeArg ? await resolveCmsHub(ctx.profileId, typeArg) : undefined;
      const col = await findExistingCollection(ctx.profileId, target, hintHub?.category_id, hintHub?.slug);

      const reassignArg = optionalStr(args, ['reassign_to']);
      const reassignCol = reassignArg
        ? await findExistingCollection(ctx.profileId, reassignArg, hintHub?.category_id, hintHub?.slug)
        : undefined;
      if (reassignCol?.id === col.id) throw new Error('reassign_to cannot point to the collection being archived');

      const cRows = await query<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM content WHERE collection_id = ? AND profile_id = ? AND COALESCE(archived, 0) = 0`,
        [col.id, ctx.profileId]
      );
      const chRows = await query<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM collections WHERE parent_id = ? AND (profile_id = ? OR profile_id IS NULL) AND COALESCE(archived, 0) = 0`,
        [col.id, ctx.profileId]
      );
      const contentCount = Number(cRows[0]?.cnt || 0);
      const childCount = Number(chRows[0]?.cnt || 0);

      if ((contentCount > 0 || childCount > 0) && !reassignCol && !force) {
        throw new Error(`Collection '${col.title}' still contains ${contentCount} content item(s) and ${childCount} subcollection(s). Pass reassign_to or force: true to archive it.`);
      }

      if (reassignCol) {
        await execute(
          `UPDATE content SET collection_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE collection_id = ? AND profile_id = ?`,
          [reassignCol.id, col.id, ctx.profileId]
        );
        await execute(
          `UPDATE collections SET parent_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE parent_id = ? AND (profile_id = ? OR profile_id IS NULL)`,
          [reassignCol.id, col.id, ctx.profileId]
        );
      } else if (force) {
        await execute(
          `UPDATE content SET collection_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE collection_id = ? AND profile_id = ?`,
          [col.id, ctx.profileId]
        );
        await execute(
          `UPDATE collections SET parent_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE parent_id = ? AND (profile_id = ? OR profile_id IS NULL)`,
          [col.id, ctx.profileId]
        );
      }

      await execute(
        `UPDATE collections SET profile_id = ?, archived = 1, is_active = 0, archived_at = COALESCE(archived_at, strftime('%s','now')), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ? AND (profile_id = ? OR profile_id IS NULL)`,
        [ctx.profileId, col.id, ctx.profileId]
      );

      return {
        deleted: true,
        archived: true,
        id: col.id,
        title: col.title,
        reassigned_to: reassignCol?.id ?? null,
        affected_content: contentCount,
        affected_children: childCount,
      };
    },
  },
];
