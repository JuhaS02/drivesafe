'use strict';

/**
 * Driving condition levels, matching the Finnish Meteorological Institute's
 * road-weather terminology.
 */
const LEVELS = [
  { level: 0, key: 'normal', label: 'Normaali ajokeli' },
  { level: 1, key: 'poor', label: 'Huono ajokeli' },
  { level: 2, key: 'verypoor', label: 'Erittäin huono ajokeli' },
];

const WMO_FI = {
  0: 'Selkeää',
  1: 'Enimmäkseen selkeää',
  2: 'Puolipilvistä',
  3: 'Pilvistä',
  45: 'Sumua',
  48: 'Huurtavaa sumua',
  51: 'Heikkoa tihkua',
  53: 'Tihkusadetta',
  55: 'Voimakasta tihkua',
  56: 'Jäätävää tihkua',
  57: 'Voimakasta jäätävää tihkua',
  61: 'Heikkoa sadetta',
  63: 'Sadetta',
  65: 'Voimakasta sadetta',
  66: 'Jäätävää sadetta',
  67: 'Voimakasta jäätävää sadetta',
  71: 'Heikkoa lumisadetta',
  73: 'Lumisadetta',
  75: 'Runsasta lumisadetta',
  77: 'Lumijyväsiä',
  80: 'Heikkoja sadekuuroja',
  81: 'Sadekuuroja',
  82: 'Voimakkaita sadekuuroja',
  85: 'Lumikuuroja',
  86: 'Voimakkaita lumikuuroja',
  95: 'Ukkosta',
  96: 'Ukkosta ja raekuuroja',
  99: 'Voimakasta ukkosta ja rakeita',
};

function describeWeather(code) {
  return WMO_FI[code] || 'Tuntematon sää';
}

/** Icon key for the renderer. */
function weatherIcon(code, isDay) {
  if (code === 0 || code === 1) return isDay ? 'sun' : 'moon';
  if (code === 2) return isDay ? 'partly' : 'partly-night';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if ([56, 57, 66, 67].includes(code)) return 'sleet';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if (code >= 95) return 'storm';
  return 'rain';
}

const n = (v) => (typeof v === 'number' && !Number.isNaN(v) ? v : null);

/**
 * Evaluates driving conditions for one forecast hour.
 * w: hourly values; prev: up to 3 earlier hours (oldest first).
 * Returns { level, label, reasons: [{ level, text }], description, icon, ... }.
 */
function evaluate(w, prev = []) {
  if (!w) return null;
  const t = n(w.temperature_2m);
  const td = n(w.dew_point_2m);
  const code = n(w.weather_code);
  const snow = n(w.snowfall) || 0; // cm / h
  const rain = (n(w.rain) || 0) + (n(w.showers) || 0); // mm / h liquid
  const precip = n(w.precipitation) || 0; // mm / h total
  const vis = n(w.visibility); // m
  const wind = n(w.wind_speed_10m) || 0; // m/s
  const gust = n(w.wind_gusts_10m) || 0; // m/s
  const surf = n(w.soil_temperature_0cm); // ground surface temperature, proxy for road surface
  const clouds = n(w.cloud_cover);
  const surface = surf != null ? surf : t;

  const reasons = [];
  const add = (level, text) => reasons.push({ level, text });

  const freezingPrecip = [56, 57, 66, 67].includes(code);
  const snowing = snow >= 0.1 || [71, 73, 75, 77, 85, 86].includes(code);

  // Freezing rain / drizzle: the most dangerous condition.
  if (freezingPrecip) add(2, 'Jäätävää sadetta: tiet voivat muuttua erittäin liukkaiksi');

  // Snowfall
  if (snow >= 1.0) add(2, `Runsas lumisade (${snow.toFixed(1)} cm/h)`);
  else if (snow >= 0.3) add(1, `Lumisadetta (${snow.toFixed(1)} cm/h): tie voi olla luminen ja liukas`);
  else if (snowing) add(1, 'Heikkoa lumisadetta: liukkautta voi esiintyä');

  // Blowing snow
  if (snowing && (wind >= 8 || gust >= 14)) add(2, 'Tuisku: lumi pöllyää ja näkyvyys heikkenee');

  // Rain on a freezing or near-freezing surface
  if (!freezingPrecip && rain >= 0.1) {
    if ((t != null && t <= 0) || surface <= -1) add(2, 'Vesi- tai räntäsade jäätyy tienpintaan (mustan jään vaara)');
    else if (surface <= 0) add(1, 'Sade voi jäätyä kylmälle tienpinnalle: liukkauden vaara');
    else if (t != null && t <= 2) add(1, 'Märkä tie lähellä nollaa: liukkauden vaara');
  }

  // Wet road from earlier precipitation freezing
  const prevPrecip = prev.reduce((s, p) => s + (n(p.precipitation) || 0), 0);
  const prevWarm = prev.some((p) => n(p.temperature_2m) != null && p.temperature_2m > 0);
  if (precip < 0.1 && prevPrecip >= 0.2 && t != null && t <= 0 && (prevWarm || surface <= 0)) {
    add(1, 'Aiemman sateen kastelema tie jäätyy: liukkauden vaara');
  }

  // Hoar frost / black ice from humidity on a cold surface, mostly on clear nights
  if (
    precip < 0.1 &&
    t != null &&
    td != null &&
    t <= 1 &&
    t >= -6 &&
    t - td <= 1.5 &&
    surface <= 0 &&
    (clouds == null || clouds < 50)
  ) {
    add(1, 'Kosteaa ja pakkasta: kuuran aiheuttama liukkaus mahdollista');
  }

  // Heavy rain
  if (rain >= 10) add(2, `Erittäin voimakas sade (${rain.toFixed(1)} mm/h): vesiliirron vaara`);
  else if (rain >= 4) add(1, `Voimakas sade (${rain.toFixed(1)} mm/h): vesiliirron vaara`);

  // Visibility
  if (vis != null && vis < 150) add(2, `Sakea sumu: näkyvyys alle ${Math.max(50, Math.round(vis / 50) * 50)} m`);
  else if ((vis != null && vis < 1000) || code === 45 || code === 48) {
    add(1, vis != null && vis < 1000 ? `Heikko näkyvyys (noin ${Math.round(vis / 100) * 100} m)` : 'Sumua: näkyvyys voi olla heikko');
  }

  // Wind
  if (gust >= 25) add(2, `Myrskypuuskat (${Math.round(gust)} m/s)`);
  else if (gust >= 18) add(1, `Kovat tuulenpuuskat (${Math.round(gust)} m/s)`);

  // Thunderstorm
  if (code >= 95) add(1, 'Ukkosta: rankkasateita ja kovia puuskia');

  const level = reasons.reduce((m, r) => Math.max(m, r.level), 0);
  reasons.sort((a, b) => b.level - a.level);

  const notes = [];
  if (w.is_day === 0) notes.push('Pimeää');
  if (t != null && t <= -20) notes.push('Kova pakkanen');

  return {
    level,
    key: LEVELS[level].key,
    label: LEVELS[level].label,
    reasons,
    notes,
    description: describeWeather(code),
    icon: weatherIcon(code, w.is_day !== 0),
    temperature: t,
    roadTemperature: surf,
    precipitation: precip,
    snowfall: snow,
    wind,
    gust,
    visibility: vis,
  };
}

module.exports = { evaluate, describeWeather, weatherIcon, LEVELS };
