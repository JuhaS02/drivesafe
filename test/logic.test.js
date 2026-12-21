'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { evaluate } = require('../src/services/conditions');
const { normaliseRoute, sampleRoute } = require('../src/services/routing');
const { matchFeature, overlaps, isRushHour, messagesForRoute, rushHourWarnings } = require('../src/services/traffic');
const { RouteIndex, haversine } = require('../src/services/geo');
const { forecastReliability, attachWeather } = require('../src/services/weather');

const base = {
  temperature_2m: 5, dew_point_2m: 0, precipitation: 0, rain: 0, showers: 0, snowfall: 0,
  weather_code: 1, visibility: 30000, cloud_cover: 20, wind_speed_10m: 3, wind_gusts_10m: 6,
  soil_temperature_0cm: 4, is_day: 1,
};
const w = (o) => ({ ...base, ...o });

test('dry mild weather is normal', () => {
  const e = evaluate(w({}));
  assert.equal(e.level, 0);
  assert.equal(e.reasons.length, 0);
});

test('heavy snowfall is very poor, light snow poor', () => {
  assert.equal(evaluate(w({ temperature_2m: -3, snowfall: 1.4, precipitation: 1, weather_code: 75 })).level, 2);
  assert.equal(evaluate(w({ temperature_2m: -3, snowfall: 0.2, precipitation: 0.15, weather_code: 71, soil_temperature_0cm: -2 })).level, 1);
});

test('freezing rain is very poor', () => {
  assert.equal(evaluate(w({ temperature_2m: -1, rain: 0.5, precipitation: 0.5, weather_code: 66 })).level, 2);
});

test('rain on frozen surface is very poor, rain near zero is poor', () => {
  assert.equal(evaluate(w({ temperature_2m: 0.8, rain: 0.6, precipitation: 0.6, weather_code: 61, soil_temperature_0cm: -1.5 })).level, 2);
  assert.equal(evaluate(w({ temperature_2m: -0.5, rain: 0.6, precipitation: 0.6, weather_code: 61, soil_temperature_0cm: 0.5 })).level, 2);
  assert.equal(evaluate(w({ temperature_2m: 1, rain: 0.2, precipitation: 0.2, weather_code: 51, soil_temperature_0cm: -0.3 })).level, 1);
  assert.equal(evaluate(w({ temperature_2m: 1.5, rain: 0.6, precipitation: 0.6, weather_code: 61, soil_temperature_0cm: 1 })).level, 1);
  assert.equal(evaluate(w({ temperature_2m: 8, rain: 0.6, precipitation: 0.6, weather_code: 61, soil_temperature_0cm: 7 })).level, 0);
});

test('wet road freezing after rain is poor', () => {
  const prev = [w({ temperature_2m: 1, precipitation: 0.8 }), w({ temperature_2m: 0.5, precipitation: 0.3 })];
  const e = evaluate(w({ temperature_2m: -1, soil_temperature_0cm: -0.5, cloud_cover: 90 }), prev);
  assert.equal(e.level, 1);
});

test('blowing snow, fog, gusts', () => {
  assert.equal(evaluate(w({ temperature_2m: -5, snowfall: 0.3, wind_speed_10m: 10, weather_code: 73 })).level, 2);
  assert.equal(evaluate(w({ visibility: 100, weather_code: 45 })).level, 2);
  assert.equal(evaluate(w({ visibility: 600, weather_code: 45 })).level, 1);
  assert.equal(evaluate(w({ wind_gusts_10m: 20 })).level, 1);
  assert.equal(evaluate(w({ wind_gusts_10m: 27 })).level, 2);
});

test('missing optional fields do not crash', () => {
  const e = evaluate({ temperature_2m: -2, weather_code: 3, is_day: 0 });
  assert.equal(e.level, 0);
  assert.ok(e.notes.includes('Pimeää'));
});

function fakeOsrmRoute() {
  // Straight line north from Helsinki, ~111 km, 1 h
  const coords = [];
  for (let i = 0; i <= 100; i++) coords.push([24.94, 60.17 + i * 0.01]);
  const dist = [];
  const dur = [];
  for (let i = 0; i < 100; i++) {
    const d = haversine(coords[i], coords[i + 1]);
    dist.push(d);
    dur.push(36);
  }
  return {
    distance: dist.reduce((a, b) => a + b, 0),
    duration: 3600,
    geometry: { coordinates: coords },
    legs: [{ summary: 'E12', annotation: { distance: dist, duration: dur }, steps: [] }],
  };
}

