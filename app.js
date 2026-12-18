// Coral larval connectivity map. Plain Leaflet, no build step.
// Data: data/sites.geojson (coral sites, ids 1-197), data/links.json (coral -> coral),
//       data/cells.json (shallow < 30 m cells, ids 198-6222), data/links_cells.json (coral -> cells).
// Probabilities are means over the yearly simulations (1988-2020).

const SPECIES = {
  pruinosa:      { label: '<i>A. pruinosa</i> is present',              color: '#25abd8', r: 7 },
  solitaryensis: { label: '<i>A. solitaryensis</i> complex is present', color: '#da581c', r: 7 },
  both:          { label: 'Both species are present',                    color: '#dc267f', r: 7 },
  neither:       { label: 'Only other coral species are present',        color: '#ffffff', r: 5.5 },
};
const DRAW_ORDER = ['neither', 'solitaryensis', 'pruinosa', 'both']; // targeted species on top
const N_CORAL = 197;                       // ids above this are shallow cells
const isCell = id => id > N_CORAL;

// Shallow cells: gold fill, no outline
const GOLD = '#e8b10e';
const CELL_STYLE = { stroke: false, fillColor: GOLD, fillOpacity: 0.7 };

// Probability colour scale: one violet hue, light (weak) to dark (strong), log10 from 1e-6 to 1e-2.
const LOG_MIN = -6, LOG_MAX = -2;
const RAMP = ['#c9bfeb', '#a08fdc', '#7a5fc9', '#5532a6', '#2d0c6b'];

const state = { mode: 'out', selected: null, hover: null, showCells: false };

// ---------- helpers ----------
const t01 = p => Math.min(1, Math.max(0, (Math.log10(p) - LOG_MIN) / (LOG_MAX - LOG_MIN)));
function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function rampColor(t) {
  const x = t * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i;
  const a = hex2rgb(RAMP[i]), b = hex2rgb(RAMP[i + 1]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
}
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
function fmtP(p) {
  if (p >= 0.01) return p.toFixed(3);
  const e = Math.floor(Math.log10(p)), m = p / 10 ** e;
  return `${m.toFixed(1)} × 10${String(e).split('').map(c => SUP[c]).join('')}`;
}
const tick = e => `10${String(e).split('').map(c => SUP[c]).join('')}`;
const nodeName = id => (isCell(id) ? `Area ${id}` : `Site ${id}`);

// ---------- hexagon marker (a CircleMarker drawn as a pointy-top hexagon on the canvas) ----------
L.Canvas.include({
  _updateHex(layer) {
    if (!this._drawing || layer._empty()) return;
    const p = layer._point, r = layer._radius, ctx = this._ctx;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 90);
      ctx[i ? 'lineTo' : 'moveTo'](p.x + r * Math.cos(a), p.y + r * Math.sin(a));
    }
    ctx.closePath();
    this._fillStroke(ctx, layer);
  },
});
L.HexMarker = L.CircleMarker.extend({ _updatePath() { this._renderer._updateHex(this); } });
const hex = (ll, o) => new L.HexMarker(ll, o);
const hexIcon = (color, size = 14) =>
  `<svg class="hex" width="${size}" height="${size}" viewBox="-10 -10 20 20"><polygon points="${
    [0, 1, 2, 3, 4, 5].map(i => { const a = Math.PI / 180 * (60 * i - 90); return `${(9 * Math.cos(a)).toFixed(2)},${(9 * Math.sin(a)).toFixed(2)}`; }).join(' ')
  }" fill="${color}" stroke="#2b2b2b" stroke-width="1.6"/></svg>`;
const cellIcon = (size = 13) =>
  `<svg class="hex" width="${size}" height="${size}" viewBox="0 0 10 10"><rect x="1" y="2" width="8" height="6" fill="${GOLD}"/></svg>`;
const iconFor = (id, size) => (isCell(id) ? cellIcon(size) : hexIcon(SPECIES[NODES[id].sp].color, size));

// ---------- map ----------
const map = L.map('map', {
  preferCanvas: true,
  zoomSnap: 0.25,
  minZoom: 4.5,
  maxZoom: 13,
  maxBounds: [[20, 118], [48, 158]],   // the whole Japanese coast, with some margin
  maxBoundsViscosity: 0.8,
}).setView([33.5, 134], 6);

// OpenStreetMap standard tiles (no API key needed), shown in grey via CSS (.basemap in style.css)
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  className: 'basemap',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

