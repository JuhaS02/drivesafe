'use strict';

/*
 * Place search and place names.
 *
 * Three free services are combined so that a slow or unavailable one never blocks the app:
 *  - Open-Meteo geocoding: towns and villages, very fast and reliable (no street addresses)
 *  - Photon (komoot): full OpenStreetMap search incl. addresses, but sometimes slow
 *  - Nominatim (OpenStreetMap): reliable backup, max 1 request per second and no
 *    search-as-you-type use, so it is only used for explicit actions and throttled.
 */

const PHOTON = 'https://photon.komoot.io';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const OM_GEO = 'https://geocoding-api.open-meteo.com/v1/search';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const roughlySame = (a, b) => Math.abs(a.lat - b.lat) < 0.03 && Math.abs(a.lon - b.lon) < 0.05;

/* ---------- Nominatim throttle: at most one request per 1.1 s ---------- */
let nominatimChain = Promise.resolve();
function nominatim(http, path, timeout = 6000) {
  const run = nominatimChain.then(async () => {
    try {
      return await http.json(NOMINATIM + path, { timeout, retries: 0 });
    } finally {
      await sleep(1100);
    }
  });
  nominatimChain = run.catch(() => {});
  return run;
}

/* ---------- Photon with a circuit breaker: after a failure it is skipped for 2 minutes ---------- */
let photonDownUntil = 0;
async function photon(http, path, opts) {
  if (Date.now() < photonDownUntil) throw new Error('Photon temporarily skipped');
  try {
    const data = await http.json(PHOTON + path, opts);
    photonDownUntil = 0;
    return data;
  } catch (e) {
    photonDownUntil = Date.now() + 2 * 60 * 1000;
    throw e;
  }
}

/* ---------- Search ---------- */

function photonLabel(p) {
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const primary = p.name || street || p.city || p.county || '';
  const secondaryParts = [];
  if (p.name && street) secondaryParts.push(street);
  const place = p.city || p.town || p.village || p.district || p.county;
  if (place && place !== primary) secondaryParts.push(place);
  if (p.country && p.countrycode !== 'FI') secondaryParts.push(p.country);
  return { name: primary, detail: secondaryParts.join(', ') };
}

async function photonSearch(http, q) {
  const data = await photon(http, `/api/?q=${encodeURIComponent(q)}&limit=7&lat=61.9&lon=25.7&location_bias_scale=0.3`, { timeout: 4000, retries: 0 });
  const out = [];
  const seen = new Set();
  for (const f of data.features || []) {
    const [lon, lat] = f.geometry.coordinates;
    const l = photonLabel(f.properties || {});
    if (!l.name) continue;
    const key = l.name + '|' + l.detail;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: l.name, detail: l.detail, lat, lon });
  }
  return out;
}

async function openMeteoSearch(http, q) {
  const url = `${OM_GEO}?name=${encodeURIComponent(q)}&count=8&language=fi&format=json`;
  const data = await http.json(url, { timeout: 4000, retries: 1 });
  const results = (data.results || []).slice();
  // Finnish places first, then the Nordic countries, then the rest (stable sort keeps population order).
  const rank = (r) => (r.country_code === 'FI' ? 0 : ['SE', 'NO', 'EE', 'DK'].includes(r.country_code) ? 1 : 2);
  results.sort((a, b) => rank(a) - rank(b));
  return results.map((r) => {
    const detail =
      r.country_code === 'FI'
        ? [r.admin3 !== r.name ? r.admin3 : null, r.admin1].filter(Boolean).join(', ')
        : [r.admin1, r.country].filter(Boolean).join(', ');
    return { name: r.name, detail, lat: r.latitude, lon: r.longitude };
  });
}

async function nominatimSearch(http, q) {
  const data = await nominatim(http, `/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=6&accept-language=fi`);
  return (data || []).map((r) => {
    const parts = (r.display_name || '').split(',').map((s) => s.trim());
    return { name: parts[0], detail: parts.slice(1, 3).join(', '), lat: +r.lat, lon: +r.lon };
  });
}

/**
 * Place search, biased towards Finland. `explicit` is true for a deliberate search
 * (pressing the button), which may also use Nominatim as a last resort.
 */
async function search(http, query, explicit = false) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const photonP = photonSearch(http, q).catch(() => []);
  const omP = openMeteoSearch(http, q).catch(() => []);

  const om = await omP;
  // Photon also finds addresses and places; give it a moment more if towns were already found.
  const ph = await Promise.race([photonP, sleep(om.length ? 1000 : 4500).then(() => [])]);

  const out = ph.slice();
  for (const r of om) if (!out.some((o) => o.name === r.name && roughlySame(o, r))) out.push(r);
  if (out.length) return out.slice(0, 8);
  if (explicit) return nominatimSearch(http, q).catch(() => []);
  return [];
}

/* ---------- Place names ---------- */

const reverseCache = new Map();

function photonTown(d) {
  const p = (d.features && d.features[0] && d.features[0].properties) || {};
  return p.city || p.town || p.village || p.district || p.county || '';
}
function nominatimTown(d) {
  const a = (d && d.address) || {};
  return a.city || a.town || a.village || a.municipality || a.suburb || '';
}

/** Short place name (town / municipality) for a coordinate. Returns '' if unknown. */
async function placeName(http, lat, lon) {
  const key = lat.toFixed(3) + ',' + lon.toFixed(3);
  if (reverseCache.has(key)) return reverseCache.get(key);
  let name = '';
  try {
    name = photonTown(await photon(http, `/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&limit=1`, { timeout: 3500, retries: 0 }));
  } catch (e) {
    try {
      name = nominatimTown(await nominatim(http, `/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=10&accept-language=fi`));
    } catch (e2) {
      return ''; // not cached, so a later attempt can succeed
    }
  }
  reverseCache.set(key, name);
  return name;
}

/** Resolves place names for many points with limited concurrency. */
async function placeNames(http, points, concurrency = 3) {
  const out = new Array(points.length).fill('');
  let next = 0;
  async function worker() {
    while (next < points.length) {
      const i = next++;
      out[i] = await placeName(http, points[i].lat, points[i].lon);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, points.length) }, worker));
  return out;
}

/**
 * Fast name lookup for a single map click: asks Photon and Nominatim at the same
 * time and uses whichever answers first.
 */
async function quickPlaceName(http, lat, lon) {
  const fromPhoton = photon(http, `/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&limit=1`, { timeout: 4000, retries: 0 })
    .then((d) => {
      const p = (d.features && d.features[0] && d.features[0].properties) || {};
      const street = [p.street, p.housenumber].filter(Boolean).join(' ');
      const name = [street || p.name, photonTown(d)].filter(Boolean).join(', ');
      if (!name) throw new Error('no name');
      return name;
    });
  const nomi = nominatim(http, `/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=17&accept-language=fi`, 4000).then((d) => {
    const a = d.address || {};
    const street = [a.road, a.house_number].filter(Boolean).join(' ');
    const name = [street, nominatimTown(d)].filter(Boolean).join(', ');
    if (!name) throw new Error('no name');
    return name;
  });
  try {
    return await Promise.any([fromPhoton, nomi]);
  } catch (e) {
    return '';
  }
}

module.exports = { search, placeName, placeNames, quickPlaceName };