test('route sampling covers start and end with arrival offsets', () => {
  const r = normaliseRoute(fakeOsrmRoute(), 0);
  const s = sampleRoute(r);
  assert.ok(s.length >= 5 && s.length <= 24);
  assert.equal(s[0].offsetSec, 0);
  assert.ok(Math.abs(s[s.length - 1].offsetSec - 3600) < 1);
  assert.ok(Math.abs(s[s.length - 1].lat - 61.17) < 1e-6);
  for (let i = 1; i < s.length; i++) assert.ok(s[i].offsetSec > s[i - 1].offsetSec);
  assert.equal(r.summary, 'E12');
});

test('long route is capped at 24 samples', () => {
  const coords = [];
  for (let i = 0; i <= 1000; i++) coords.push([25, 60 + i * 0.01]); // ~1100 km
  const r = normaliseRoute({ distance: 1.1e6, duration: 40000, geometry: { coordinates: coords }, legs: [{ summary: '' }] }, 0);
  const s = sampleRoute(r);
  assert.ok(s.length <= 24, String(s.length));
  assert.ok(Math.abs(s[s.length - 1].offsetSec - 40000) < 1);
});

test('feature matching: along route yes, crossing road no', () => {
  const r = normaliseRoute(fakeOsrmRoute(), 0);
  const idx = new RouteIndex(r.coords);
  const along = { type: 'LineString', coordinates: [[24.9402, 60.5], [24.9402, 60.52]] };
  const crossing = { type: 'LineString', coordinates: [[24.9, 60.5], [24.98, 60.5]] };
  const farPoint = { type: 'Point', coordinates: [25.1, 60.5] };
  const nearPoint = { type: 'Point', coordinates: [24.9405, 60.6] };
  assert.equal(matchFeature(along, idx, r.cumDist).onRoute, true);
  assert.ok(Math.abs(matchFeature(along, idx, r.cumDist).routeDistM / 1000 - 36.7) < 1.5);
  assert.equal(matchFeature(crossing, idx, r.cumDist).onRoute, false);
  assert.equal(matchFeature(farPoint, idx, r.cumDist).onRoute, false);
  assert.equal(matchFeature(nearPoint, idx, r.cumDist).onRoute, true);
  assert.equal(matchFeature(null, idx, r.cumDist).onRoute, false);
});

test('time overlap', () => {
  const from = Date.parse('2026-12-22T10:00:00Z');
  const to = Date.parse('2026-12-22T12:00:00Z');
  assert.equal(overlaps('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z', from, to), true);
  assert.equal(overlaps('2026-12-23T00:00:00Z', null, from, to), false);
  assert.equal(overlaps('2026-12-01T00:00:00Z', '2026-12-22T09:00:00Z', from, to), false);
  assert.equal(overlaps(null, null, from, to), true);
});

test('messagesForRoute filters by phase time and location', () => {
  const r = normaliseRoute(fakeOsrmRoute(), 0);
  const dep = Date.parse('2026-12-22T10:00:00Z');
  const arr = dep + 3600e3;
  const mk = (id, phaseStart, phaseEnd, coords) => ({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: coords },
    properties: {
      situationId: id,
      situationType: 'ROAD_WORK',
      announcements: [{
        language: 'FI', title: 'Tie 3, Hyvinkää', location: { description: 'Tie 3 välillä A - B' },
        timeAndDuration: { startTime: '2026-10-01T00:00:00Z', endTime: '2027-06-01T00:00:00Z' },
        roadWorkPhases: [{
          timeAndDuration: { startTime: phaseStart, endTime: phaseEnd }, severity: 'HIGH',
          restrictions: [{ type: 'SPEED_LIMIT', restriction: { name: 'Nopeusrajoitus', quantity: 60, unit: 'km/h' } }],
          workTypes: [{ type: 'OTHER', description: 'Siltatyö' }],
          workingHours: [{ weekday: 'MONDAY', startTime: '07:00:00', endTime: '17:00:00' }],
        }],
      }],
    },
  });
  const onLine = [[24.9401, 60.5], [24.9401, 60.53]];
  const feats = [
    mk('A', '2026-12-01T00:00:00Z', '2027-01-31T00:00:00Z', onLine), // active, on route
    mk('B', '2027-03-01T00:00:00Z', '2027-04-01T00:00:00Z', onLine), // phase not active
    mk('C', '2026-12-01T00:00:00Z', '2027-01-31T00:00:00Z', [[25.3, 60.5], [25.3, 60.53]]), // off route
  ];
  const out = messagesForRoute(feats, r, dep, arr);
  assert.deepEqual(out.map((m) => m.id), ['A']);
  assert.equal(out[0].severityText, 'Merkittävä haitta');
  assert.deepEqual(out[0].restrictions, ['Nopeusrajoitus 60 km/h']);
  assert.ok(out[0].point);
});

