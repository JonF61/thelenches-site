// The photo library every site can draw on (22 Dec 2026, Jon: Harvington gets event pictures and
// image suggestions too). There is one library, Lenches Photos: one Drive folder, one Photos tab,
// approved once, published to sites/lenches/_data/photos.json. Another site shows a library photo
// that is tagged for one of its events ("event:" target) and is offered library photos as "Own
// photo" suggestions, without a photos run of its own (photos.yml is never run for Harvington).
//   libraryPhotos(site)  that site's own photos.json, then the Lenches' photos it doesn't have
//   eventPhotos(site)    of those, the ones with an "event:" target (Events page, newsletter)
// The Lenches gets exactly its own list. Files are found with lib/whatson.js imageFile, and
// .eleventy.js copies the event ones into the other site's build.
'use strict';

const fs = require('fs');
const path = require('path');
const { SITE, ROOT } = require('./site.js');

const LIBRARY = 'lenches';

function readPhotos(site) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'sites', site, '_data', 'photos.json'), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

function libraryPhotos(site = SITE) {
  const own = readPhotos(site);
  if (site === LIBRARY) return own;
  const have = new Set(own.map((p) => p.slug));
  return [...own, ...readPhotos(LIBRARY).filter((p) => !have.has(p.slug))];
}

const isEventPhoto = (p) => (p.targets || []).some((t) => String(t).startsWith('event:'));
const eventPhotos = (site = SITE) => libraryPhotos(site).filter(isEventPhoto);

module.exports = { LIBRARY, libraryPhotos, eventPhotos };