// One canvas for everything; draw order is kept as cells < links < coral sites.
const cellLayer = L.layerGroup().addTo(map);
const linkLayer = L.layerGroup().addTo(map);
const siteLayer = L.layerGroup().addTo(map);

// ---------- curved link geometry (computed in projected space so curvature looks even) ----------
function curve(a, b, n = 24, bend = 0.22) {
  const z = 8, p0 = map.project(a, z), p2 = map.project(b, z);
  const dx = p2.x - p0.x, dy = p2.y - p0.y;
  // control point to the right of the direction of travel -> lines bend clockwise
  const c = L.point((p0.x + p2.x) / 2 - dy * bend, (p0.y + p2.y) / 2 + dx * bend);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push(map.unproject(L.point(u * u * p0.x + 2 * u * t * c.x + t * t * p2.x,
                                   u * u * p0.y + 2 * u * t * c.y + t * t * p2.y), z));
  }
  return pts;
}

// ---------- data ----------
const NODES = {};          // id -> { id, sp?, ll }
const OUT = {}, IN = {};   // id -> [links]
const markers = {}, cellRects = {};
let cellsLoaded = null;    // promise, set on first use

function addLinks(list) {
  list.forEach(([s, d, m, sd, ny]) => {
    const l = { s, d, p: m, sd, ny };
    (OUT[s] = OUT[s] || []).push(l);
    (IN[d] = IN[d] || []).push(l);
  });
}

Promise.all([
  fetch('data/sites.geojson').then(r => r.json()),
  fetch('data/links.json').then(r => r.json()),
]).then(([geo, lk]) => init(geo, lk));

function init(geo, lk) {
  geo.features.forEach(f => {
    const [lon, lat] = f.geometry.coordinates;
    NODES[f.properties.id] = { id: f.properties.id, sp: f.properties.species, ll: L.latLng(lat, lon) };
  });
  addLinks(lk.links);

  DRAW_ORDER.forEach(sp => Object.values(NODES).filter(s => s.sp === sp).forEach(addMarker));
  buildLegend();

  const bounds = L.latLngBounds(Object.values(NODES).map(s => s.ll));
  // keep sites clear of the side panel (desktop) or bottom bar (phone)
  const phone = window.innerWidth <= 640;
  map.fitBounds(bounds, phone
    ? { paddingTopLeft: [20, 80], paddingBottomRight: [20, 80] }
    : { paddingTopLeft: [30, 90], paddingBottomRight: [320, 30] });

  const fromHash = parseInt((location.hash.match(/site=(\d+)/) || [])[1]);
  if (NODES[fromHash]) select(fromHash);
  else if (fromHash > N_CORAL) setShowCells(true).then(() => { if (NODES[fromHash]) select(fromHash); });
}

function loadCells() {
  if (cellsLoaded) return cellsLoaded;
  cellsLoaded = Promise.all([
    fetch('data/cells.json').then(r => r.json()),
    fetch('data/links_cells.json').then(r => r.json()),
  ]).then(([cj, lk]) => {
    cj.cells.forEach(([id, w, s, e, n]) => {
      NODES[id] = { id, ll: L.latLng((s + n) / 2, (w + e) / 2) };
      const r = L.rectangle([[s, w], [n, e]], { ...CELL_STYLE, bubblingMouseEvents: false });
      r.bindTooltip(`Area ${id} · shallow area (&lt; 30 m)`, { sticky: true });
      r.on('mouseover', () => { state.hover = id; if (state.selected == null) render(); });
      r.on('mouseout', () => { state.hover = null; if (state.selected == null) render(); });
      r.on('click', () => select(state.selected === id ? null : id));
      cellRects[id] = r;
    });
    addLinks(lk.links);
  });
  return cellsLoaded;
}

function addMarker(s) {
  const sp = SPECIES[s.sp];
  const m = hex(s.ll, {
    radius: sp.r, color: '#2b2b2b', weight: 1.2, fillColor: sp.color, fillOpacity: 1, bubblingMouseEvents: false,
  }).addTo(siteLayer);
  m.bindTooltip(`Site ${s.id} · ${sp.label}`, { direction: 'top', offset: [0, -6] });
  m.on('mouseover', () => { state.hover = s.id; if (state.selected == null) render(); });
  m.on('mouseout', () => { state.hover = null; if (state.selected == null) render(); });
  m.on('click', () => select(state.selected === s.id ? null : s.id));
  markers[s.id] = m;
}

