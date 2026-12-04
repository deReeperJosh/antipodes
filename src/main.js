import Globe from 'globe.gl';
import { geoArea, geoContains } from 'd3-geo';

const R_KM = 6371;
const MAX_KM = 300; // pairs are precomputed up to the slider's maximum
const PAGE = 200;
const DEG = Math.PI / 180;

const $ = (id) => document.getElementById(id);
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryName = (cc) => {
  try { return regionNames.of(cc) || cc; } catch { return cc; }
};
const fmtPop = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const antipode = (lat, lng) => ({ lat: -lat, lng: lng > 0 ? lng - 180 : lng + 180 });

// ---------- state ----------
let cities = [];
let allPairs = [];   // every pair within MAX_KM, sorted by distance
let shown = [];      // current filtered + sorted pairs
let shownCount = PAGE;
let selected = null;
let hoverIso = null;

// ---------- globe ----------
const globeEl = $('globe');
const world = new Globe(globeEl)
  .backgroundColor('#05070d')
  .showGraticules(true)
  .atmosphereColor('#4aa3ff')
  .atmosphereAltitude(0.12);
world.globeMaterial().color.set('#0b2239');

const resize = () => world.width(globeEl.clientWidth).height(globeEl.clientHeight);
new ResizeObserver(resize).observe(globeEl);
resize();
world.pointOfView({ lat: 15, lng: 115, altitude: 2.3 });

// ---------- data loading ----------
const [cityRows, countries] = await Promise.all([
  fetch('data/cities.json').then((r) => r.json()),
  fetch('data/countries.json').then((r) => r.json()),
]);

cities = cityRows.map(([name, cc, lat, lng, pop], i) => {
  const la = lat * DEG, lo = lng * DEG;
  return {
    i, name, cc, lat, lng, pop,
    country: countryName(cc),
    key: norm(name),
    v: [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)],
  };
});
cities.forEach((c) => (c.ckey = norm(c.country)));

// ---------- countries + antipodal ghosts ----------
// Flip every ring to its antipode. Each polygon is shifted by a single ±180°
// (instead of wrapping per point) so the ring stays continuous for triangulation.
function ghostGeometry(geom) {
  return {
    type: 'MultiPolygon',
    coordinates: geom.coordinates.map((poly) => {
      const outer = poly[0];
      const meanLng = outer.reduce((s, p) => s + p[0], 0) / outer.length;
      const shift = meanLng < 0 ? 180 : -180;
      return poly.map((ring) => ring.map(([x, y]) => [x + shift, -y]).reverse());
    }),
  };
}

const basePolys = countries.features.map((f) => ({ ...f, kind: 'base' }));
const ghostPolys = countries.features.map((f) => ({
  type: 'Feature', kind: 'ghost', properties: f.properties, geometry: ghostGeometry(f.geometry),
}));

world
  .polygonCapColor((d) => {
    const hot = hoverIso && d.properties.iso === hoverIso && d.properties.name;
    if (d.kind === 'ghost') return hot ? 'rgba(255,170,90,0.75)' : 'rgba(255,140,60,0.32)';
    return hot ? '#5f8a78' : '#3f5e52';
  })
  .polygonSideColor(() => 'rgba(0,0,0,0)')
  .polygonStrokeColor((d) => (d.kind === 'ghost' ? 'rgba(255,154,77,0.8)' : 'rgba(170,200,190,0.45)'))
  .polygonAltitude((d) => (d.kind === 'ghost' ? 0.009 : 0.004))
  .polygonsTransitionDuration(0)
  .polygonLabel((d) => `<div class="globe-tip">${d.kind === 'ghost'
    ? `Antipode of <b>${d.properties.name}</b>`
    : `<b>${d.properties.name}</b>`}</div>`)
  .onPolygonHover((d) => {
    const iso = d ? d.properties.iso : null;
    if (iso !== hoverIso) { hoverIso = iso; world.polygonsData(world.polygonsData()); }
  });

function updatePolygons() {
  world.polygonsData($('tGhost').checked ? [...basePolys, ...ghostPolys] : basePolys);
}

