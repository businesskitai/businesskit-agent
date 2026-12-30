// src/tools/pages.ts
// Website Pages & Custom Section Components MCP Tools

import { execute, generateId, query } from '../db.js';
import { ensureBackingFormForComponent } from './forms.js';
import { isMissingColumnError } from './approval-audit.js';
import type { ToolDefinition, ToolContext } from './types.js';
import sectionsCatalogData from '../data/sections-catalog.json' with { type: 'json' };

function getSectionsCatalog(): any {
  return sectionsCatalogData || { sections: [], themes: [] };
}

function parseAndNormalizeSections(
  rawVal: unknown,
  contentFallback = ''
): { sectionsJson: string; sectionCount: number; sectionTypes: string[] } {
  let parsedList: any[] = [];

  if (Array.isArray(rawVal)) {
    parsedList = [...rawVal];
  } else if (typeof rawVal === 'string') {
    try {
      const parsed = JSON.parse(rawVal);
      if (Array.isArray(parsed)) parsedList = parsed;
      else if (parsed && typeof parsed === 'object') parsedList = [parsed];
    } catch {}
  } else if (rawVal && typeof rawVal === 'object') {
    parsedList = [rawVal];
  }

  if (parsedList.length === 0 && contentFallback.trim()) {
    parsedList.push({
      id: generateId('sec'),
      type: 'text',
      enabled: true,
      order: 0,
      data: {
        text: contentFallback.trim(),
      },
    });
  }

  const sectionTypes: string[] = [];
  const normalized: any[] = [];

  parsedList.forEach((item, idx) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = { ...item };
      const id =
        typeof obj.id === 'string' && obj.id.trim().length > 0 ? obj.id : generateId('sec');
      const secType =
        typeof obj.type === 'string' && obj.type.trim().length > 0 ? obj.type : 'text';
      obj.id = id;
      obj.type = secType;
      if (obj.enabled === undefined) obj.enabled = true;
      if (obj.order === undefined) obj.order = idx;
      if (obj.data === undefined) obj.data = {};
      sectionTypes.push(secType);
      normalized.push(obj);
    }
  });

  return {
    sectionsJson: JSON.stringify(normalized),
    sectionCount: normalized.length,
    sectionTypes,
  };
}

function parseFaqJson(rawVal: unknown): string {
  if (Array.isArray(rawVal)) {
    return JSON.stringify(rawVal);
  }
  if (typeof rawVal === 'string') {
    try {
      const parsed = JSON.parse(rawVal);
      if (Array.isArray(parsed)) return JSON.stringify(parsed);
    } catch {}
  }
  return '[]';
}

function extractOrNormalizeSchema(args: Record<string, any>, html: string): string {
  if (args.schema !== undefined) {
    if (Array.isArray(args.schema) && args.schema.length > 0) {
      return JSON.stringify(args.schema);
    }
    if (typeof args.schema === 'string') {
      try {
        const parsed = JSON.parse(args.schema);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return args.schema;
        }
      } catch {}
    }
  }

  const fields: Array<{ name: string; label: string; type: string }> = [];
  const seen = new Set<string>();
  const regex = /data-field=(?:"([^"]+)"|'([^']+)')/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(html)) !== null) {
    const fieldName = (match[1] ?? match[2] ?? '').trim();
    if (
      fieldName &&
      !seen.has(fieldName) &&
      /^[a-zA-Z0-9_-]+$/.test(fieldName)
    ) {
      seen.add(fieldName);
      const lower = fieldName.toLowerCase();
      const fieldType =
        lower.includes('desc') ||
        lower.includes('subtitle') ||
        lower.includes('text') ||
        lower.includes('content')
          ? 'textarea'
          : 'text';

      let label = '';
      let prevIsLower = false;
      for (const ch of fieldName) {
        if (ch >= 'A' && ch <= 'Z' && prevIsLower) {
          label += ' ';
        }
        if (label.length === 0) {
          label += ch.toUpperCase();
        } else if (ch === '_' || ch === '-') {
          label += ' ';
        } else {
          label += ch;
        }
        prevIsLower = ch >= 'a' && ch <= 'z';
      }

      fields.push({ name: fieldName, label, type: fieldType });
    }
  }

  if (!fields.some((f) => f.name === 'bgColor' || f.name === 'backgroundColor')) {
    fields.push({ name: 'bgColor', label: 'Background Color', type: 'color' });
  }
  if (!fields.some((f) => f.name === 'textColor' || f.name === 'color')) {
    fields.push({ name: 'textColor', label: 'Text Color', type: 'color' });
  }

  const btnUrlFields: Array<{ name: string; label: string; type: string }> = [];
  for (const f of fields) {
    const lower = f.name.toLowerCase();
    if (
      (lower.includes('btn') || lower.includes('button')) &&
      !lower.endsWith('url') &&
      !lower.endsWith('link')
    ) {
      const urlName = `${f.name}Url`;
      if (!fields.some((x) => x.name === urlName)) {
        btnUrlFields.push({
          name: urlName,
          label: `${f.label} Link (URL)`,
          type: 'url',
        });
      }
    }
  }
  fields.push(...btnUrlFields);

  return JSON.stringify(fields);
}

