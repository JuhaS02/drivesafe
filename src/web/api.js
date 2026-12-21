'use strict';

/* Browser implementation of the same API the desktop app exposes via its preload script. */
const { createHttp } = require('../services/http');
const geocode = require('../services/geocode');
const { planTrip } = require('../services/planner');

const http = createHttp((url, opts) => fetch(url, opts), { browser: true });

const wrap = (fn) => async (...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    return { ok: false, error: /Failed to fetch|NetworkError|Load failed/i.test(msg) ? 'Ei verkkoyhteyttä tai palvelu ei vastaa. Yritä uudelleen.' : msg };
  }
};

window.api = {
  search: wrap((q, explicit) => geocode.search(http, q, !!explicit)),
  placeNames: wrap((points) => geocode.placeNames(http, points)),
  reverse: wrap((p) => geocode.quickPlaceName(http, p.lat, p.lon)),
  planTrip: wrap((req) => planTrip(http, req)),
};
