'use strict';

const { haversine } = require('./geo');

const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving/';

/**
 * Fetches up to three driving routes (fastest first) from the OSRM routing service.
 * Each route: { id, coords:[[lon,lat]...], cumDist:[m], cumTime:[s], distance, duration, summary }
 */
async function fetchRoutes(http, from, to) {
  const pts = `${from.lon.toFixed(6)},${from.lat.toFixed(6)};${to.lon.toFixed(6)},${to.lat.toFixed(6)}`;
  const url =
    OSRM_URL +
    pts +
    '?alternatives=3&overview=full&geometries=geojson&annotations=duration,distance&steps=true';
  const data = await http.json(url);
  if (data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
    if (data.code === 'NoRoute') throw new Error('Reittiä ei löytynyt valittujen paikkojen välille.');
    throw new Error('Reitityspalvelu ei palauttanut reittiä (' + (data.message || data.code) + ').');
  }
  return data.routes.map((r, idx) => normaliseRoute(r, idx));
}

function normaliseRoute(r, idx) {
  const coords = r.geometry.coordinates;
  const cumDist = [0];
  const cumTime = [0];
  // Per-segment annotations, concatenated over legs (always one leg here).
  const segDur = [];
  const segDist = [];
  for (const leg of r.legs) {
    if (leg.annotation && leg.annotation.duration) {
      segDur.push(...leg.annotation.duration);
      segDist.push(...leg.annotation.distance);
    }
  }
  const haveAnno = segDur.length === coords.length - 1;
  for (let i = 1; i < coords.length; i++) {
    const d = haveAnno ? segDist[i - 1] : haversine(coords[i - 1], coords[i]);
    cumDist.push(cumDist[i - 1] + d);
    cumTime.push(cumTime[i - 1] + (haveAnno ? segDur[i - 1] : 0));
  }
  // Without annotations, spread total duration proportionally to distance.
  const totalD = cumDist[cumDist.length - 1] || 1;
  if (!haveAnno) for (let i = 0; i < cumTime.length; i++) cumTime[i] = (cumDist[i] / totalD) * r.duration;
  // Scale so that the end time matches the route's reported duration exactly.
  const endT = cumTime[cumTime.length - 1];
  if (endT > 0) for (let i = 0; i < cumTime.length; i++) cumTime[i] *= r.duration / endT;

  return {
    id: idx,
    coords,
    cumDist,
    cumTime,
    distance: r.distance,
    duration: r.duration,
    summary: buildSummary(r),
    refs: roadRefs(r),
  };
}

/** Set of numeric Finnish road numbers used by the route, from OSM "ref" tags (e.g. "E 12;3" -> "3"). */
function roadRefs(r) {
  const out = new Set();
  for (const leg of r.legs) {
    for (const st of leg.steps || []) {
      for (const part of String(st.ref || '').split(';')) {
        const t = part.trim();
        if (/^\d+$/.test(t)) out.add(String(parseInt(t, 10)));
      }
    }
  }
  return out;
}

/** Human readable "via" text from the main road names/numbers of the route. */
function buildSummary(r) {
  const s = r.legs.map((l) => l.summary).filter(Boolean).join(', ');
  if (s) return s;
  const refs = new Map();
  for (const leg of r.legs) {
    for (const st of leg.steps || []) {
      const key = st.ref || st.name;
      if (!key) continue;
      refs.set(key, (refs.get(key) || 0) + st.distance);
    }
  }
  return [...refs.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map((e) => e[0])
    .join(', ');
}

/**
 * Picks weather sample points along the route: start, end and evenly spaced points
 * in between (about every 20 km, at most 24 points). Each sample has the estimated
 * arrival offset in seconds from departure.
 */
function sampleRoute(route, opts = {}) {
  const maxSamples = opts.maxSamples || 24;
  const total = route.distance > 0 ? route.cumDist[route.cumDist.length - 1] : 0;
  let step = Math.max(opts.minStep || 20000, total / (maxSamples - 1));
  const n = Math.max(1, Math.round(total / step));
  step = total / n;
  const samples = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const target = k === n ? total : k * step;
    while (j < route.cumDist.length - 2 && route.cumDist[j + 1] < target) j++;
    const d0 = route.cumDist[j];
    const d1 = route.cumDist[Math.min(j + 1, route.cumDist.length - 1)];
    const t = d1 > d0 ? Math.min(1, Math.max(0, (target - d0) / (d1 - d0))) : 0;
    const a = route.coords[j];
    const b = route.coords[Math.min(j + 1, route.coords.length - 1)];
    const t0 = route.cumTime[j];
    const t1 = route.cumTime[Math.min(j + 1, route.cumTime.length - 1)];
    samples.push({
      lon: a[0] + (b[0] - a[0]) * t,
      lat: a[1] + (b[1] - a[1]) * t,
      distKm: target / 1000,
      offsetSec: t0 + (t1 - t0) * t,
      coordIndex: t > 0.5 ? Math.min(j + 1, route.coords.length - 1) : j,
    });
    if (total === 0) break;
  }
  return samples;
}

module.exports = { fetchRoutes, sampleRoute, normaliseRoute };
