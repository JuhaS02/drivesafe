'use strict';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
/** Open-Meteo serves forecasts for today plus 15 days. */
const FORECAST_DAYS = 16;

const HOURLY = [
  'temperature_2m',
  'dew_point_2m',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'weather_code',
  'visibility',
  'cloud_cover',
  'wind_speed_10m',
  'wind_gusts_10m',
  'soil_temperature_0cm',
  'is_day',
];

const isoDate = (d) => d.toISOString().slice(0, 10);

/** Last moment (ms, UTC) for which the forecast service has data. */
function forecastHorizon(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  end.setUTCDate(end.getUTCDate() + FORECAST_DAYS);
  return end.getTime() - 3600 * 1000; // last hourly value is 23:00 UTC of the last day
}

/**
 * How reliable the forecast is for a departure time.
 * Returns { level: 'good'|'fair'|'poor'|'none', days, text }.
 */
function forecastReliability(departureMs, now = new Date()) {
  const days = (departureMs - now.getTime()) / 86400000;
  if (departureMs > forecastHorizon(now)) {
    return {
      level: 'none',
      days,
      text: 'Valittu päivä on yli 15 päivän päässä. Sääennustetta ei ole vielä saatavilla, joten ajokeliä ei voi arvioida. Tarkista uudelleen lähempänä ajopäivää.',
    };
  }
  if (days > 10) {
    return {
      level: 'poor',
      days,
      text: 'Yli 10 päivän ennuste on hyvin epävarma ja vain suuntaa-antava. Tarkista ennuste uudelleen lähempänä ajopäivää.',
    };
  }
  if (days > 5) {
    return {
      level: 'fair',
      days,
      text: 'Yli 5 päivän ennusteessa on epävarmuutta. Tarkista ennuste uudelleen lähempänä ajopäivää.',
    };
  }
  return { level: 'good', days, text: '' };
}

/**
 * Fetches hourly forecasts for all sample points in one request and attaches the
 * hour matching each point's estimated passing time.
 * samples: [{ lat, lon, timeMs }] — mutated: adds `weather` (or null) and `prev` (3 h before).
 */
async function attachWeather(http, samples, now = new Date()) {
  if (samples.length === 0) return samples;
  const horizon = forecastHorizon(now);
  const minT = Math.min(...samples.map((s) => s.timeMs)) - 4 * 3600 * 1000;
  const maxT = Math.max(...samples.map((s) => s.timeMs)) + 3600 * 1000;
  const startMs = Math.max(minT, Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 86400000);
  const endMs = Math.min(maxT, horizon);
  if (endMs < startMs) {
    for (const s of samples) {
      s.weather = null;
      s.prev = [];
    }
    return samples;
  }
  const params = new URLSearchParams({
    latitude: samples.map((s) => s.lat.toFixed(4)).join(','),
    longitude: samples.map((s) => s.lon.toFixed(4)).join(','),
    hourly: HOURLY.join(','),
    timezone: 'GMT',
    timeformat: 'unixtime',
    wind_speed_unit: 'ms',
    start_date: isoDate(new Date(startMs)),
    end_date: isoDate(new Date(endMs)),
  });
  const data = await http.json(FORECAST_URL + '?' + params.toString(), { cacheMs: 15 * 60 * 1000 });
  if (data && data.error) throw new Error('Sääpalvelun virhe: ' + data.reason);
  const list = Array.isArray(data) ? data : [data];
  samples.forEach((s, i) => {
    const loc = list[i];
    s.weather = null;
    s.prev = [];
    if (!loc || !loc.hourly || !loc.hourly.time) return;
    const times = loc.hourly.time; // unix seconds, UTC
    const target = Math.round(s.timeMs / 3600000) * 3600; // nearest full hour
    const idx = times.indexOf(target);
    if (idx < 0) return;
    const hourAt = (k) => {
      const o = {};
      for (const v of HOURLY) o[v] = loc.hourly[v] ? loc.hourly[v][k] : null;
      o.time = times[k] * 1000;
      return o;
    };
    const w = hourAt(idx);
    if (w.temperature_2m == null || w.weather_code == null) return;
    s.weather = w;
    for (let k = Math.max(0, idx - 3); k < idx; k++) s.prev.push(hourAt(k));
  });
  return samples;
}

module.exports = { attachWeather, forecastHorizon, forecastReliability, FORECAST_DAYS };
