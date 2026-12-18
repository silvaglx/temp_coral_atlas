// Coral larval connectivity map. Plain Leaflet, no build step.
// Data: data/sites.geojson (site points) and data/links.json (mean yearly probabilities).

const SPECIES = {
  pruinosa:      { label: '<i>A. pruinosa</i> is present',              color: '#25abd8', r: 7 },
  solitaryensis: { label: '<i>A. solitaryensis</i> complex is present', color: '#da581c', r: 7 },
  both:          { label: 'Both species are present',                    color: '#dc267f', r: 7 },
  neither:       { label: 'Only other coral species are present',        color: '#ffffff', r: 5.5 },
};
const DRAW_ORDER = ['neither', 'solitaryensis', 'pruinosa', 'both']; // targeted species on top

// Probability colour scale: one violet hue, light (weak) to dark (strong), log10 from 1e-6 to 1e-2.
const LOG_MIN = -6, LOG_MAX = -2;
const RAMP = ['#c9bfeb', '#a08fdc', '#7a5fc9', '#5532a6', '#2d0c6b'];

const state = { mode: 'out', selected: null, hover: null };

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

// ---------- map ----------
const map = L.map('map', {
  preferCanvas: true,
  zoomSnap: 0.25,
  minZoom: 4.5,
  maxZoom: 12,
  maxBounds: [[20, 118], [48, 158]],   // the whole Japanese coast, with some margin
  maxBoundsViscosity: 0.8,
}).setView([33.5, 134], 6);

// OpenStreetMap standard tiles (no API key needed), shown in grey via CSS (.basemap in style.css)
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  className: 'basemap',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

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

// ---------- load data ----------
Promise.all([
  fetch('data/sites.geojson').then(r => r.json()),
  fetch('data/links.json').then(r => r.json()),
]).then(([geo, lk]) => init(geo, lk));

let SITES = {}, OUT = {}, IN = {}, markers = {};

function init(geo, lk) {
  geo.features.forEach(f => {
    const [lon, lat] = f.geometry.coordinates;
    SITES[f.properties.id] = { id: f.properties.id, sp: f.properties.species, ll: L.latLng(lat, lon) };
  });
  lk.links.forEach(([s, d, m, sd, ny]) => {
    const l = { s, d, p: m, sd, ny };
    (OUT[s] = OUT[s] || []).push(l);
    (IN[d] = IN[d] || []).push(l);
  });

  DRAW_ORDER.forEach(sp => Object.values(SITES).filter(s => s.sp === sp).forEach(addMarker));
  buildLegend();
  showHint();

  const bounds = L.latLngBounds(Object.values(SITES).map(s => s.ll));
  // keep sites clear of the side panel (desktop) or bottom panel (phone)
  const phone = window.innerWidth <= 640;
  map.fitBounds(bounds, phone
    ? { paddingTopLeft: [20, 80], paddingBottomRight: [20, 80] }
    : { paddingTopLeft: [30, 90], paddingBottomRight: [320, 30] });

  const fromHash = parseInt((location.hash.match(/site=(\d+)/) || [])[1]);
  if (SITES[fromHash]) select(fromHash);
}

function addMarker(s) {
  const sp = SPECIES[s.sp];
  const m = hex(s.ll, {
    radius: sp.r, color: '#2b2b2b', weight: 1.2, fillColor: sp.color, fillOpacity: 1, bubblingMouseEvents: false,
  }).addTo(siteLayer);
  m.bindTooltip(`Site ${s.id} · ${sp.label}`, { direction: 'top', offset: [0, -6] });
  m.on('mouseover', () => { state.hover = s.id; if (state.selected == null) render(); });
  m.on('mouseout', () => { state.hover = null; if (state.selected == null) render(); });
  m.on('click', e => { L.DomEvent.stopPropagation(e); select(state.selected === s.id ? null : s.id); });
  markers[s.id] = m;
}

function select(id) {
  state.selected = id;
  updateToggle(id);
  history.replaceState(null, '', id == null ? location.pathname : `#site=${id}`);
  render();
}

map.on('click', () => select(null));
document.addEventListener('keydown', e => { if (e.key === 'Escape') select(null); });

function setMode(mode) {
  state.mode = mode;
  ['out', 'in'].forEach(m => {
    const b = document.getElementById(`mode-${m}`);
    b.classList.toggle('on', m === mode);
    b.setAttribute('aria-checked', m === mode);
  });
  render();
}
document.getElementById('mode-out').onclick = () => setMode('out');
document.getElementById('mode-in').onclick = () => setMode('in');

