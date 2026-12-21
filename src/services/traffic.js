'use strict';

const { RouteIndex, densify, haversine } = require('./geo');

const MESSAGES_URL = 'https://tie.digitraffic.fi/api/traffic-message/v1/messages';
const TYPES = ['ROAD_WORK', 'TRAFFIC_ANNOUNCEMENT', 'WEIGHT_RESTRICTION'];

/** Max distance (m) for a feature point to count as being on the route. */
const NEAR_M = 60;

const cache = { at: 0, data: null };

/** Fetches active and upcoming Fintraffic traffic messages (cached for 5 minutes). */
async function fetchMessages(http) {
  if (cache.data && Date.now() - cache.at < 5 * 60 * 1000) return cache.data;
  const results = await Promise.all(
    TYPES.map((type) =>
      http.json(`${MESSAGES_URL}?inactiveHours=0&includeAreaGeometry=false&situationType=${type}`, {
        headers: { 'Digitraffic-User': 'Drivesafe/1.0' },
      })
    )
  );
  const features = [];
  for (const r of results) if (r && Array.isArray(r.features)) features.push(...r.features);
  cache.at = Date.now();
  cache.data = features;
  return features;
}

function geometryLines(geom) {
  if (!geom) return [];
  switch (geom.type) {
    case 'Point':
      return [[geom.coordinates]];
    case 'MultiPoint':
      return geom.coordinates.map((c) => [c]);
    case 'LineString':
      return [geom.coordinates];
    case 'MultiLineString':
      return geom.coordinates;
    case 'GeometryCollection':
      return geom.geometries.flatMap(geometryLines);
    default:
      return []; // polygons (large areas) are not matched to a single route
  }
}

/**
 * Decides whether a feature lies on the route. A point must be within NEAR_M of the
 * route; a line must run along the route for a meaningful stretch (not just cross it).
 * Returns { onRoute, routeDistM } where routeDistM is the distance from the start.
 */
function matchFeature(geom, index, cumDist) {
  const lines = geometryLines(geom);
  if (lines.length === 0) return { onRoute: false };
  let totalLen = 0;
  let nearLen = 0;
  let firstSeg = -1;
  let pointHit = false;
  for (const line of lines) {
    if (line.length === 1) {
      const m = index.nearest(line[0]);
      if (m.dist <= NEAR_M) {
        pointHit = true;
        if (firstSeg < 0 || m.segIndex < firstSeg) firstSeg = m.segIndex;
      }
      continue;
    }
    const pts = densify(line, 40);
    for (let i = 1; i < pts.length; i++) {
      const len = haversine(pts[i - 1], pts[i]);
      totalLen += len;
      const m = index.nearest(pts[i]);
      if (m.dist <= NEAR_M) {
        nearLen += len;
        if (firstSeg < 0 || m.segIndex < firstSeg) firstSeg = m.segIndex;
      }
    }
  }
  const lineHit = totalLen > 0 && (nearLen >= Math.min(300, 0.5 * totalLen) || nearLen >= 1000);
  const onRoute = pointHit || lineHit;
  return { onRoute, routeDistM: onRoute && firstSeg >= 0 ? cumDist[firstSeg] : null };
}

const ms = (iso) => (iso ? Date.parse(iso) : NaN);

/** True when [start, end] overlaps [from, to]; missing end means "until further notice". */
function overlaps(startIso, endIso, from, to) {
  const s = ms(startIso);
  const e = ms(endIso);
  if (!Number.isNaN(s) && s > to) return false;
  if (!Number.isNaN(e) && e < from) return false;
  return true;
}

const SEVERITY_FI = { LOW: 'Vähäinen haitta', HIGH: 'Merkittävä haitta', HIGHEST: 'Erittäin merkittävä haitta' };
const TYPE_FI = {
  ROAD_WORK: 'Tietyö',
  TRAFFIC_ANNOUNCEMENT: 'Liikennetiedote',
  WEIGHT_RESTRICTION: 'Painorajoitus',
  EXEMPTED_TRANSPORT: 'Erikoiskuljetus',
};

