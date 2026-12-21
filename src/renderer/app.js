'use strict';

/* global L, ICONS */

(function () {
  const $ = (id) => document.getElementById(id);
  const LEVEL_LABEL = ['Normaali ajokeli', 'Huono ajokeli', 'Erittäin huono ajokeli'];
  const LEVEL_SHORT = ['Normaali keli', 'Huono keli', 'Erittäin huono keli'];
  const COLORS = ['#16a34a', '#f59e0b', '#dc2626'];
  const ACCENT = '#2563eb';
  const WEEKDAY_FI = {
    MONDAY: 'ma', TUESDAY: 'ti', WEDNESDAY: 'ke', THURSDAY: 'to', FRIDAY: 'pe', SATURDAY: 'la', SUNDAY: 'su',
  };

  const state = {
    from: null, // { name, detail, lat, lon }
    to: null,
    plan: null,
    selected: 0,
    placeNames: {}, // route id -> [names]
  };

  /* ---------------- Helpers ---------------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const pad = (x) => String(x).padStart(2, '0');
  const fmtTime = (ms) => {
    const d = new Date(ms);
    return `${pad(d.getHours())}.${pad(d.getMinutes())}`;
  };
  const fmtDate = (ms) => new Date(ms).toLocaleDateString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric' });
  const fmtDateTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()} klo ${pad(d.getHours())}.${pad(d.getMinutes())}`;
  };
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  function fmtDuration(sec) {
    const m = Math.round(sec / 60);
    const h = Math.floor(m / 60);
    return h > 0 ? `${h} h ${m % 60} min` : `${m} min`;
  }
  const fmtKm = (m) => (m >= 100000 ? `${Math.round(m / 1000)} km` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
  const fmtTemp = (t) => (t == null ? '–' : `${Math.round(t) === 0 ? 0 : Math.round(t)}°`);
  const levelClass = (lvl) => (lvl >= 0 ? String(lvl) : 'x');
  const localDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  function showError(msg) {
    const el = $('form-error');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  /* ---------------- Map ---------------- */

  const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([62.6, 25.5], 6);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'basemap',
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);

  const layers = {
    alternatives: L.layerGroup().addTo(map),
    route: L.layerGroup().addTo(map),
    markers: L.layerGroup().addTo(map),
    messages: L.layerGroup().addTo(map),
    endpoints: L.layerGroup().addTo(map),
  };
  const sampleMarkers = [];
  const messageMarkers = new Map();

  const pinIcon = (cls) => L.divIcon({ className: '', html: `<div class="pin ${cls}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });

  function drawEndpoints() {
    layers.endpoints.clearLayers();
    if (state.from) L.marker([state.from.lat, state.from.lon], { icon: pinIcon('pin-start'), keyboard: false }).bindTooltip(esc(state.from.name)).addTo(layers.endpoints);
    if (state.to) L.marker([state.to.lat, state.to.lon], { icon: pinIcon('pin-end'), keyboard: false }).bindTooltip(esc(state.to.name)).addTo(layers.endpoints);
  }

  // Click on the map: offer to use the spot as start or destination.
  // Click on the map: offer to use the spot as start or destination right away;
  // the place name is filled in as soon as it arrives.
  map.on('click', (e) => {
    const { lat, lng } = e.latlng;
    const place = { name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`, detail: '', lat, lon: lng };
    const div = document.createElement('div');
    div.innerHTML = `<div class="popup-title"></div><div class="popup-sub">Haetaan paikan nimeä…</div><div class="popup-actions"><button data-k="from">Aseta lähtöpaikaksi</button><button data-k="to">Aseta määränpääksi</button></div>`;
    div.querySelector('.popup-title').textContent = 'Valittu kohta';
    let chosenKey = null;
    div.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        chosenKey = b.dataset.k;
        setPlace(chosenKey, place);
        map.closePopup(popup);
      })
    );
    const popup = L.popup().setLatLng(e.latlng).setContent(div).openOn(map);
    window.api.reverse({ lat, lon: lng }).then((r) => {
      const sub = div.querySelector('.popup-sub');
      if (r.ok && r.data) {
        place.name = r.data;
        div.querySelector('.popup-title').textContent = r.data;
        sub.remove();
        // The user may already have picked the spot: update the field with the real name.
        if (chosenKey && state[chosenKey] === place) setPlace(chosenKey, place);
      } else {
        sub.textContent = place.name;
      }
    });
  });

  /* ---------------- Autocomplete ---------------- */

  function setPlace(key, place) {
    state[key] = place;
    $(key).value = place ? place.name + (place.detail ? ', ' + place.detail : '') : '';
    drawEndpoints();
    if (state.from && state.to && !state.plan) {
      map.fitBounds(L.latLngBounds([[state.from.lat, state.from.lon], [state.to.lat, state.to.lon]]), { padding: [60, 60] });
    } else if (place && !state.plan) {
      map.setView([place.lat, place.lon], Math.max(map.getZoom(), 9));
    }
  }

  function setupAutocomplete(key) {
    const input = $(key);
    const list = $(key + '-list');
    let items = [];
    let active = -1;
    let timer = null;
    let seq = 0;

    function close() {
      list.hidden = true;
      active = -1;
    }
    function render() {
      list.innerHTML = '';
      if (items.length === 0) {
        const li = document.createElement('li');
        li.className = 's-empty';
        li.textContent = 'Ei hakutuloksia';
        list.appendChild(li);
      }
      items.forEach((it, i) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        if (i === active) li.classList.add('active');
        const n = document.createElement('span');
        n.className = 's-name';
        n.textContent = it.name;
        li.appendChild(n);
        if (it.detail) {
          const d = document.createElement('span');
          d.className = 's-detail';
          d.textContent = it.detail;
          li.appendChild(d);
        }
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          choose(i);
        });
        list.appendChild(li);
      });
      list.hidden = false;
    }
    function choose(i) {
      const it = items[i];
      if (!it) return;
      setPlace(key, it);
      close();
      showError('');
    }

    input.addEventListener('input', () => {
      state[key] = null; // typed text no longer matches a chosen place
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) {
        close();
        return;
      }
      timer = setTimeout(async () => {
        const my = ++seq;
        const r = await window.api.search(q);
        if (my !== seq || document.activeElement !== input) return;
        items = r.ok ? r.data : [];
        active = items.length ? 0 : -1;
        render();
      }, 250);
    });
    input.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') {
        active = Math.min(items.length - 1, active + 1);
        render();
        e.preventDefault();
      } else if (e.key === 'ArrowUp') {
        active = Math.max(0, active - 1);
        render();
        e.preventDefault();
      } else if (e.key === 'Enter') {
        if (active >= 0) {
          choose(active);
          e.preventDefault();
        }
      } else if (e.key === 'Escape') {
        close();
      }
    });
    input.addEventListener('blur', () => setTimeout(close, 120));
    input.addEventListener('focus', () => input.select());

    /** Resolves typed text to the first search result if no place was picked. */
    return async function resolve() {
      if (state[key]) return state[key];
      const q = input.value.trim();
      if (q.length < 2) return null;
      const r = await window.api.search(q, true);
      if (r.ok && r.data.length) {
        setPlace(key, r.data[0]);
        return r.data[0];
      }
      return null;
    };
  }

  const resolveFrom = setupAutocomplete('from');
  const resolveTo = setupAutocomplete('to');

  $('swap').addEventListener('click', () => {
    const f = state.from;
    const fv = $('from').value;
    state.from = state.to;
    $('from').value = $('to').value;
    state.to = f;
    $('to').value = fv;
    drawEndpoints();
  });

  /* ---------------- Date & time ---------------- */

  const FORECAST_DAYS = 16;

  function initDateTime() {
    const now = new Date();
    const d = new Date(now.getTime() + 15 * 60000);
    d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
    $('date').value = localDateStr(d);
    $('date').min = localDateStr(now);
    $('time').value = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    updateDateUI();
  }

  function departureMs() {
    const dv = $('date').value;
    const tv = $('time').value;
    if (!dv || !tv) return NaN;
    const [y, m, d] = dv.split('-').map(Number);
    const [hh, mm] = tv.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm).getTime();
  }

  function updateDateUI() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const [y, m, d] = ($('date').value || localDateStr(today)).split('-').map(Number);
    const sel = new Date(y, m - 1, d);
    const diff = Math.round((sel - today) / 86400000);
    document.querySelectorAll('#day-chips .chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.day) === diff));

    const note = $('forecast-note');
    note.classList.remove('none');
    if (diff >= FORECAST_DAYS) {
      note.textContent = 'Sääennustetta ei ole vielä saatavilla näin pitkälle (ennuste ulottuu noin 15 päivän päähän). Reitit ja tiedossa olevat tietyöt näytetään, mutta ajokeliä ei voi arvioida.';
      note.classList.add('none');
      note.hidden = false;
    } else if (diff > 10) {
      note.textContent = 'Yli 10 päivän sääennuste on hyvin epävarma ja vain suuntaa-antava.';
      note.hidden = false;
    } else if (diff > 5) {
      note.textContent = 'Yli 5 päivän ennusteessa on epävarmuutta. Tarkista keli uudelleen lähempänä ajopäivää.';
      note.hidden = false;
    } else if (diff < 0) {
      note.textContent = 'Valittu päivä on menneisyydessä.';
      note.classList.add('none');
      note.hidden = false;
    } else {
      note.hidden = true;
    }
  }

  $('date').addEventListener('change', updateDateUI);
  document.querySelectorAll('#day-chips .chip').forEach((c) =>
    c.addEventListener('click', () => {
      const d = new Date();
      d.setDate(d.getDate() + Number(c.dataset.day));
      $('date').value = localDateStr(d);
      updateDateUI();
    })
  );

  /* ---------------- Search ---------------- */

  let searchSeq = 0;

  $('trip-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const btn = $('submit');
    const dep = departureMs();
    if (!Number.isFinite(dep)) return showError('Valitse ajopäivä ja lähtöaika.');
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (dep < today.getTime()) return showError('Valitse tämä päivä tai myöhempi päivä.');

    btn.disabled = true;
    btn.classList.add('loading');
    btn.querySelector('.label').textContent = 'Haetaan…';
    const my = ++searchSeq;
    try {
      const [from, to] = await Promise.all([resolveFrom(), resolveTo()]);
      if (!from) throw new Error('Lähtöpaikkaa ei löytynyt. Kirjoita paikka ja valitse se listasta.');
      if (!to) throw new Error('Määränpäätä ei löytynyt. Kirjoita paikka ja valitse se listasta.');
      if (Math.abs(from.lat - to.lat) < 1e-4 && Math.abs(from.lon - to.lon) < 1e-4) throw new Error('Lähtöpaikka ja määränpää ovat samat.');
      const r = await window.api.planTrip({ from, to, departureMs: dep });
      if (my !== searchSeq) return;
      if (!r.ok) throw new Error(r.error);
      state.plan = r.data;
      state.placeNames = {};
      state.selected = 0;
      renderResults();
    } catch (err) {
      showError(err.message || 'Haku epäonnistui. Tarkista verkkoyhteys ja yritä uudelleen.');
    } finally {
      if (my === searchSeq) {
        btn.disabled = false;
        btn.classList.remove('loading');
        btn.querySelector('.label').textContent = 'Näytä ajokeli';
      }
    }
  });

  /* ---------------- Results ---------------- */

  function renderResults() {
    const plan = state.plan;
    $('empty').hidden = true;
    $('results').hidden = false;

    const list = $('route-list');
    list.innerHTML = '';
    const fastest = plan.routes[0].duration;
    plan.routes.forEach((r, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'route-opt' + (i === state.selected ? ' selected' : '');
      const extra = i === 0 ? '<span class="tag">Nopein</span>' : `<span class="r-meta">+${Math.max(1, Math.round((r.duration - fastest) / 60))} min</span>`;
      const lvl = r.worst;
      const badge = lvl >= 0 ? `<span class="badge c-${lvl}">${LEVEL_SHORT[lvl]}</span>` : `<span class="badge c-x">${r.weatherError ? 'Ei säätietoja' : 'Ei ennustetta'}</span>`;
      const works = r.messages.length ? ` · ${r.messages.length} tiedote${r.messages.length > 1 ? 'tta' : ''}` : '';
      b.innerHTML = `
        <div class="r-time">${fmtDuration(r.duration)}<small>${fmtKm(r.distance)}</small></div>
        <div class="r-side">${extra}${badge}</div>
        <div class="r-via">${r.summary ? 'Reitti: ' + esc(r.summary) : 'Vaihtoehto ' + (i + 1)}${works}</div>`;
      b.addEventListener('click', () => selectRoute(i));
      list.appendChild(b);
    });

    selectRoute(state.selected, true);
    // On phones the results are below the form: bring them into view.
    if (window.matchMedia('(max-width: 760px)').matches) $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function selectRoute(i, fit = true) {
    state.selected = i;
    document.querySelectorAll('.route-opt').forEach((el, k) => el.classList.toggle('selected', k === i));
    drawRoutes(fit);
    renderDetail();
    loadPlaceNames(state.plan.routes[i]);
  }

  function drawRoutes(fit) {
    const plan = state.plan;
    layers.alternatives.clearLayers();
    layers.route.clearLayers();
    layers.markers.clearLayers();
    layers.messages.clearLayers();
    sampleMarkers.length = 0;
    messageMarkers.clear();

    plan.routes.forEach((r, i) => {
      if (i === state.selected) return;
      const line = L.polyline(r.coords.map((c) => [c[1], c[0]]), { color: '#8f9aa8', weight: 6, opacity: 0.65 });
      line.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        selectRoute(i, false);
      });
      line.bindTooltip(`${fmtDuration(r.duration)} · ${fmtKm(r.distance)}`, { sticky: true });
      line.addTo(layers.alternatives);
    });

    const r = plan.routes[state.selected];
    const latlngs = r.coords.map((c) => [c[1], c[0]]);
    L.polyline(latlngs, { color: '#ffffff', weight: 10, opacity: 1, interactive: false }).addTo(layers.route);

    // Colour each stretch by the driving condition at the nearest sample point.
    const s = r.samples;
    for (let k = 0; k < s.length; k++) {
      const a = k === 0 ? 0 : Math.round((s[k - 1].coordIndex + s[k].coordIndex) / 2);
      const b = k === s.length - 1 ? r.coords.length - 1 : Math.round((s[k].coordIndex + s[k + 1].coordIndex) / 2);
      if (b <= a) continue;
      const color = s[k].eval ? COLORS[s[k].eval.level] : ACCENT;
      L.polyline(latlngs.slice(a, b + 1), { color, weight: 6, opacity: 1, interactive: false }).addTo(layers.route);
    }

    s.forEach((smp, k) => {
      if (k === 0 || k === s.length - 1) {
        sampleMarkers.push(null);
        return;
      }
      const cls = smp.eval ? 'lvl-' + smp.eval.level : '';
      const m = L.marker([smp.lat, smp.lon], {
        // Transparent 30 px hit area around the small dot makes it easy to click.
        icon: L.divIcon({ className: 'wx-hit', html: `<div class="wx-dot ${cls}"></div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
        keyboard: false,
      });
      m.bindPopup(() => samplePopup(r, k));
      m.addTo(layers.markers);
      sampleMarkers.push(m);
    });

    r.messages.forEach((msg) => {
      if (!msg.point) return;
      const icon = msg.type === 'ROAD_WORK' ? ICONS.roadwork : ICONS.info;
      const m = L.marker([msg.point.lat, msg.point.lon], {
        icon: L.divIcon({ className: '', html: `<div class="rw-icon">${icon}</div>`, iconSize: [24, 24], iconAnchor: [12, 14] }),
        keyboard: false,
        zIndexOffset: 500,
      });
      m.bindPopup(() => {
        const d = document.createElement('div');
        d.innerHTML = `<div class="popup-title"></div><div class="p-loc"></div><div class="p-time" style="color:#69707a;margin-top:4px"></div>`;
        d.querySelector('.popup-title').textContent = msg.title || msg.kind;
        d.querySelector('.p-loc').textContent = msg.location;
        d.querySelector('.p-time').textContent = timeRangeText(msg);
        return d;
      });
      m.addTo(layers.messages);
      messageMarkers.set(msg.id, m);
    });

    drawEndpoints();
    if (fit) map.fitBounds(L.latLngBounds(latlngs), { paddingTopLeft: [40, 40], paddingBottomRight: [40, 70] });
  }

  function samplePopup(r, k) {
    const smp = r.samples[k];
    const names = state.placeNames[r.id] || [];
    const d = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'popup-title';
    title.textContent = `${names[k] || 'Km ' + Math.round(smp.distKm)} · klo ${fmtTime(smp.timeMs)}`;
    d.appendChild(title);
    const body = document.createElement('div');
    if (smp.eval) {
      const ev = smp.eval;
      body.innerHTML = `<div class="c-${ev.level}" style="font-weight:600">${LEVEL_LABEL[ev.level]}</div>`;
      const p = document.createElement('div');
      p.textContent = `${ev.description}, ${fmtTemp(ev.temperature)}`;
      body.appendChild(p);
      ev.reasons.forEach((rs) => {
        const li = document.createElement('div');
        li.textContent = '• ' + rs.text;
        body.appendChild(li);
      });
    } else {
      body.textContent = 'Ei sääennustetta tälle ajankohdalle.';
    }
    d.appendChild(body);
    return d;
  }

  function timeRangeText(msg) {
    if (msg.start && msg.end) return `${fmtDateTime(msg.start)} – ${fmtDateTime(msg.end)}`;
    if (msg.start) return `Alkaen ${fmtDateTime(msg.start)}`;
    if (msg.end) return `Päättyy ${fmtDateTime(msg.end)}`;
    return '';
  }

  /** Loads place names a few at a time so the list fills in progressively. */
  async function loadPlaceNames(route) {
    if (state.placeNames[route.id]) return;
    const names = route.samples.map(() => '');
    if (state.from) names[0] = state.from.name;
    if (state.to) names[names.length - 1] = state.to.name;
    state.placeNames[route.id] = names;
    const todo = route.samples.map((s, i) => i).filter((i) => i > 0 && i < route.samples.length - 1);
    const plan = state.plan;
    for (let k = 0; k < todo.length; k += 3) {
      const chunk = todo.slice(k, k + 3);
      const r = await window.api.placeNames(chunk.map((i) => ({ lat: route.samples[i].lat, lon: route.samples[i].lon })));
      if (state.plan !== plan) return; // a new search replaced these results
      if (r.ok) chunk.forEach((i, j) => (names[i] = r.data[j] || ''));
      if (state.plan.routes[state.selected] === route) renderDetail();
    }
  }

  function renderDetail() {
    const plan = state.plan;
    const r = plan.routes[state.selected];
    const names = (state.placeNames[r.id] || r.samples.map(() => '')).slice();
    if (!state.placeNames[r.id]) {
      if (state.from) names[0] = state.from.name;
      if (state.to) names[names.length - 1] = state.to.name;
    }
    const det = $('detail');
    det.innerHTML = '';

    /* Verdict */
    const v = document.createElement('div');
    const lvl = r.worst;
    v.className = 'verdict v-' + levelClass(lvl);
    const h = document.createElement('h3');
    const p = document.createElement('p');
    if (lvl < 0) {
      h.textContent = 'Ajokeliä ei voi vielä arvioida';
      p.textContent = r.weatherError || plan.reliability.text || 'Sääennustetta ei ole saatavilla valitulle ajankohdalle.';
    } else {
      h.textContent = LEVEL_LABEL[lvl];
      p.textContent = verdictText(r, names);
    }
    v.appendChild(h);
    v.appendChild(p);
    const stats = document.createElement('div');
    stats.className = 'stats';
    const dayTxt = sameDay(r.departureMs, r.arrivalMs) ? fmtDate(r.departureMs) : `${fmtDate(r.departureMs)} – ${fmtDate(r.arrivalMs)}`;
    stats.innerHTML = `
      <div><b>${fmtTime(r.departureMs)} – ${fmtTime(r.arrivalMs)}</b>${esc(dayTxt)}</div>
      <div><b>${fmtDuration(r.duration)}</b>${fmtKm(r.distance)}</div>
      <div><b>${r.tempMin == null ? '–' : r.tempMin === r.tempMax || Math.round(r.tempMin) === Math.round(r.tempMax) ? fmtTemp(r.tempMin) : fmtTemp(r.tempMin) + ' … ' + fmtTemp(r.tempMax)}</b>Lämpötila</div>`;
    v.appendChild(stats);
    det.appendChild(v);

    if (plan.reliability.level !== 'good' && plan.reliability.level !== 'none' && plan.reliability.text) {
      const n = document.createElement('p');
      n.className = 'note';
      n.textContent = plan.reliability.text;
      det.appendChild(n);
    }
    if (lvl >= 0 && r.coverage < 1) {
      const n = document.createElement('p');
      n.className = 'note';
      n.textContent = 'Ennuste ei kata koko matkaa: osalle reitistä ei ole vielä sääennustetta.';
      det.appendChild(n);
    }

    /* Timeline */
    const tlBox = document.createElement('div');
    tlBox.className = 'card box';
    tlBox.innerHTML = '<h4>Keli matkan varrella</h4><p class="sub">Arvioitu ohitusaika ja ennuste kussakin kohdassa</p>';
    const ul = document.createElement('ul');
    ul.className = 'timeline';
    r.samples.forEach((s, k) => {
      const li = document.createElement('li');
      li.className = 'tl';
      const ev = s.eval;
      const place = names[k] || (k === 0 ? 'Lähtö' : k === r.samples.length - 1 ? 'Perillä' : '');
      const dayChange = k > 0 && !sameDay(s.timeMs, r.samples[k - 1].timeMs);
      li.innerHTML = `
        <div class="t-time">${fmtTime(s.timeMs)}<small>${dayChange ? esc(fmtDate(s.timeMs)) : Math.round(s.distKm) + ' km'}</small></div>
        <div class="t-bar ${ev ? 'lvl-' + ev.level : ''}"></div>
        <div class="t-main"><div class="t-place"></div><div class="t-desc"></div></div>
        <div class="t-wx"></div>`;
      li.querySelector('.t-place').textContent = place || `Km ${Math.round(s.distKm)}`;
      const desc = li.querySelector('.t-desc');
      const wx = li.querySelector('.t-wx');
      if (ev) {
        desc.textContent = [ev.description, ...ev.notes].join(' · ');
        if (ev.reasons.length) {
          const rl = document.createElement('ul');
          rl.className = 't-reasons';
          ev.reasons.forEach((rs) => {
            const it = document.createElement('li');
            it.className = 'c-' + rs.level;
            it.textContent = rs.text;
            rl.appendChild(it);
          });
          li.querySelector('.t-main').appendChild(rl);
        }
        const icon = ICONS[ev.icon] || ICONS.cloud;
        const windTxt = `${Math.round(ev.wind)} m/s`;
        wx.innerHTML = `${icon}<div>${fmtTemp(ev.temperature)}<small>${windTxt}</small></div>`;
      } else {
        desc.textContent = 'Ei ennustetta';
      }
      li.addEventListener('click', () => {
        map.setView([s.lat, s.lon], Math.max(map.getZoom(), 10));
        const m = sampleMarkers[k];
        if (m) m.openPopup();
        else L.popup().setLatLng([s.lat, s.lon]).setContent(samplePopup(r, k)).openOn(map);
      });
      ul.appendChild(li);
    });
    tlBox.appendChild(ul);
    det.appendChild(tlBox);

    /* Road works, traffic messages, rush hours */
    const mBox = document.createElement('div');
    mBox.className = 'card box';
    mBox.innerHTML = '<h4>Tietyöt ja liikenne</h4>';
    if (plan.messagesError) {
      const w = document.createElement('p');
      w.className = 'warn-text';
      w.textContent = plan.messagesError;
      mBox.appendChild(w);
    }
    r.rush.forEach((ru) => {
      const d = document.createElement('div');
      d.className = 'msg';
      d.innerHTML = `<div class="m-head"><span class="m-kind k-rush">Ruuhka-aika</span><span class="m-km"></span></div><div class="m-title"></div><div class="m-text">Arkipäivien tyypillinen ruuhka-aika. Varaa matkaan lisäaikaa.</div>`;
      d.querySelector('.m-km').textContent = `km ${Math.round(ru.routeKm)} · klo ${fmtTime(ru.timeMs)}`;
      d.querySelector('.m-title').textContent = `${ru.area}: ohitat alueen ruuhka-aikaan`;
      mBox.appendChild(d);
    });
    r.messages.forEach((msg) => {
      const d = document.createElement('div');
      d.className = 'msg';
      const kindCls = msg.type === 'ROAD_WORK' ? '' : 'k-info';
      d.innerHTML = `<div class="m-head"><span class="m-kind ${kindCls}"></span><span class="m-km"></span></div><div class="m-title"></div><div class="m-text m-loc"></div><div class="m-text m-time"></div><div class="m-chips"></div>`;
      d.querySelector('.m-kind').textContent = msg.kind;
      d.querySelector('.m-km').textContent = msg.routeKm != null ? `km ${Math.round(msg.routeKm)}` : '';
      d.querySelector('.m-title').textContent = msg.title || msg.kind;
      d.querySelector('.m-loc').textContent = msg.location;
      d.querySelector('.m-time').textContent = timeRangeText(msg);
      const chips = d.querySelector('.m-chips');
      const addChip = (t) => {
        const s = document.createElement('span');
        s.textContent = t;
        chips.appendChild(s);
      };
      if (msg.severityText) addChip(msg.severityText);
      msg.restrictions.slice(0, 4).forEach(addChip);
      const wh = workingHoursText(msg.workingHours);
      if (wh) addChip('Työaika: ' + wh);
      d.addEventListener('click', () => {
        if (!msg.point) return;
        map.setView([msg.point.lat, msg.point.lon], Math.max(map.getZoom(), 12));
        const m = messageMarkers.get(msg.id);
        if (m) m.openPopup();
      });
      mBox.appendChild(d);
    });
    if (!r.rush.length && !r.messages.length && !plan.messagesError) {
      const n = document.createElement('p');
      n.className = 'none-text';
      n.textContent = 'Reitillä ei ole tiedossa olevia tietöitä tai liikennetiedotteita matkan aikana.';
      mBox.appendChild(n);
    }
    det.appendChild(mBox);
  }

  function workingHoursText(list) {
    if (!list || !list.length) return '';
    const short = (t) => (t || '').slice(0, 5).replace(':', '.');
    const groups = new Map();
    for (const w of list) {
      const key = `${short(w.start)}–${short(w.end)}`;
      if (!groups.has(key)) groups.set(key, []);
      const wd = WEEKDAY_FI[w.weekday] || '';
      if (wd && !groups.get(key).includes(wd)) groups.get(key).push(wd);
    }
    const order = ['ma', 'ti', 'ke', 'to', 'pe', 'la', 'su'];
    const daysText = (days) => {
      const idx = days.map((d) => order.indexOf(d)).sort((a, b) => a - b);
      if (idx.length === 7) return 'joka päivä';
      const contiguous = idx.length > 2 && idx.every((v, k) => k === 0 || v === idx[k - 1] + 1);
      if (contiguous) return `${order[idx[0]]}–${order[idx[idx.length - 1]]}`;
      return idx.map((k) => order[k]).join(', ');
    };
    return [...groups.entries()]
      .slice(0, 2)
      .map(([time, days]) => `${daysText(days)} ${time}`.trim())
      .join('; ');
  }

  /** One-sentence summary: where and when the worst conditions occur. */
  function verdictText(r, names) {
    const ev = r.samples.filter((s) => s.eval);
    if (r.worst === 0) {
      const hasDark = ev.some((s) => s.eval.notes.includes('Pimeää'));
      return 'Sää ei ennusteen mukaan heikennä ajokeliä reitilläsi.' + (hasDark ? ' Osa matkasta ajetaan pimeässä.' : '');
    }
    const worstIdx = r.samples.findIndex((s) => s.eval && s.eval.level === r.worst);
    const s = r.samples[worstIdx];
    const place = names[worstIdx] ? `${names[worstIdx]} (km ${Math.round(s.distKm)})` : `km ${Math.round(s.distKm)}`;
    const reason = s.eval.reasons[0] ? s.eval.reasons[0].text : s.eval.description;
    const affected = ev.filter((x) => x.eval.level >= 1).length;
    const share = Math.round((affected / ev.length) * 100);
    return `${reason}. Pahimmillaan kohdassa ${place} noin klo ${fmtTime(s.timeMs)}. Heikentynyt keli noin ${share} %:lla reitistä.`;
  }

  initDateTime();
  $('from').focus();
})();