// ---------- drawing ----------
function render() {
  linkLayer.clearLayers();
  const id = state.selected ?? state.hover;
  if (id == null) { resetMarkers(); showHint(); return; }

  const all = (state.mode === 'out' ? OUT[id] : IN[id]) || [];
  const self = all.find(l => l.s === l.d);
  const links = all.filter(l => l.s !== l.d).sort((a, b) => a.p - b.p); // strongest drawn last
  const partners = new Set(links.map(l => (state.mode === 'out' ? l.d : l.s)));

  links.forEach(l => {
    const t = t01(l.p);
    const line = L.polyline(curve(SITES[l.s].ll, SITES[l.d].ll), {
      color: rampColor(t), weight: 1 + 4 * t, opacity: 0.55 + 0.4 * t, lineCap: 'round', bubblingMouseEvents: false,
    }).addTo(linkLayer);
    line.bindTooltip(`Site ${l.s} → Site ${l.d}<br><b>${fmtP(l.p)}</b> · in ${l.ny} of 33 years`, { sticky: true });
  });

  if (self) {
    const t = t01(self.p);
    hex(SITES[id].ll, { radius: 13, color: rampColor(t), weight: 1.5 + 3 * t, fill: false, bubblingMouseEvents: false })
      .bindTooltip(`Self-recruitment · <b>${fmtP(self.p)}</b>`, { sticky: true })
      .addTo(linkLayer);
  }

  // focus: fade sites that are not linked to the current one
  Object.values(markers).forEach(m => m.setStyle({ opacity: 0.35, fillOpacity: 0.35 }));
  partners.forEach(k => markers[k].setStyle({ opacity: 1, fillOpacity: 1 }));
  markers[id].setStyle({ opacity: 1, fillOpacity: 1, weight: 2.5 });
  markers[id].bringToFront();

  showInfo(id, links, self);
}

function resetMarkers() {
  Object.values(markers).forEach(m => m.setStyle({ opacity: 1, fillOpacity: 1, weight: 1.2 }));
}

// ---------- panel ----------
const info = document.getElementById('info');
const TOUCH = window.matchMedia('(hover: none)').matches;
function showHint() {
  info.innerHTML = TOUCH
    ? '<p class="hint">Tap a site to see its connectivity links.</p>'
    : '<p class="hint">Hover over a site to preview its links.<br>Click to select it.</p>';
}

function showInfo(id, links, self) {
  const s = SITES[id], sp = SPECIES[s.sp], out = state.mode === 'out';
  const total = links.reduce((a, l) => a + l.p, 0);
  const top = links.slice().reverse().slice(0, 6);
  const maxP = top.length ? top[0].p : 1;
  info.innerHTML = `
    <div class="site-head">${hexIcon(sp.color, 16)}<h2>Site ${id}</h2></div>
    <div class="sub">${sp.label} · ${s.ll.lat.toFixed(2)}°N, ${s.ll.lng.toFixed(2)}°E</div>
    <dl class="stats">
      <dt>${out ? 'Destination' : 'Source'} sites</dt><dd>${links.length}</dd>
      <dt>Total probability ${out ? 'to' : 'from'} other sites</dt><dd>${links.length ? fmtP(total) : '–'}</dd>
      <dt>Self-recruitment</dt><dd>${self ? fmtP(self.p) : '–'}</dd>
    </dl>
    ${top.length ? `<div class="top-title">Strongest ${out ? 'destinations' : 'sources'}</div>
    <ul class="top">${top.map(l => {
      const k = out ? l.d : l.s;
      return `<li data-id="${k}">${hexIcon(SPECIES[SITES[k].sp].color, 13)}
        Site ${k}<span class="bar" style="width:${Math.max(4, 60 * l.p / maxP)}px"></span>
        <span class="v">${fmtP(l.p)}</span></li>`;
    }).join('')}</ul>` : `<p class="hint">No ${out ? 'outgoing' : 'incoming'} links to other coral sites.</p>`}
    ${state.selected != null ? '<button class="clear">Clear selection</button>' : ''}`;
  info.querySelectorAll('.top li').forEach(li => li.onclick = () => {
    const k = +li.dataset.id; select(k); map.panTo(SITES[k].ll);
  });
  const c = info.querySelector('.clear'); if (c) c.onclick = () => select(null);
}

function buildLegend() {
  document.getElementById('site-legend').innerHTML = ['pruinosa', 'solitaryensis', 'both', 'neither'].map(k =>
    `<li>${hexIcon(SPECIES[k].color)}${SPECIES[k].label}</li>`).join('');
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
  const what = id == null ? 'Legend & details' : `Site ${id} · details`;
  toggle.innerHTML = `<span>${what}</span><span class="chev">${open ? '▾' : '▴'}</span>`;
  toggle.setAttribute('aria-expanded', open);
}
toggle.onclick = () => { panel.classList.toggle('collapsed'); updateToggle(state.selected); };
updateToggle(null);