// ---------- antipodal pair search (3D grid on unit vectors) ----------
function computePairs() {
  const cell = (MAX_KM / R_KM) * 1.01; // chord ≈ arc at this scale
  const k = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map();
  for (const c of cities) {
    const key = k(...c.v);
    (grid.get(key) || grid.set(key, []).get(key)).push(c.i);
  }
  const out = [];
  for (const c of cities) {
    const a = [-c.v[0], -c.v[1], -c.v[2]];
    const cx = Math.floor(a[0] / cell), cy = Math.floor(a[1] / cell), cz = Math.floor(a[2] / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const list = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (!list) continue;
      for (const j of list) {
        if (j <= c.i) continue;
        const v = cities[j].v;
        const d = R_KM * Math.acos(Math.min(1, a[0] * v[0] + a[1] * v[1] + a[2] * v[2]));
        if (d <= MAX_KM) out.push({ a: c, b: cities[j], d });
      }
    }
  }
  return out.sort((p, q) => p.d - q.d);
}
allPairs = computePairs();

// Keep a pair only if it is the closest antipodal match for at least one of its cities.
function filterPairs() {
  const maxKm = +$('dist').value;
  const minPop = +$('minPop').value;
  const q = norm($('search').value.trim());
  const best = new Map();
  for (const p of allPairs) {
    if (p.d > maxKm) break;
    if (p.a.pop < minPop || p.b.pop < minPop) continue;
    if (!best.has(p.a.i)) best.set(p.a.i, p);
    if (!best.has(p.b.i)) best.set(p.b.i, p);
  }
  let list = [...new Set(best.values())];
  if (q) {
    list = list.filter((p) => p.a.key.includes(q) || p.b.key.includes(q) || p.a.ckey.includes(q) || p.b.ckey.includes(q));
  }
  // Put the bigger city first so pairs read naturally.
  list = list.map((p) => (p.b.pop > p.a.pop ? { a: p.b, b: p.a, d: p.d } : p));
  const sort = $('sort').value;
  if (sort === 'big') list.sort((p, q2) => Math.min(q2.a.pop, q2.b.pop) - Math.min(p.a.pop, p.b.pop));
  else if (sort === 'name') list.sort((p, q2) => p.a.name.localeCompare(q2.a.name));
  else list.sort((p, q2) => p.d - q2.d);
  return list;
}

// ---------- rendering ----------
function updatePoints() {
  if (!$('tDots').checked) { world.pointsData([]); return; }
  const pts = [];
  const seen = new Set();
  for (const p of shown) {
    for (const [c, other] of [[p.a, p.b], [p.b, p.a]]) {
      if (!seen.has(c.i)) { seen.add(c.i); pts.push({ lat: c.lat, lng: c.lng, kind: 'real', pair: p }); }
      const g = antipode(other.lat, other.lng);
      pts.push({ ...g, kind: 'ghost', pair: p });
    }
  }
  world
    .pointsData(pts)
    .pointLat('lat').pointLng('lng')
    .pointColor((d) => (d.kind === 'real' ? '#6fe3ff' : '#ff9a4d'))
    .pointAltitude((d) => (d.kind === 'real' ? 0.012 : 0.014))
    .pointRadius((d) => (d.kind === 'real' ? 0.16 : 0.11))
    .pointsMerge(true);
}

function renderList() {
  const ul = $('list');
  ul.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const p of shown.slice(0, shownCount)) {
    const li = document.createElement('li');
    if (p === selected) li.className = 'sel';
    li.innerHTML = `<div class="pair">${p.a.name}<span class="arrow">⇄</span>${p.b.name}</div>
      <div class="meta">${p.a.country} · ${p.b.country} · <b>${Math.round(p.d)} km</b> off · ${fmtPop(p.a.pop)} / ${fmtPop(p.b.pop)}</div>`;
    li.onclick = () => select(p, true);
    frag.appendChild(li);
  }
  ul.appendChild(frag);
  $('more').hidden = shown.length <= shownCount;
  $('stats').textContent = `${shown.length.toLocaleString()} antipodal pairs within ${$('dist').value} km`;
}