function select(id) {
  state.selected = id;
  if (id != null && isCell(id) && state.mode === 'out') setMode('in', false); // cells only receive larvae
  updateToggle(id);
  history.replaceState(null, '', id == null ? location.pathname : `#site=${id}`);
  render();
}

map.on('click', () => select(null));
document.addEventListener('keydown', e => { if (e.key === 'Escape') select(null); });

// ---------- controls ----------
function segOn(prefix, keys, on) {
  keys.forEach(k => {
    const b = document.getElementById(`${prefix}-${k}`);
    b.classList.toggle('on', k === on);
    b.setAttribute('aria-checked', k === on);
  });
}
function setMode(mode, draw = true) {
  state.mode = mode;
  segOn('mode', ['out', 'in'], mode);
  if (draw) render();
}
document.getElementById('mode-out').onclick = () => setMode('out');
document.getElementById('mode-in').onclick = () => setMode('in');

function setShowCells(on) {
  state.showCells = on;
  segOn('show', ['coral', 'all'], on ? 'all' : 'coral');
  document.getElementById('cell-legend').hidden = !on;
  if (!on) {
    cellLayer.clearLayers();
    if (state.selected != null && isCell(state.selected)) select(null); else render();
    return Promise.resolve();
  }
  return loadCells().then(() => {
    if (!state.showCells) return;
    Object.values(cellRects).forEach(r => r.addTo(cellLayer));
    Object.values(markers).forEach(m => m.bringToFront());
    render();
  });
}
document.getElementById('show-coral').onclick = () => setShowCells(false);
document.getElementById('show-all').onclick = () => setShowCells(true);

// ---------- drawing ----------
function render() {
  linkLayer.clearLayers();
  const id = state.selected ?? state.hover;
  if (id == null || !NODES[id]) { resetStyles(); showInfo(null); return; }

  const out = state.mode === 'out' && !isCell(id);
  const all = ((out ? OUT[id] : IN[id]) || []).filter(l => state.showCells || !isCell(l.d));
  const self = all.find(l => l.s === l.d);
  const links = all.filter(l => l.s !== l.d).sort((a, b) => a.p - b.p); // strongest drawn last
  const partners = new Set(links.map(l => (out ? l.d : l.s)));

  links.forEach(l => {
    const t = t01(l.p);
    L.polyline(curve(NODES[l.s].ll, NODES[l.d].ll), {
      color: rampColor(t), weight: 1 + 4 * t, opacity: 0.55 + 0.4 * t, lineCap: 'round', bubblingMouseEvents: false,
    }).bindTooltip(`${nodeName(l.s)} → ${nodeName(l.d)}<br><b>${fmtP(l.p)}</b> · in ${l.ny} of 33 years`, { sticky: true })
      .addTo(linkLayer);
  });

  if (self) {
    const t = t01(self.p);
    hex(NODES[id].ll, { radius: 13, color: rampColor(t), weight: 1.5 + 3 * t, fill: false, bubblingMouseEvents: false })
      .bindTooltip(`Self-recruitment · <b>${fmtP(self.p)}</b>`, { sticky: true })
      .addTo(linkLayer);
  }

  // focus: fade everything that is not linked to the current node
  Object.entries(markers).forEach(([k, m]) => {
    const on = partners.has(+k) || +k === id;
    m.setStyle({ opacity: on ? 1 : 0.35, fillOpacity: on ? 1 : 0.35, weight: +k === id ? 2.5 : 1.2 });
  });
  if (state.showCells) {
    Object.entries(cellRects).forEach(([k, r]) => {
      const sel = +k === id;
      r.setStyle(sel ? { stroke: true, color: '#2b2b2b', weight: 1.5, fillOpacity: 1 }
                     : { stroke: false, fillOpacity: partners.has(+k) ? 1 : 0.25 });
    });
  }
  Object.values(markers).forEach(m => m.bringToFront()); // sites stay above links

  showInfo(id, links, self, out);
}

function resetStyles() {
  Object.values(markers).forEach(m => m.setStyle({ opacity: 1, fillOpacity: 1, weight: 1.2 }));
  if (state.showCells) Object.values(cellRects).forEach(r => r.setStyle(CELL_STYLE));
}

// ---------- panel ----------
const info = document.getElementById('info');