test('rush hour detection (Helsinki time)', () => {
  assert.equal(isRushHour(Date.parse('2026-12-21T06:00:00Z')), true); // Mon 08:00 EET
  assert.equal(isRushHour(Date.parse('2026-12-21T12:00:00Z')), false); // Mon 14:00
  assert.equal(isRushHour(Date.parse('2026-12-20T06:00:00Z')), false); // Sunday
  assert.equal(isRushHour(Date.parse('2026-12-24T06:00:00Z')), false); // Christmas Eve
  const r = normaliseRoute(fakeOsrmRoute(), 0);
  assert.equal(rushHourWarnings(r, Date.parse('2026-12-21T06:00:00Z')).length, 1);
  assert.equal(rushHourWarnings(r, Date.parse('2026-12-21T10:00:00Z')).length, 0);
});

test('forecast reliability levels', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  assert.equal(forecastReliability(now.getTime() + 86400e3, now).level, 'good');
  assert.equal(forecastReliability(now.getTime() + 7 * 86400e3, now).level, 'fair');
  assert.equal(forecastReliability(now.getTime() + 12 * 86400e3, now).level, 'poor');
  assert.equal(forecastReliability(now.getTime() + 15 * 86400e3, now).level, 'poor');
  assert.equal(forecastReliability(now.getTime() + 17 * 86400e3, now).level, 'none');
});

test('attachWeather picks the hour nearest to passing time', async () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const t0 = Date.parse('2026-12-22T00:00:00Z') / 1000;
  const hours = Array.from({ length: 48 }, (_, i) => t0 + i * 3600);
  const mkLoc = (tempOffset) => ({
    hourly: {
      time: hours,
      temperature_2m: hours.map((_, i) => i + tempOffset),
      weather_code: hours.map(() => 3),
      precipitation: hours.map(() => 0),
    },
  });
  let calledUrl = '';
  const http = { json: async (url) => ((calledUrl = url), [mkLoc(0), mkLoc(100)]) };
  const samples = [
    { lat: 60, lon: 25, timeMs: Date.parse('2026-12-22T08:20:00Z') },
    { lat: 61, lon: 25, timeMs: Date.parse('2026-12-22T09:40:00Z') },
  ];
  await attachWeather(http, samples, now);
  assert.equal(samples[0].weather.temperature_2m, 8);
  assert.equal(samples[1].weather.temperature_2m, 110);
  assert.equal(samples[0].prev.length, 3);
  assert.match(calledUrl, /latitude=60\.0000%2C61\.0000/);
  assert.match(calledUrl, /start_date=2026-12-22/);
});

test('search merges Photon and Open-Meteo results and survives Photon failure', async () => {
  const { search } = require('../src/services/geocode');
  const om = { results: [{ name: 'Lahti', latitude: 60.98, longitude: 25.66, country_code: 'FI', admin1: 'Päijät-Häme', admin3: 'Lahti' }] };
  const ph = { features: [{ geometry: { coordinates: [25.661, 60.983] }, properties: { name: 'Lahti', city: 'Lahti', countrycode: 'FI' } }, { geometry: { coordinates: [25.6, 60.9] }, properties: { name: 'Lahden asema', city: 'Lahti', countrycode: 'FI' } }] };
  const ok = { json: async (u) => (u.includes('open-meteo') ? om : ph) };
  const r1 = await search(ok, 'Lahti');
  assert.deepEqual(r1.map((x) => x.name), ['Lahti', 'Lahden asema']);
  const photonDown = { json: async (u) => { if (u.includes('open-meteo')) return om; throw new Error('down'); } };
  const r2 = await search(photonDown, 'Lahti');
  assert.equal(r2.length, 1);
  assert.equal(r2[0].detail, 'Päijät-Häme');
  const allDown = { json: async () => { throw new Error('down'); } };
  assert.deepEqual(await search(allDown, 'Lahti'), []);
});