function resolveCanonicalCategories(queryStr: string): string[] {
  const q = queryStr.trim().toLowerCase();
  switch (q) {
    case 'hero':
    case 'banner':
    case 'intro':
    case 'landing_hero':
      return ['Hero'];
    case 'navigation':
    case 'nav':
    case 'navbar':
    case 'header':
    case 'menu':
      return ['Navigation'];
    case 'features':
    case 'feature':
    case 'use_cases':
    case 'use-cases':
    case 'usecases':
    case 'services':
    case 'benefits':
      return ['Features'];
    case 'showcase':
    case 'workspace':
    case 'under_the_hood':
    case 'split':
    case 'demo':
    case 'product':
      return ['Showcase'];
    case 'conversion':
    case 'commercial':
    case 'pricing':
    case 'price':
    case 'plans':
    case 'cta':
    case 'call to action':
    case 'sales':
    case 'buy':
      return ['Conversion'];
    case 'lead capture':
    case 'lead_capture':
    case 'leadcapture':
    case 'leads':
    case 'lead':
    case 'optin':
    case 'gated':
    case 'drops':
    case 'vault':
    case 'skill_drop':
    case 'drops_showcase':
    case 'chat_drop':
    case 'resource_vault':
      return ['Lead Capture'];
    case 'content':
    case 'faq':
    case 'faqs':
    case 'questions':
    case 'about':
    case 'text':
    case 'rich_text':
    case 'copy':
    case 'misc':
      return ['Content'];
    case 'social proof':
    case 'social_proof':
    case 'socialproof':
    case 'testimonials':
    case 'testimonial':
    case 'reviews':
    case 'review':
    case 'ratings':
    case 'trust':
      return ['Social Proof'];
    case 'footer':
    case 'bottom':
      return ['Footer'];
    case 'education':
    case 'curriculum':
    case 'course':
    case 'syllabus':
    case 'modules':
      return ['Education'];
    default:
      return [];
  }
}

function mapFullSection(sec: any) {
  return {
    type: sec.type ?? null,
    name: sec.name ?? null,
    theme: sec.theme ?? null,
    category: sec.category ?? null,
    description: sec.description ?? null,
    ai_summary: sec.ai_summary ?? null,
    when_to_use: sec.when_to_use ?? null,
    schema: sec.schema ?? null,
    sample_data: sec.default_data ?? null,
    reference_html: sec.reference_html ?? null,
    reference_css: sec.reference_css ?? null,
  };
}

