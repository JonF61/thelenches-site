// worker/src/admin/draft.js
// The panel's Newsletter draft: reads the "Newsletter draft" tab that
// scripts/newsletter/draft.js rewrites (newsletter-draft.yml), and serves its copy of the
// next issue on its own page (/admin/draft), shown in a frame on the panel. Read-only, apart
// from Refresh, which only asks GitHub to run newsletter-draft.yml (it sends nothing).
//   draftMeta(rows)   { as_of, issue_date, mode, status, subject, items, ... } from the tab
//   draftHtml(rows)   the issue's html (the html_N cells joined, base64, inflated)
//   draftPage(html)   the Response for /admin/draft: no scripts, images from our sites only,
//                     links open in a new tab, framed by the panel only

import { SITES } from '../sites.js';

export const DRAFT_TAB = 'Newsletter draft';
export const DRAFT_RANGE = `'${DRAFT_TAB}'!A1:B80`;
// Enough rows for every META_KEYS row (draft.js writes them first, then html_N). It was A1:B13
// until 5 Nov, which cut off hash / send_mode / send_count, so after Refresh or a Test send the
// panel's newer copy of the meta hid Send to all.
export const DRAFT_META_RANGE = `'${DRAFT_TAB}'!A1:B40`;
// (A1:B40 since 16 Dec: the subject_* rows added five.)
const META_KEYS = ['as_of', 'issue_date', 'mode', 'status', 'subject', 'subject_start', 'subject_own', 'subject_auto', 'subject_options', 'items', 'events', 'notices', 'roads', 'elsewhere', 'held', 'cutoff',
  'subscribers', 'built_at', 'tested_at', 'hash', 'send_mode', 'send_count'];
const NUMBERS = new Set(['items', 'events', 'notices', 'roads', 'elsewhere', 'held', 'subscribers', 'send_count']);

const str = (v) => String(v ?? '').trim();
const pairs = (rows) => (rows || []).slice(1).filter((r) => str(r[0])).map((r) => [str(r[0]), String(r[1] ?? '')]);

export function draftMeta(rows) {
  const out = {};
  for (const [k, v] of pairs(rows)) if (META_KEYS.includes(k)) out[k] = NUMBERS.has(k) ? Number(v) || 0 : str(v);
  return out.as_of ? out : null;
}

export async function draftHtml(rows) {
  const parts = pairs(rows).filter(([k]) => /^html_\d+$/.test(k))
    .sort((a, b) => Number(a[0].slice(5)) - Number(b[0].slice(5))).map(([, v]) => v.trim());
  if (!parts.length) return '';
  const bytes = Uint8Array.from(atob(parts.join('')), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).text();
}

// Pictures from every site's own address (17 Nov: Harvington's issue links its pictures at
// harvingtonvillage.org.uk, which a Lenches-only rule hid in the panel's draft).
export const DRAFT_IMG_SRC = `img-src ${[...new Set(Object.values(SITES).map((c) => { try { return new URL(String(c.url || '')).origin; } catch { return ''; } }).filter(Boolean))].join(' ')} data:`;

const DRAFT_CSP = [
  "default-src 'none'", DRAFT_IMG_SRC, "style-src 'unsafe-inline'",
  "form-action 'none'", "frame-ancestors 'self'", 'sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox',
].join('; ');

const EMPTY = '<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Newsletter draft</title></head>'
  + '<body style="font-family:system-ui,sans-serif;color:#555;padding:24px">No draft yet. Tap Refresh on the panel; it takes a minute or two.</body></html>';

// Links open in a new tab (the frame never navigates away).
export function draftPage(html) {
  const body = html ? (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}<base target="_blank">`) : `<base target="_blank">${html}`) : EMPTY;
  return new Response(body, {
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex',
      'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN',
      'content-security-policy': DRAFT_CSP,
    },
  });
}