/** Detour detail rows are noise in a compact list; the main "detour in use" row is kept. */
const HIDDEN_RESTRICTIONS = /^DETOUR_/;

/** Finnish road number of a message, if known. */
function roadNumber(ann) {
  const rd =
    ann.locationDetails &&
    ann.locationDetails.roadAddressLocation &&
    ann.locationDetails.roadAddressLocation.primaryPoint &&
    ann.locationDetails.roadAddressLocation.primaryPoint.roadAddress &&
    ann.locationDetails.roadAddressLocation.primaryPoint.roadAddress.road;
  return Number.isInteger(rd) ? String(rd) : null;
}

function cleanText(s) {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
}

function pickAnnouncement(props) {
  const list = props.announcements || [];
  return list.find((a) => String(a.language).toUpperCase() === 'FI') || list[0] || null;
}

/**
 * Builds the list of road works and traffic messages that are on the given route
 * and valid during the trip (departure..arrival, ms).
 */
function messagesForRoute(features, route, departureMs, arrivalMs) {
  const index = new RouteIndex(route.coords);
  const out = [];
  const seen = new Set();
  for (const f of features) {
    const p = f.properties || {};
    const ann = pickAnnouncement(p);
    if (!ann) continue;
    const tad = ann.timeAndDuration || {};
    if (!overlaps(tad.startTime, tad.endTime, departureMs, arrivalMs)) continue;

    const kind = TYPE_FI[p.situationType] || 'Tiedote';
    // Open-ended traffic announcements (e.g. accidents) only matter for trips starting soon.
    if (
      p.situationType === 'TRAFFIC_ANNOUNCEMENT' &&
      !tad.endTime &&
      departureMs - Date.now() > 12 * 3600 * 1000
    ) {
      continue;
    }

    let phases = Array.isArray(ann.roadWorkPhases) ? ann.roadWorkPhases : [];
    if (phases.length) {
      phases = phases.filter((ph) => {
        const t = ph.timeAndDuration || {};
        return overlaps(t.startTime, t.endTime, departureMs, arrivalMs);
      });
      if (phases.length === 0) continue; // no phase active during the trip
    }

    // The route must use the same road (avoids roads that only cross or run under it).
    const road = roadNumber(ann);
    if (road && route.refs && route.refs.size > 0 && !route.refs.has(road)) continue;

    const match = matchFeature(f.geometry, index, route.cumDist);
    if (!match.onRoute) continue;
    if (seen.has(p.situationId)) continue;
    seen.add(p.situationId);

    const severity = phases.reduce((acc, ph) => {
      const order = ['LOW', 'HIGH', 'HIGHEST'];
      return order.indexOf(ph.severity) > order.indexOf(acc) ? ph.severity : acc;
    }, null);

    const restrictions = [];
    for (const ph of phases) {
      for (const r of ph.restrictions || []) {
        if (HIDDEN_RESTRICTIONS.test(r.type || '')) continue;
        const rr = r.restriction || {};
        const txt = cleanText(
          [rr.name, rr.quantity != null ? rr.quantity : '', rr.unit || ''].filter((x) => x !== '').join(' ')
        );
        if (txt && !restrictions.includes(txt)) restrictions.push(txt);
      }
    }
    for (const feat of ann.features || []) {
      const txt = cleanText(
        [feat.name, feat.quantity != null ? feat.quantity : '', feat.unit || ''].filter((x) => x !== '').join(' ')
      );
      if (txt && !restrictions.includes(txt)) restrictions.push(txt);
    }

    const workTypes = [];
    for (const ph of phases) {
      for (const wt of ph.workTypes || []) {
        const txt = cleanText(wt.description || wt.type);
        if (txt && !workTypes.includes(txt)) workTypes.push(txt);
      }
    }

    const workingHours = [];
    for (const ph of phases) {
      for (const wh of ph.workingHours || []) {
        workingHours.push({ weekday: wh.weekday, start: wh.startTime, end: wh.endTime });
      }
    }

    out.push({
      id: p.situationId,
      kind,
      type: p.situationType,
      road,
      title: cleanText(ann.title),
      location: cleanText(ann.location && ann.location.description),
      comment: cleanText(ann.comment || (phases[0] && phases[0].comment) || ''),
      start: tad.startTime || null,
      end: tad.endTime || null,
      severity,
      severityText: severity ? SEVERITY_FI[severity] : null,
      restrictions,
      workTypes,
      workingHours,
      routeKm: match.routeDistM != null ? match.routeDistM / 1000 : null,
      point: representativePoint(f.geometry, index),
    });
  }
  out.sort((a, b) => (a.routeKm ?? 1e9) - (b.routeKm ?? 1e9));
  return out;
}