export const pagesTools: ToolDefinition[] = [
  {
    name: 'page_create',
    domain: 'pages',
    description:
      'Create a complete website page or landing page with title, slug, and visual sections. Use native sections by default (sc_navbar, sc_hero, sc_use_cases, sc_workspace, sc_under_the_hood, sc_footer, hero_section, pricing, faq, testimonials, cta_section, text, skill_drop, drops_showcase, chat_drop, resource_vault). For custom HTML/CSS blocks, use component_create first and pass { "type": "custom", "component_id": id }.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: "Website page title (e.g. 'Home', 'About Us', 'Pricing', 'Services')" },
        slug: { type: 'string', description: "URL slug for the page (e.g. 'home', 'about', 'pricing'), optional" },
        excerpt: { type: 'string', description: 'Short summary or meta excerpt for the page, optional' },
        sections: {
          type: 'array',
          description:
            "List of visual section blocks. Common types & data schemas:\n- sc_navbar: { brandName, brandLogoUrl, links: [{label, url}], ctaText, ctaUrl, loginText, loginUrl, bgColor, isSticky }\n- sc_hero: { title, subtitle, primaryButtonText, primaryButtonUrl, secondaryButtonText, secondaryButtonUrl, noteText, githubRepo, bgColor }\n- sc_use_cases: { badgeText, title, subtitle, pillText, tabs: [{id, icon, title, eyebrow, subtitle, headline, body, code}], bgColor }\n- sc_workspace: { badgeText, title, subtitle, stats: [{value, label, description}], overviewTitle, overviewIcon, overviewSubtitle, tabs: [{id, title, subtitle, breadcrumb, code}], bgColor }\n- sc_under_the_hood: { badgeText, title, stats: [{value, label, description}], overviewTitle, overviewIcon, overviewSubtitle, tabs: [{id, title, subtitle, breadcrumb, code}], bgColor }\n- sc_footer: { brandName, brandLogoUrl, brandUrl, tagline, statusText, statusDotColor, columns: [{title, links: [{label, url}]}], copyright, githubUrl, twitterUrl, discordUrl, bgColor }\n- hero_section: { logoUrl, text1, text2, heading, text3, mediaUrl, text4, bgColor, highlightBoxColor }\n- pricing: { title, description, plans: [{offer, title, description, scarcity, price, sale_price, price_text, features: [{key, value}], cta_text, cta_url}], bgColor }\n- faq: { title, description, items: [{question, answer}], bgColor }\n- testimonials: { title, description, items: [{name, role, platform, url, quote, avatar_url, rating}], bgColor }\n- cta_section: { title, h3, description, richtext, buttonText, buttonUrl, bgColor }\n- text: { title, description, htmlContent, bgColor }\n- skill_drop: { creatorName, creatorHandle, topBadgeText, title, subtitle, collectEmail ('required'|'optional'|'off'), followActions: [{platform, title, subtitle, url}], drops: [{title, keywords, postUrl, description, downloads: [{title, subtitle, url}], files: [{name, description, url}], howToSteps: [{text}], installPrompt}], bgColor }\n- drops_showcase: Full-width Drops & Files showcase using same schema as skill_drop with pinned drop ('pinned': 'yes'), top follow CTA, browseLabel, and popup sheet\n- chat_drop: { brandEmoji, brandTitle, brandSubtitle, emailPrompt, ctaText, disclaimerText, resources: [{slug, postUrl, title, message, imageUrl, linkLabel, linkUrl}], bgColor }\n- resource_vault: { eyebrow, title, subtitle, unlockButtonText, listLayout ('2col'|'1col'), bottomTitle, bottomCtaText, askAttribution ('yes'|'no'), resources: [{slug, badgeText, title, description, thumbnailUrl, videoUrl, keywords, resourceUrl, ctaLabel}], bgColor }\n- custom: { component_id: 'comp_...' } (must reference a component created via component_create)",
          items: { type: 'object' },
        },
        content: { type: 'string', description: 'Fallback text or markdown if sections is not provided, optional' },
        faq: {
          type: 'array',
          description: "Optional FAQ list [{ 'question': '...', 'answer': '...' }]",
          items: { type: 'object' },
        },
        seo_title: { type: 'string', description: 'SEO page title, optional' },
        seo_description: { type: 'string', description: 'SEO meta description, optional' },
        seo_og_image: { type: 'string', description: 'OpenGraph image URL, optional' },
        published: { type: 'boolean', description: 'Whether to publish immediately (defaults to false for draft)', default: false },
      },
      required: ['title'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const title = String(args.title || '').trim();
      if (!title) {
        throw new Error('Title cannot be empty');
      }

      const defaultSlug = title
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .join('-');
      const slug =
        (typeof args.slug === 'string' && args.slug.trim()) ||
        defaultSlug ||
        `page-${Date.now()}`;

      const contentMarkdown = String(
        args.content ?? args.body ?? args.content_markdown ?? ''
      );
      const { sectionsJson, sectionCount, sectionTypes } = parseAndNormalizeSections(
        args.sections,
        contentMarkdown
      );
      const faqJson = parseFaqJson(args.faq);
      const published = Boolean(args.published);
      const now = Math.floor(Date.now() / 1000);
      const pageId = generateId('page');

      try {
        await execute(
          `INSERT INTO pages
           (id, profile_id, user_id, updated_by, slug, title, excerpt, sections, faq,
            published, nav_active, menu_active, footer_active,
            seo_title, seo_description, seo_og_image, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?, ?, ?, ?)`,
          [
            pageId,
            profileId,
            'agent',
            'agent',
            slug,
            title,
            args.excerpt ?? null,
            sectionsJson,
            faqJson,
            published ? 1 : 0,
            args.seo_title ?? null,
            args.seo_description ?? null,
            args.seo_og_image ?? null,
            now,
            now,
          ]
        );
      } catch (err: any) {
        if (String(err?.message || err).includes('no column named updated_by')) {
          try {
            await execute('ALTER TABLE pages ADD COLUMN updated_by TEXT', []);
          } catch {}
          await execute(
            `INSERT INTO pages
             (id, profile_id, user_id, slug, title, excerpt, sections, faq,
              published, nav_active, menu_active, footer_active,
              seo_title, seo_description, seo_og_image, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?, ?, ?, ?)`,
            [
              pageId,
              profileId,
              'agent',
              slug,
              title,
              args.excerpt ?? null,
              sectionsJson,
              faqJson,
              published ? 1 : 0,
              args.seo_title ?? null,
              args.seo_description ?? null,
              args.seo_og_image ?? null,
              now,
              now,
            ]
          );
        } else {
          throw err;
        }
      }

      return {
        success: true,
        page: {
          id: pageId,
          title,
          slug,
          published,
          section_count: sectionCount,
          section_types: sectionTypes,
          url: `/dashboard/pages/${pageId}`,
        },
        message: `Website page '${title}' created successfully with ${sectionCount} section(s) (slug: /${slug})`,
      };
    },
  },
  {
    name: 'page_get',
    domain: 'pages',
    description: 'Fetch a website page and all its visual sections, faq, and metadata by page ID or slug.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id_or_slug: { type: 'string', description: "Page ID or slug (e.g. 'about', 'pricing', 'page_xyz')" },
      },
      required: ['page_id_or_slug'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const target = String(args.page_id_or_slug ?? args.id ?? args.slug ?? '').trim();
      if (!target) {
        throw new Error('Missing required parameter: page_id_or_slug');
      }

      const rows = await query(
        `SELECT id, profile_id, slug, title, excerpt, sections, faq, published,
                nav_active, menu_active, footer_active, seo_title, seo_description,
                seo_og_image, created_at, updated_at
         FROM pages
         WHERE profile_id = ? AND (id = ? OR slug = ?)
         LIMIT 1`,
        [profileId, target, target]
      );

      if (rows.length === 0) {
        throw new Error(`Page with id or slug '${target}' not found`);
      }

      const p = rows[0];
      let sections: any[] = [];
      let faq: any[] = [];
      try {
        const parsed = JSON.parse(p.sections || '[]');
        if (Array.isArray(parsed)) sections = parsed;
      } catch {}
      try {
        const parsed = JSON.parse(p.faq || '[]');
        if (Array.isArray(parsed)) faq = parsed;
      } catch {}

      return {
        success: true,
        page: {
          id: p.id,
          profile_id: p.profile_id,
          slug: p.slug,
          title: p.title,
          excerpt: p.excerpt ?? null,
          sections,
          faq,
          section_count: sections.length,
          published: Number(p.published || 0) !== 0,
          nav_active: Number(p.nav_active ?? 1) !== 0,
          menu_active: Number(p.menu_active ?? 1) !== 0,
          footer_active: Number(p.footer_active ?? 1) !== 0,
          seo_title: p.seo_title ?? null,
          seo_description: p.seo_description ?? null,
          seo_og_image: p.seo_og_image ?? null,
          created_at: p.created_at,
          updated_at: p.updated_at,
          url: `/dashboard/pages/${p.id}`,
        },
      };
    },
  },
  {
    name: 'page_update',
    domain: 'pages',
    description:
      "Update an existing website page's visual sections, title, slug, excerpt, FAQ, SEO metadata, or published status.",
    inputSchema: {
      type: 'object',
      properties: {
        page_id_or_slug: { type: 'string', description: "Page ID or slug (e.g. 'about', 'pricing', 'page_xyz')" },
        title: { type: 'string', description: 'New website page title, optional' },
        slug: { type: 'string', description: 'New URL slug, optional' },
        excerpt: { type: 'string', description: 'New excerpt or summary, optional' },
        sections: {
          type: 'array',
          description: 'Updated list of section blocks (see page_create for section schemas)',
          items: { type: 'object' },
        },
        faq: { type: 'array', description: 'Updated FAQ items, optional', items: { type: 'object' } },
        published: { type: 'boolean', description: 'Publish (true) or draft (false) status, optional' },
        seo_title: { type: 'string', description: 'Updated SEO title, optional' },
        seo_description: { type: 'string', description: 'Updated SEO description, optional' },
        seo_og_image: { type: 'string', description: 'Updated OpenGraph image URL, optional' },
      },
      required: ['page_id_or_slug'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const target = String(args.page_id_or_slug ?? args.id ?? args.slug ?? '').trim();
      if (!target) {
        throw new Error('Missing required parameter: page_id_or_slug');
      }

      const pages = await query<{ id: string; slug: string; title: string }>(
        'SELECT id, slug, title FROM pages WHERE profile_id = ? AND (id = ? OR slug = ?) LIMIT 1',
        [profileId, target, target]
      );

      if (pages.length === 0) {
        throw new Error(`Page with id or slug '${target}' not found`);
      }

      const pageId = pages[0].id;
      let finalTitle = pages[0].title;
      let finalSlug = pages[0].slug;
      const updates: string[] = [];
      const params: any[] = [];

      if (typeof args.title === 'string' && args.title.trim()) {
        finalTitle = args.title.trim();
        updates.push('title = ?');
        params.push(finalTitle);
      }
      if (typeof args.slug === 'string' && args.slug.trim()) {
        finalSlug = args.slug.trim();
        updates.push('slug = ?');
        params.push(finalSlug);
      }
      if (typeof args.excerpt === 'string') {
        updates.push('excerpt = ?');
        params.push(args.excerpt);
      }

      let sectionCount: number | null = null;
      let sectionTypes: string[] | null = null;
      if (
        args.sections !== undefined ||
        args.content !== undefined ||
        args.body !== undefined ||
        args.content_markdown !== undefined
      ) {
        const contentFb = String(
          args.content ?? args.body ?? args.content_markdown ?? ''
        );
        const normalized = parseAndNormalizeSections(args.sections, contentFb);
        updates.push('sections = ?');
        params.push(normalized.sectionsJson);
        sectionCount = normalized.sectionCount;
        sectionTypes = normalized.sectionTypes;
      }

      if (args.faq !== undefined) {
        updates.push('faq = ?');
        params.push(parseFaqJson(args.faq));
      }
      if (typeof args.published === 'boolean') {
        updates.push('published = ?');
        params.push(args.published ? 1 : 0);
      }
      if (typeof args.seo_title === 'string') {
        updates.push('seo_title = ?');
        params.push(args.seo_title);
      }
      if (typeof args.seo_description === 'string') {
        updates.push('seo_description = ?');
        params.push(args.seo_description);
      }
      if (typeof args.seo_og_image === 'string') {
        updates.push('seo_og_image = ?');
        params.push(args.seo_og_image);
      }

      const now = Math.floor(Date.now() / 1000);
      const baseParams = [...params];
      const baseUpdates = [...updates];
      const versionedUpdates = [...updates, 'content_version = COALESCE(content_version, 1) + 1', 'updated_at = ?', 'updated_by = ?'];
      const versionedParams = [...params, now, 'agent', profileId, pageId];

      try {
        await execute(
          `UPDATE pages SET ${versionedUpdates.join(', ')} WHERE profile_id = ? AND id = ?`,
          versionedParams
        );
      } catch (err: any) {
        if (isMissingColumnError(err, 'content_version') || isMissingColumnError(err, 'updated_by')) {
          try {
            updates.push('updated_at = ?', 'updated_by = ?');
            params.push(now, 'agent', profileId, pageId);
            await execute(
              `UPDATE pages SET ${updates.join(', ')} WHERE profile_id = ? AND id = ?`,
              params
            );
          } catch (err2: any) {
            if (isMissingColumnError(err2, 'updated_by')) {
              baseUpdates.push('updated_at = ?');
              baseParams.push(now, profileId, pageId);
              await execute(
                `UPDATE pages SET ${baseUpdates.join(', ')} WHERE profile_id = ? AND id = ?`,
                baseParams
              );
            } else {
              throw err2;
            }
          }
        } else {
          throw err;
        }
      }

      return {
        success: true,
        page: {
          id: pageId,
          title: finalTitle,
          slug: finalSlug,
          section_count: sectionCount,
          section_types: sectionTypes,
          url: `/dashboard/pages/${pageId}`,
        },
        message: `Website page '${finalTitle}' updated successfully`,
      };
    },
  },
  {
    name: 'page_publish',
    domain: 'pages',
    description: 'Toggle published or draft status for a website page by ID or slug.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id_or_slug: { type: 'string', description: "Page ID or slug (e.g. 'about', 'page_xyz')" },
        published: {
          type: 'boolean',
          description: 'True to publish, false to unpublish/draft (defaults to true)',
          default: true,
        },
      },
      required: ['page_id_or_slug'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const target = String(args.page_id_or_slug ?? args.id ?? args.slug ?? '').trim();
      if (!target) {
        throw new Error('Missing required parameter: page_id_or_slug');
      }

      const rawPub = args.published !== undefined ? args.published : args.publish;
      const publishState = typeof rawPub === 'boolean' ? rawPub : true;
      const now = Math.floor(Date.now() / 1000);

      let res;
      try {
        res = await execute(
          `UPDATE pages
           SET published = ?, updated_at = ?, updated_by = ?
           WHERE profile_id = ? AND (id = ? OR slug = ?)`,
          [publishState ? 1 : 0, now, 'agent', profileId, target, target]
        );
      } catch (err: any) {
        if (String(err?.message || err).includes('no column named updated_by')) {
          res = await execute(
            `UPDATE pages
             SET published = ?, updated_at = ?
             WHERE profile_id = ? AND (id = ? OR slug = ?)`,
            [publishState ? 1 : 0, now, profileId, target, target]
          );
        } else {
          throw err;
        }
      }

      if (res.rowsAffected === 0) {
        throw new Error(`Page with id or slug '${target}' not found`);
      }

      return {
        success: true,
        target,
        published: publishState,
        message: `Page '${target}' is now ${publishState ? 'published' : 'draft'}`,
      };
    },
  },
  {
    name: 'page_list',
    domain: 'pages',
    description: 'List all website pages, URLs, slugs, and publication statuses for the profile.',
    inputSchema: {
      type: 'object',
      properties: {
        published_only: { type: 'boolean', description: 'Filter to only show published pages, optional' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      let sql = 'SELECT id, title, slug, excerpt, published, sections, updated_at FROM pages WHERE profile_id = ?';
      if (args.published_only) {
        sql += ' AND published = 1';
      }
      sql += ' ORDER BY updated_at DESC LIMIT 50';

      const rows = await query(sql, [profileId]);
      return {
        total: rows.length,
        pages: rows.map((r: any) => {
          let sectionCount = 0;
          try {
            const parsed = JSON.parse(r.sections || '[]');
            if (Array.isArray(parsed)) sectionCount = parsed.length;
          } catch {}
          return {
            id: r.id,
            title: r.title,
            slug: r.slug,
            excerpt: r.excerpt ?? null,
            published: Number(r.published || 0) !== 0,
            section_count: sectionCount,
            updated_at: r.updated_at,
          };
        }),
      };
    },
  },
  {
    name: 'component_create',
    domain: 'pages',
    description:
      'Create a bespoke custom HTML/CSS/JS section component saved in user_components. To make it editable in the Visual Builder, every text element must have `contenteditable="true"` and `data-field="fieldName"`, and buttons/images should have `data-element-type="button|image|link"`. Include `schema` with field types (\'text\', \'textarea\', \'url\', \'color\', \'image\') for full editing in the Section Editor slideover.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: "Component name (e.g. 'ROI Profit Calculator', 'Interactive Timeline', 'Hero Banner')" },
        html: {
          type: 'string',
          description:
            'Complete HTML markup. MUST include `contenteditable="true"` and `data-field="..."` on text elements, and `data-element-type="..."` on interactive elements so they can be edited inline in the Visual Builder.',
        },
        css: { type: 'string', description: 'Scoped CSS styles for the component (e.g. `.comp-name { ... }`), optional' },
        js: { type: 'string', description: 'Client-side JavaScript interaction logic, optional' },
        ts: { type: 'string', description: 'TypeScript / TSX component source if maintaining a Qwik or React component definition, optional' },
        schema: {
          type: 'array',
          description:
            "Form fields for the Section Editor slideover. REQUIRED for full field editing. Array of objects: [{ name: 'title', label: 'Headline', type: 'text' }, { name: 'primaryBtnUrl', label: 'Button URL', type: 'url' }, { name: 'bgColor', label: 'Background Color', type: 'color' }, { name: 'textColor', label: 'Text Color', type: 'color' }]. Supported types: 'text', 'textarea', 'color', 'url', 'image', 'select'.",
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              label: { type: 'string' },
              type: { type: 'string', enum: ['text', 'textarea', 'color', 'url', 'image', 'select', 'boolean'] },
              options: { type: 'array', items: { type: 'string' } },
            },
            required: ['name', 'label', 'type'],
          },
        },
        collection: { type: 'string', description: "Category or collection name (e.g. 'Hero', 'Lead Capture', 'Conversion', 'Content', 'Showcase', 'Custom'), default 'Custom'" },
        form_id: { type: 'string', description: 'Optional existing form ID or slug to bind a submission form component to natively' },
        form_title: { type: 'string', description: 'Optional title when auto-creating a backing native form (defaults to component name)' },
        form_slug: { type: 'string', description: 'Optional slug for the auto-created backing form' },
        form_published: { type: 'boolean', description: 'Whether the auto-created backing form is published immediately (default true)' },
        auto_create_form: { type: 'boolean', description: 'Auto-create a backing native `forms` + `questions` record before creating a submission `<form>` component (default true)' },
        form_questions: { type: 'array', description: 'Optional explicit ordered questions for the backing native form; when omitted for `<form>` HTML, fields are extracted automatically from inputs' },
      },
      required: ['name', 'html'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const name = String(args.name || '').trim();
      if (!name) throw new Error('Parameter name cannot be empty');

      const html = String(args.html || '').trim();
      if (!html) throw new Error('Parameter html cannot be empty');

      const css = typeof args.css === 'string' ? args.css : '';
      const js = typeof args.js === 'string' ? args.js : '';
      const ts = typeof args.ts === 'string' ? args.ts : '';
      const rawCollection = typeof args.collection === 'string' ? args.collection.trim() : '';
      const rawType = typeof args.type === 'string' ? args.type.trim() : '';

      let collection = 'Custom';
      let compType = 'custom';

      if (rawCollection) {
        const colMap: Record<string, string> = {
          hero: 'Hero',
          navigation: 'Navigation',
          nav: 'Navigation',
          header: 'Navigation',
          content: 'Content',
          conversion: 'Conversion',
          pricing: 'Conversion',
          commercial: 'Conversion',
          'lead capture': 'Lead Capture',
          lead_capture: 'Lead Capture',
          leadcapture: 'Lead Capture',
          leads: 'Lead Capture',
          optin: 'Lead Capture',
          'social proof': 'Social Proof',
          social_proof: 'Social Proof',
          testimonials: 'Social Proof',
          showcase: 'Showcase',
          footer: 'Footer',
          education: 'Education',
          curriculum: 'Education',
        };
        collection = colMap[rawCollection.toLowerCase()] ?? rawCollection;
        compType = rawType || collection.toLowerCase();
      } else {
        const nameLower = name.toLowerCase();
        const typeLower = rawType.toLowerCase();
        if (nameLower.includes('hero') || typeLower.includes('hero')) {
          collection = 'Hero';
          compType = 'hero';
        } else if (nameLower.includes('nav') || nameLower.includes('header') || typeLower.includes('nav')) {
          collection = 'Navigation';
          compType = 'sc_navbar';
        } else if (nameLower.includes('footer') || typeLower.includes('footer')) {
          collection = 'Footer';
          compType = 'sc_footer';
        } else if (
          nameLower.includes('vault') ||
          nameLower.includes('drop') ||
          nameLower.includes('lead') ||
          nameLower.includes('optin') ||
          typeLower.includes('skill_drop') ||
          typeLower.includes('drops_showcase') ||
          typeLower.includes('chat_drop') ||
          typeLower.includes('resource_vault')
        ) {
          collection = 'Lead Capture';
          compType = rawType || 'skill_drop';
        } else if (nameLower.includes('price') || nameLower.includes('pricing') || typeLower.includes('pricing')) {
          collection = 'Conversion';
          compType = 'pricing';
        } else if (nameLower.includes('testimonial') || nameLower.includes('review')) {
          collection = 'Social Proof';
          compType = 'testimonials';
        } else if (nameLower.includes('faq') || nameLower.includes('question')) {
          collection = 'Content';
          compType = 'faq';
        } else if (nameLower.includes('showcase') || nameLower.includes('feature')) {
          collection = 'Showcase';
          compType = 'features';
        }
      }

      const isGlobal = args.is_global === true || Number(args.is_global) === 1 ? 1 : 0;
      const compId = generateId('comp');
      const now = Math.floor(Date.now() / 1000);
      const schemaJson = extractOrNormalizeSchema(args, html);
      const backingForm = await ensureBackingFormForComponent(profileId, name, html, args);
      const htmlToSave = backingForm ? backingForm.wiredHtml : html;

      try {
        await execute(
          `INSERT INTO user_components
             (id, profile_id, name, thumbnail_url, html, css, js, ts, schema, source, type, collection, is_primary, is_global, created_at)
           VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'agent', ?, ?, 0, ?, ?)`,
          [compId, profileId, name, htmlToSave, css, js, ts, schemaJson, compType, collection, isGlobal, now]
        );
      } catch (err: any) {
        const msg = String(err?.message || err);
        if (msg.includes('no column named is_global')) {
          try {
            await execute('ALTER TABLE user_components ADD COLUMN is_global INTEGER DEFAULT 0', []);
          } catch {}
          await execute(
            `INSERT INTO user_components
               (id, profile_id, name, thumbnail_url, html, css, js, ts, schema, source, type, collection, is_primary, is_global, created_at)
             VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'agent', ?, ?, 0, ?, ?)`,
            [compId, profileId, name, htmlToSave, css, js, ts, schemaJson, compType, collection, isGlobal, now]
          );
        } else if (msg.includes('no column named ts')) {
          try {
            await execute('ALTER TABLE user_components ADD COLUMN ts TEXT', []);
          } catch {}
          await execute(
            `INSERT INTO user_components
               (id, profile_id, name, thumbnail_url, html, css, js, schema, source, type, collection, is_primary, created_at)
             VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'agent', ?, ?, 0, ?)`,
            [compId, profileId, name, htmlToSave, css, js, schemaJson, compType, collection, now]
          );
        } else {
          throw err;
        }
      }

      return {
        success: true,
        component: {
          id: compId,
          name,
          collection,
          is_global: isGlobal,
          section_reference: {
            type: 'custom',
            component_id: compId,
          },
        },
        ...(backingForm
          ? {
              form: {
                id: backingForm.formId,
                slug: backingForm.slug,
                published: backingForm.published,
                question_count: backingForm.questionCount,
                auto_created: backingForm.autoCreated,
                submit_endpoint: `/api/forms/${backingForm.slug}/submit`,
              },
            }
          : {}),
        message: `Custom component '${name}' created successfully with ID '${compId}'. Add to a page with {'type': 'custom', 'component_id': '${compId}'}.`,
      };
    },
  },
  {
    name: 'component_list',
    domain: 'pages',
    description: 'List all custom components stored in user_components for the profile.',
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string', description: 'Optional collection filter, optional' },
      },
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const collectionFilter = typeof args.collection === 'string' ? args.collection.trim() : '';

      let rows: any[] = [];
      try {
        const sql = collectionFilter
          ? 'SELECT id, name, collection, type, source, COALESCE(is_global, 0) AS is_global, created_at FROM user_components WHERE profile_id = ? AND collection = ? ORDER BY created_at DESC LIMIT 50'
          : 'SELECT id, name, collection, type, source, COALESCE(is_global, 0) AS is_global, created_at FROM user_components WHERE profile_id = ? ORDER BY created_at DESC LIMIT 50';
        rows = await query(sql, collectionFilter ? [profileId, collectionFilter] : [profileId]);
      } catch {
        const fbSql = collectionFilter
          ? 'SELECT id, name, collection, type, source, 0 AS is_global, created_at FROM user_components WHERE profile_id = ? AND collection = ? ORDER BY created_at DESC LIMIT 50'
          : 'SELECT id, name, collection, type, source, 0 AS is_global, created_at FROM user_components WHERE profile_id = ? ORDER BY created_at DESC LIMIT 50';
        rows = await query(fbSql, collectionFilter ? [profileId, collectionFilter] : [profileId]);
      }

      return {
        total: rows.length,
        components: rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          collection: r.collection || 'Custom',
          type: r.type || 'custom',
          source: r.source || 'manual',
          is_global: Number(r.is_global || 0),
          created_at: r.created_at,
        })),
      };
    },
  },
  {
    name: 'component_get',
    domain: 'pages',
    description: 'Fetch a custom component by its ID with full HTML, CSS, and JS source.',
    inputSchema: {
      type: 'object',
      properties: {
        component_id: { type: 'string', description: "Component ID (e.g. 'comp_xyz')" },
      },
      required: ['component_id'],
    },
    handler: async (args: Record<string, any>, ctx: ToolContext) => {
      const profileId = ctx.profileId;
      const componentId = String(args.component_id ?? args.id ?? '').trim();
      if (!componentId) {
        throw new Error('Missing required parameter: component_id');
      }

      let rows: any[] = [];
      try {
        rows = await query(
          'SELECT id, name, html, css, js, schema, collection, type, source, COALESCE(is_global, 0) AS is_global, created_at FROM user_components WHERE profile_id = ? AND id = ? LIMIT 1',
          [profileId, componentId]
        );
      } catch {
        rows = await query(
          'SELECT id, name, html, css, js, schema, collection, type, source, 0 AS is_global, created_at FROM user_components WHERE profile_id = ? AND id = ? LIMIT 1',
          [profileId, componentId]
        );
      }

      if (rows.length === 0) {
        throw new Error(`Custom component with ID '${componentId}' not found`);
      }

      const c = rows[0];
      return {
        component: {
          id: c.id,
          name: c.name,
          html: c.html || '',
          css: c.css || '',
          js: c.js || '',
          schema: c.schema || '[]',
          collection: c.collection || 'Custom',
          type: c.type || 'custom',
          source: c.source || 'manual',
          is_global: Number(c.is_global || 0),
          created_at: c.created_at,
        },
      };
    },
  },
  {
    name: 'page_get_section_schema',
    domain: 'pages',
    description:
      "Inspect JSON schema, data fields, and reference HTML/CSS blueprints for native sections. MANDATORY before designing a custom component: inspect blueprints from the MATCHING native category ('category: \"Content\"' for FAQs/text, 'category: \"Conversion\"' for pricing/CTA, 'category: \"Lead Capture\"' for skill_drop/drops_showcase/chat_drop/resource_vault, 'category: \"Hero\"' for hero headers, 'category: \"Features\"' for feature tabs/grids, 'category: \"Showcase\"' for split previews, 'category: \"Social Proof\"' for testimonials). Also supports specific 'section_types' or 'theme'.",
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description:
            "PRIMARY FILTER: Section category to inspect blueprints for ('Hero', 'Features', 'Conversion', 'Lead Capture', 'Content', 'Social Proof', 'Showcase', 'Navigation', 'Footer', or 'list' to see all categories). Returns all native sections in that category.",
        },
        section_type: {
          type: 'string',
          description:
            "Specific section type (e.g. 'sc_hero', 'pricing', 'faq', 'skill_drop', 'drops_showcase', 'chat_drop', 'resource_vault'), comma-separated types, or theme discovery ('themes').",
        },
        section_types: {
          type: 'array',
          items: { type: 'string' },
          description: "Array of specific section types to inspect simultaneously (e.g. ['sc_hero', 'hero_section']).",
        },
        theme: {
          type: 'string',
          description: "Theme name filter (e.g. 'superconsole', 'classic', 'nike', 'tesla', or 'list' to discover all themes).",
        },
        limit: {
          type: 'number',
          description: 'Max number of sections to return (e.g. 5). Defaults to returning all matching sections.',
        },
      },
    },
    handler: async (args: Record<string, any>, _ctx: ToolContext) => {
      const catalog = getSectionsCatalog();
      const sections: any[] = Array.isArray(catalog.sections) ? catalog.sections : [];
      const themesList: any[] = Array.isArray(catalog.themes) ? catalog.themes : [];

      const requestedTypes: string[] = [];
      const arrInput = args.section_types ?? args.types;
      if (Array.isArray(arrInput)) {
        for (const v of arrInput) {
          if (typeof v === 'string') {
            const t = v.trim().toLowerCase();
            if (t && !requestedTypes.includes(t)) requestedTypes.push(t);
          }
        }
      } else if (typeof args.section_type === 'string') {
        for (const part of args.section_type.split(',')) {
          const t = part.trim().toLowerCase();
          if (t && !requestedTypes.includes(t)) requestedTypes.push(t);
        }
      }

      const themeFilter = String(args.theme ?? '').trim().toLowerCase();
      const categoryFilter = String(args.category ?? '').trim().toLowerCase();
      const limit = typeof args.limit === 'number' && args.limit >= 0 ? Math.floor(args.limit) : undefined;

      // 0. Themes Catalog Discovery
      if (requestedTypes.includes('themes') || themeFilter === 'list' || themeFilter === 'all') {
        return {
          available_themes: themesList,
          usage:
            "To fetch all section blocks tailored to a specific theme, call page_get_section_schema with theme (e.g. 'superconsole', 'classic', 'nike', 'tesla').",
        };
      }

      // 1. Explicit Category Filter (PRIMARY)
      if (categoryFilter) {
        if (categoryFilter === 'list' || categoryFilter === 'all') {
          return {
            categories: [
              { name: 'Hero', description: 'Hero banners, main headlines, intro sections', sections: ['sc_hero', 'hero_section'] },
              { name: 'Navigation', description: 'Top navigation header with brand and links', sections: ['sc_navbar'] },
              { name: 'Features', description: 'Feature highlights, interactive tabs, capability grids', sections: ['sc_use_cases'] },
              { name: 'Showcase', description: 'Split product previews, architecture, live terminals', sections: ['sc_workspace', 'sc_under_the_hood'] },
              { name: 'Conversion', description: 'Pricing tiers, subscription plans, CTA banners', sections: ['pricing', 'cta_section'] },
              { name: 'Lead Capture', description: 'Interactive drop gates, chat drops, and 1-email resource vaults', sections: ['skill_drop', 'drops_showcase', 'chat_drop', 'resource_vault'] },
              { name: 'Content', description: 'FAQ accordions, about company, rich text articles', sections: ['faq', 'about_section', 'text'] },
              { name: 'Social Proof', description: 'Customer testimonials, reviews, trust badges', sections: ['testimonials'] },
              { name: 'Footer', description: 'Site footer, copyright, legal links, status indicator', sections: ['sc_footer'] },
              { name: 'Education', description: 'Curriculum, course modules, lesson plans', sections: ['curriculum'] },
            ],
            guidance:
              "MANDATORY: When designing any custom component, first inspect the matching category via page_get_section_schema(category: '<Category>') to learn layout, typography, CSS variables, and data-fields.",
          };
        }

        const matchedCategories = resolveCanonicalCategories(categoryFilter);
        let matches = sections
          .filter((sec) => {
            const secCat = String(sec.category ?? '');
            if (matchedCategories.length > 0) {
              return matchedCategories.some((c) => c.toLowerCase() === secCat.toLowerCase());
            }
            return (
              secCat.toLowerCase().includes(categoryFilter) ||
              String(sec.type ?? '').toLowerCase() === categoryFilter
            );
          })
          .map(mapFullSection);

        if (limit !== undefined) matches = matches.slice(0, limit);

        return {
          category: matchedCategories[0] ?? categoryFilter,
          filter: `category: ${categoryFilter}`,
          count: matches.length,
          sections: matches,
          guidance:
            'MANDATORY: Learn layout structure, typography scale, responsive breakpoints, and CSS variables from these matching category blueprints before building custom components.',
        };
      }

      // 2. Multiple Specific Section Types Requested
      if (requestedTypes.length > 1) {
        let matches: any[] = [];
        for (const req of requestedTypes) {
          const found = sections.find((sec) => {
            const matchesType = String(sec.type ?? '').toLowerCase() === req;
            const matchesAlias =
              Array.isArray(sec.aliases) &&
              sec.aliases.some((a: any) => String(a).toLowerCase() === req);
            return matchesType || matchesAlias;
          });
          if (found) matches.push(mapFullSection(found));
        }

        if (limit !== undefined) matches = matches.slice(0, limit);

        return {
          requested_types: requestedTypes,
          count: matches.length,
          sections: matches,
          guidance: 'Compare the reference blueprints to craft your bespoke custom component.',
        };
      }

      // 3. Single Specific Section Type Requested
      if (requestedTypes.length === 1) {
        const singleType = requestedTypes[0];
        if (singleType !== 'list' && singleType !== 'all') {
          const canonicalCats = resolveCanonicalCategories(singleType);
          const isCategoryWord = [
            'hero',
            'content',
            'features',
            'showcase',
            'conversion',
            'commercial',
            'lead capture',
            'lead_capture',
            'leads',
            'social proof',
            'social_proof',
            'footer',
            'navigation',
            'education',
          ].includes(singleType);

          if (isCategoryWord && canonicalCats.length > 0) {
            let categoryMatches = sections
              .filter((sec) =>
                canonicalCats.some(
                  (c) => c.toLowerCase() === String(sec.category ?? '').toLowerCase()
                )
              )
              .map(mapFullSection);

            if (categoryMatches.length > 0) {
              if (limit !== undefined) categoryMatches = categoryMatches.slice(0, limit);
              return {
                query: singleType,
                category: canonicalCats[0],
                category_matches: categoryMatches.length,
                sections: categoryMatches,
                guidance: "Compare reference blueprints and 'when_to_use' to choose or craft the best section.",
              };
            }
          }

          const exactMatch = sections.find((sec) => {
            const matchesType = String(sec.type ?? '').toLowerCase() === singleType;
            const matchesAlias =
              Array.isArray(sec.aliases) &&
              sec.aliases.some((a: any) => String(a).toLowerCase() === singleType);
            return matchesType || matchesAlias;
          });

          if (exactMatch) {
            const secCat = exactMatch.category || 'Custom';
            return {
              ...mapFullSection(exactMatch),
              rules: exactMatch.rules ?? null,
              category_guidance: `To inspect all native blueprints in the '${secCat}' category, call page_get_section_schema(category: '${secCat}')`,
            };
          }

          let subMatches = sections
            .filter((sec) => String(sec.category ?? '').toLowerCase().includes(singleType))
            .map(mapFullSection);
          if (subMatches.length > 0) {
            if (limit !== undefined) subMatches = subMatches.slice(0, limit);
            return {
              query: singleType,
              category_matches: subMatches.length,
              sections: subMatches,
              guidance: "Compare reference blueprints and 'when_to_use' to choose or craft the best section.",
            };
          }
        }
      }

      // 4. Explicit Theme Filter
      if (themeFilter) {
        let matches = sections
          .filter((sec) => String(sec.theme ?? '').toLowerCase() === themeFilter)
          .map(mapFullSection);
        if (limit !== undefined) matches = matches.slice(0, limit);

        return {
          filter: `theme: ${themeFilter}`,
          count: matches.length,
          sections: matches,
          guidance: 'Assemble landing page using sections from this theme to ensure unified visual aesthetics.',
        };
      }

      // 5. Default: Lightweight catalog list
      const effectiveLimit = limit ?? 12;
      const list = sections.slice(0, effectiveLimit).map((sec) => ({
        type: sec.type ?? null,
        name: sec.name ?? null,
        theme: sec.theme ?? null,
        category: sec.category ?? null,
        description: sec.description ?? null,
        ai_summary: sec.ai_summary ?? null,
        when_to_use: sec.when_to_use ?? null,
      }));

      return {
        catalog_summary: 'BusinessKit native visual sections catalog (single source of truth from pagex).',
        returned_sections: list.length,
        total_available: sections.length,
        available_sections: list,
        usage:
          "To inspect the exact code blueprint, schema, and HTML/CSS for specific sections, call page_get_section_schema with section_type (e.g. 'sc_hero'), section_types (e.g. ['sc_hero', 'hero_section']), or category (e.g. 'hero').",
      };
    },
  },
];