function refresh() {
  $('distVal').textContent = `${$('dist').value} km`;
  shown = filterPairs();
  shownCount = PAGE;
  if (selected && !shown.includes(selected)) {
    selected = shown.find((p) => p.a === selected.a && p.b === selected.b) || selected;
  }
  renderList();
  updatePoints();
}

// Draw rings, dashed paths and labels for whatever is currently selected.
function showMarkers(rings, paths, labels) {
  world
    .ringsData(rings)
    .ringLat('lat').ringLng('lng')
    .ringColor(() => (t) => `rgba(255,255,255,${1 - t})`)
    .ringMaxRadius(1.8).ringPropagationSpeed(1.5).ringRepeatPeriod(1100)
    .pathsData(paths)
    .pathPoints((d) => d).pathPointLat((d) => d.lat).pathPointLng((d) => d.lng)
    .pathPointAlt(0.015)
    .pathColor(() => '#ffffff').pathStroke(1.5)
    .pathDashLength(0.15).pathDashGap(0.08).pathDashAnimateTime(2500)
    .htmlElementsData(labels)
    .htmlLat('lat').htmlLng('lng').htmlAltitude(0.02)
    .htmlElement((d) => {
      // globe.gl owns the outer element's transform; offset the inner label instead.
      const el = document.createElement('div');
      const inner = document.createElement('div');
      inner.className = `lbl ${d.cls}`;
      inner.textContent = d.text;
      el.appendChild(inner);
      return el;
    });
}

function openDetail(html, flyTargets) {
  const box = $('detail');
  box.hidden = false;
  box.innerHTML = `<button class="close" title="Close">×</button>${html}`;
  box.querySelector('.close').onclick = clearSelection;
  box.querySelectorAll('button[data-fly]').forEach((b) => {
    b.onclick = () => flyTo(flyTargets[+b.dataset.fly]);
  });
}

function select(p, fly) {
  selected = p;
  renderList();
  const gB = antipode(p.b.lat, p.b.lng);
  const gA = antipode(p.a.lat, p.a.lng);
  showMarkers([p.a, p.b], [[p.a, gB], [p.b, gA]], [
    { ...p.a, cls: 'real', text: p.a.name },
    { ...p.b, cls: 'real', text: p.b.name },
    { ...gB, cls: 'ghost', text: `${p.b.name} (antipode)` },
    { ...gA, cls: 'ghost', text: `${p.a.name} (antipode)` },
  ]);
  openDetail(`<h3>${Math.round(p.d)} km from a perfect antipode</h3>
    ${[p.a, p.b].map((c, i) => `<div class="city"><div>${c.name}, ${c.country}
      <small>${c.lat.toFixed(3)}, ${c.lng.toFixed(3)} · pop. ${c.pop.toLocaleString()}</small></div>
      <button data-fly="${i}">Fly here</button></div>`).join('')}
    <div class="note">The dashed line joins each city to its partner's antipode. Its length is the mismatch.</div>`,
  [p.a, p.b]);
  if (fly) flyTo(p.a);
}

function clearSelection() {
  selected = null;
  world.ringsData([]).pathsData([]).htmlElementsData([]);
  $('detail').hidden = true;
  renderList();
}

function flyTo(c) {
  world.pointOfView({ lat: c.lat, lng: c.lng, altitude: Math.min(world.pointOfView().altitude, 0.55) }, 1500);
}

// ---------- click-anywhere lookup ----------
const unitVec = (lat, lng) => {
  const la = lat * DEG, lo = lng * DEG;
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
};
const arcKm = (u, v) => R_KM * Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));

function nearestCity(lat, lng) {
  const v = unitVec(lat, lng);
  let best = null, bestDot = -2;
  for (const c of cities) {
    const dot = v[0] * c.v[0] + v[1] * c.v[1] + v[2] * c.v[2];
    if (dot > bestDot) { bestDot = dot; best = c; }
  }
  return { city: best, km: arcKm(v, best.v) };
}