/** A point of the feature that is closest to the route, for the map marker. */
function representativePoint(geom, index) {
  let best = null;
  let bestD = Infinity;
  for (const line of geometryLines(geom)) {
    for (const c of line) {
      const d = index.nearest(c).dist;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best ? { lon: best[0], lat: best[1] } : null;
}

/* ----------------------------------------------------------------------------
 * Typical congestion. Live congestion is only meaningful for the current moment,
 * so for a planned trip we flag passing through large Finnish urban areas during
 * typical weekday rush hours.
 * -------------------------------------------------------------------------- */
const URBAN = [
  { name: 'Helsingin seutu', lat: 60.21, lon: 24.9, r: 22000 },
  { name: 'Tampere', lat: 61.5, lon: 23.77, r: 12000 },
  { name: 'Turku', lat: 60.45, lon: 22.27, r: 10000 },
  { name: 'Oulu', lat: 65.01, lon: 25.47, r: 9000 },
  { name: 'Jyväskylä', lat: 62.24, lon: 25.75, r: 7000 },
  { name: 'Lahti', lat: 60.98, lon: 25.66, r: 7000 },
  { name: 'Kuopio', lat: 62.89, lon: 27.68, r: 6000 },
];

/** Finnish public holidays with fixed dates (month-day) – no rush hour on these. */
const FIXED_HOLIDAYS = ['01-01', '01-06', '05-01', '12-06', '12-24', '12-25', '12-26'];

function helsinkiParts(ms) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Helsinki',
    weekday: 'short',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return {
    weekday: parts.weekday,
    md: `${parts.month}-${parts.day}`,
    minutes: (parseInt(parts.hour, 10) % 24) * 60 + parseInt(parts.minute, 10),
  };
}

function isRushHour(ms) {
  const p = helsinkiParts(ms);
  if (p.weekday === 'Sat' || p.weekday === 'Sun') return false;
  if (FIXED_HOLIDAYS.includes(p.md)) return false;
  const m = p.minutes;
  return (m >= 7 * 60 && m < 9 * 60) || (m >= 15 * 60 && m < 17 * 60 + 30);
}

/** Returns [{ area, timeMs, routeKm }] for urban areas passed during rush hour. */
function rushHourWarnings(route, departureMs) {
  const out = [];
  for (const area of URBAN) {
    const c = [area.lon, area.lat];
    // Find the route stretch inside the area (sparse check every few points is enough).
    let hit = -1;
    const step = Math.max(1, Math.floor(route.coords.length / 3000));
    for (let i = 0; i < route.coords.length; i += step) {
      if (haversine(route.coords[i], c) <= area.r) {
        const tMs = departureMs + route.cumTime[i] * 1000;
        if (isRushHour(tMs)) {
          hit = i;
          break;
        }
      }
    }
    if (hit >= 0) {
      out.push({
        area: area.name,
        timeMs: departureMs + route.cumTime[hit] * 1000,
        routeKm: route.cumDist[hit] / 1000,
      });
    }
  }
  out.sort((a, b) => a.routeKm - b.routeKm);
  return out;
}

module.exports = {
  fetchMessages,
  messagesForRoute,
  matchFeature,
  overlaps,
  rushHourWarnings,
  isRushHour,
  _cache: cache,
};
