// lib/wordpress/rollback.ts
//
// Undo for connector actions. Every applied action stores the exact inverse
// request the connector returned (`rollbackPayload`); undo replays those,
// newest first, so stacked changes unwind back to the original state.

import { AI_CRAWLERS } from '@/lib/engine/seo/robots';
import { CONNECTOR_SETTING_KEYS, type WordPressConnectorActionRequest } from '@/lib/wordpress/types';

export interface RollbackCandidate {
  id: string;
  actionId: string;
  status: string;
  rollbackPayload: unknown;
  startedAt: Date | string;
}

export interface PlannedRollback {
  runId: string;
  request: WordPressConnectorActionRequest;
}

const SETTING_KEYS: ReadonlySet<string> = new Set(CONNECTOR_SETTING_KEYS);
const AI_AGENTS: ReadonlySet<string> = new Set(AI_CRAWLERS.map((bot) => bot.agent));
const LLMS_TXT_MAX = 65_536;

const optionalText = (value: unknown, max: number): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= max);

/** Accept only the inverse shapes the connector produces. */
export function parseRollbackRequest(raw: unknown): WordPressConnectorActionRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { id?: unknown; type?: unknown; payload?: unknown };
  if (typeof value.id !== 'string' || !value.payload || typeof value.payload !== 'object') return null;
  const payload = value.payload as Record<string, unknown>;

  if (value.type === 'update_connector_setting') {
    if (typeof payload.key !== 'string' || !SETTING_KEYS.has(payload.key)) return null;
    return {
      id: value.id,
      type: 'update_connector_setting',
      payload: {
        key: payload.key as (typeof CONNECTOR_SETTING_KEYS)[number],
        enabled: Boolean(payload.enabled),
      },
    };
  }

  if (value.type === 'set_security_headers') {
    const headers = payload.headers;
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return null;
    const clean: Record<string, string | null> = {};
    for (const [name, header] of Object.entries(headers as Record<string, unknown>)) {
      if (typeof header !== 'string' && header !== null) return null;
      clean[name] = header;
    }
    return { id: value.id, type: 'set_security_headers', payload: { headers: clean, replace: payload.replace === true } };
  }

  if (value.type === 'set_config_permissions') {
    // Restores a previous mode only; never world-writable.
    if (typeof payload.mode !== 'string' || !/^0?[0-7]{3}$/.test(payload.mode)) return null;
    if (parseInt(payload.mode, 8) & 0o002) return null;
    return { id: value.id, type: 'set_config_permissions', payload: { mode: payload.mode } };
  }

  if (value.type === 'set_default_role') {
    if (typeof payload.role !== 'string' || !/^[a-z0-9_-]+$/.test(payload.role)) return null;
    return { id: value.id, type: 'set_default_role', payload: { role: payload.role } };
  }

  if (value.type === 'set_plugin_auto_updates') {
    // Restores the plugin list that was set before: plain plugin file names only.
    const files = payload.restore;
    if (!Array.isArray(files) || files.length > 500) return null;
    if (!files.every((file) => typeof file === 'string' && /^[A-Za-z0-9._/-]+\.php$/.test(file) && !file.includes('..'))) return null;
    return { id: value.id, type: 'set_plugin_auto_updates', payload: { restore: files as string[] } };
  }

  if (value.type === 'set_llms_txt') {
    if (!optionalText(payload.content, LLMS_TXT_MAX)) return null;
    return { id: value.id, type: 'set_llms_txt', payload: { content: payload.content } };
  }

  if (value.type === 'set_ai_crawler_rules') {
    const rules = payload.rules;
    if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return null;
    const clean: Record<string, 'allow' | 'block' | null> = {};
    for (const [agent, rule] of Object.entries(rules as Record<string, unknown>)) {
      if (!AI_AGENTS.has(agent) || (rule !== 'allow' && rule !== 'block' && rule !== null)) return null;
      clean[agent] = rule;
    }
    if (Object.keys(clean).length === 0) return null;
    return { id: value.id, type: 'set_ai_crawler_rules', payload: { rules: clean } };
  }

  if (value.type === 'set_schema') {
    const types = payload.types;
    if (!Array.isArray(types) || !types.every((type) => type === 'Organization' || type === 'WebSite')) return null;
    const sameAs = Array.isArray(payload.sameAs) ? payload.sameAs : [];
    if (!sameAs.every((url) => typeof url === 'string' && url.startsWith('https://'))) return null;
    return { id: value.id, type: 'set_schema', payload: { types: types as Array<'Organization' | 'WebSite'>, sameAs: sameAs as string[] } };
  }

  if (value.type === 'set_social_tags') {
    if (typeof payload.enabled !== 'boolean') return null;
    // The only share-image instruction an inverse may carry is "remove the card".
    if (payload.shareImage === null) return { id: value.id, type: 'set_social_tags', payload: { enabled: payload.enabled, shareImage: null } };
    return { id: value.id, type: 'set_social_tags', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_schema_repair') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_schema_repair', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_page_social_images') {
    // Only the undo of a creation: the pages whose cards are taken away.
    if (!Array.isArray(payload.remove) || payload.remove.length === 0 || payload.remove.length > 200) return null;
    if (!payload.remove.every((id) => Number.isInteger(id) && (id as number) > 0)) return null;
    return { id: value.id, type: 'set_page_social_images', payload: { remove: payload.remove as number[] } };
  }

  if (value.type === 'set_thin_term_noindex') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_thin_term_noindex', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_meta_fallback') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_meta_fallback', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_favicon') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_favicon', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_hreflang_default') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_hreflang_default', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_viewport') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_viewport', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_title_fallback') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_title_fallback', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_indexnow') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_indexnow', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_crawl_traps') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_crawl_traps', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_conditional_get') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_conditional_get', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_archive_noindex') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_archive_noindex', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_page_language') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_page_language', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_h1_fallback') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_h1_fallback', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_article_signals') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_article_signals', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_sitemap') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_sitemap', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_canonical') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_canonical', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_page_schema') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_page_schema', payload: { enabled: payload.enabled } };
  }

  if (value.type === 'set_page_jsonld') {
    if (typeof payload.postId !== 'number' || !Number.isInteger(payload.postId) || payload.postId <= 0) return null;
    if (payload.key !== 'FAQPage' && payload.key !== 'LocalBusiness') return null;
    const old = payload.jsonld;
    if (old !== null && (typeof old !== 'object' || Array.isArray(old))) return null;
    return {
      id: value.id,
      type: 'set_page_jsonld',
      payload: { postId: payload.postId, key: payload.key, jsonld: old as Record<string, unknown> | null, restore: true },
    };
  }

  if (value.type === 'set_image_alt') {
    if (typeof payload.attachmentId !== 'number' || !Number.isInteger(payload.attachmentId) || payload.attachmentId <= 0) return null;
    const old = payload.alt;
    if (old !== null && (typeof old !== 'string' || old.length > 2000)) return null;
    return { id: value.id, type: 'set_image_alt', payload: { attachmentId: payload.attachmentId, alt: old, restore: true } };
  }

  if (value.type === 'set_redirect') {
    const site = (v: unknown): v is string => typeof v === 'string' && /^\/(?!\/)[^\\\s]{0,299}$/.test(v);
    if (!site(payload.from)) return null;
    const to = payload.to;
    if (to !== null && !site(to)) return null;
    return { id: value.id, type: 'set_redirect', payload: { from: payload.from, to: to as string | null, restore: true } };
  }

  if (value.type === 'set_attachment_pages') {
    if (typeof payload.enabled !== 'boolean') return null;
    return { id: value.id, type: 'set_attachment_pages', payload: { enabled: payload.enabled, restore: true } };
  }

  if (value.type === 'set_search_visibility') {
    if (typeof payload.visible !== 'boolean') return null;
    return { id: value.id, type: 'set_search_visibility', payload: { visible: payload.visible, restore: true } };
  }

  if (value.type === 'set_heading_fix') {
    if (typeof payload.enabled !== 'boolean') return null;
    const css = cleanHeadingCss(payload.css);
    if (css === null) return null;
    return { id: value.id, type: 'set_heading_fix', payload: { enabled: payload.enabled, css } };
  }

  if (value.type === 'set_seo_meta') {
    if (typeof payload.postId !== 'number' || !Number.isInteger(payload.postId) || payload.postId <= 0) return null;
    const meta: { postId: number; restore: true; title?: string | null; description?: string | null } = { postId: payload.postId, restore: true };
    for (const field of ['title', 'description'] as const) {
      if (!(field in payload)) continue;
      if (!optionalText(payload[field], 2000)) return null;
      meta[field] = payload[field] as string | null;
    }
    if (!('title' in meta) && !('description' in meta)) return null;
    return { id: value.id, type: 'set_seo_meta', payload: meta };
  }

  return null;
}