// d3-geo needs clockwise outer rings; fix any polygon whose area says it is inside-out.
const lookupCountries = countries.features.map((f) => ({
  name: f.properties.name,
  geometry: {
    type: 'MultiPolygon',
    coordinates: f.geometry.coordinates.map((poly) =>
      geoArea({ type: 'Polygon', coordinates: poly }) > 2 * Math.PI ? poly.map((r) => [...r].reverse()) : poly),
  },
}));
const countryAt = (lat, lng) => lookupCountries.find((f) => geoContains(f.geometry, [lng, lat]))?.name;
const fmtLL = (p) => `${Math.abs(p.lat).toFixed(2)}°${p.lat >= 0 ? 'N' : 'S'}, ${Math.abs(p.lng).toFixed(2)}°${p.lng >= 0 ? 'E' : 'W'}`;

function lookup({ lat, lng }) {
  selected = null;
  renderList();
  const here = { lat, lng };
  const there = antipode(lat, lng);
  const near = nearestCity(here.lat, here.lng);
  const far = nearestCity(there.lat, there.lng);
  const farGhost = antipode(far.city.lat, far.city.lng);
  const pairKm = R_KM * Math.PI - arcKm(near.city.v, far.city.v);
  const hereIn = countryAt(here.lat, here.lng);
  const thereIn = countryAt(there.lat, there.lng);

  showMarkers([here, there], [[here, farGhost]], [
    { ...here, cls: 'pin', text: 'Your point' },
    { ...farGhost, cls: 'ghost', text: `${far.city.name} (antipode)` },
    { ...there, cls: 'pin', text: 'Antipode of your point' },
    { ...far.city, cls: 'real', text: far.city.name },
  ]);

  const place = (label, p, inside, n, i) => `<div class="city"><div>
      <b>${label}</b> · ${inside || 'open ocean'}
      <small>${fmtLL(p)}</small>
      <small>Nearest city: ${n.city.name}, ${n.city.country} (${Math.round(n.km).toLocaleString()} km)</small></div>
      <button data-fly="${i}">Fly here</button></div>`;
  openDetail(`<h3>Antipode lookup</h3>
    ${place('Your point', here, hereIn, near, 0)}
    ${place('Its antipode', there, thereIn, far, 1)}
    <div class="note">${near.city.name} and ${far.city.name} are <b>${Math.round(pairKm).toLocaleString()} km</b>
      from being exact antipodes. The dashed line runs from your point to ${far.city.name}'s antipode.</div>`,
  [here, there]);
}

// A click close to a matched city selects its pair; anywhere else runs a lookup.
// (Merged points aren't individually clickable, so this works from coordinates.)
function handleClick(coords) {
  if (!coords) return;
  if ($('tDots').checked) {
    const maxDeg = Math.max(0.05, world.pointOfView().altitude * 0.5);
    const v = unitVec(coords.lat, coords.lng);
    let bestP = null, bestKm = Infinity;
    for (const p of shown) {
      for (const c of [p.a, p.b]) {
        const km = arcKm(v, c.v);
        if (km < bestKm) { bestKm = km; bestP = p; }
      }
    }
    if (bestP && bestKm / R_KM / DEG <= maxDeg) { select(bestP, false); return; }
  }
  lookup(coords);
}
world.onGlobeClick(handleClick);
world.onPolygonClick((_, __, coords) => handleClick(coords));
world.onPointClick((_, __, coords) => handleClick(coords));

// ---------- controls ----------
let t;
const debounced = () => { clearTimeout(t); t = setTimeout(refresh, 120); };
$('dist').addEventListener('input', () => { $('distVal').textContent = `${$('dist').value} km`; debounced(); });
$('minPop').addEventListener('change', refresh);
$('sort').addEventListener('change', refresh);
$('search').addEventListener('input', debounced);
$('tGhost').addEventListener('change', updatePolygons);
$('tDots').addEventListener('change', updatePoints);
$('more').addEventListener('click', () => { shownCount += PAGE; renderList(); });
$('flip').addEventListener('click', () => {
  const { lat, lng, altitude } = world.pointOfView();
  world.pointOfView({ ...antipode(lat, lng), altitude }, 2000);
});

updatePolygons();
refresh();
$('loading').remove();
