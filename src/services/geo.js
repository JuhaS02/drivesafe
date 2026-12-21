'use strict';

const R = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;

/** Great-circle distance in metres between [lon, lat] pairs. */
function haversine(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Distance in metres from point p to segment a-b (all [lon, lat]).
 * Uses a local equirectangular projection, accurate at the scales we need (< few km).
 */
function pointSegmentDistance(p, a, b) {
  const kx = Math.cos(toRad(p[1])) * R * (Math.PI / 180);
  const ky = R * (Math.PI / 180);
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * ky;
  const bx = (b[0] - p[0]) * kx;
  const by = (b[1] - p[1]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : -(ax * dx + ay * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.sqrt(cx * cx + cy * cy);
}

/**
 * Spatial index of a polyline's segments in a coarse lon/lat grid, so that
 * "how far is this point from the route" is fast even for long routes.
 */
class RouteIndex {
  constructor(coords, cell = 0.02) {
    this.coords = coords;
    this.cell = cell;
    this.grid = new Map();
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];
      const x0 = Math.floor(Math.min(a[0], b[0]) / cell);
      const x1 = Math.floor(Math.max(a[0], b[0]) / cell);
      const y0 = Math.floor(Math.min(a[1], b[1]) / cell);
      const y1 = Math.floor(Math.max(a[1], b[1]) / cell);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const k = x + ':' + y;
          let arr = this.grid.get(k);
          if (!arr) this.grid.set(k, (arr = []));
          arr.push(i);
        }
      }
    }
  }

  /** Returns { dist, segIndex } of the nearest segment, searching neighbouring cells only. */
  nearest(p) {
    const cx = Math.floor(p[0] / this.cell);
    const cy = Math.floor(p[1] / this.cell);
    let best = { dist: Infinity, segIndex: -1 };
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        const arr = this.grid.get(x + ':' + y);
        if (!arr) continue;
        for (const i of arr) {
          const d = pointSegmentDistance(p, this.coords[i], this.coords[i + 1]);
          if (d < best.dist) best = { dist: d, segIndex: i };
        }
      }
    }
    return best;
  }
}

/** Densifies a linestring so that consecutive points are at most `step` metres apart. */
function densify(coords, step) {
  if (coords.length < 2) return coords.slice();
  const out = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const d = haversine(a, b);
    const n = Math.ceil(d / step);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

module.exports = { haversine, pointSegmentDistance, RouteIndex, densify };
