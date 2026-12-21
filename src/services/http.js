'use strict';

const USER_AGENT = 'Drivesafe/1.0 (desktop weather and road conditions app)';

/**
 * Small JSON HTTP client with timeout and one retry on network errors / 5xx / 429.
 * `fetchImpl` is Electron's net.fetch in the app (respects system proxy) or global fetch in tests.
 */
function createHttp(fetchImpl, options = {}) {
  // In a browser, custom headers like User-Agent would trigger CORS preflights that some services reject.
  const baseHeaders = options.browser ? { Accept: 'application/json' } : { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  const cache = new Map(); // url -> { at, body }, only for opts.cacheMs

  async function json(url, opts = {}) {
    if (opts.cacheMs) {
      const hit = cache.get(url);
      if (hit && Date.now() - hit.at < opts.cacheMs) return hit.body;
    }
    const body = await request(url, opts);
    if (opts.cacheMs) {
      if (cache.size > 200) cache.clear();
      cache.set(url, { at: Date.now(), body });
    }
    return body;
  }

  async function request(url, opts) {
    let lastErr;
    const waits = [1500, 4000].slice(0, opts.retries != null ? opts.retries : 2);
    for (let attempt = 0; attempt <= waits.length; attempt++) {
      try {
        const res = await fetchImpl(url, {
          headers: { ...baseHeaders, ...(opts.headers || {}) },
          signal: AbortSignal.timeout(opts.timeout || 25000),
        });
        if (res.status === 429 || res.status >= 500) {
          let reason = '';
          try {
            reason = String(JSON.parse(await res.text()).reason || '');
          } catch (e) {
            /* ignore */
          }
          if (res.status === 429 && /daily/i.test(reason)) {
            throw Object.assign(new Error('palvelun päiväkohtainen kyselyraja on täynnä, yritä myöhemmin uudelleen'), { final: true });
          }
          lastErr = new Error(res.status === 429 ? 'palvelu on hetkellisesti ruuhkautunut' : 'palvelin vastasi ' + res.status);
          if (attempt < waits.length) await new Promise((r) => setTimeout(r, waits[attempt]));
          continue;
        }
        const text = await res.text();
        let body;
        try {
          body = JSON.parse(text);
        } catch (e) {
          throw new Error('palvelin vastasi ' + res.status);
        }
        if (!res.ok && !(body && (body.code || body.error))) throw new Error('palvelin vastasi ' + res.status);
        return body;
      } catch (e) {
        if (e.final) throw e;
        lastErr = e;
        if (e.name === 'TimeoutError') lastErr = new Error('aikakatkaisu');
        if (attempt < waits.length) await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw lastErr;
  }
  return { json };
}

module.exports = { createHttp };