function showInfo(id, links, self, out) {
  if (id == null) { info.innerHTML = ''; return; }
  const n = NODES[id], cell = isCell(id);
  const toCoral = links.filter(l => !isCell(out ? l.d : l.s));
  const toCells = links.filter(l => isCell(out ? l.d : l.s));
  const sum = a => a.reduce((s, l) => s + l.p, 0);
  const top = links.slice().reverse().slice(0, 6);
  const maxP = top.length ? top[0].p : 1;
  const where = `${n.ll.lat.toFixed(2)}°N, ${n.ll.lng.toFixed(2)}°E`;

  let stats;
  if (cell) {
    stats = `<dt>Source coral sites</dt><dd>${links.length}</dd>
             <dt>Total probability from coral sites</dt><dd>${links.length ? fmtP(sum(links)) : '–'}</dd>`;
  } else if (out) {
    stats = `<dt>Coral sites reached</dt><dd>${toCoral.length}</dd>
             <dt>Probability to other coral sites</dt><dd>${toCoral.length ? fmtP(sum(toCoral)) : '–'}</dd>
             ${state.showCells ? `<dt>Shallow areas reached</dt><dd>${toCells.length}</dd>
             <dt>Probability to shallow areas</dt><dd>${toCells.length ? fmtP(sum(toCells)) : '–'}</dd>` : ''}
             <dt>Self-recruitment</dt><dd>${self ? fmtP(self.p) : '–'}</dd>`;
  } else {
    stats = `<dt>Source coral sites</dt><dd>${links.length}</dd>
             <dt>Total probability from other sites</dt><dd>${links.length ? fmtP(sum(links)) : '–'}</dd>
             <dt>Self-recruitment</dt><dd>${self ? fmtP(self.p) : '–'}</dd>`;
  }

  const empty = cell && state.mode === 'out'
    ? 'Shallow areas only receive larvae in the simulation. Showing where larvae come from.'
    : `No ${out ? 'outgoing' : 'incoming'} links.`;

  info.innerHTML = `
    <div class="site-head">${iconFor(id, 16)}<h2>${nodeName(id)}</h2></div>
    <div class="sub">${cell ? 'Shallow area (&lt; 30 m), no coral record' : SPECIES[n.sp].label} · ${where}</div>
    <dl class="stats">${stats}</dl>
    ${top.length ? `<div class="top-title">Strongest ${out ? 'destinations' : 'sources'}</div>
    <ul class="top">${top.map(l => {
      const k = out ? l.d : l.s;
      return `<li data-id="${k}">${iconFor(k, 13)}
        ${nodeName(k)}<span class="bar" style="width:${Math.max(4, 60 * l.p / maxP)}px"></span>
        <span class="v">${fmtP(l.p)}</span></li>`;
    }).join('')}</ul>` : `<p class="hint">${empty}</p>`}
    ${state.selected != null ? '<button class="clear">Clear selection</button>' : ''}`;
  info.querySelectorAll('.top li').forEach(li => li.onclick = () => {
    const k = +li.dataset.id; select(k); map.panTo(NODES[k].ll);
  });
  const c = info.querySelector('.clear'); if (c) c.onclick = () => select(null);
}

function buildLegend() {
  document.getElementById('site-legend').innerHTML = ['pruinosa', 'solitaryensis', 'both', 'neither'].map(k =>
    `<li>${hexIcon(SPECIES[k].color)}${SPECIES[k].label}</li>`).join('') +
    `<li id="cell-legend" hidden>${cellIcon(14)}Shallow area (&lt; 30 m), potential settlement</li>`;
  document.getElementById('ramp').style.background = `linear-gradient(to right, ${RAMP.join(',')})`;
  const ticks = [];
  for (let e = LOG_MIN; e <= LOG_MAX; e++) ticks.push(`<span>${e === LOG_MIN ? '≤ ' : ''}${tick(e)}</span>`);
  document.getElementById('ramp-ticks').innerHTML = ticks.join('');
}

// ---------- phone: panel collapses to a slim bar ----------
const panel = document.getElementById('panel');
const toggle = document.getElementById('panel-toggle');
if (window.innerWidth <= 640) panel.classList.add('collapsed');
function updateToggle(id) {
  const open = !panel.classList.contains('collapsed');
  const what = id == null ? 'Legend & details' : `${nodeName(id)} · details`;
  toggle.innerHTML = `<span>${what}</span><span class="chev">${open ? '▾' : '▴'}</span>`;
  toggle.setAttribute('aria-expanded', open);
}
toggle.onclick = () => { panel.classList.toggle('collapsed'); updateToggle(state.selected); };
updateToggle(null);
