// worker/src/forms.js
// Shared helpers for the public forms (sign-up, Recommend, Suggest a tradesperson / somewhere
// to eat, form-failure reports): the site's own origin and its www / http twins, London time
// stamps, Cloudflare Turnstile, the per-IP rate limit, and the plain-page / JSON replies.
// Until 18 Dec 2026 these lived in feedback.js beside the reader feedback form ("Suggest an
// update" on every page), which Jon retired that day: readers email us instead.

// Fallback limit when a form's rate-limit binding is missing (per Worker instance only).
const MEMORY_LIMIT = 5;
const MEMORY_WINDOW_MS = 10 * 60 * 1000;
export const TURNSTILE_VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const TZ = 'Europe/London';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export function siteOrigin(env) {
  if (env.FORM_ORIGIN) return env.FORM_ORIGIN;
  try { return new URL(String(env.SITE_URL || '')).origin; } catch { return ''; }
}

// A form posted from the site's own www address (e.g. https://www.harvingtonvillage.org.uk)
// is the same site (22 Nov 2026: a Harvington sign-up failed with Safari's "Load failed"
// because the reply allowed only the address without www). The env then answers that
// origin for CORS and the origin check; anything else is unchanged.
// 27 Nov 2026: the same goes for http:// (the Facebook app sent http://harvingtonvillage.org.uk).
export function formEnv(env, request) {
  const site = siteOrigin(env);
  const sent = request && request.headers.get('origin');
  if (!site || !sent || sent === site) return env;
  let a; let b;
  try { a = new URL(site); b = new URL(sent); } catch { return env; }
  const bare = (h) => h.toLowerCase().replace(/^www\./, '');
  const same = /^https?:$/.test(b.protocol) && !b.port && bare(b.hostname) === bare(a.hostname)
    && `${b.protocol}//${b.host}` === sent;
  return same ? Object.assign(Object.create(env), { FORM_ORIGIN: sent }) : env;
}

export function londonStamp(ms) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms)) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

// Cloudflare Turnstile. Returns true only for a token Cloudflare confirms.
export async function verifyTurnstile(env, token, ip, fetchImpl = fetch) {
  // Already checked by formsite.js (an unrecognised origin whose check passed on our site).
  if (env && env.TURNSTILE_OK === true) return true;
  const secret = String(env.TURNSTILE_SECRET || '');
  const response = String(token || '');
  if (!secret || !response || response.length > 2048) return false;
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', response);
  if (ip) form.append('remoteip', ip);
  try {
    const r = await fetchImpl(TURNSTILE_VERIFY, { method: 'POST', body: form });
    if (!r.ok) return false;
    const j = await r.json();
    return j && j.success === true;
  } catch (e) {
    console.error(`Turnstile check failed: ${e.message}`);
    return false;
  }
}

const memoryHits = new Map(); // ip -> [ms, ...]

export function resetMemoryLimit() { memoryHits.clear(); }

// True when this IP may submit now. The form's binding (wrangler.toml, e.g. SIGNUP_LIMITER)
// counts across Cloudflare; without it, a per-instance memory count still stops a quick burst.
export async function allowed(env, ip, now = Date.now(), binding) {
  const ipKey = ip || 'unknown';
  const key = `${binding}|${ipKey}`;
  const limiter = env[binding];
  if (limiter && typeof limiter.limit === 'function') {
    try {
      const { success } = await limiter.limit({ key: ipKey });
      if (!success) return false;
    } catch (e) {
      console.error(`Rate limiter failed: ${e.message}`);
    }
  }
  const hits = (memoryHits.get(key) || []).filter((t) => now - t < MEMORY_WINDOW_MS);
  if (hits.length >= MEMORY_LIMIT) {
    memoryHits.set(key, hits);
    return false;
  }
  hits.push(now);
  memoryHits.set(key, hits);
  if (memoryHits.size > 5000) memoryHits.clear();
  return true;
}

/* ----------------------------------------------------------- responses -- */

export function plainPage(env, title, text, back, status) {
  const backLink = back ? `<p><a href="${esc(back)}">Back to the page</a></p>` : '';
  const html = `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",Arial,sans-serif;background:#F6F1E4;color:#2b2b2b;margin:0;padding:24px}
main{max-width:520px;margin:40px auto;background:#fff;border-radius:10px;padding:24px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
h1{color:#3F5233;font-size:1.3rem;margin-top:0}a{color:#3F5233}
</style></head><body><main><h1>${esc(title)}</h1><p>${esc(text)}</p>${backLink}</main></body></html>`;
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}

export function reply(env, js, { ok, status = 200, title, message, back }) {
  if (js) {
    const origin = siteOrigin(env);
    return new Response(JSON.stringify({ ok, message }), {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...(origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
      },
    });
  }
  return plainPage(env, title || (ok ? 'Thank you' : 'Not sent'), message, back, status);
}
