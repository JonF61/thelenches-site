module.exports = async function (eleventyConfig) {
  // Eleventy v3 is ESM; load the RenderPlugin from this CommonJS config via import()
  const { RenderPlugin } = await import("@11ty/eleventy");
  eleventyConfig.addPlugin(RenderPlugin); // {% renderFile %} for src/_includes/guidelines.md

  // Two sites, one repo (16 Nov 2026): the SITE env picks sites/<site>/ as the input (pages,
  // _data/*.json, items/, images/); layouts, style.css and the computed data in src/_data/*.js
  // are shared by every site (lib/site.js).
  const { SITE_REL } = require("./lib/site.js");
  const fs = require("fs");
  const path = require("path");
  // Never-list (lib/neverlist.json; Jon, 25 Nov 2026): a business on it in any site's trades or
  // Where to eat data stops the build, so it can't quietly reappear on either site.
  {
    const { listedProblems } = require("./lib/neverlist.js");
    const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
    const bad = [];
    for (const s of fs.readdirSync("sites")) {
      for (const p of listedProblems(read(`sites/${s}/_data/trades.json`), read(`sites/${s}/_data/eat.json`))) bad.push(`${s} ${p}`);
    }
    if (bad.length) throw new Error(`On the never-list (lib/neverlist.json), take it out: ${bad.join("; ")}`);
  }
  for (const f of fs.readdirSync(path.join(__dirname, "src/_data")).filter((n) => n.endsWith(".js")).sort()) {
    eleventyConfig.addGlobalData(f.replace(/\.js$/, ""), require(`./src/_data/${f}`));
  }

  eleventyConfig.addPassthroughCopy({ "src/style.css": "style.css" });
  eleventyConfig.addPassthroughCopy({ [`${SITE_REL}/images`]: "images" });
  // Shared hand-written items (17 Nov 2026): another site's event, notice or regular activity shown
  // here brings its picture (and the newsletter's JPEG copy) from that site's images, unless this
  // site has a file of that name already.
  {
    const { loadWhatson, siteOf } = require("./lib/whatson.js");
    const w = loadWhatson({ all: true });
    const copies = {};
    for (const it of [...w.events, ...w.notices, ...w.regularsPage]) {
      const from = siteOf(it);
      const url = String((it.image && it.image.url) || "");
      if (!from || !/^\/images\/[\w./-]+$/.test(url) || url.includes("..")) continue;
      for (const rel of new Set([url, url.replace(/\.webp$/, ".jpg")])) {
        const src = `sites/${from}${rel}`;
        if (fs.existsSync(path.join(__dirname, src)) && !fs.existsSync(path.join(__dirname, SITE_REL, rel))) copies[src] = rel.slice(1);
      }
    }
    // Every other site's item pictures too (18 Nov 2026): a built newsletter is frozen, so an
    // issue can still show a shared item after its file is deleted; its picture must stay served.
    const { SITES } = require("./lib/site.js");
    const ownItems = path.join(__dirname, SITE_REL, "images/items");
    for (const other of SITES.filter((s) => `sites/${s}` !== SITE_REL)) {
      const dir = path.join(__dirname, "sites", other, "images/items");
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (!/^[\w.-]+\.(webp|jpe?g|png)$/i.test(name) || fs.existsSync(path.join(ownItems, name))) continue;
        copies[`sites/${other}/images/items/${name}`] = `images/items/${name}`;
      }
    }
    // Library photos tagged for an event (22 Dec 2026; lib/photolibrary.js): shown on this site too.
    for (const p of require("./lib/photolibrary.js").eventPhotos()) {
      if (!/^\/images\/photos\/[\w-]+\.webp$/.test(String(p.src))) continue;
      for (const rel of [p.src, p.src.replace(/\.webp$/, ".jpg")]) {
        const src = `sites/lenches${rel}`;
        if (!fs.existsSync(path.join(__dirname, SITE_REL, rel)) && fs.existsSync(path.join(__dirname, src))) copies[src] = rel.slice(1);
      }
    }
    if (Object.keys(copies).length) eleventyConfig.addPassthroughCopy(copies);
  }
  // Hand-written items (sites/<site>/items/, read by src/_data/whatson.js): rebuild on change when serving
  eleventyConfig.addWatchTarget(`${SITE_REL}/items/`);
  // A site's own submission guidelines (sites/<site>/guidelines.md) are rendered inside its Contact page, never as a page of their own.
  eleventyConfig.ignores.add(`${SITE_REL}/guidelines.md`);
  eleventyConfig.addWatchTarget("src/");

  // Today in Europe/London as YYYY-MM-DD, so dates compare as plain strings
  const today = () =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

  const fmt = (iso, opts) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }).format(
      new Date(iso + "T12:00:00Z")
    );

  // Drop finished events, sort the rest soonest-first
  // Where to eat (27 Nov 2026, Jon): straight-line miles between two points, to the nearest half mile.
  eleventyConfig.addFilter("milesBetween", (a, b) => {
    if (!a || !b || a.lat == null || b.lat == null) return null;
    const r = (x) => (x * Math.PI) / 180;
    const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
    const miles = 3958.8 * 2 * Math.asin(Math.sqrt(h));
    return Math.max(0.5, Math.round(miles * 2) / 2);
  });
  eleventyConfig.addFilter("upcoming", (events) => {
    const now = today();
    return (events || [])
      .filter((e) => e.date && (e.endDate || e.date) >= now)
      .sort((a, b) => a.date.localeCompare(b.date));
  });

  // One church's next services from the ARCH rota (services.json dates), for its own page (27 Nov 2026):
  // [{ date, name, time, service, note }], soonest first, at most n.
  eleventyConfig.addFilter("servicesAt", (dates, villages, n = 6) => {
    const now = today();
    // Christmas (1 Dec to 6 Jan; Jon, 2 Dec): 8 services, so Midnight Mass and Christmas Day aren't cut off.
    const md = now.slice(5);
    if (md >= "12-01" || md <= "01-06") n = Math.max(n, 8);
    const out = [];
    for (const d of [...(dates || [])].sort((a, b) => a.date.localeCompare(b.date))) {
      if (d.date < now) continue;
      for (const s of d.services || []) {
        if ((villages || []).includes(s.village)) out.push({ date: d.date, name: d.name, time: s.time, service: String(s.service || "").replace(/\s*@\s*\d+\s*$/, ""), note: s.note });
      }
    }
    return out.slice(0, n);
  });

  // Group an already-sorted event list by month: [{ label: "October 2026", items: [...] }]
  eleventyConfig.addFilter("byMonth", (events) => {
    const groups = [];
    for (const e of events || []) {
      const label = fmt(e.date.slice(0, 7) + "-01", { month: "long", year: "numeric" });
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(e);
      else groups.push({ label, items: [e] });
    }
    return groups;
  });

  // Happy New Year line before the January section of the Events page (20 Dec 2026, Jon):
  // only for the coming January, from 1 Dec to 6 Jan (UK time; the nightly rebuild takes it down).
  eleventyConfig.addFilter("newYearMonth", (label) => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
    const [y, m, d] = today.split("-").map(Number);
    const year = m === 12 ? y + 1 : (m === 1 && d <= 6 ? y : 0);
    return year ? label === `January ${year}` ? year : 0 : 0;
  });

  // Join two lists, e.g. hand-written sites/<site>/items/ items plus pipeline.json items
  eleventyConfig.addFilter("merge", (a, b) => [...(a || []), ...(b || [])]);

  // Edit page "edit everything" (4 Nov): the entry's source key for data-entry (as in
  // scripts/rimmer/fix.js sources(): p:<Pending id> for published submissions, h:events/<file>,
  // h:notices/<file>, r:<index> from lib/whatson.js). '' for official statements (Ask Kryten).
  eleventyConfig.addFilter("entryKey", (item) => {
    if (!item || item.official === true || /^(true|yes)$/i.test(String(item.official || ""))) return "";
    if (item.id) return `p:${item.id}`;
    return require("./lib/whatson.js").entryKeyOf(item);
  });

  // Split a body into paragraphs at blank lines ("\n\n" in the JSON). Returns plain strings,
  // so templates still escape each one; always at least one (possibly empty) paragraph.
  eleventyConfig.addFilter("paras", (text) => {
    const out = String(text || "")
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    return out.length ? out : [""];
  });

  // A notice card's opening and the rest (Notices page, 28 Oct): the opening is the first
  // paragraph cut after the sentence that passes `min` characters, so a long first paragraph
  // folds behind "More" too. Returns [lead, rest paragraphs...]; plain strings, escaped by the template.
  eleventyConfig.addFilter("leadSplit", (text, min = 140) => {
    const ps = String(text || "").split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
    if (!ps.length) return [""];
    const first = ps[0];
    const re = /[.!?](?=\s+[A-Z(‘“"'])/g;
    let m;
    while ((m = re.exec(first))) {
      if (m.index + 1 >= min && first.length - m.index > 40) {
        return [first.slice(0, m.index + 1), first.slice(m.index + 1).trim(), ...ps.slice(1)];
      }
    }
    return ps;
  });

  // Road closures and roadworks (the Roads page; left off Notices): "roads": true on
  // a sites/<site>/items/ notice, or any item linking to one.network (all pipeline roadworks alerts do).
  // Shared with scripts/publish: lib/roads.js.
  const roads = require("./lib/roads.js");
  eleventyConfig.addFilter("roadItems", (items) => (items || []).filter(roads.isRoad));
  eleventyConfig.addFilter("notRoadItems", (items) => (items || []).filter((i) => !roads.isRoad(i)));

  // Roads page: "Closure" or "Roadworks" tag, and the title without a "Road closure —" prefix
  eleventyConfig.addFilter("roadKind", roads.roadKind);
  eleventyConfig.addFilter("roadTitle", roads.roadTitle);
  eleventyConfig.addFilter("roadLinkText", roads.linkText);

  // Roads page map data: one entry per current road item (pipeline, then sites/<site>/items/), with its
  // dates and cached geometry (sites/<site>/_data/roadgeo.json; else a pin at the village). The page's
  // script picks the works active on the chosen day. Plus the home frame and centre.
  eleventyConfig.addFilter("roadMap", (pipeline, whatson, roadgeo) => {
    const now = today();
    const current = (i) => i && i.title && roads.isRoad(i);
    const p = pipeline || {};
    const w = whatson || {};
    const works = roads.dedupeRoads([
      ...[...(p.notices || []), ...(p.news || [])]
        .filter((i) => current(i) && (!i.expires || i.expires >= now))
        .map((i) => roads.mapEntry(i, roadgeo, true)),
      ...[...(w.notices || []), ...(w.news || [])]
        .filter(current)
        .map((i) => roads.mapEntry(i, roadgeo, false)),
    ]);
    return { home: roads.HOME_BOUNDS, centre: roads.HOME_CENTRE, works };
  });

  // Split road items by start date ("start", else "date"): { now: started or undated,
  // soon: starting after today }. Works whose last day (roads.endOf: "end", else a date in the
  // text) has passed are left out, and the same works reported twice are shown once (3 Nov).
  eleventyConfig.addFilter("roadSplit", (items) => {
    const now = today();
    const from = (i) => i.start || i.date || "";
    const list = roads.dedupeRoads(items).filter((i) => { const e = roads.endOf(i); return !e || e >= now; })
      .sort((a, b) => from(a).localeCompare(from(b)));
    return {
      now: list.filter((i) => !from(i) || from(i) <= now),
      soon: list.filter((i) => from(i) && from(i) > now),
    };
  });

  // All current notices, roads included: pipeline (newest first) then sites/<site>/items/ (by "order").
  // "news" lists are read as notices (the News page was retired 21 Oct 2026; pipeline.json
  // drops "news" on its next publish run, sites/<site>/items/ has none).
  eleventyConfig.addFilter("allNotices", (pipeline, whatson) => {
    const now = today();
    const p = pipeline || {};
    const w = whatson || {};
    return [...(p.notices || []), ...(p.news || []), ...(w.notices || []), ...(w.news || [])]
      .filter((i) => i && i.title && (!i.expires || i.expires >= now))
      // "pinned": true (hand-written notices) goes first, before pipeline items (10 Nov).
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  });

  // Home page: notices added (approved) in the last 7 days. Pipeline items carry "added";
  // hand-written sites/<site>/items/ notices count only if given one.
  eleventyConfig.addFilter("newThisWeek", (items) => {
    const d = new Date(today() + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 6);
    const from = d.toISOString().slice(0, 10);
    return (items || []).filter((i) => i.added && i.added >= from && i.added <= today()).length;
  });

  // News page, for a site that sets newFirst: notices new this week (as newThisWeek) first, newest
  // added first, then the rest in their usual order; pinned ones stay on top (both sites, Jon 22 Nov 2026).
  eleventyConfig.addFilter("newFirst", (items) => {
    const d = new Date(today() + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 6);
    const from = d.toISOString().slice(0, 10);
    const isNew = (i) => i.added && i.added >= from && i.added <= today();
    const list = items || [];
    // Pinned notices keep their place at the very top.
    const pinned = list.filter((i) => i.pinned);
    const rest = list.filter((i) => !i.pinned);
    const fresh = rest.filter(isNew).sort((a, b) => (a.added < b.added ? 1 : a.added > b.added ? -1 : 0));
    return pinned.concat(fresh, rest.filter((i) => !isNew(i)));
  });

  // Home page: next collection for the first area in bins.json, or null when the calendar
  // has run out. { area, date, bins: ["green", "brown"] }
  // Next bin collection for each collection day (areas grouped by offset, in bins.json order):
  // [{ label, date, bins }]. label is the village, or "<first> & others" for a group of
  // three or more. Build-time fallback only: the home page script recalculates it in the
  // browser with the bins page's rule (a collection counts until 10am on the day).
  eleventyConfig.addFilter("nextBins", (bins) => {
    const groups = [];
    for (const a of (bins && bins.areas) || []) {
      const off = Number(a.offset) || 0;
      let g = groups.find((x) => x.offset === off);
      if (!g) groups.push((g = { offset: off, villages: [] }));
      g.villages.push(a.name);
    }
    const now = today();
    const sorted = ((bins && bins.collections) || []).slice().sort((a, b) => a.date.localeCompare(b.date));
    const out = [];
    for (const g of groups) {
      for (const c of sorted) {
        const mv = c.moved && c.moved[String(g.offset)]; // council-moved date (Christmas)
        const d = new Date((mv || c.date) + "T12:00:00Z");
        if (!mv) d.setUTCDate(d.getUTCDate() + g.offset);
        const date = d.toISOString().slice(0, 10);
        if (date >= now) {
          const label = g.villages.length > 2 ? `${g.villages[0]} & others` : g.villages.join(" & ");
          out.push({ label, date, bins: c.bins || [] });
          break;
        }
      }
    }
    return out;
  });

  eleventyConfig.addFilter("isArray", (v) => Array.isArray(v));

  // What to do if… call button: { ref } takes its number from health.json numbers (one copy of
  // each number); a ref that isn't there stops the build rather than showing a blank button.
  eleventyConfig.addFilter("callNumber", (c, numbers) => {
    if (!c.ref) return c.number;
    const n = (numbers || []).find((x) => x.label === c.ref);
    if (!n) throw new Error(`whattodo.json: no health.json number labelled "${c.ref}"`);
    return n.number;
  });

  // bins.json trimmed for the home page script: areas, and collections from a week before the build
  eleventyConfig.addFilter("binsSoon", (bins) => {
    const from = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    return {
      areas: (bins && bins.areas) || [],
      collections: ((bins && bins.collections) || []).filter((c) => c.date >= from).slice(0, 12),
    };
  });

  // "green and brown"
  eleventyConfig.addFilter("andList", (list) => {
    const l = (list || []).map(String);
    return l.length > 1 ? l.slice(0, -1).join(", ") + " and " + l[l.length - 1] : l[0] || "";
  });

  // Illustrated fallback tile for an event with no image (Events page only; lib/tiles.js)
  const { tileSvg } = require("./lib/tiles.js");
  eleventyConfig.addFilter("tileSvg", tileSvg);

  // Standing image for a recurring event: the event's own image if it has one, else the
  // first photos.json item with a target "event:<key>" whose key appears in the title
  // (letters and digits only, so "event:gloquiz" matches "Glo-Quiz — The Lenches Club").
  // Set in the Photos tab: status approved, target event:<key>. Returns { url, alt } or null.
  const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const libraryEventPhotos = require("./lib/photolibrary.js").eventPhotos();
  eleventyConfig.addFilter("eventImage", (e, photos) => {
    if (e && e.image && e.image.url) return e.image;
    const title = squash(e && e.title);
    if (!title) return null;
    // photos: this site's photos.json; then the shared library's event photos (lib/photolibrary.js).
    for (const p of [...(photos || []), ...libraryEventPhotos]) {
      for (const t of p.targets || []) {
        const m = String(t).match(/^event:(.+)$/);
        if (m && squash(m[1]) && title.includes(squash(m[1])) && p.src) {
          return { url: p.src, alt: p.alt || "" };
        }
      }
    }
    return null;
  });

  // Link previews (6 Dec 2026, Jon): an event page's og:image is the event's own picture, as an
  // absolute URL, using the JPEG copy of a .webp where one sits beside it (WhatsApp and some
  // others don't show WebP previews). Empty = base.njk falls back to the site's picture.
  eleventyConfig.addFilter("eventOgImage", (img, siteUrl) => {
    if (!img || !img.url) return "";
    let url = String(img.url);
    if (/^https?:\/\//.test(url)) return url;
    if (!url.startsWith("/")) return "";
    if (/\.webp$/i.test(url)) {
      const jpg = url.replace(/\.webp$/i, ".jpg");
      const rel = jpg.replace(/^\//, "");
      if (require("./lib/whatson.js").imageFile(jpg) || fs.existsSync(path.join("src", rel))) url = jpg;
    }
    return String(siteUrl || "").replace(/\/$/, "") + url;
  });

  // schema.org JSON-LD for search engines (lib/schema.js): the site on the home page, and the
  // Events page's upcoming events (ids as the page anchors, images as eventImage).
  const schema = require("./lib/schema.js");
  eleventyConfig.addFilter("siteLd", (site) => schema.ldJson(schema.siteSchema(site)));
  eleventyConfig.addFilter("eventsLd", (events, photos, site) => {
    const slugify = eleventyConfig.getFilter("slugify");
    const imageOf = eleventyConfig.getFilter("eventImage");
    const seen = new Set();
    const list = (events || []).filter((e) => {
      const id = slugify("ev-" + e.date + "-" + e.title);
      return e.title && !seen.has(id) && seen.add(id);
    }).map((e) => {
      const img = imageOf(e, photos);
      return schema.eventSchema(e, { siteUrl: site.url, url: eventUrl(e, site.url), image: (img && img.url) || site.ogImage, area: site.name });
    });
    return schema.ldJson({ "@context": "https://schema.org", "@graph": list });
  });

  // True for items in the five Lenches ("Lenches" badge on Events; lib/lenches.js)
  const { inLenches } = require("./lib/lenches.js");
  eleventyConfig.addFilter("inLenches", inLenches);
  const { placeLabel } = require("./lib/placelabel.js");
  eleventyConfig.addFilter("placeLabel", placeLabel);
  // A cancelled or postponed event: no "Add to" calendar links (lib/anchors.js; 10 Dec 2026, Rimmer).
  eleventyConfig.addFilter("isCancelled", (t) => require("./lib/anchors.js").isCancelled(t));
  // Prefilled Google Calendar page for an event (Events page, beside the .ics download; 5 Nov 2026).
  eleventyConfig.addFilter("googleCal", (e, siteUrl) => {
    const { googleCalendarUrl } = require("./lib/ics.js");
    return googleCalendarUrl(e, { url: eventUrl(e, siteUrl) });
  });

  // A page per event (SEO step 1, 26 Nov 2026; lib/eventpage.js), on a site whose site.json has
  // "eventPages": true. eventUrl: the page, else the Events-page anchor as before.
  const EP = require("./lib/eventpage.js");
  const EVENT_PAGES = require("./lib/site.js").siteConfig().eventPages === true;
  function eventUrl(e, siteUrl) {
    if (EVENT_PAGES) return `${siteUrl}${EP.eventPath(e)}`;
    return `${siteUrl}/events/#${require("./lib/anchors.js").slug("ev-" + e.date + "-" + e.title)}`;
  }
  // This weekend page (SEO step 4, 26 Nov 2026; lib/weekend.js). The list argument is ignored by
  // weekendRange (it takes only today) so templates can chain it from the event list.
  const WK = require("./lib/weekend.js");
  eleventyConfig.addFilter("weekendGroups", (events) => WK.weekendGroups(events, today()));
  eleventyConfig.addFilter("weekendList", (events) => WK.weekendEvents(events, today()));
  eleventyConfig.addFilter("weekendRange", () => WK.weekendFor(today()));
  eleventyConfig.addFilter("dayMonth", (iso) => fmt(iso, { day: "numeric", month: "long" }));
  eleventyConfig.addFilter("eventPath", (e) => (EVENT_PAGES ? EP.eventPath(e) : ""));
  eleventyConfig.addFilter("eventPlace", (e) => EP.placeLine(e));
  eleventyConfig.addFilter("eventTime", (e) => EP.timeText(e));
  eleventyConfig.addFilter("eventPast", (e) => EP.isPast(e, today()));
  // '' or 'past', for front matter (a computed "false" would be a truthy string).
  eleventyConfig.addFilter("eventPastFlag", (e) => (EP.isPast(e, today()) ? "past" : ""));
  // Shared events have a page on both sites (26 Nov 2026, Jon): each copy tells Google the main one
  // is on the site the item came from (a hand-written item's _site, a published item's "from", set by
  // scripts/publish for the other Sheet's rows), when that site has event pages; else this page.
  eleventyConfig.addFilter("eventCanonical", (e) => {
    const from = (e && (e._site || e.from)) || "";
    const SITES = require("./lib/site.js");
    if (!from || from === SITES.SITE) return "";
    let cfg;
    try { cfg = SITES.siteConfigFor(from); } catch { return ""; }
    if (!cfg || cfg.eventPages !== true || !cfg.url) return "";
    return `${String(cfg.url).replace(/\/$/, "")}${EP.eventPath(e)}`;
  });
  // Search-result description: date, time and place, then the start of the body (about 155 characters).
  eleventyConfig.addFilter("eventDescription", (e) => {
    const when = [fmt(e.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(",", ""), EP.timeText(e)].filter(Boolean).join(", ");
    const lead = `${when}. ${EP.placeLine(e) ? EP.placeLine(e) + ". " : ""}`;
    let body = String(e.body || "").replace(/\s+/g, " ").trim();
    const room = Math.max(40, 158 - lead.length);
    if (body.length > room) body = body.slice(0, body.lastIndexOf(" ", room - 1)).replace(/[.,;:]$/, "") + "…";
    return (lead + body).replace(/"/g, "'");
  });
  eleventyConfig.addFilter("moreEvents", (e, events, n = 3) => EP.moreEvents(e, events, today(), n));
  eleventyConfig.addFilter("eventLd", (e, photos, site) => {
    const img = eleventyConfig.getFilter("eventImage")(e, photos);
    return schema.ldJson({ "@context": "https://schema.org", ...schema.eventSchema(e, {
      siteUrl: site.url, url: eventUrl(e, site.url), image: (img && img.url) || site.ogImage, area: site.name }) });
  });

  // Drop pipeline notices past their expiry date (between publish runs)
  eleventyConfig.addFilter("current", (items) => {
    const now = today();
    return (items || []).filter((i) => !i.expires || i.expires >= now);
  });

  // "Fri" / "31" / "Jul" for the date block
  // Planning page map links (lib/planning.js mapUrl; 25 Nov 2026).
  eleventyConfig.addFilter("planningMap", (loc) => require("./lib/planning").mapUrl(loc));
  // Planning page (25 Nov 2026): new-homes badge, an open application's stage line and the top counts.
  const ukToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  eleventyConfig.addFilter("planningHomes", (e) => { const P = require("./lib/planning"); const n = P.homesIn(e.proposal, e.ref); return n ? P.homesLabel(e.proposal, n) : ""; });
  eleventyConfig.addFilter("planningStatus", (e) => require("./lib/planning").openStatus(e, ukToday()));
  eleventyConfig.addFilter("planningCounts", (open) => {
    const P = require("./lib/planning"); const t = ukToday(); const list = (open || []).filter((e) => !e.decisionDate);
    const homes = list.filter((e) => e.homes);
    return { total: list.length, withHomes: homes.length, homes: homes.reduce((n, e) => n + e.homes, 0), comments: list.filter((e) => P.commentsOpen(e, t)).length };
  });

  // Comments close soon box and the Home line (28 Nov 2026, Jon; lib/planning.js closingSoon).
  eleventyConfig.addFilter("planningClosing", (open) => require("./lib/planning").closingSoon(open, ukToday()));
  eleventyConfig.addFilter("planningCommentCounts", (open) => require("./lib/planning").commentCounts(open, ukToday()));
  eleventyConfig.addFilter("planningMapPoints", (data) => require("./lib/planning").mapPoints(data, ukToday()));
  eleventyConfig.addFilter("planningCommittee", (open) => require("./lib/planning").atCommittee(open, ukToday()));
  eleventyConfig.addFilter("planningDaysLeft", (n) => require("./lib/planning").daysLeftText(n));

  eleventyConfig.addFilter("dateParts", (iso) => ({
    dow: fmt(iso, { weekday: "short" }),
    day: fmt(iso, { day: "numeric" }),
    mon: fmt(iso, { month: "short" }),
  }));

  // "Sat 24 Oct"
  // Seasonal corner (seasonal-corner.njk): which of n versions a page gets, from a hash of its URL,
  // so neighbouring pages usually differ but each page always shows the same one.
  eleventyConfig.addFilter("pickOf", (url, n) => {
    let h = 0;
    for (const ch of String(url || "/")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h % n;
  });

  eleventyConfig.addFilter("shortDate", (iso) =>
    fmt(iso, { weekday: "short", day: "numeric", month: "short" })
  );

  // Where each published photo appears (slug -> page links), for the admin panel's
  // "On the website" links: _site/photo-pages.json, public facts only (lib/photopages.js)
  const { photoPages, eventEnds } = require("./lib/photopages.js");
  eleventyConfig.on("eleventy.after", ({ results, dir, directories }) => {
    // directories.output follows --output (dir.output stays the config's "_site").
    const outDir = (directories && directories.output) || dir.output;
    const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, SITE_REL, "_data", f), "utf8")); } catch { return d; } };
    const photos = readJson("photos.json", []);
    const out = photoPages(results, photos.map((p) => p.slug));
    out.eventEnds = eventEnds(require("./lib/whatson.js").loadWhatson({ all: true }).events);
    fs.writeFileSync(path.join(outDir, "photo-pages.json"), JSON.stringify(out, null, 1) + "\n");
    // Events and road works coming up, for the admin panel's Summary page (lib/comingup.js).
    const ukToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
    const pipeline = readJson("pipeline.json", {});
    const coming = require("./lib/comingup.js").comingUp({ whatson: require("./lib/whatson.js").loadWhatson(), pipeline }, ukToday);
    fs.writeFileSync(path.join(outDir, "coming-up.json"), JSON.stringify(coming, null, 1) + "\n");
    // SEO report for the admin panel's SEO screen (SEO step 7, 26 Nov 2026; lib/seo.js), on a site
    // with _data/seo.json keywords.
    const seo = readJson("seo.json", null);
    if (seo && seo.keywords) {
      const pages = (results || []).filter((r) => r.url && String(r.outputPath || "").endsWith(".html")).map((r) => ({ url: r.url, html: r.content }));
      fs.writeFileSync(path.join(outDir, "seo-report.json"), JSON.stringify(require("./lib/seo.js").seoReport(pages, seo.keywords, { skip: seo.skip || [] }), null, 1) + "\n");
    }
  });

  // "October 2026" from "2026-10" (Regular activities: details last checked)
  eleventyConfig.addFilter("monthYear", (ym) =>
    /^\d{4}-\d{2}$/.test(String(ym || "")) ? fmt(`${ym}-01`, { month: "long", year: "numeric" }) : ""
  );

  // "Friday 31 July 2026"
  eleventyConfig.addFilter("longDate", (iso) =>
    fmt(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
  );

  return {
    pathPrefix: "/",
    dir: {
      input: SITE_REL,
      includes: "../../src/_includes",
      data: "_data",
      output: "_site",
    },
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk",
  };
};