/**
 * A run can be undone when the connector returned a valid inverse. That only
 * happens when it applied the change, so this includes runs recorded as
 * `failed` because live verification failed afterwards (e.g. a CDN still
 * serving cached headers): WordPress was modified and must stay undoable.
 */
function isUndoable(run: RollbackCandidate): boolean {
  return (run.status === 'applied' || run.status === 'failed') && parseRollbackRequest(run.rollbackPayload) !== null;
}

const newestFirst = (a: RollbackCandidate, b: RollbackCandidate) =>
  new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();

export interface RollbackBlock {
  runId: string;
  /** Newer, still-applied runs of the same fixer that must be undone first. */
  newerRunIds: string[];
}

/**
 * Plan an undo of `selected`. Inverses are full snapshots of the fixer's state
 * before that run, so replaying one while a newer run of the same fixer is
 * still applied would also wipe the newer change. `siteRuns` (every run of
 * those fixers on the site) lets us refuse that instead of corrupting state.
 */
export function planRollback(
  selected: ReadonlyArray<RollbackCandidate>,
  siteRuns: ReadonlyArray<RollbackCandidate> = selected,
): {
  planned: PlannedRollback[];
  notReversible: string[];
  blocked: RollbackBlock[];
} {
  const selectedIds = new Set(selected.map((run) => run.id));
  const candidates = selected.filter((run) => run.status === 'applied' || run.status === 'failed');
  const notReversible = candidates.filter((run) => !isUndoable(run)).map((run) => run.id);
  const undoable = candidates.filter(isUndoable).sort(newestFirst);

  const blocked: RollbackBlock[] = [];
  for (const run of undoable) {
    const startedAt = new Date(run.startedAt).getTime();
    const newerRunIds = siteRuns
      .filter(
        (other) =>
          other.actionId === run.actionId &&
          !selectedIds.has(other.id) &&
          isUndoable(other) &&
          new Date(other.startedAt).getTime() > startedAt,
      )
      .map((other) => other.id);
    if (newerRunIds.length > 0) blocked.push({ runId: run.id, newerRunIds });
  }

  return {
    planned: blocked.length > 0
      ? []
      : undoable.map((run) => ({ runId: run.id, request: parseRollbackRequest(run.rollbackPayload)! })),
    notReversible,
    blocked,
  };
}

export const HEADING_CSS_MAX = 16_000;

/**
 * CSS for the demoted headings, the same rules the connector applies: plain text without "<"
 * (it cannot close the style element), no @import, no expression(), no javascript:, capped in
 * size, and only rules for `h2.gs360-h1`. Null when it breaks any of these.
 */
export function cleanHeadingCss(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > HEADING_CSS_MAX) return null;
  if (/[<\\]|@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(value)) return null;
  if (!value.includes('h2.gs360-h1')) return null;
  return value;
}
