'use strict';

const { fetchRoutes, sampleRoute } = require('./routing');
const { attachWeather, forecastReliability, forecastHorizon } = require('./weather');
const { evaluate } = require('./conditions');
const { fetchMessages, messagesForRoute, rushHourWarnings } = require('./traffic');

/**
 * Plans a trip: route alternatives, weather and driving conditions along each,
 * road works / traffic messages on each route and typical rush hours.
 */
async function planTrip(http, { from, to, departureMs }, now = new Date()) {
  if (!from || !to) throw new Error('Valitse lähtöpaikka ja määränpää.');
  if (!Number.isFinite(departureMs)) throw new Error('Valitse lähtöaika.');

  const routes = await fetchRoutes(http, from, to);
  const reliability = forecastReliability(departureMs, now);

  // Traffic messages are optional: a failure must not break the weather result.
  let messages = null;
  let messagesError = null;
  try {
    messages = await fetchMessages(http);
  } catch (e) {
    messagesError = 'Tietyö- ja liikennetiedotteita ei saatu haettua (' + e.message + ').';
  }

  // Weather requests run one route at a time to stay well within the service's rate limits.
  const result = [];
  for (const route of routes) {
    const arrivalMs = departureMs + route.duration * 1000;
    const samples = sampleRoute(route).map((s) => ({ ...s, timeMs: departureMs + s.offsetSec * 1000 }));

    let weatherError = null;
    if (reliability.level !== 'none') {
      try {
        await attachWeather(http, samples, now);
      } catch (e) {
        weatherError = 'Säätietoja ei saatu haettua: ' + e.message + '.';
        samples.forEach((s) => (s.weather = null));
      }
    }
    for (const s of samples) {
      s.eval = s.weather ? evaluate(s.weather, s.prev) : null;
      delete s.prev;
    }

    const evaluated = samples.filter((s) => s.eval);
    const worst = evaluated.reduce((m, s) => Math.max(m, s.eval.level), evaluated.length ? 0 : -1);
    const temps = evaluated.map((s) => s.eval.temperature).filter((x) => x != null);

    result.push({
      id: route.id,
      summary: route.summary,
      distance: route.distance,
      duration: route.duration,
      departureMs,
      arrivalMs,
      coords: route.coords,
      samples,
      worst,
      coverage: samples.length ? evaluated.length / samples.length : 0,
      tempMin: temps.length ? Math.min(...temps) : null,
      tempMax: temps.length ? Math.max(...temps) : null,
      weatherError,
      messages: messages ? messagesForRoute(messages, route, departureMs, arrivalMs) : [],
      rush: rushHourWarnings(route, departureMs),
    });
  }

  return {
    routes: result,
    reliability,
    horizonMs: forecastHorizon(now),
    messagesError,
  };
}

module.exports = { planTrip };
