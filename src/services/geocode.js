'use strict';

const PHOTON = 'https://photon.komoot.io';
const NOMINATIM = 'https://nominatim.openstreetmap.org';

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

/** Place search for the autocomplete, biased towards Finland. */
async function search(http, query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  try {
    const url = `${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=7&lat=61.9&lon=25.7&location_bias_scale=0.3`;
    const data = await http.json(url, { timeout: 8000, retries: 1 });
    const seen = new Set();
    const out = [];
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
  } catch (e) {
    // Fallback: Nominatim (slower, but a good backup if Photon is down).
    const url = `${NOMINATIM}/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=6&accept-language=fi`;
    const data = await http.json(url, { timeout: 8000, retries: 1 });
    return (data || []).map((r) => {
      const parts = (r.display_name || '').split(',').map((s) => s.trim());
      return { name: parts[0], detail: parts.slice(1, 3).join(', '), lat: +r.lat, lon: +r.lon };
    });
  }
}

const reverseCache = new Map();

/** Short place name (town / municipality) for a coordinate. */
async function placeName(http, lat, lon) {
  const key = lat.toFixed(3) + ',' + lon.toFixed(3);
  if (reverseCache.has(key)) return reverseCache.get(key);
  let name = '';
  try {
    const data = await http.json(`${PHOTON}/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&limit=1`, { timeout: 8000, retries: 2 });
    const p = (data.features && data.features[0] && data.features[0].properties) || {};
    name = p.city || p.town || p.village || p.district || p.county || '';
  } catch (e) {
    return ''; // not cached, so a later attempt can succeed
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
  const key = lat.toFixed(3) + ',' + lon.toFixed(3);
  if (reverseCache.get(key)) return reverseCache.get(key);
  const photon = http
    .json(`${PHOTON}/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&limit=1`, { timeout: 4000, retries: 1 })
    .then((d) => {
      const p = (d.features && d.features[0] && d.features[0].properties) || {};
      const street = [p.street, p.housenumber].filter(Boolean).join(' ');
      const place = p.city || p.town || p.village || p.district || p.county || '';
      const name = [street || p.name, place].filter(Boolean).join(', ');
      if (!name) throw new Error('no name');
      return name;
    });
  const nominatim = http
    .json(`${NOMINATIM}/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=17&accept-language=fi`, { timeout: 4000, retries: 0 })
    .then((d) => {
      const a = d.address || {};
      const street = [a.road, a.house_number].filter(Boolean).join(' ');
      const place = a.city || a.town || a.village || a.municipality || a.suburb || '';
      const name = [street, place].filter(Boolean).join(', ');
      if (!name) throw new Error('no name');
      return name;
    });
  try {
    return await Promise.any([photon, nominatim]);
  } catch (e) {
    return '';
  }
}

module.exports = { search, placeName, placeNames, quickPlaceName };
