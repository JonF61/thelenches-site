// Edit page +1 / -1 on a Recommend button (1 Dec, Jon: "recommend places multiple times, only me";
// he also wanted to be able to reduce a count). POST /admin/api/recommend-adjust { kind, entry,
// delta: 1 | -1 } -> decide() rec_adj with a fresh Recommendations row id -> recommend.yml action
// "adjust" (scripts/recommend): appends a row "added" / "removed" (no address, key "jon-<id>"),
// then the counts job rewrites recommends.json and builds the site. A -1 never takes a count
// below 0 (scripts/recommend countsFrom). Only behind Cloudflare Access (/admin).
import { decide } from '../core.js';
import { listedEntry, newId } from '../recommend.js';

const fail = (status, error) => ({ ok: false, status, error });

export async function adjustRecommendation(env, body, { send = decide, now = Date.now() } = {}) {
  const kind = String((body && body.kind) || '');
  const entry = String((body && body.entry) || '');
  const delta = Number(body && body.delta);
  if (delta !== 1 && delta !== -1) return fail(400, 'Delta must be +1 or -1');
  const listed = listedEntry(kind, entry, env.SITE);
  if (!listed) return fail(400, 'Not a listed entry on this site');
  const id = newId(now);
  const b = delta > 0 ? '+1' : '-1';
  if (!(await send(env, { a: 'rec_adj', i: id, k: kind, n: entry, b }))) return fail(502, 'GitHub did not accept the change. Nothing has changed: try again.');
  return { ok: true, id, kind, entry, delta, message: `${b} saved for ${listed.name || entry}.` };
}
