/* LN DaTeh GPS - ứng dụng thu thập dữ liệu thực địa
   Công ty TNHH MTV Lâm nghiệp Đạ Tẻh */
(function () {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtLen = m => m >= 1000 ? (m / 1000).toFixed(3) + ' km' : m.toFixed(1) + ' m';
const fmtArea = a => a >= 10000 ? (a / 10000).toFixed(4) + ' ha' : a.toFixed(1) + ' m² (' + (a / 10000).toFixed(4) + ' ha)';
const fmtDate = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()]} ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const fmtTime = t => new Date(t).toLocaleString('vi-VN', { hour12: false });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Chạy trong bản APK (Capacitor) hay trình duyệt
const NATIVE = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const PLG = NATIVE ? Capacitor.Plugins : {};
if (NATIVE && !PLG.Gallery && Capacitor.registerPlugin) PLG.Gallery = Capacitor.registerPlugin('Gallery');
if (NATIVE && !PLG.Compass && Capacitor.registerPlugin) PLG.Compass = Capacitor.registerPlugin('Compass');
const APP_VERSION = window.APP_VERSION || 'dev';
const REPO = 'hung300880/ln-dateh-gps';

function toast(msg, ms = 2500) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s);
  });
}

/* ================= Trạng thái & cài đặt ================= */
const S = {
  set: {
    crs: CRS.DEFAULT, base: 'otm', labels: true, trackMinDist: 5, trackMaxAcc: 30, autoVertexDist: 10,
    avgCount: 10, stampPhoto: true, saveGallery: true, photoMax: 1600, mapboxToken: '', surveyor: ''
  },
  feats: new Map(), lyr: new Map(), pos: null, heading: null, follow: true,
  track: null, draw: null, nav: null, forms: [], custom: [], mbt: new Map(), sat: new Map(), lastFix: null
};
const KIND = {
  point: { n: 'Điểm', c: '#1e88e5', ic: '📍' }, line: { n: 'Đường', c: '#ef6c00', ic: '〰️' },
  polygon: { n: 'Vùng', c: '#2e7d32', ic: '⬠' }, marker: { n: 'Điểm mốc', c: '#c62828', ic: '🔺' },
  check: { n: 'Điểm kiểm tra', c: '#d81b60', ic: '🚩' }, track: { n: 'Tracklog', c: '#7b1fa2', ic: '🛰️' },
  import: { n: 'Dữ liệu nhập', c: '#455a64', ic: '📂' }
};

/* ================= Bản đồ ================= */
const map = L.map('map', { zoomControl: false, attributionControl: true, maxZoom: 22, tap: true, rotate: true, touchRotate: false, shiftKeyRotate: false, bearing: 0, rotateControl: { closeOnZeroBearing: true, position: 'bottomleft' } }).setView([11.53, 107.53], 12);
map.on('moveend zoomend', () => typeof scheduleRefLabels === 'function' && scheduleRefLabels());
if (map.rotateControl && map.rotateControl.getContainer) map.rotateControl.getContainer().title = 'Bấm để đưa bản đồ về hướng Bắc';
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
map.attributionControl.setPrefix('LN DaTeh GPS');

/* ======= Ô bản đồ: ưu tiên bộ nhớ máy, tự lưu khi có mạng, thiếu ảnh thì dùng ảnh mức thấp hơn ======= */
const NET = { fails: 0, oks: 0, last: 0 };
S.tileCount = 0;
function netStatus(ok) {
  if (ok) { NET.oks++; NET.fails = 0; } else { NET.fails++; NET.last = Date.now(); }
  updateNetBadge();
}
function isOffline() { return navigator.onLine === false || (NET.fails >= 4 && Date.now() - NET.last < 20000); }
function updateNetBadge() {
  const b = document.getElementById('netBadge'); if (!b) return;
  if (S.dl && S.dl.running) { b.textContent = `⬇ Đang tải bản đồ ${S.dl.done + S.dl.fail}/${S.dl.total} · bấm để dừng`; b.classList.remove('hidden'); b.classList.add('dl'); return; }
  b.classList.remove('dl');
  b.classList.toggle('hidden', !isOffline());
  b.textContent = '📴 Không có mạng – đang dùng bản đồ đã lưu trong máy';
}
window.addEventListener('online', () => { NET.fails = 0; updateNetBadge(); });
window.addEventListener('offline', updateNetBadge);
// Ô "Map data not yet available" của Esri (trả về khi chưa có ảnh hoặc máy chủ quá tải): không lưu, coi như thiếu ảnh
const PLACEHOLDER_SHA = new Set(['9eafd300d61393184a4abc1d458564cfd1cd9b6f9c4e9c74687045c0a0e5b858']);
async function isPlaceholder(blob) {
  if (!blob || blob.size > 6000) return false;
  try { const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()); const hex = [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); return PLACEHOLDER_SHA.has(hex) || blob.size === 2521; } catch (e) { return blob.size === 2521; }
}
async function tileFromParent(cid, z, x, y) {
  for (let dz = 1; dz <= 8 && z - dz >= 0; dz++) {
    const pz = z - dz, px = x >> dz, py = y >> dz;
    const pk = cid + '/' + pz + '/' + px + '/' + py;
    const b = await DB.get('tiles', pk).catch(() => null);
    if (!b) continue;
    if (await isPlaceholder(b)) { DB.del('tiles', pk).catch(() => { }); continue; }
    try {
      const bmp = await createImageBitmap(b), n = 1 << dz, sz = 256 / n;
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'); g.imageSmoothingEnabled = true;
      g.drawImage(bmp, (x - (px << dz)) * sz, (y - (py << dz)) * sz, sz, sz, 0, 0, 256, 256);
      return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    } catch (e) { return null; }
  }
  return null;
}
const OfflineTile = L.TileLayer.extend({
  createTile(coords, done) {
    const img = document.createElement('img'); img.alt = '';
    img.setAttribute('role', 'presentation');
    const url = this.getTileUrl(coords), cid = this.options.cid;
    const key = cid + '/' + coords.z + '/' + coords.x + '/' + coords.y;
    let finished = false;
    const show = b => { img._u = URL.createObjectURL(b); img.onload = () => { URL.revokeObjectURL(img._u); if (!finished) { finished = true; done(null, img); } }; img.onerror = () => { if (!finished) { finished = true; done(null, img); } }; img.src = img._u; };
    const fallback = async () => { const b = await tileFromParent(cid, coords.z, coords.x, coords.y); if (b) show(b); else if (!finished) { finished = true; done(null, img); } };
    const layer = this;
    const direct = () => { // nguồn không cho tải bằng fetch (CORS): hiển thị trực tiếp, không lưu được
      img.onload = () => { layer._noCors = true; netStatus(true); if (!finished) { finished = true; done(null, img); } };
      img.onerror = () => { netStatus(false); fallback(); };
      img.src = url;
    };
    (async () => {
      let b = await DB.get('tiles', key).catch(() => null);
      if (b && await isPlaceholder(b)) { DB.del('tiles', key).catch(() => { }); b = null; }
      if (b) return show(b);
      if (navigator.onLine === false) return fallback();
      if (this._noCors) return direct();
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob(); netStatus(true);
        if (await isPlaceholder(blob)) return fallback(); // chưa có ảnh mức này: dùng ảnh mức thấp hơn
        if (S.set.autoCache !== false && S.tileCount < (S.set.autoCacheMax || 25000)) { DB.put('tiles', key, blob).then(() => S.tileCount++).catch(() => { }); }
        show(blob);
      } catch (e) {
        if (e instanceof TypeError && navigator.onLine !== false && !this._corsTried) { this._corsTried = true; direct(); }
        else { netStatus(false); fallback(); }
      }
    })();
    return img;
  }
});
// Đường dẫn ô ảnh đúng mức zoom c.z (getTileUrl của Leaflet dùng mức zoom đang xem, không dùng được khi tải trước)
function tileUrl(layer, c) { return L.Util.template(layer._url, L.Util.extend({ r: '', s: layer._getSubdomain(c), x: c.x, y: c.y, z: c.z }, layer.options)); }
/* Tải ô bản đồ chạy nền (không phụ thuộc bảng đang mở) */
async function downloadTiles(list, cid, label) {
  if (S.dl && S.dl.running) return toast('Đang có một lượt tải, chờ xong hoặc dừng lượt trước');
  const tpl = baseLayer;
  S.dl = { running: true, total: list.length, done: 0, fail: 0, skip: 0, abort: false };
  updateNetBadge(); keepAwake(true);
  const worker = async () => {
    while (list.length && !S.dl.abort) {
      const c = list.pop(), key = cid + '/' + c.z + '/' + c.x + '/' + c.y;
      try {
        const old = await DB.get('tiles', key);
        if (old && !(await isPlaceholder(old))) { S.dl.done++; S.dl.skip++; }
        else {
          let blob = null;
          for (let t = 0; t < 3 && !S.dl.abort; t++) {
            const r = await fetch(tileUrl(tpl, c), { mode: 'cors' }); if (!r.ok) throw 0;
            const bl = await r.blob();
            if (!(await isPlaceholder(bl))) { blob = bl; break; }
            await sleep(1200 * (t + 1)); // máy chủ trả ô trống: chờ rồi thử lại
          }
          if (blob) { await DB.put('tiles', key, blob); S.tileCount++; S.dl.done++; } else { if (old) await DB.del('tiles', key); S.dl.fail++; S.dl.empty = (S.dl.empty || 0) + 1; }
        }
      } catch (e) { S.dl.fail++; }
      if ((S.dl.done + S.dl.fail) % 10 === 0) { updateNetBadge(); const st = $('#olSt'); if (st) st.textContent = `Đã tải ${S.dl.done}/${S.dl.total}, lỗi ${S.dl.fail}`; }
    }
  };
  await Promise.all([1, 2, 3, 4].map(worker));
  const d = S.dl; d.running = false; updateNetBadge(); if (!S.track) keepAwake(false);
  toast(`${d.abort ? 'Đã dừng' : 'Hoàn tất'} tải bản đồ ${label || ''}: ${d.done} ô${d.fail ? ', chưa tải được ' + d.fail + ' ô (bấm tải lại để bổ sung)' : ''}`, 6000);
  const st = $('#olSt'); if (st) st.textContent = `Hoàn tất: ${d.done} ô${d.fail ? ', lỗi ' + d.fail : ''}.`;
}
function tilesForBounds(bounds, zmin, zmax, out) {
  out = out || new Map();
  for (let z = zmin; z <= zmax; z++) {
    const p1 = map.project(bounds.getNorthWest(), z).divideBy(256).floor(), p2 = map.project(bounds.getSouthEast(), z).divideBy(256).floor();
    for (let x = p1.x; x <= p2.x; x++) for (let y = p1.y; y <= p2.y; y++) out.set(z + '/' + x + '/' + y, { x, y, z });
  }
  return out;
}
const BASES = {
  otm: { n: 'Địa hình (OpenTopoMap - có đường bình độ)', u: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', mz: 17, a: '© OpenTopoMap, © OSM' },
  osm: { n: 'OpenStreetMap', u: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', mz: 18, a: '© OpenStreetMap' },
  esri: { n: 'Ảnh vệ tinh (Esri World Imagery)', u: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', mz: 18, a: '© Esri' },
  esritopo: { n: 'Esri World Topo', u: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', mz: 18, a: '© Esri' },
  mbsat: { n: 'Mapbox vệ tinh (cần token)', u: 'https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/256/{z}/{x}/{y}?access_token={token}', mz: 18, a: '© Mapbox', token: true },
  mbout: { n: 'Mapbox Outdoors (cần token)', u: 'https://api.mapbox.com/styles/v1/mapbox/outdoors-v12/tiles/256/{z}/{x}/{y}?access_token={token}', mz: 20, a: '© Mapbox', token: true },
  none: { n: 'Không nền (chỉ dữ liệu offline)', u: null }
};
let baseLayer = null;
function allBases() {
  const o = Object.assign({}, BASES);
  S.custom.forEach(c => o[c.id] = { n: c.name, u: c.url, mz: c.mz || 18, a: c.name });
  return o;
}
function setBase(id) {
  const b = allBases()[id] || BASES.otm;
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = null;
  S.set.base = id; saveSet();
  if (!b.u) return;
  let u = b.u;
  if (b.token) u = u.replace('{token}', S.set.mapboxToken || 'NO_TOKEN');
  baseLayer = new OfflineTile(u, { cid: id, maxNativeZoom: b.mz, maxZoom: 22, attribution: b.a, crossOrigin: true, subdomains: 'abc' }).addTo(map);
  baseLayer.bringToBack();
  baseLayer._srcUrl = u;
}

const groups = {};
Object.keys(KIND).forEach(k => groups[k] = L.featureGroup().addTo(map));
const tmpLayer = L.layerGroup().addTo(map);
const navLayer = L.layerGroup().addTo(map);

/* ================= Cài đặt lưu trữ ================= */
async function saveSet() { await DB.put('kv', 'settings', S.set); }
async function loadAll() {
  const s = await DB.get('kv', 'settings'); if (s) Object.assign(S.set, s);
  if (!CRS.BY[S.set.crs]) S.set.crs = CRS.DEFAULT;
  S.custom = (await DB.get('kv', 'customBases')) || [];
  S.forms = (await DB.get('kv', 'forms')) || defaultForms();
  const all = await DB.all('features');
  all.forEach(f => { S.feats.set(f.id, f); render(f); });
  setBase(S.set.base);
  await loadRefs();
  S.tileCount = await DB.count('tiles').catch(() => 0);
  const v = await DB.get('kv', 'view');
  if (v) map.setView(v.c, v.z);
  else if (all.length) try { map.fitBounds(L.featureGroup(Object.values(groups)).getBounds(), { maxZoom: 16 }); } catch (e) { }
  // MBTiles đã lưu
  const keys = await DB.keys('files');
  for (const k of keys) if (String(k).startsWith('mbt:')) {
    try { const r = await DB.get('files', k); await addMBTiles(r.buf, r.name, r.visible !== false, r.opacity, false); } catch (e) { console.warn(e); }
  }
  const at = await DB.get('kv', 'activeTrack');
  if (at && S.feats.get(at)) {
    if (confirm('Có tracklog đang ghi dở. Tiếp tục ghi?')) startTrack(S.feats.get(at)); else DB.del('kv', 'activeTrack');
  }
  updateCrsLabel();
}
map.on('moveend', () => DB.put('kv', 'view', { c: map.getCenter(), z: map.getZoom() }));

function defaultForms() {
  return [
    { id: 'f_lo', name: 'Điều tra lô rừng', fields: [
      { l: 'Tiểu khu', t: 'text' }, { l: 'Khoảnh', t: 'text' }, { l: 'Lô', t: 'text' },
      { l: 'Trạng thái rừng', t: 'select', o: 'Rừng giàu|Rừng trung bình|Rừng nghèo|Rừng phục hồi|Rừng tre nứa|Rừng hỗn giao|Rừng trồng|Đất trống có cây gỗ tái sinh|Đất trống|Đất khác' },
      { l: 'Loài cây ưu thế', t: 'text' }, { l: 'Năm trồng', t: 'number' }, { l: 'Mật độ (cây/ha)', t: 'number' },
      { l: 'D1.3 bình quân (cm)', t: 'number' }, { l: 'Hvn bình quân (m)', t: 'number' }, { l: 'Độ tàn che (0-1)', t: 'number' },
      { l: 'Chủ quản lý', t: 'select', o: 'Công ty LN Đạ Tẻh|Hộ nhận khoán|Cộng đồng|Khác' }, { l: 'Ghi chú', t: 'textarea' }] },
    { id: 'f_vp', name: 'Vi phạm lâm luật', fields: [
      { l: 'Loại vi phạm', t: 'select', o: 'Phá rừng trái pháp luật|Lấn chiếm đất lâm nghiệp|Khai thác rừng trái phép|Vận chuyển lâm sản trái phép|Gây cháy rừng|Săn bắt động vật rừng|Khác', r: 1 },
      { l: 'Tiểu khu', t: 'text' }, { l: 'Khoảnh', t: 'text' }, { l: 'Lô', t: 'text' },
      { l: 'Diện tích thiệt hại (m²)', t: 'number' }, { l: 'Khối lượng lâm sản (m³)', t: 'number' },
      { l: 'Đối tượng vi phạm', t: 'text' }, { l: 'Đã lập biên bản', t: 'checkbox' }, { l: 'Số biên bản', t: 'text' },
      { l: 'Người phát hiện', t: 'text' }, { l: 'Thời điểm phát hiện', t: 'datetime' }, { l: 'Mô tả hiện trường', t: 'textarea' }] },
    { id: 'f_pccc', name: 'PCCCR - Điểm cháy', fields: [
      { l: 'Cấp dự báo cháy', t: 'select', o: 'I|II|III|IV|V' }, { l: 'Diện tích cháy (m²)', t: 'number' },
      { l: 'Loại thực bì', t: 'select', o: 'Cỏ tranh|Le, lồ ô|Thông|Rừng trồng|Rừng tự nhiên|Khác' },
      { l: 'Nguyên nhân', t: 'select', o: 'Đốt nương rẫy|Vô ý|Cố ý|Chưa xác định' },
      { l: 'Lực lượng tham gia (người)', t: 'number' }, { l: 'Thời điểm phát hiện', t: 'datetime' }, { l: 'Đã khống chế', t: 'checkbox' }, { l: 'Ghi chú', t: 'textarea' }] },
    { id: 'f_tt', name: 'Tuần tra bảo vệ rừng', fields: [
      { l: 'Tổ/Chốt BVR', t: 'text' }, { l: 'Người tuần tra', t: 'text' },
      { l: 'Kết quả', t: 'select', o: 'Bình thường|Phát hiện vi phạm|Phát hiện điểm cháy|Cần kiểm tra lại', r: 1 }, { l: 'Ghi chú', t: 'textarea' }] }
  ];
}
async function saveForms() { await DB.put('kv', 'forms', S.forms); }

/* ================= Vẽ đối tượng lên bản đồ ================= */
function geomLatLngs(g) {
  if (g.type === 'Point') return L.latLng(g.coordinates[1], g.coordinates[0]);
  if (g.type === 'LineString') return g.coordinates.map(c => L.latLng(c[1], c[0]));
  if (g.type === 'Polygon') return g.coordinates[0].slice(0, -1).map(c => L.latLng(c[1], c[0]));
}
function lengthOf(lls) { let d = 0; for (let i = 1; i < lls.length; i++) d += lls[i - 1].distanceTo(lls[i]); return d; }
function areaOf(lls) {
  if (lls.length < 3) return 0;
  const p = lls.map(l => CRS.planar(S.set.crs, l.lng, l.lat));
  let a = 0; for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; a += p[i][0] * p[j][1] - p[j][0] * p[i][1]; }
  return Math.abs(a / 2);
}
function measureOf(f) {
  const g = f.geom; if (!g) return {};
  if (g.type === 'LineString') return { len: lengthOf(geomLatLngs(g)) };
  if (g.type === 'Polygon') { const l = geomLatLngs(g); return { len: lengthOf(l.concat([l[0]])), area: areaOf(l) }; }
  return {};
}
function iconFor(f) {
  const k = KIND[f.kind] || KIND.import;
  if (f.kind === 'point' || f.kind === 'import') return null;
  return L.divIcon({ className: 'mk-icon', html: k.ic, iconSize: [24, 24], iconAnchor: f.kind === 'check' ? [4, 22] : [12, 18] });
}
function render(f) {
  const old = S.lyr.get(f.id); if (old) old.remove();
  const k = KIND[f.kind] || KIND.import, g = f.geom; let l;
  const grp = groups[f.kind] || groups.import;
  const color = (f.style && f.style.c) || k.c;
  try {
    if (g.type === 'Point') {
      const ic = iconFor(f);
      l = ic ? L.marker(geomLatLngs(g), { icon: ic }) : L.circleMarker(geomLatLngs(g), { radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 });
    } else if (g.type === 'LineString') l = L.polyline(geomLatLngs(g), { color, weight: f.kind === 'track' ? 3 : 4, dashArray: f.kind === 'track' ? '6 4' : null });
    else if (g.type === 'Polygon') l = L.polygon(geomLatLngs(g), { color, weight: 3, fillOpacity: .2 });
    else l = L.geoJSON(g, { style: { color, weight: 3 }, pointToLayer: (p, ll) => L.circleMarker(ll, { radius: 6, color })});
  } catch (e) { console.warn('render', e); return; }
  if (S.set.labels && f.name) l.bindTooltip(esc(f.name), { permanent: g.type === 'Point', direction: 'right', className: 'vx-label', offset: [8, 0] });
  l.on('click', e => {
    L.DomEvent.stop(e);
    if (S.draw) return addVertex(e.latlng);
    openFeature(f.id);
  });
  l.addTo(grp); S.lyr.set(f.id, l);
}
async function saveFeature(f) {
  f.updated = Date.now();
  S.feats.set(f.id, f); await DB.put('features', f.id, f); render(f);
}
async function deleteFeature(id) {
  const f = S.feats.get(id); if (!f) return;
  for (const p of f.photos || []) await DB.del('photos', p);
  S.feats.delete(id); await DB.del('features', id);
  const l = S.lyr.get(id); if (l) l.remove(); S.lyr.delete(id);
}
function newFeature(kind, geom, extra) {
  return Object.assign({ id: uid(), kind, geom, name: '', formId: '', values: {}, note: '', photos: [], created: Date.now(), by: S.set.surveyor }, extra || {});
}

/* ================= GPS ================= */
let gpsMarker, accCircle, headCone, watchId;
function startGPS() {
  if (!('geolocation' in navigator)) { toast('Thiết bị không hỗ trợ GPS'); return; }
  watchId = navigator.geolocation.watchPosition(onPos, e => {
    $('#gpsDot').className = 'dot bad';
    if (e.code === 1) toast('Chưa cấp quyền vị trí. Vào cài đặt trình duyệt để cho phép.', 5000);
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
function onPos(p) {
  const c = p.coords; const ll = L.latLng(c.latitude, c.longitude);
  S.pos = { ll, acc: c.accuracy, alt: c.altitude, spd: c.speed, hdg: c.heading, t: p.timestamp };
  $('#gpsDot').className = 'dot ' + (c.accuracy <= 10 ? 'good' : c.accuracy <= 30 ? 'mid' : 'bad');
  if (!gpsMarker) {
    gpsMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="gps-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    accCircle = L.circle(ll, { radius: c.accuracy, color: '#1e88e5', weight: 1, fillOpacity: .08, interactive: false }).addTo(map);
    if (S.follow) map.setView(ll, Math.max(map.getZoom(), 16));
  } else { gpsMarker.setLatLng(ll); accCircle.setLatLng(ll).setRadius(c.accuracy); }
  if (S.follow) map.panTo(ll, { animate: true });
  // Nếu không có la bàn, dùng hướng di chuyển
  if (c.heading != null && !isNaN(c.heading) && c.speed > 0.8) S.moveHeading = c.heading;
  if (S.rotMode === 2) applyRotation();
  if (S.heading == null && c.heading != null && !isNaN(c.heading) && c.speed > 0.8) drawCone(c.heading);
  else drawCone(S.heading);
  updateStatus();
  if (S.track) trackPoint();
  if (S.draw && S.draw.auto) autoVertex();
  if (S.nav) updateNav();
  if (S.avg) S.avg.push(S.pos);
}
function drawCone(h) {
  if (!S.pos) return;
  if (h == null) { if (headCone) { headCone.remove(); headCone = null; } return; }
  const ll = S.pos.ll, z = map.getZoom();
  const r = 40 * Math.pow(2, 17 - z) * 1.2; // ~ pixel cố định
  const pts = [ll];
  for (let a = -25; a <= 25; a += 5) pts.push(dest(ll, h + a, r));
  if (!headCone) headCone = L.polygon(pts, { color: '#1e88e5', weight: 0, fillOpacity: .28, interactive: false }).addTo(map);
  else headCone.setLatLngs(pts);
}
function dest(ll, brg, d) {
  const R = 6371008.8, b = brg * Math.PI / 180, la = ll.lat * Math.PI / 180, lo = ll.lng * Math.PI / 180, dr = d / R;
  const la2 = Math.asin(Math.sin(la) * Math.cos(dr) + Math.cos(la) * Math.sin(dr) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(la), Math.cos(dr) - Math.sin(la) * Math.sin(la2));
  return L.latLng(la2 * 180 / Math.PI, lo2 * 180 / Math.PI);
}
function bearing(a, b) {
  const la1 = a.lat * Math.PI / 180, la2 = b.lat * Math.PI / 180, dl = (b.lng - a.lng) * Math.PI / 180;
  const y = Math.sin(dl) * Math.cos(la2), x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function updateCrsLabel() { $('#stCrs').textContent = CRS.BY[S.set.crs].name; }
function updateStatus() {
  const p = S.pos; if (!p) return;
  const r = CRS.fromWGS(S.set.crs, p.ll.lng, p.ll.lat);
  $('#stLa').textContent = r.la; $('#stLb').textContent = r.lb; $('#stA').textContent = r.a; $('#stB').textContent = r.b;
  $('#stAcc').textContent = '±' + p.acc.toFixed(0) + ' m';
  $('#stAlt').textContent = 'Cao: ' + (p.alt != null ? p.alt.toFixed(0) + ' m' : '--');
  $('#stSpd').textContent = 'V: ' + (p.spd != null ? (p.spd * 3.6).toFixed(1) + ' km/h' : '--');
  const h = S.heading != null ? S.heading : p.hdg;
  $('#stHdg').textContent = 'Hướng: ' + (h != null && !isNaN(h) ? Math.round(h) + '° ' + dirName(h) : '--');
}
function dirName(h) { return ['B', 'ĐB', 'Đ', 'ĐN', 'N', 'TN', 'T', 'TB'][Math.round(h / 45) % 8]; }

/* ======= La bàn số ======= */
let compassOn = false;
function onOrient(e) {
  if (S.nativeCompass) return;
  let h = null;
  if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;
  if (h == null) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  onHeading((h + so + 360) % 360);
}
function onHeading(h) {
  S.heading = S.heading == null ? h : smoothAngle(S.heading, h, 0.35);
  applyRotation();
  drawCone(S.heading);
  updateStatus();
  const rose = document.querySelector('.compass .rose');
  if (rose) { rose.style.transform = `rotate(${-S.heading}deg)`; const v = $('#compassVal'); if (v) v.textContent = Math.round(S.heading) + '° ' + dirName(S.heading); }
  if (S.nav) updateNav();
}
/* ======= Xoay bản đồ: 0 = Bắc lên trên, 1 = theo la bàn, 2 = theo hướng đi ======= */
const ROT_MODES = [{ ic: '🧭', t: 'Bản đồ: Bắc lên trên' }, { ic: '🧭', t: 'Bản đồ xoay theo la bàn' }, { ic: '🚶', t: 'Bản đồ xoay theo hướng đi' }];
let rotLast = 0, rotBearing = 0;
function rotHeading() {
  if (S.rotMode === 1) return S.heading;
  if (S.rotMode === 2) return S.moveHeading;
  return null;
}
function applyRotation(force) {
  if (!map.setBearing) return;
  const h = rotHeading();
  const target = h == null ? (S.rotMode ? rotBearing : 0) : (360 - h) % 360;
  const now = Date.now();
  const diff = Math.abs(((target - rotBearing + 540) % 360) - 180);
  if (!force && (diff < 2 || now - rotLast < 120)) return;
  rotLast = now; rotBearing = target;
  map.setBearing(target);
  if (S.follow && S.pos) map.panTo(S.pos.ll, { animate: false });
}
function setRotMode(m) {
  S.rotMode = m;
  const b = $('#btnCompass'); b.textContent = ROT_MODES[m].ic; b.classList.toggle('active', m > 0);
  if (m === 1) startCompass();
  if (m === 0) { rotBearing = 0; if (map.setBearing) map.setBearing(0); }
  else { S.follow = true; $('#btnLocate').classList.add('active'); applyRotation(true); }
  toast(ROT_MODES[m].t + (m === 1 && S.heading == null ? ' — đang chờ la bàn…' : '') + (m === 2 ? ' (cần di chuyển)' : ''));
}
function smoothAngle(a, b, k) { let d = ((b - a + 540) % 360) - 180; return (a + d * k + 360) % 360; }
async function startCompass() {
  if (compassOn) return true;
  if (PLG.Compass) {
    try {
      await PLG.Compass.addListener('heading', d => { S.nativeCompass = true; onHeading(d.heading); });
      await PLG.Compass.start();
      compassOn = true; return true;
    } catch (e) { console.warn('compass native', e); }
  }
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission().catch(() => 'error');
      if (r !== 'granted' && /iPhone|iPad/.test(navigator.userAgent)) { toast('Chưa cấp quyền la bàn — chạm nút 🧭 để cho phép'); return false; }
    }
  } catch (e) { }
  if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onOrient);
  else window.addEventListener('deviceorientation', onOrient);
  compassOn = true; return true;
}

/* ================= Tracklog ================= */
let wakeLock = null, trackSaveT = 0;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); }
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.track) keepAwake(true);
  if (document.visibilityState === 'hidden' && S.track) persistTrack();
});
function startTrack(resume) {
  const f = resume || newFeature('track', { type: 'LineString', coordinates: [] }, { name: 'Tracklog ' + fmtTime(Date.now()), times: [] });
  S.track = f;
  if (!resume) saveFeature(f);
  DB.put('kv', 'activeTrack', f.id);
  $('#tbTrack').classList.add('rec'); $('#trkBadge').classList.remove('hidden');
  keepAwake(true); updateTrackBadge();
  if (PLG.BackgroundGeolocation) {
    PLG.BackgroundGeolocation.addWatcher({ backgroundTitle: 'LN DaTeh GPS', backgroundMessage: 'Đang ghi tracklog — chạm để mở ứng dụng', requestPermissions: true, stale: false, distanceFilter: S.set.trackMinDist },
      (loc, err) => {
        if (err) { if (err.code === 'NOT_AUTHORIZED' && confirm('Cần quyền vị trí "Luôn cho phép" để ghi tracklog nền. Mở cài đặt?')) PLG.BackgroundGeolocation.openSettings(); return; }
        if (loc) onPos({ coords: { latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, altitude: loc.altitude, speed: loc.speed, heading: loc.bearing }, timestamp: loc.time || Date.now() });
      }).then(id => { S.bgWatch = id; });
  }
  toast('Bắt đầu ghi tracklog. Có thể đồng thời vẽ Điểm/Đường/Vùng.');
}
function trackPoint() {
  const t = S.track, p = S.pos; if (!t || !p) return;
  if (p.acc > S.set.trackMaxAcc) return;
  const cs = t.geom.coordinates, last = cs[cs.length - 1];
  if (last && L.latLng(last[1], last[0]).distanceTo(p.ll) < S.set.trackMinDist) return;
  cs.push([+p.ll.lng.toFixed(7), +p.ll.lat.toFixed(7), p.alt != null ? +p.alt.toFixed(1) : 0]);
  (t.times = t.times || []).push(p.t);
  const l = S.lyr.get(t.id); if (l && l.addLatLng) l.addLatLng(p.ll); else render(t);
  updateTrackBadge();
  if (Date.now() - trackSaveT > 5000) persistTrack();
}
function persistTrack() { if (!S.track) return; trackSaveT = Date.now(); DB.put('features', S.track.id, S.track); }
function updateTrackBadge() {
  const t = S.track; if (!t) return;
  const len = lengthOf(geomLatLngs(t.geom));
  const dur = t.times && t.times.length ? (t.times[t.times.length - 1] - t.times[0]) / 60000 : 0;
  $('#trkInfo').textContent = `${fmtLen(len)} · ${t.geom.coordinates.length} điểm · ${dur.toFixed(0)} phút`;
}
async function stopTrack() {
  const t = S.track; S.track = null;
  $('#tbTrack').classList.remove('rec'); $('#trkBadge').classList.add('hidden');
  keepAwake(false); await DB.del('kv', 'activeTrack');
  if (S.bgWatch && PLG.BackgroundGeolocation) { PLG.BackgroundGeolocation.removeWatcher({ id: S.bgWatch }); S.bgWatch = null; }
  if (t.geom.coordinates.length < 2) { await deleteFeature(t.id); toast('Tracklog quá ngắn, đã hủy'); return; }
  await saveFeature(t); openFeature(t.id);
}

/* ================= Vẽ / đo ================= */
function startDraw(kind) {
  if (S.draw) cancelDraw();
  S.draw = { kind, pts: [], auto: false };
  $('#drawPanel').classList.remove('hidden'); $('#crosshair').classList.remove('hidden');
  $('#dpTitle').textContent = kind === 'line' ? 'Vẽ đường' : kind === 'polygon' ? 'Vẽ vùng' : 'Đo khoảng cách / diện tích';
  $('#dpAuto').classList.remove('on');
  document.querySelectorAll('#toolbar button').forEach(b => b.classList.toggle('on', b.dataset.act === kind || (kind === 'measure' && b.dataset.act === 'measure')));
  updateDraw();
}
function addVertex(ll) { if (!S.draw) return; S.draw.pts.push(L.latLng(ll.lat, ll.lng)); updateDraw(); if (navigator.vibrate) navigator.vibrate(20); }
function autoVertex() {
  const d = S.draw, p = S.pos; if (!d || !p || p.acc > S.set.trackMaxAcc) return;
  const last = d.pts[d.pts.length - 1];
  if (!last || last.distanceTo(p.ll) >= S.set.autoVertexDist) addVertex(p.ll);
}
function updateDraw() {
  const d = S.draw; tmpLayer.clearLayers(); if (!d) return;
  const pts = d.pts, poly = d.kind === 'polygon' || (d.kind === 'measure' && pts.length >= 3 && d.closed);
  if (pts.length > 1) {
    if (d.kind === 'polygon' || d.kind === 'measure') L.polygon(pts, { color: '#d50000', weight: 2, fillOpacity: .12, dashArray: d.kind === 'measure' ? '5 5' : null, interactive: false }).addTo(tmpLayer);
    else L.polyline(pts, { color: '#d50000', weight: 3, interactive: false }).addTo(tmpLayer);
  }
  pts.forEach((p, i) => L.circleMarker(p, { radius: 5, color: '#d50000', fillColor: '#fff', fillOpacity: 1, weight: 2, interactive: false }).addTo(tmpLayer));
  // nhãn cạnh
  for (let i = 1; i < pts.length; i++) {
    const m = L.latLng((pts[i - 1].lat + pts[i].lat) / 2, (pts[i - 1].lng + pts[i].lng) / 2);
    L.tooltip({ permanent: true, direction: 'center', className: 'vx-label' }).setLatLng(m).setContent(fmtLen(pts[i - 1].distanceTo(pts[i]))).addTo(tmpLayer);
  }
  let txt = '';
  if (d.kind === 'line') txt = 'Dài: ' + fmtLen(lengthOf(pts));
  else {
    const per = pts.length > 2 ? lengthOf(pts.concat([pts[0]])) : lengthOf(pts);
    txt = (d.kind === 'measure' ? 'Dài: ' + fmtLen(lengthOf(pts)) + ' · ' : '') + 'Chu vi: ' + fmtLen(per) + (pts.length > 2 ? ' · S: ' + fmtArea(areaOf(pts)) : '');
  }
  $('#dpMeasure').textContent = pts.length + ' đỉnh';
  $('#dpHint').textContent = txt;
}
function cancelDraw() {
  S.draw = null; tmpLayer.clearLayers();
  $('#drawPanel').classList.add('hidden'); $('#crosshair').classList.add('hidden');
  document.querySelectorAll('#toolbar button').forEach(b => b.classList.remove('on'));
}
async function finishDraw() {
  const d = S.draw; if (!d) return;
  const pts = d.pts.map(p => [+p.lng.toFixed(7), +p.lat.toFixed(7)]);
  if (d.kind === 'measure') {
    const lls = d.pts; cancelDraw();
    const len = lengthOf(lls), per = lls.length > 2 ? lengthOf(lls.concat([lls[0]])) : 0, ar = areaOf(lls);
    openSheet('Kết quả đo', body => {
      body.innerHTML = `<table class="kv"><tr><td>Số đỉnh</td><td>${lls.length}</td></tr><tr><td>Chiều dài tuyến</td><td>${fmtLen(len)}</td></tr>
        ${lls.length > 2 ? `<tr><td>Chu vi</td><td>${fmtLen(per)}</td></tr><tr><td>Diện tích</td><td><b>${ar.toFixed(1)} m²</b><br>${(ar / 10000).toFixed(4)} ha</td></tr>` : ''}</table>
        <p class="muted">Diện tích tính trên mặt phẳng chiếu ${esc(CRS.BY[S.set.crs].geo ? CRS.BY[CRS.DEFAULT].name : CRS.BY[S.set.crs].name)}.</p>
        <div class="row"><button class="btn" id="mSL">Lưu thành Đường</button>${lls.length > 2 ? '<button class="btn primary" id="mSP">Lưu thành Vùng</button>' : ''}</div>`;
      $('#mSL').onclick = async () => { const f = newFeature('line', { type: 'LineString', coordinates: pts }); await saveFeature(f); openFeature(f.id, true); };
      if ($('#mSP')) $('#mSP').onclick = async () => { const f = newFeature('polygon', { type: 'Polygon', coordinates: [pts.concat([pts[0]])] }); await saveFeature(f); openFeature(f.id, true); };
    });
    return;
  }
  if (d.kind === 'line' && pts.length < 2) return toast('Đường cần tối thiểu 2 đỉnh');
  if (d.kind === 'polygon' && pts.length < 3) return toast('Vùng cần tối thiểu 3 đỉnh');
  const geom = d.kind === 'line' ? { type: 'LineString', coordinates: pts } : { type: 'Polygon', coordinates: [pts.concat([pts[0]])] };
  const f = newFeature(d.kind, geom, d.editId ? {} : {});
  if (d.editId) { const o = S.feats.get(d.editId); o.geom = geom; cancelDraw(); await saveFeature(o); return openFeature(o.id); }
  cancelDraw(); await saveFeature(f); openFeature(f.id, true);
}

/* ================= Sheet (bảng trượt) ================= */
const stack = [];
function openSheet(title, fn, push) {
  if (!push) stack.length = 0;
  stack.push({ title, fn });
  showTop();
}
function showTop() {
  const top = stack[stack.length - 1];
  if (!top) return closeSheet();
  $('#sheet').classList.remove('hidden'); $('#sheetBg').classList.remove('hidden');
  $('#sheetTitle').textContent = top.title;
  $('#sheetBack').style.visibility = stack.length > 1 ? 'visible' : 'hidden';
  const b = $('#sheetBody'); b.innerHTML = ''; b.scrollTop = 0;
  if (top.cleanup) top.cleanup();
  top.cleanup = top.fn(b) || null;
}
function closeSheet() {
  stack.forEach(s => { if (typeof s.cleanup === 'function') s.cleanup(); });
  stack.length = 0; $('#sheet').classList.add('hidden'); $('#sheetBg').classList.add('hidden');
}
$('#sheetClose').onclick = closeSheet; $('#sheetBg').onclick = closeSheet;
$('#sheetBack').onclick = () => { const s = stack.pop(); if (s && typeof s.cleanup === 'function') s.cleanup(); showTop(); };
const sub = (title, fn) => openSheet(title, fn, true);

/* ================= Chi tiết đối tượng & thuộc tính ================= */
function fieldInput(fd, i, v) {
  const id = 'fv' + i, req = fd.r ? ' *' : '';
  let h = `<label class="f" for="${id}">${esc(fd.l)}${req}</label>`;
  v = v == null ? '' : v;
  switch (fd.t) {
    case 'number': return h + `<input id="${id}" type="number" step="any" inputmode="decimal" value="${esc(v)}">`;
    case 'textarea': return h + `<textarea id="${id}">${esc(v)}</textarea>`;
    case 'date': return h + `<input id="${id}" type="date" value="${esc(v)}">`;
    case 'datetime': return h + `<input id="${id}" type="datetime-local" value="${esc(v)}">`;
    case 'checkbox': return `<label class="f"><input id="${id}" type="checkbox" ${v ? 'checked' : ''}>${esc(fd.l)}</label>`;
    case 'select': return h + `<select id="${id}"><option value=""></option>${String(fd.o || '').split('|').map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    default: return h + `<input id="${id}" type="text" value="${esc(v)}">`;
  }
}
function coordRows(f) {
  const g = f.geom; let h = '';
  if (g.type === 'Point') {
    const r = CRS.fromWGS(S.set.crs, g.coordinates[0], g.coordinates[1]);
    const w = CRS.fromWGS('WGS84', g.coordinates[0], g.coordinates[1]);
    h += `<tr><td>${r.la} / ${r.lb}</td><td><b>${r.a} / ${r.b}</b></td></tr><tr><td>Vĩ / Kinh độ</td><td>${w.a}, ${w.b}</td></tr>`;
    if (S.pos) h += `<tr><td>Cách vị trí hiện tại</td><td>${fmtLen(S.pos.ll.distanceTo(geomLatLngs(g)))}</td></tr>`;
    if (f.acc) h += `<tr><td>Sai số khi đo</td><td>±${f.acc.toFixed(1)} m${f.avgN ? ' (TB ' + f.avgN + ' lần)' : ''}</td></tr>`;
  } else {
    const m = measureOf(f);
    if (m.len != null) h += `<tr><td>${g.type === 'Polygon' ? 'Chu vi' : 'Chiều dài'}</td><td><b>${fmtLen(m.len)}</b></td></tr>`;
    if (m.area != null) h += `<tr><td>Diện tích</td><td><b>${m.area.toFixed(1)} m² = ${(m.area / 10000).toFixed(4)} ha</b></td></tr>`;
    if (g.coordinates) h += `<tr><td>Số đỉnh</td><td>${g.type === 'Polygon' ? g.coordinates[0].length - 1 : g.coordinates.length}</td></tr>`;
    if (f.kind === 'track' && f.times && f.times.length > 1) h += `<tr><td>Thời gian</td><td>${fmtTime(f.times[0])} → ${fmtTime(f.times[f.times.length - 1])}</td></tr>`;
  }
  return h;
}
function openFeature(id, isNew) {
  const f = S.feats.get(id); if (!f) return;
  const k = KIND[f.kind] || KIND.import;
  const fn = body => {
    const form = S.forms.find(x => x.id === f.formId);
    body.innerHTML = `
      <div class="row"><span class="chip">${k.ic} ${k.n}</span><span class="muted" style="text-align:right">${fmtTime(f.created)}</span></div>
      <label class="f">Tên / Số hiệu</label><input id="fName" value="${esc(f.name)}" placeholder="VD: Lô 3 - K.2 - TK 412">
      <label class="f">Loại đối tượng</label>
      <select id="fKind">${Object.keys(KIND).filter(x => (f.geom.type === 'Point') === ['point', 'marker', 'check'].includes(x) || x === 'import' || x === f.kind)
        .map(x => `<option value="${x}" ${x === f.kind ? 'selected' : ''}>${KIND[x].n}</option>`).join('')}</select>
      <label class="f">Mẫu biểu thu thập</label>
      <select id="fForm"><option value="">— Không dùng mẫu —</option>${S.forms.map(x => `<option value="${x.id}" ${x.id === f.formId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      <div id="fFields">${form ? form.fields.map((fd, i) => fieldInput(fd, i, f.values[fd.l])).join('') : ''}</div>
      ${f.kind === 'import' && f.values && Object.keys(f.values).length ? `<div class="sec">Thuộc tính gốc</div><table class="kv">${Object.keys(f.values).filter(x => !form || !form.fields.find(fd => fd.l === x)).map(x => `<tr><td>${esc(x)}</td><td>${esc(f.values[x])}</td></tr>`).join('')}</table>` : ''}
      <label class="f">Ghi chú</label><textarea id="fNote">${esc(f.note)}</textarea>
      <div class="sec">Hình ảnh hiện trường</div>
      <div class="photos" id="fPhotos"></div>
      <div class="row" style="margin-top:8px"><button class="btn" id="fCam">📷 Chụp ảnh</button><button class="btn" id="fGal">🖼️ Chọn ảnh</button></div>
      <div class="sec">Không gian</div><table class="kv">${coordRows(f)}</table>
      <div class="gap"></div>
      <button class="btn primary block" id="fSave">💾 Lưu thông tin</button>
      <div class="gap"></div>
      <div class="row">
        <button class="btn" id="fZoom">🔍 Xem</button>
        <button class="btn" id="fNav">🧭 Dẫn đường</button>
        <button class="btn" id="fShare">📤 Chia sẻ</button>
      </div><div class="gap"></div>
      <div class="row">
        ${f.geom.type === 'Point' ? '<button class="btn" id="fMove">📍 Dời về GPS</button>' : (f.geom.type !== 'MultiPolygon' && f.kind !== 'track' ? '<button class="btn" id="fRedraw">✏️ Vẽ lại</button>' : '')}
        <button class="btn danger" id="fDel">🗑️ Xóa</button>
      </div>`;
    const collect = () => {
      f.name = $('#fName').value.trim(); f.note = $('#fNote').value; f.kind = $('#fKind').value;
      const fm = S.forms.find(x => x.id === f.formId);
      if (fm) fm.fields.forEach((fd, i) => { const el = $('#fv' + i); if (el) f.values[fd.l] = fd.t === 'checkbox' ? el.checked : fd.t === 'number' ? (el.value === '' ? '' : +el.value) : el.value; });
    };
    $('#fForm').onchange = () => { collect(); f.formId = $('#fForm').value; showTop(); };
    renderPhotos(f, $('#fPhotos'));
    const addPh = cap => pickPhoto(cap).then(async file => { if (!file) return; collect(); toast('Đang xử lý ảnh…'); const pid = await storePhoto(file, f); f.photos.push(pid); await saveFeature(f); renderPhotos(f, $('#fPhotos')); });
    $('#fCam').onclick = () => { collect(); saveFeature(f).then(() => { closeSheet(); openCamera(f.id); }); }; $('#fGal').onclick = () => addPh(false);
    $('#fSave').onclick = async () => {
      collect();
      const fm = S.forms.find(x => x.id === f.formId);
      const miss = fm ? fm.fields.filter(fd => fd.r && (f.values[fd.l] === '' || f.values[fd.l] == null)).map(fd => fd.l) : [];
      if (miss.length) return toast('Thiếu trường bắt buộc: ' + miss.join(', '));
      await saveFeature(f); toast('Đã lưu'); closeSheet();
    };
    $('#fZoom').onclick = () => { collect(); saveFeature(f); closeSheet(); zoomTo(f); };
    $('#fNav').onclick = () => { collect(); saveFeature(f); closeSheet(); startNav(f.name || k.n, f.geom.type === 'Point' ? geomLatLngs(f.geom) : S.lyr.get(f.id).getBounds().getCenter()); };
    $('#fShare').onclick = async () => { collect(); await saveFeature(f); exportFeatures([f], 'geojson', true); };
    $('#fDel').onclick = async () => { if (confirm('Xóa đối tượng này?')) { await deleteFeature(f.id); closeSheet(); toast('Đã xóa'); } };
    if ($('#fMove')) $('#fMove').onclick = async () => { if (!S.pos) return toast('Chưa có GPS'); collect(); f.geom.coordinates = [S.pos.ll.lng, S.pos.ll.lat]; f.acc = S.pos.acc; await saveFeature(f); showTop(); };
    if ($('#fRedraw')) $('#fRedraw').onclick = () => { collect(); saveFeature(f); closeSheet(); startDraw(f.geom.type === 'LineString' ? 'line' : 'polygon'); S.draw.editId = f.id; S.draw.pts = geomLatLngs(f.geom).slice(); updateDraw(); };
  };
  if (isNew) openSheet((KIND[f.kind] || {}).n + ' mới', fn); else openSheet('Thông tin đối tượng', fn);
}
function zoomTo(f) {
  const l = S.lyr.get(f.id); if (!l) return;
  S.follow = false; $('#btnLocate').classList.remove('active');
  if (l.getBounds) map.fitBounds(l.getBounds(), { maxZoom: 18, padding: [30, 30] }); else map.setView(l.getLatLng(), Math.max(map.getZoom(), 17));
}

/* ======= Ảnh ======= */
function pickPhoto(capture) {
  return new Promise(res => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
    if (capture) i.capture = 'environment';
    i.onchange = () => res(i.files[0]); i.click();
  });
}
async function storePhoto(file, f, shotTime, shotHeading) {
  shotTime = shotTime || Date.now();
  const hdg = shotHeading !== undefined ? shotHeading : S.heading;
  const bmp = await createImageBitmap(file).catch(() => null);
  let blob = file;
  if (bmp) {
    const sc = Math.min(1, S.set.photoMax / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    const x = c.getContext('2d'); x.drawImage(bmp, 0, 0, c.width, c.height);
    if (S.set.stampPhoto) {
      const lines = [fmtDate(shotTime)];
      if (S.pos) { const r = CRS.fromWGS(S.set.crs, S.pos.ll.lng, S.pos.ll.lat); lines.push(`${r.la}: ${r.a}  ${r.lb}: ${r.b}  (±${S.pos.acc.toFixed(0)}m)`); lines.push(CRS.BY[S.set.crs].name); }
      if (f.name && !/^Ảnh \d/.test(f.name)) lines.push(f.name);
      if (hdg != null) lines.push('Hướng chụp: ' + Math.round(hdg) + '° ' + dirName(hdg));
      lines.push('LN DaTeh GPS' + (S.set.surveyor ? ' - ' + S.set.surveyor : ''));
      const fs = Math.max(16, Math.round(Math.max(c.width, c.height) / 52));
      x.font = `600 ${fs}px sans-serif`;
      const hgt = lines.length * fs * 1.3 + fs * 0.6;
      x.fillStyle = 'rgba(0,0,0,.55)'; x.fillRect(0, c.height - hgt, c.width, hgt);
      x.fillStyle = '#fff'; lines.forEach((t, i) => x.fillText(t, fs * 0.6, c.height - hgt + fs * 1.15 + i * fs * 1.3));
      const lg = await logoImg(); if (lg) { const ls = Math.min(hgt - fs * 0.6, c.width * 0.22); x.drawImage(lg, c.width - ls - fs * 0.5, c.height - hgt + (hgt - ls) / 2, ls, ls); }
    }
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  }
  const pid = 'ph_' + uid();
  if (S.set.saveGallery && NATIVE) saveToGallery(blob, shotTime, f.name).catch(e => toast('Không lưu được vào Bộ sưu tập: ' + (e.message || e), 4000));
  await DB.put('photos', pid, { blob, t: shotTime, ll: S.pos ? [S.pos.ll.lng, S.pos.ll.lat] : null, h: hdg });
  return pid;
}
async function renderPhotos(f, el) {
  el.innerHTML = '';
  for (const pid of f.photos || []) {
    const p = await DB.get('photos', pid); if (!p) continue;
    const u = URL.createObjectURL(p.blob);
    const d = document.createElement('div'); d.className = 'ph';
    d.innerHTML = `<img src="${u}"><button>✕</button><button class="sv" title="Lưu vào Bộ sưu tập">⬇</button>`;
    d.querySelector('.sv').onclick = () => saveToGallery(p.blob, p.t, f.name, true).catch(e => toast('Lỗi: ' + (e.message || e)));
    d.querySelector('img').onclick = () => window.open(u, '_blank');
    d.querySelector('button:not(.sv)').onclick = async () => { if (!confirm('Xóa ảnh?')) return; f.photos = f.photos.filter(x => x !== pid); await DB.del('photos', pid); await saveFeature(f); renderPhotos(f, el); };
    el.appendChild(d);
  }
  if (!f.photos || !f.photos.length) el.innerHTML = '<span class="muted">Chưa có ảnh</span>';
}

/* ================= Tạo điểm ================= */
function pointMenu() {
  openSheet('Tạo điểm', body => {
    body.innerHTML = `
      <label class="f">Loại điểm</label>
      <select id="pK"><option value="point">📍 Điểm thường</option><option value="marker">🔺 Điểm mốc tọa độ</option><option value="check">🚩 Điểm kiểm tra</option></select>
      <div class="gap"></div>
      <button class="btn primary block" id="pGps">📡 Tại vị trí GPS hiện tại</button><div class="gap"></div>
      <button class="btn block" id="pAvg">⏱️ GPS lấy trung bình ${S.set.avgCount} lần đo (chính xác hơn)</button><div class="gap"></div>
      <button class="btn block" id="pCenter">✚ Tại tâm màn hình bản đồ</button><div class="gap"></div>
      <button class="btn block" id="pTap">👆 Chạm chọn trên bản đồ</button><div class="gap"></div>
      <button class="btn block" id="pCoord">⌨️ Nhập tọa độ (VN2000/WGS84)</button>
      <div class="note">Mẹo: nhấn giữ trên bản đồ để xem tọa độ và tạo điểm tại vị trí bất kỳ.</div>`;
    const mk = async (ll, extra) => {
      const f = newFeature($('#pK').value, { type: 'Point', coordinates: [+ll.lng.toFixed(7), +ll.lat.toFixed(7)] }, extra);
      await saveFeature(f); openFeature(f.id, true);
    };
    $('#pGps').onclick = () => { if (!S.pos) return toast('Đang chờ tín hiệu GPS…'); mk(S.pos.ll, { acc: S.pos.acc, alt: S.pos.alt }); };
    $('#pAvg').onclick = async () => {
      if (!S.pos) return toast('Đang chờ tín hiệu GPS…');
      const kind = $('#pK').value; S.avg = [];
      body.innerHTML = '<p style="text-align:center;font-size:18px" id="avgT">Đang lấy trung bình… 0/' + S.set.avgCount + '</p><p class="muted" style="text-align:center">Giữ máy đứng yên tại vị trí</p>';
      while (S.avg && S.avg.length < S.set.avgCount) { await sleep(500); const t = $('#avgT'); if (t) t.textContent = `Đang lấy trung bình… ${S.avg ? S.avg.length : 0}/${S.set.avgCount}`; else { S.avg = null; return; } }
      const a = S.avg; S.avg = null;
      const w = a.map(p => 1 / Math.max(1, p.acc * p.acc)); const sw = w.reduce((x, y) => x + y, 0);
      const lat = a.reduce((s, p, i) => s + p.ll.lat * w[i], 0) / sw, lng = a.reduce((s, p, i) => s + p.ll.lng * w[i], 0) / sw;
      const acc = Math.min(...a.map(p => p.acc)) / Math.sqrt(a.length) * 1.5;
      const f = newFeature(kind, { type: 'Point', coordinates: [+lng.toFixed(7), +lat.toFixed(7)] }, { acc, avgN: a.length });
      await saveFeature(f); openFeature(f.id, true);
    };
    $('#pCenter').onclick = () => mk(map.getCenter());
    $('#pTap').onclick = () => { const k = $('#pK').value; closeSheet(); toast('Chạm vào bản đồ để đặt điểm'); S.pickPoint = ll => { const f = newFeature(k, { type: 'Point', coordinates: [+ll.lng.toFixed(7), +ll.lat.toFixed(7)] }); saveFeature(f).then(() => openFeature(f.id, true)); }; };
    $('#pCoord').onclick = () => coordEntry($('#pK').value);
  });
}
function crsSelect(id, sel) { return `<select id="${id}">${CRS.LIST.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`; }
function coordEntry(kind) {
  sub('Nhập tọa độ', body => {
    body.innerHTML = `<label class="f">Hệ tọa độ</label>${crsSelect('ceC', S.set.crs)}
      <div class="row"><div><label class="f" id="ceLa">X (Bắc)</label><input id="ceA" inputmode="decimal"></div><div><label class="f" id="ceLb">Y (Đông)</label><input id="ceB" inputmode="decimal"></div></div>
      <label class="f">Tên điểm</label><input id="ceN">
      <div class="gap"></div><button class="btn primary block" id="ceOk">Tạo điểm</button>`;
    const lab = () => { const g = CRS.BY[$('#ceC').value].geo; $('#ceLa').textContent = g ? 'Vĩ độ' : 'X (Bắc)'; $('#ceLb').textContent = g ? 'Kinh độ' : 'Y (Đông)'; };
    $('#ceC').onchange = lab; lab();
    $('#ceOk').onclick = async () => {
      const r = CRS.toWGS($('#ceC').value, $('#ceA').value, $('#ceB').value);
      if (!isFinite(r.lat) || !isFinite(r.lng) || Math.abs(r.lat) > 90) return toast('Tọa độ không hợp lệ');
      const f = newFeature(kind || 'check', { type: 'Point', coordinates: [+r.lng.toFixed(7), +r.lat.toFixed(7)] }, { name: $('#ceN').value.trim(), values: { 'Tọa độ nhập': $('#ceA').value + ', ' + $('#ceB').value + ' (' + CRS.BY[$('#ceC').value].name + ')' } });
      await saveFeature(f); closeSheet(); zoomTo(f); toast('Đã tạo điểm');
    };
  });
}

/* ================= Điều hướng ================= */
function startNav(name, ll) {
  S.nav = { name, ll }; $('#navPanel').classList.remove('hidden'); $('#navName').textContent = '➜ ' + name;
  startCompass(); updateNav();
  if (S.pos) map.fitBounds(L.latLngBounds([S.pos.ll, ll]), { padding: [60, 60], maxZoom: 18 });
}
function updateNav() {
  const n = S.nav; navLayer.clearLayers(); if (!n) return;
  L.circleMarker(n.ll, { radius: 10, color: '#d50000', weight: 3, fill: false, interactive: false }).addTo(navLayer);
  if (!S.pos) { $('#navDist').textContent = 'Chờ GPS…'; return; }
  L.polyline([S.pos.ll, n.ll], { color: '#d50000', dashArray: '6 6', weight: 2, interactive: false }).addTo(navLayer);
  const d = S.pos.ll.distanceTo(n.ll), b = bearing(S.pos.ll, n.ll);
  $('#navDist').textContent = fmtLen(d);
  const h = S.heading != null ? S.heading : null;
  $('#navBrg').textContent = `Phương vị ${b.toFixed(0)}° (${dirName(b)})` + (h != null ? ` · Lệch ${(((b - h + 540) % 360) - 180).toFixed(0)}°` : ' · Mũi tên theo hướng Bắc');
  $('#navArrow').style.transform = `rotate(${h != null ? b - h : b}deg)`;
  if (d < 5 && !n.arrived) { n.arrived = true; toast('Đã đến điểm đích (≤5 m)'); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
}
$('#navStop').onclick = () => { S.nav = null; navLayer.clearLayers(); $('#navPanel').classList.add('hidden'); };

/* ================= Sự kiện bản đồ ================= */
map.on('click', e => {
  if (S.pickPoint) { const f = S.pickPoint; S.pickPoint = null; return f(e.latlng); }
  if (S.draw) return addVertex(e.latlng);
  const rh = refBigHit(e.latlng); if (rh) return refPopup(rh.o, rh.f, e.latlng);
  // Truy vấn thuộc tính MBTiles vector
  let hits = [];
  S.mbt.forEach(o => { if (o.visible && o.layer.isVector) hits = hits.concat(o.layer.query(e.latlng, map).map(h => Object.assign({ src: o.name }, h))); });
  if (hits.length) {
    L.popup({ maxWidth: 280, autoPanPaddingTopLeft: L.point(10, 150), autoPanPaddingBottomRight: L.point(10, 80) }).setLatLng(e.latlng).setContent(hits.map(h => `<b>${esc(h.src)} › ${esc(h.layer)}</b><table class="kv">${Object.keys(h.props).map(k => `<tr><td>${esc(k)}</td><td>${esc(h.props[k])}</td></tr>`).join('')}</table>`).join('<hr>')).openOn(map);
  }
});
map.on('contextmenu', e => {
  if (S.draw) return;
  const r = CRS.fromWGS(S.set.crs, e.latlng.lng, e.latlng.lat);
  const d = S.pos ? `<br>Cách bạn: ${fmtLen(S.pos.ll.distanceTo(e.latlng))}, phương vị ${bearing(S.pos.ll, e.latlng).toFixed(0)}°` : '';
  const div = document.createElement('div');
  div.innerHTML = `<b>${r.la}:</b> ${r.a}<br><b>${r.lb}:</b> ${r.b}<br><span class="muted">${e.latlng.lat.toFixed(6)}, ${e.latlng.lng.toFixed(6)}</span>${d}<div class="row" style="margin-top:6px"><button class="btn" data-a="p">📍 Tạo điểm</button><button class="btn" data-a="n">🧭 Đến đây</button></div>`;
  const pop = L.popup({ autoPanPaddingTopLeft: L.point(10, 150), autoPanPaddingBottomRight: L.point(10, 80) }).setLatLng(e.latlng).setContent(div).openOn(map);
  div.querySelector('[data-a=p]').onclick = async () => { map.closePopup(pop); const f = newFeature('point', { type: 'Point', coordinates: [+e.latlng.lng.toFixed(7), +e.latlng.lat.toFixed(7)] }); await saveFeature(f); openFeature(f.id, true); };
  div.querySelector('[data-a=n]').onclick = () => { map.closePopup(pop); startNav('Vị trí chọn', e.latlng); };
});
map.on('dragstart', () => { S.follow = false; $('#btnLocate').classList.remove('active'); });
map.on('zoomend', () => drawCone(S.heading));

$('#btnLocate').onclick = () => {
  S.follow = true; $('#btnLocate').classList.add('active');
  if (S.pos) map.setView(S.pos.ll, Math.max(map.getZoom(), 17)); else toast('Đang chờ tín hiệu GPS…');
};
S.rotMode = 0;
$('#btnCompass').onclick = () => setRotMode((S.rotMode + 1) % 3);
// Bấm mũi tên Bắc (góc dưới trái) để đưa bản đồ về Bắc lên trên
if (map.rotateControl && map.rotateControl.getContainer) map.rotateControl.getContainer().addEventListener('click', () => { if (S.rotMode) setRotMode(0); }, true);
$('#btnCamera').onclick = () => openCamera();
$('#netBadge').onclick = () => { if (S.dl && S.dl.running && confirm('Dừng tải bản đồ?')) S.dl.abort = true; };
setInterval(updateNetBadge, 5000);
// Đồng hồ trên thanh trạng thái
function tickClock() {
  const age = S.pos ? Math.round((Date.now() - S.pos.t) / 1000) : null;
  $('#stTime').textContent = '🕒 ' + fmtDate(Date.now()) + (age != null && age > 15 ? `  ·  GPS cập nhật ${age}s trước` : '');
}
tickClock(); setInterval(tickClock, 1000);
$('#btnLayers').onclick = () => layersSheet();
$('#stCrs').onclick = () => settingsSheet();
$('#dpGps').onclick = () => { if (!S.pos) return toast('Chưa có GPS'); addVertex(S.pos.ll); };
$('#dpCenter').onclick = () => addVertex(map.getCenter());
$('#dpUndo').onclick = () => { if (S.draw) { S.draw.pts.pop(); updateDraw(); } };
$('#dpCancel').onclick = () => { if (!S.draw.pts.length || confirm('Hủy bản vẽ?')) cancelDraw(); };
$('#dpDone').onclick = finishDraw;
$('#dpAuto').onclick = () => {
  if (!S.draw) return; S.draw.auto = !S.draw.auto; $('#dpAuto').classList.toggle('on', S.draw.auto);
  toast(S.draw.auto ? `Tự động thêm đỉnh mỗi ${S.set.autoVertexDist} m khi di chuyển` : 'Tắt tự động');
  if (S.draw.auto) { keepAwake(true); autoVertex(); }
};
document.querySelectorAll('#toolbar button').forEach(b => b.onclick = () => {
  const a = b.dataset.act;
  if (a === 'point') pointMenu();
  else if (a === 'line' || a === 'polygon' || a === 'measure') { if (S.draw && S.draw.kind === a) return; startDraw(a); }
  else if (a === 'track') { if (S.track) { if (confirm('Dừng ghi tracklog?')) stopTrack(); } else startTrack(); }
  else if (a === 'menu') mainMenu();
});

/* ================= Menu chính ================= */
function mainMenu() {
  openSheet('LN DaTeh GPS', body => {
    const items = [
      ['📋', 'Dữ liệu đã thu thập', dataSheet], ['🔺', 'Điểm mốc & điểm kiểm tra', markerSheet], ['📝', 'Mẫu biểu thu thập', formsSheet],
      ['🔄', 'Chuyển đổi tọa độ', convertSheet], ['📥', 'Mở file GPX/KML/GeoJSON/MBTiles', () => importFile()], ['📤', 'Xuất & chia sẻ dữ liệu', exportSheet],
      ['🗺️', 'Bản đồ nền & tải offline', layersSheet], ['🛰️', 'Ảnh vệ tinh Landsat 8/Sentinel 2', satSheet], ['🧭', 'La bàn số', compassSheet],
      ['⚙️', 'Cài đặt', settingsSheet], ['💾', 'Sao lưu / phục hồi', backupSheet], ['📖', 'Hướng dẫn', helpSheet], ['ℹ️', 'Giới thiệu & bản quyền', aboutSheet]
    ];
    body.innerHTML = `<div class="brand"><img src="icons/logo-256.png" alt=""><div><b>LN DaTeh GPS</b><br><span class="muted">Công ty TNHH MTV Lâm nghiệp Đạ Tẻh</span></div></div><div class="menu-grid">${items.map((it, i) => `<button data-i="${i}"><i>${it[0]}</i>${it[1]}</button>`).join('')}</div>
      <div class="gap"></div><button class="btn block" id="mnUpd">🔄 Kiểm tra cập nhật</button>
      <p class="muted" style="text-align:center;margin-top:14px">© 2026 <b>Trần Trọng Hùng</b> – Giám đốc<br>Đơn vị sử dụng: Công ty TNHH MTV Lâm nghiệp Đạ Tẻh<br>Phiên bản ${esc(APP_VERSION)}${NATIVE ? ' (APK)' : ' (web)'} · ${S.feats.size} đối tượng</p>`;
    $('#mnUpd').onclick = () => { closeSheet(); checkUpdate(true); };
    body.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const f = items[+b.dataset.i][2]; stack.length = 1; f(true); });
  });
}
const sheetFn = (title, fn) => fromMenu => fromMenu === true ? sub(title, fn) : openSheet(title, fn);

/* ======= Danh sách dữ liệu ======= */
const dataSheet = sheetFn('Dữ liệu đã thu thập', body => {
  body.innerHTML = `<div class="row"><input id="dQ" placeholder="🔎 Tìm theo tên, thuộc tính…"><select id="dK" style="flex:.6"><option value="">Tất cả</option>${Object.keys(KIND).map(k => `<option value="${k}">${KIND[k].n}</option>`).join('')}</select></div>
    <div class="row" style="margin-top:8px">${Object.keys(KIND).map(k => `<label style="font-size:12px;flex:none"><input type="checkbox" data-g="${k}" ${map.hasLayer(groups[k]) ? 'checked' : ''}>${KIND[k].ic}</label>`).join('')}</div>
    <ul class="list" id="dL"></ul>`;
  body.querySelectorAll('[data-g]').forEach(c => c.onchange = () => c.checked ? map.addLayer(groups[c.dataset.g]) : map.removeLayer(groups[c.dataset.g]));
  const draw = () => {
    const q = $('#dQ').value.toLowerCase(), kk = $('#dK').value;
    const arr = [...S.feats.values()].filter(f => (!kk || f.kind === kk) && (!q || JSON.stringify([f.name, f.note, f.values]).toLowerCase().includes(q))).sort((a, b) => b.created - a.created);
    $('#dL').innerHTML = arr.slice(0, 500).map(f => {
      const m = measureOf(f), k = KIND[f.kind] || KIND.import;
      const info = m.area != null ? (m.area / 10000).toFixed(4) + ' ha' : m.len != null ? fmtLen(m.len) : '';
      return `<li data-id="${f.id}"><span style="font-size:22px">${k.ic}</span><div class="grow"><div class="t">${esc(f.name || '(chưa đặt tên)')}</div><div class="s">${k.n} · ${fmtTime(f.created)} ${info ? '· ' + info : ''} ${f.photos && f.photos.length ? '· 📷' + f.photos.length : ''}</div></div><span>›</span></li>`;
    }).join('') || '<li class="muted">Chưa có dữ liệu</li>';
    $('#dL').querySelectorAll('li[data-id]').forEach(li => li.onclick = () => { const f = S.feats.get(li.dataset.id); closeSheet(); zoomTo(f); setTimeout(() => openFeature(f.id), 350); });
  };
  $('#dQ').oninput = draw; $('#dK').onchange = draw; draw();
});

/* ======= Điểm mốc & kiểm tra ======= */
const markerSheet = sheetFn('Điểm mốc & điểm kiểm tra', body => {
  body.innerHTML = `<input id="mQ" placeholder="🔎 Tìm điểm mốc theo tên/số hiệu">
    <div class="row" style="margin-top:8px"><button class="btn" id="mXls">📊 Nhập từ Excel/CSV</button><button class="btn" id="mList">⌨️ Nhập danh sách</button></div>
    <div class="row" style="margin-top:8px"><button class="btn" id="mTpl">⬇️ File Excel mẫu</button><button class="btn" id="mOne">➕ Nhập 1 điểm</button></div>
    <div class="note">Dùng "Nhập danh sách" để kiểm tra vị trí trích lục, tọa độ góc thửa trên sổ đỏ (GCN QSDĐ): nhập tọa độ VN2000 → tạo điểm kiểm tra → dẫn đường tới từng điểm.</div>
    <ul class="list" id="mL"></ul>`;
  const draw = () => {
    const q = $('#mQ').value.toLowerCase();
    const arr = [...S.feats.values()].filter(f => (f.kind === 'marker' || f.kind === 'check') && (!q || (f.name + ' ' + JSON.stringify(f.values)).toLowerCase().includes(q)))
      .sort((a, b) => S.pos ? S.pos.ll.distanceTo(geomLatLngs(a.geom)) - S.pos.ll.distanceTo(geomLatLngs(b.geom)) : String(a.name).localeCompare(b.name, 'vi', { numeric: true }));
    $('#mL').innerHTML = arr.slice(0, 500).map(f => {
      const r = CRS.fromWGS(S.set.crs, f.geom.coordinates[0], f.geom.coordinates[1]);
      const d = S.pos ? ' · cách ' + fmtLen(S.pos.ll.distanceTo(geomLatLngs(f.geom))) : '';
      return `<li><span style="font-size:20px">${KIND[f.kind].ic}</span><div class="grow" data-z="${f.id}"><div class="t">${esc(f.name || '(không tên)')}</div><div class="s">X ${r.a} · Y ${r.b}${d}</div></div><button class="btn" data-n="${f.id}">🧭</button></li>`;
    }).join('') || '<li class="muted">Chưa có điểm mốc</li>';
    $('#mL').querySelectorAll('[data-z]').forEach(e => e.onclick = () => { const f = S.feats.get(e.dataset.z); closeSheet(); zoomTo(f); });
    $('#mL').querySelectorAll('[data-n]').forEach(e => e.onclick = () => { const f = S.feats.get(e.dataset.n); closeSheet(); startNav(f.name || 'Điểm mốc', geomLatLngs(f.geom)); });
  };
  $('#mQ').oninput = draw; draw();
  $('#mXls').onclick = () => excelImport(); $('#mList').onclick = listImport; $('#mOne').onclick = () => coordEntry('check');
  $('#mTpl').onclick = async () => {
    await loadScript('vendor/xlsx.full.min.js');
    const ws = XLSX.utils.aoa_to_sheet([['Ten', 'X', 'Y', 'GhiChu'], ['Moc 01', 1286543.21, 552310.45, 'Mốc ranh giới TK 412'], ['Goc thua 1', 1286600.00, 552400.00, 'Sổ đỏ số ...']]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'DiemMoc');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    shareBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'Mau_DiemMoc_VN2000.xlsx');
  };
});
function listImport() {
  sub('Nhập danh sách điểm', body => {
    body.innerHTML = `<label class="f">Hệ tọa độ của danh sách</label>${crsSelect('lC', S.set.crs)}
      <label class="f">Loại điểm</label><select id="lK"><option value="check">🚩 Điểm kiểm tra</option><option value="marker">🔺 Điểm mốc</option></select>
      <label class="f">Danh sách (mỗi dòng: Tên; X; Y — hoặc Tên; Vĩ độ; Kinh độ)</label>
      <textarea id="lT" style="min-height:160px" placeholder="1; 1286543.21; 552310.45&#10;2; 1286600.00; 552400.00&#10;3; 1286650.5; 552380.2"></textarea>
      <label class="f"><input type="checkbox" id="lP" checked>Nối các điểm thành vùng (thửa đất/lô)</label>
      <div class="gap"></div><button class="btn primary block" id="lOk">Nhập</button>`;
    $('#lOk').onclick = async () => {
      const c = $('#lC').value, kind = $('#lK').value; const pts = []; let bad = 0;
      $('#lT').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach((line, i) => {
        const p = line.split(/[;\t]|,(?=\s*-?\d)|\s{2,}/).map(s => s.trim()).filter(s => s !== '');
        let name, a, b;
        if (p.length >= 3) [name, a, b] = p; else if (p.length === 2) { name = String(i + 1); [a, b] = p; } else { bad++; return; }
        const r = CRS.toWGS(c, a, b);
        if (!isFinite(r.lat) || !isFinite(r.lng) || Math.abs(r.lat) > 90) { bad++; return; }
        pts.push({ name, r, a, b });
      });
      if (!pts.length) return toast('Không đọc được điểm nào');
      const g = 'DS ' + new Date().toLocaleDateString('vi-VN');
      for (const p of pts) await saveFeature(newFeature(kind, { type: 'Point', coordinates: [+p.r.lng.toFixed(7), +p.r.lat.toFixed(7)] }, { name: p.name, values: { 'Tọa độ nhập': p.a + ', ' + p.b, 'Nhóm': g } }));
      if ($('#lP').checked && pts.length >= 3) {
        const cs = pts.map(p => [+p.r.lng.toFixed(7), +p.r.lat.toFixed(7)]);
        const f = newFeature('polygon', { type: 'Polygon', coordinates: [cs.concat([cs[0]])] }, { name: 'Thửa/vùng kiểm tra ' + g });
        await saveFeature(f);
      }
      toast(`Đã nhập ${pts.length} điểm${bad ? ', lỗi ' + bad + ' dòng' : ''}`);
      closeSheet(); map.fitBounds(L.latLngBounds(pts.map(p => [p.r.lat, p.r.lng])), { maxZoom: 18, padding: [40, 40] });
    };
  });
}
async function excelImport(file) {
  if (!(file instanceof Blob)) file = await pickFile('.xlsx,.xls,.csv,.txt,.ods'); if (!file) return;
  await loadScript('vendor/xlsx.full.min.js');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true }).filter(r => r.length);
  if (rows.length < 2) return toast('File không có dữ liệu');
  const hdr = rows[0].map((h, i) => String(h || 'Cột ' + (i + 1)));
  const guess = re => Math.max(0, hdr.findIndex(h => re.test(h)));
  sub('Nhập điểm từ Excel', body => {
    const opt = sel => hdr.map((h, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(h)}</option>`).join('');
    body.innerHTML = `<p class="muted">${esc(file.name)} · ${rows.length - 1} dòng</p>
      <label class="f">Hệ tọa độ</label>${crsSelect('xC', S.set.crs)}
      <label class="f">Cột Tên/Số hiệu</label><select id="xN">${opt(guess(/t[eê]n|name|s[ốo]|id|stt/i))}</select>
      <div class="row"><div><label class="f">Cột X (Bắc) / Vĩ độ</label><select id="xA">${opt(guess(/^x|b[ắa]c|lat|v[ĩi]/i))}</select></div>
      <div><label class="f">Cột Y (Đông) / Kinh độ</label><select id="xB">${opt(guess(/^y|đ[ôo]ng|lon|lng|kinh/i))}</select></div></div>
      <label class="f">Loại điểm</label><select id="xK"><option value="marker">🔺 Điểm mốc</option><option value="check">🚩 Điểm kiểm tra</option><option value="point">📍 Điểm thường</option></select>
      <div class="gap"></div><button class="btn primary block" id="xOk">Nhập ${rows.length - 1} điểm</button>`;
    $('#xOk').onclick = async () => {
      const c = $('#xC').value, n = +$('#xN').value, a = +$('#xA').value, b = +$('#xB').value, k = $('#xK').value;
      let ok = 0, bad = 0; const lls = [];
      for (const r of rows.slice(1)) {
        const w = CRS.toWGS(c, r[a], r[b]);
        if (!isFinite(w.lat) || !isFinite(w.lng) || Math.abs(w.lat) > 90) { bad++; continue; }
        const vals = {}; hdr.forEach((h, i) => { if (r[i] != null && r[i] !== '') vals[h] = r[i]; });
        await saveFeature(newFeature(k, { type: 'Point', coordinates: [+w.lng.toFixed(7), +w.lat.toFixed(7)] }, { name: String(r[n] == null ? '' : r[n]), values: vals, layer: file.name }));
        lls.push([w.lat, w.lng]); ok++;
      }
      toast(`Đã nhập ${ok} điểm${bad ? ', bỏ qua ' + bad + ' dòng lỗi' : ''}`);
      closeSheet(); if (lls.length) map.fitBounds(L.latLngBounds(lls), { maxZoom: 17, padding: [30, 30] });
    };
  });
}

/* ======= Mẫu biểu ======= */
const formsSheet = sheetFn('Mẫu biểu thu thập', body => {
  body.innerHTML = `<ul class="list" id="fmL"></ul><div class="gap"></div>
    <button class="btn primary block" id="fmNew">➕ Tạo mẫu biểu mới</button><div class="gap"></div>
    <div class="row"><button class="btn" id="fmScan">📷 Quét QR nhận mẫu</button><button class="btn" id="fmImp">📂 Nhập từ file</button></div>`;
  $('#fmL').innerHTML = S.forms.map((f, i) => `<li><div class="grow" data-e="${i}"><div class="t">${esc(f.name)}</div><div class="s">${f.fields.length} trường</div></div><button class="btn" data-q="${i}">QR</button><button class="btn" data-x="${i}">📤</button></li>`).join('');
  $('#fmL').querySelectorAll('[data-e]').forEach(e => e.onclick = () => formEditor(S.forms[+e.dataset.e]));
  $('#fmL').querySelectorAll('[data-q]').forEach(e => e.onclick = () => formQR(S.forms[+e.dataset.q]));
  $('#fmL').querySelectorAll('[data-x]').forEach(e => e.onclick = () => { const f = S.forms[+e.dataset.x]; shareBlob(new Blob([JSON.stringify({ lndateh_form: 1, form: f }, null, 1)], { type: 'application/json' }), 'MauBieu_' + slug(f.name) + '.json'); });
  $('#fmNew').onclick = () => formEditor(null);
  $('#fmScan').onclick = () => qrScan(txt => receiveForm(txt));
  $('#fmImp').onclick = async () => { const f = await pickFile('.json,.txt'); if (f) receiveForm(await f.text()); };
});
const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '_');
function formEditor(form) {
  const f = form ? JSON.parse(JSON.stringify(form)) : { id: 'f_' + uid(), name: '', fields: [{ l: 'Tên trường 1', t: 'text' }] };
  sub(form ? 'Sửa mẫu biểu' : 'Mẫu biểu mới', body => {
    const types = { text: 'Chữ', number: 'Số', select: 'Danh sách chọn', date: 'Ngày', datetime: 'Ngày giờ', checkbox: 'Có/Không', textarea: 'Đoạn văn' };
    const draw = () => {
      body.innerHTML = `<label class="f">Tên mẫu biểu</label><input id="feN" value="${esc(f.name)}">
        <div class="sec">Các trường dữ liệu</div>
        ${f.fields.map((fd, i) => `<div class="glass" style="padding:8px;margin-bottom:8px;box-shadow:none;border:1px solid var(--line)">
          <div class="row"><input data-l="${i}" value="${esc(fd.l)}" placeholder="Tên trường"><select data-t="${i}" style="flex:.7">${Object.keys(types).map(t => `<option value="${t}" ${t === fd.t ? 'selected' : ''}>${types[t]}</option>`).join('')}</select></div>
          ${fd.t === 'select' ? `<input data-o="${i}" style="margin-top:6px" value="${esc(fd.o || '')}" placeholder="Lựa chọn, cách nhau bởi |  (VD: Tốt|Trung bình|Kém)">` : ''}
          <div class="row" style="margin-top:6px"><label style="font-size:13px"><input type="checkbox" data-r="${i}" ${fd.r ? 'checked' : ''}>Bắt buộc</label>
          <button class="btn" data-u="${i}" style="flex:none">↑</button><button class="btn" data-d="${i}" style="flex:none">↓</button><button class="btn danger" data-x="${i}" style="flex:none">✕</button></div></div>`).join('')}
        <button class="btn block" id="feAdd">➕ Thêm trường</button><div class="gap"></div>
        <div class="row">${form ? '<button class="btn danger" id="feDel">Xóa mẫu</button>' : ''}<button class="btn primary" id="feSave">💾 Lưu mẫu</button></div>`;
      const sync = () => {
        f.name = $('#feN').value;
        body.querySelectorAll('[data-l]').forEach(e => f.fields[+e.dataset.l].l = e.value.trim());
        body.querySelectorAll('[data-o]').forEach(e => f.fields[+e.dataset.o].o = e.value);
        body.querySelectorAll('[data-r]').forEach(e => f.fields[+e.dataset.r].r = e.checked ? 1 : 0);
      };
      body.querySelectorAll('[data-t]').forEach(e => e.onchange = () => { sync(); f.fields[+e.dataset.t].t = e.value; draw(); });
      body.querySelectorAll('[data-x]').forEach(e => e.onclick = () => { sync(); f.fields.splice(+e.dataset.x, 1); draw(); });
      body.querySelectorAll('[data-u]').forEach(e => e.onclick = () => { sync(); const i = +e.dataset.u; if (i > 0) [f.fields[i - 1], f.fields[i]] = [f.fields[i], f.fields[i - 1]]; draw(); });
      body.querySelectorAll('[data-d]').forEach(e => e.onclick = () => { sync(); const i = +e.dataset.d; if (i < f.fields.length - 1) [f.fields[i + 1], f.fields[i]] = [f.fields[i], f.fields[i + 1]]; draw(); });
      $('#feAdd').onclick = () => { sync(); f.fields.push({ l: 'Trường ' + (f.fields.length + 1), t: 'text' }); draw(); };
      $('#feSave').onclick = async () => {
        sync(); if (!f.name.trim()) return toast('Nhập tên mẫu biểu');
        const i = S.forms.findIndex(x => x.id === f.id); if (i >= 0) S.forms[i] = f; else S.forms.push(f);
        await saveForms(); toast('Đã lưu mẫu biểu'); stack.pop(); showTop();
      };
      if ($('#feDel')) $('#feDel').onclick = async () => { if (!confirm('Xóa mẫu biểu?')) return; S.forms = S.forms.filter(x => x.id !== f.id); await saveForms(); stack.pop(); showTop(); };
    };
    draw();
  });
}
function formToQR(f) { return 'LNDT1:' + JSON.stringify({ n: f.name, i: f.id, f: f.fields.map(x => [x.l, x.t, x.o || '', x.r ? 1 : 0]) }); }
function formQR(f) {
  sub('Chia sẻ mẫu qua QR', body => {
    const txt = formToQR(f);
    try {
      const q = qrcode(0, 'L'); q.addData(txt, 'Byte'); q.make();
      body.innerHTML = `<p style="text-align:center"><b>${esc(f.name)}</b></p><div class="qr">${q.createImgTag(6, 8)}</div>
        <p class="muted" style="text-align:center">Đồng nghiệp mở LN DaTeh GPS → Menu → Mẫu biểu → Quét QR</p>
        <button class="btn block" id="qrSave">⬇️ Lưu ảnh QR / chia sẻ</button>`;
      $('#qrSave').onclick = async () => { const b = await (await fetch(body.querySelector('.qr img').src)).blob(); shareBlob(b, 'QR_' + slug(f.name) + '.gif'); };
    } catch (e) { body.innerHTML = '<div class="note warn">Mẫu biểu quá lớn cho mã QR. Hãy dùng chức năng xuất file 📤.</div>'; }
  });
}
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
async function receiveForm(txt) {
  try {
    let f;
    if (txt.startsWith('LNDT1:')) { const o = JSON.parse(txt.slice(6)); f = { id: o.i || 'f_' + uid(), name: o.n, fields: o.f.map(a => ({ l: a[0], t: a[1], o: a[2], r: a[3] })) }; }
    else { const o = JSON.parse(txt); f = o.form || o; if (!f.fields) throw 0; }
    const i = S.forms.findIndex(x => x.id === f.id);
    if (i >= 0) { if (!confirm(`Mẫu "${f.name}" đã có. Ghi đè?`)) return; S.forms[i] = f; } else S.forms.push(f);
    await saveForms(); toast('Đã nhận mẫu biểu: ' + f.name); stack.length = 0; formsSheet();
  } catch (e) { toast('Dữ liệu không phải mẫu biểu hợp lệ'); }
}
function qrScan(onText) {
  sub('Quét mã QR', body => {
    body.innerHTML = `<video class="scan" playsinline muted></video><p class="muted" style="text-align:center">Đưa mã QR vào khung hình</p><button class="btn block" id="qsImg">🖼️ Quét từ ảnh có sẵn</button>`;
    const v = body.querySelector('video'); let stream, alive = true;
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (!alive) return;
      if (v.readyState >= 2) {
        cv.width = v.videoWidth; cv.height = v.videoHeight; cx.drawImage(v, 0, 0);
        const r = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
        if (r && r.data) { alive = false; stop(); stack.pop(); onText(r.data); return; }
      }
      requestAnimationFrame(tick);
    };
    const stop = () => { alive = false; if (stream) stream.getTracks().forEach(t => t.stop()); };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(s => { stream = s; v.srcObject = s; v.play(); tick(); }).catch(() => toast('Không mở được camera'));
    $('#qsImg').onclick = async () => {
      const f = await pickFile('image/*'); if (!f) return;
      const bmp = await createImageBitmap(f); cv.width = bmp.width; cv.height = bmp.height; cx.drawImage(bmp, 0, 0);
      const r = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
      if (r) { stop(); stack.pop(); onText(r.data); } else toast('Không tìm thấy mã QR trong ảnh');
    };
    return stop;
  });
}

/* ======= Chuyển đổi tọa độ ======= */
const convertSheet = sheetFn('Chuyển đổi tọa độ', body => {
  body.innerHTML = `<label class="f">Từ hệ</label>${crsSelect('cvF', S.set.crs)}
    <div class="row"><div><label class="f" id="cvLa">X</label><input id="cvA" inputmode="decimal"></div><div><label class="f" id="cvLb">Y</label><input id="cvB" inputmode="decimal"></div></div>
    <div class="row" style="margin-top:8px"><button class="btn" id="cvGps">📡 Lấy GPS</button><button class="btn" id="cvMap">✚ Tâm bản đồ</button></div>
    <label class="f">Sang hệ</label>${crsSelect('cvT', 'WGS84')}
    <div class="gap"></div><button class="btn primary block" id="cvGo">Chuyển đổi</button>
    <div id="cvR" style="margin-top:10px"></div>
    <div class="sec">Chuyển đổi hàng loạt</div>
    <textarea id="cvBatch" placeholder="Mỗi dòng: Tên; A; B (theo hệ 'Từ hệ')"></textarea>
    <div class="gap"></div><button class="btn block" id="cvBGo">Chuyển hàng loạt & sao chép</button><pre id="cvBR" style="white-space:pre-wrap;font-size:12px"></pre>`;
  const lab = () => { const g = CRS.BY[$('#cvF').value].geo; $('#cvLa').textContent = g ? 'Vĩ độ' : 'X (Bắc)'; $('#cvLb').textContent = g ? 'Kinh độ' : 'Y (Đông)'; };
  $('#cvF').onchange = lab; lab();
  const fill = ll => { const r = CRS.fromWGS($('#cvF').value, ll.lng, ll.lat); $('#cvA').value = r.a; $('#cvB').value = r.b; };
  $('#cvGps').onclick = () => S.pos ? fill(S.pos.ll) : toast('Chưa có GPS');
  $('#cvMap').onclick = () => fill(map.getCenter());
  let last;
  $('#cvGo').onclick = () => {
    const w = CRS.toWGS($('#cvF').value, $('#cvA').value, $('#cvB').value);
    if (!isFinite(w.lat) || !isFinite(w.lng)) return toast('Tọa độ không hợp lệ');
    last = w;
    const r = CRS.fromWGS($('#cvT').value, w.lng, w.lat);
    const vn = CRS.fromWGS(S.set.crs, w.lng, w.lat);
    $('#cvR').innerHTML = `<table class="kv"><tr><td>${r.la}</td><td><b>${r.a}</b></td></tr><tr><td>${r.lb}</td><td><b>${r.b}</b></td></tr>
      <tr><td>WGS84</td><td>${w.lat.toFixed(7)}, ${w.lng.toFixed(7)}</td></tr><tr><td>${esc(CRS.BY[S.set.crs].name)}</td><td>${vn.a}, ${vn.b}</td></tr></table>
      <div class="row" style="margin-top:8px"><button class="btn" id="cvShow">🔍 Xem trên bản đồ</button><button class="btn" id="cvPt">📍 Tạo điểm</button></div>`;
    $('#cvShow').onclick = () => { closeSheet(); S.follow = false; map.setView([w.lat, w.lng], 17); startNav('Điểm chuyển đổi', L.latLng(w.lat, w.lng)); };
    $('#cvPt').onclick = async () => { const f = newFeature('check', { type: 'Point', coordinates: [+w.lng.toFixed(7), +w.lat.toFixed(7)] }); await saveFeature(f); openFeature(f.id, true); };
  };
  $('#cvBGo').onclick = () => {
    const out = $('#cvBatch').value.split(/\r?\n/).filter(s => s.trim()).map(line => {
      const p = line.split(/[;\t]|,(?=\s*-?\d)/).map(s => s.trim());
      const [n, a, b] = p.length >= 3 ? p : ['', p[0], p[1]];
      const w = CRS.toWGS($('#cvF').value, a, b); if (!isFinite(w.lat)) return n + '; LỖI';
      const r = CRS.fromWGS($('#cvT').value, w.lng, w.lat); return `${n}; ${r.a}; ${r.b}`;
    }).join('\n');
    $('#cvBR').textContent = out;
    navigator.clipboard && navigator.clipboard.writeText(out).then(() => toast('Đã sao chép kết quả'));
  };
});

/* ======= Nhập file ======= */
function pickFile(accept) {
  // Trên Android, bộ chọn file lọc theo loại MIME nên ẩn các file .geojson/.mbtiles/.kml (không có MIME chuẩn).
  // Bản APK hiện tất cả file; ứng dụng tự kiểm tra đuôi file sau khi chọn.
  const nativeAll = NATIVE && accept && accept !== 'image/*';
  return new Promise(res => { const i = $('#fileInput'); i.value = ''; i.accept = nativeAll ? '' : (accept || ''); i.onchange = () => {
    const f = i.files[0];
    if (f && nativeAll) { const ok = accept.split(',').map(x => x.trim().toLowerCase()).filter(x => x.startsWith('.')); if (ok.length && !ok.some(x => f.name.toLowerCase().endsWith(x))) { toast('File không đúng loại. Cần: ' + ok.join(', '), 4000); return res(null); } }
    res(f); }; i.click(); });
}
async function importFile(file) {
  file = file || await pickFile('.gpx,.kml,.geojson,.json,.mbtiles,.xlsx,.xls,.csv');
  if (!file) return;
  const n = file.name.toLowerCase();
  try {
    if (n.endsWith('.mbtiles')) { toast('Đang mở MBTiles…'); await addMBTiles(await file.arrayBuffer(), file.name, true, 1, true); closeSheet(); return; }
    if (/\.(xlsx|xls|csv)$/.test(n)) { markerSheet(); return excelImport(file); }
    const txt = await file.text();
    if (n.endsWith('.json') && txt.includes('lndateh_form')) return receiveForm(txt);
    if (n.endsWith('.json') && txt.includes('lndateh_backup')) return restoreBackup(JSON.parse(txt));
    let gj;
    if (n.endsWith('.gpx')) gj = toGeoJSON.gpx(new DOMParser().parseFromString(txt, 'text/xml'));
    else if (n.endsWith('.kml')) gj = toGeoJSON.kml(new DOMParser().parseFromString(txt, 'text/xml'));
    else gj = JSON.parse(txt);
    const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [{ type: 'Feature', geometry: gj, properties: {} }];
    const ownCount = feats.filter(f => f.properties && f.properties._lndt).length;
    if (!ownCount) {
      const o = await addRefLayer({ type: 'FeatureCollection', features: feats.filter(f => f.geometry) }, file.name);
      toast(`Đã nạp lớp tham chiếu "${file.name}" (${o.meta.count} đối tượng). Bật/tắt tại nút 🗺️`, 4500); closeSheet();
      return;
    }
    let c = 0;
    for (const ft of feats) {
      if (!ft.geometry) continue;
      const p = ft.properties || {};
      const own = p._lndt;
      const kind = own && KIND[own.kind] ? own.kind : ft.geometry.type === 'Point' ? 'point' : 'import';
      if (!own) continue;
      const f = newFeature(kind, ft.geometry, { name: String(p.name || p.Name || p.ten || p.TEN || p.Ten || '') });
      if (own) Object.assign(f, { formId: own.formId || '', note: own.note || '', created: own.created || f.created, values: own.values || {} });
      else Object.keys(p).forEach(k => { if (typeof p[k] !== 'object') f.values[k] = p[k]; });
      if (ft.geometry.type === 'LineString' && kind === 'import') f.kind = /gpx/.test(n) ? 'track' : 'line';
      if (ft.geometry.type === 'Polygon' && kind === 'import') f.kind = 'polygon';
      if (own && own.photos && own.photos.length) {
        f.photos = [];
        for (const d of own.photos) { const pid = 'ph_' + uid(); await DB.put('photos', pid, { blob: await (await fetch(d)).blob(), t: Date.now() }); f.photos.push(pid); }
      }
      await saveFeature(f); c++;
    }
    toast(`Đã nhập ${c} đối tượng từ ${file.name}`); closeSheet();
    const b = L.geoJSON(gj).getBounds(); if (b.isValid()) { S.follow = false; map.fitBounds(b, { maxZoom: 17 }); }
  } catch (e) { console.error(e); toast('Không đọc được file: ' + e.message, 4000); }
}
/* ======= Xuất dữ liệu ======= */
async function toGeoJSONFC(list, withPhotos) {
  const out = [];
  for (const f of list) {
    const m = measureOf(f), props = { name: f.name, loai: (KIND[f.kind] || {}).n, mau_bieu: (S.forms.find(x => x.id === f.formId) || {}).name || '' };
    Object.assign(props, f.values || {});
    props.ghi_chu = f.note; props.thoi_gian = fmtTime(f.created); props.nguoi_do = f.by || '';
    if (f.geom.type === 'Point') { const r = CRS.fromWGS(S.set.crs, f.geom.coordinates[0], f.geom.coordinates[1]); if (r.x) { props.X_VN2000 = +r.a; props.Y_VN2000 = +r.b; props.he_toa_do = CRS.BY[S.set.crs].name; } }
    if (m.len != null) props.chieu_dai_m = +m.len.toFixed(2);
    if (m.area != null) { props.dien_tich_m2 = +m.area.toFixed(2); props.dien_tich_ha = +(m.area / 10000).toFixed(4); }
    const own = { kind: f.kind, formId: f.formId, values: f.values, note: f.note, created: f.created, photos: [] };
    props.so_anh = (f.photos || []).length;
    if (withPhotos) for (const pid of f.photos || []) { const p = await DB.get('photos', pid); if (p) own.photos.push(await blobToDataURL(p.blob)); }
    props._lndt = own;
    out.push({ type: 'Feature', geometry: f.geom, properties: props });
  }
  return { type: 'FeatureCollection', name: 'LN_DaTeh_GPS', features: out };
}
const blobToDataURL = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
const xmlEsc = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
function toKML(fc) {
  const coord = cs => cs.map(c => c[0] + ',' + c[1] + ',' + (c[2] || 0)).join(' ');
  const geo = g => g.type === 'Point' ? `<Point><coordinates>${coord([g.coordinates])}</coordinates></Point>`
    : g.type === 'LineString' ? `<LineString><coordinates>${coord(g.coordinates)}</coordinates></LineString>`
    : g.type === 'Polygon' ? `<Polygon>${g.coordinates.map((r, i) => `<${i ? 'innerBoundaryIs' : 'outerBoundaryIs'}><LinearRing><coordinates>${coord(r)}</coordinates></LinearRing></${i ? 'innerBoundaryIs' : 'outerBoundaryIs'}>`).join('')}</Polygon>`
    : g.type.startsWith('Multi') ? `<MultiGeometry>${g.coordinates.map(c => geo({ type: g.type.slice(5), coordinates: c })).join('')}</MultiGeometry>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>LN DaTeh GPS</name>
${fc.features.map(f => `<Placemark><name>${xmlEsc(f.properties.name)}</name><ExtendedData>${Object.keys(f.properties).filter(k => k !== '_lndt').map(k => `<Data name="${xmlEsc(k)}"><value>${xmlEsc(f.properties[k])}</value></Data>`).join('')}</ExtendedData>${geo(f.geometry)}</Placemark>`).join('\n')}
</Document></kml>`;
}
function toGPX(list) {
  const pt = (c, tag, t) => `<${tag} lat="${c[1]}" lon="${c[0]}">${c[2] ? `<ele>${c[2]}</ele>` : ''}${t ? `<time>${new Date(t).toISOString()}</time>` : ''}</${tag}>`;
  let w = '', tr = '';
  list.forEach(f => {
    const g = f.geom;
    if (g.type === 'Point') w += `<wpt lat="${g.coordinates[1]}" lon="${g.coordinates[0]}"><name>${xmlEsc(f.name)}</name><desc>${xmlEsc(f.note)}</desc></wpt>\n`;
    else if (g.type === 'LineString') tr += `<trk><name>${xmlEsc(f.name)}</name><trkseg>${g.coordinates.map((c, i) => pt(c, 'trkpt', f.times && f.times[i])).join('')}</trkseg></trk>\n`;
    else if (g.type === 'Polygon') tr += `<trk><name>${xmlEsc(f.name)}</name><trkseg>${g.coordinates[0].map(c => pt(c, 'trkpt')).join('')}</trkseg></trk>\n`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="LN DaTeh GPS" xmlns="http://www.topografix.com/GPX/1/1">\n${w}${tr}</gpx>`;
}
async function exportFeatures(list, fmt, withPhotos) {
  if (!list.length) return toast('Không có dữ liệu để xuất');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const base = list.length === 1 && list[0].name ? slug(list[0].name) : 'LNDaTeh_' + stamp;
  if (fmt === 'geojson') { const fc = await toGeoJSONFC(list, withPhotos); return shareBlob(new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }), base + '.geojson'); }
  if (fmt === 'kml') { const fc = await toGeoJSONFC(list, false); return shareBlob(new Blob([toKML(fc)], { type: 'application/vnd.google-earth.kml+xml' }), base + '.kml'); }
  if (fmt === 'gpx') return shareBlob(new Blob([toGPX(list)], { type: 'application/gpx+xml' }), base + '.gpx');
  if (fmt === 'xlsx') {
    await loadScript('vendor/xlsx.full.min.js');
    const fc = await toGeoJSONFC(list, false);
    const rows = fc.features.map(f => { const p = Object.assign({}, f.properties); delete p._lndt; if (f.geometry.type === 'Point') { p.vi_do = f.geometry.coordinates[1]; p.kinh_do = f.geometry.coordinates[0]; } return p; });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'DuLieu');
    return shareBlob(new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), base + '.xlsx');
  }
}
async function shareBlob(blob, name) {
  if (NATIVE && PLG.Filesystem && PLG.Share) {
    try {
      const data = (await blobToDataURL(blob)).split(',')[1];
      const r = await PLG.Filesystem.writeFile({ path: name, data, directory: 'CACHE' });
      await PLG.Share.share({ title: name, text: 'Dữ liệu từ LN DaTeh GPS', files: [r.uri], dialogTitle: 'Chia sẻ ' + name });
    } catch (e) { if (!/cancel/i.test(e.message || '')) toast('Không chia sẻ được: ' + (e.message || e)); }
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name, text: 'Dữ liệu từ LN DaTeh GPS' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast('Đã lưu file ' + name);
}
const exportSheet = sheetFn('Xuất & chia sẻ dữ liệu', body => {
  body.innerHTML = `<label class="f">Dữ liệu</label><select id="exW"><option value="all">Tất cả (${S.feats.size})</option>${Object.keys(KIND).map(k => `<option value="${k}">${KIND[k].n}</option>`).join('')}<option value="view">Trong khung bản đồ hiện tại</option></select>
    <label class="f">Định dạng</label><select id="exF"><option value="geojson">GeoJSON (QGIS, ArcGIS, MapInfo…)</option><option value="kml">KML (Google Earth)</option><option value="gpx">GPX (máy GPS cầm tay)</option><option value="xlsx">Excel (bảng thuộc tính + tọa độ VN2000)</option></select>
    <label class="f"><input type="checkbox" id="exP">Kèm hình ảnh (chỉ GeoJSON, file lớn)</label>
    <div class="gap"></div><button class="btn primary block" id="exGo">📤 Xuất & chia sẻ (Zalo, Email, Drive…)</button>
    <div class="note">Trên điện thoại, nút chia sẻ mở danh sách ứng dụng: Zalo, Gmail, Google Drive, Facebook Messenger… Trên máy tính, file được tải về.</div>`;
  $('#exGo').onclick = () => {
    const w = $('#exW').value, b = map.getBounds();
    const list = [...S.feats.values()].filter(f => w === 'all' || f.kind === w || (w === 'view' && S.lyr.get(f.id) && (S.lyr.get(f.id).getBounds ? b.intersects(S.lyr.get(f.id).getBounds()) : b.contains(S.lyr.get(f.id).getLatLng()))));
    exportFeatures(list, $('#exF').value, $('#exP').checked);
  };
});

/* ======= Sao lưu ======= */
const backupSheet = sheetFn('Sao lưu / phục hồi', body => {
  body.innerHTML = `<p>Sao lưu toàn bộ dữ liệu, mẫu biểu, hình ảnh và cài đặt thành 1 file để chuyển sang máy khác hoặc lưu trữ.</p>
    <button class="btn primary block" id="bkOut">💾 Tạo file sao lưu</button><div class="gap"></div>
    <button class="btn block" id="bkIn">📂 Phục hồi từ file sao lưu</button><div class="gap"></div>
    <button class="btn block" id="bkGal">🖼️ Lưu tất cả ảnh vào Bộ sưu tập</button><div class="gap"></div>
    <div class="sec">Dung lượng</div><p id="bkSt" class="muted">Đang tính…</p>
    <button class="btn danger block" id="bkClr">🗑️ Xóa toàn bộ dữ liệu thu thập</button>`;
  (async () => { const e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; $('#bkSt').textContent = `${S.feats.size} đối tượng · ${await DB.count('photos')} ảnh · ${await DB.count('tiles')} ô bản đồ offline` + (e ? ` · đã dùng ${(e.usage / 1048576).toFixed(1)} MB / ${(e.quota / 1048576).toFixed(0)} MB` : ''); })();
  $('#bkOut').onclick = async () => {
    toast('Đang đóng gói…');
    const fc = await toGeoJSONFC([...S.feats.values()], true);
    shareBlob(new Blob([JSON.stringify({ lndateh_backup: 1, t: Date.now(), settings: S.set, forms: S.forms, custom: S.custom, data: fc })], { type: 'application/json' }), 'SaoLuu_LNDaTehGPS_' + new Date().toISOString().slice(0, 10) + '.json');
  };
  $('#bkGal').onclick = saveAllToGallery;
  $('#bkIn').onclick = async () => { const f = await pickFile('.json'); if (f) restoreBackup(JSON.parse(await f.text())); };
  $('#bkClr').onclick = async () => {
    if (!confirm('Xóa TOÀN BỘ dữ liệu đã thu thập (không xóa mẫu biểu, bản đồ offline)? Hãy sao lưu trước!')) return;
    for (const id of [...S.feats.keys()]) await deleteFeature(id);
    toast('Đã xóa'); closeSheet();
  };
});
async function restoreBackup(o) {
  if (!o.lndateh_backup) return toast('Không phải file sao lưu');
  if (!confirm(`Phục hồi ${o.data.features.length} đối tượng? (Dữ liệu hiện có được giữ nguyên)`)) return;
  o.forms.forEach(f => { if (!S.forms.find(x => x.id === f.id)) S.forms.push(f); }); await saveForms();
  const blob = new Blob([JSON.stringify(o.data)], { type: 'application/json' });
  await importFile(new File([blob], 'saoluu.geojson'));
}

/* ======= Bản đồ nền, offline, MBTiles ======= */
const layersSheet = sheetFn('Bản đồ nền & lớp dữ liệu', body => {
  const bases = allBases();
  body.innerHTML = `<div class="sec" style="margin-top:4px">Lớp bản đồ tham chiếu (ranh giới, hiện trạng…)</div>
    <ul class="list" id="refL"></ul>
    <button class="btn block" id="refAdd">📂 Nạp file GeoJSON / KML / GPX làm lớp tham chiếu</button>
    <div class="sec">Bản đồ nền</div>
    ${Object.keys(bases).map(k => `<label class="f" style="font-weight:400;color:var(--fg)"><input type="radio" name="bs" value="${k}" ${k === S.set.base ? 'checked' : ''}> ${esc(bases[k].n)}</label>`).join('')}
    <div class="row" style="margin-top:8px"><input id="mbTok" placeholder="Mapbox access token (pk.…)" value="${esc(S.set.mapboxToken)}"><button class="btn" id="mbSave" style="flex:none">Lưu</button></div>
    <div class="sec">Thêm nền tùy chỉnh (XYZ)</div>
    <input id="cuN" placeholder="Tên (VD: Google vệ tinh, Bản đồ hiện trạng rừng…)"><div class="gap"></div>
    <input id="cuU" placeholder="https://…/{z}/{x}/{y}.png"><div class="gap"></div>
    <button class="btn block" id="cuAdd">➕ Thêm nền</button>
    <div class="note">Dùng nền Google cần tuân thủ điều khoản Google Maps Platform (có API key). Hãy dùng URL mà đơn vị được phép sử dụng.</div>
    ${S.custom.length ? `<ul class="list">${S.custom.map((c, i) => `<li><div class="grow"><div class="t">${esc(c.name)}</div><div class="s">${esc(c.url)}</div></div><button class="btn danger" data-cd="${i}">✕</button></li>`).join('')}</ul>` : ''}
    <div class="sec">Tải bản đồ nền về máy (offline)</div>
    <p class="muted">Tải nền đang chọn trong khung nhìn hiện tại, từ mức zoom ${map.getZoom()} đến:</p>
    <div class="row"><select id="olZ">${[14, 15, 16, 17, 18].filter(z => z >= map.getZoom()).map(z => `<option ${z === Math.min(17, Math.max(map.getZoom(), 16)) ? 'selected' : ''}>${z}</option>`).join('')}</select><button class="btn primary" id="olGo">⬇️ Tải về</button></div>
    <p id="olSt" class="muted"></p>
    <button class="btn danger block" id="olClr">Xóa bộ nhớ bản đồ offline</button>
    <div class="sec">Lớp MBTiles offline</div>
    <ul class="list" id="mbL"></ul>
    <button class="btn block" id="mbAdd">📂 Mở file MBTiles (raster/vector, bình độ…)</button>
    <div class="sec">Ảnh vệ tinh đang hiển thị</div><ul class="list" id="satL"></ul>`;
  body.querySelectorAll('[name=bs]').forEach(r => r.onchange = () => setBase(r.value));
  $('#mbSave').onclick = () => { S.set.mapboxToken = $('#mbTok').value.trim(); saveSet(); if (allBases()[S.set.base].token) setBase(S.set.base); toast('Đã lưu token'); };
  $('#cuAdd').onclick = async () => {
    const n = $('#cuN').value.trim(), u = $('#cuU').value.trim();
    if (!n || !/^https?:\/\/.+\{z\}.+/.test(u)) return toast('Nhập tên và URL có {z}/{x}/{y}');
    S.custom.push({ id: 'cu_' + uid(), name: n, url: u }); await DB.put('kv', 'customBases', S.custom); showTop();
  };
  body.querySelectorAll('[data-cd]').forEach(b => b.onclick = async () => { S.custom.splice(+b.dataset.cd, 1); await DB.put('kv', 'customBases', S.custom); if (!allBases()[S.set.base]) setBase('otm'); showTop(); });
  $('#olGo').onclick = async () => {
    if (!baseLayer) return toast('Chưa chọn bản đồ nền');
    const zmax = +$('#olZ').value;
    const list = [...tilesForBounds(map.getBounds(), Math.max(10, Math.floor(map.getZoom())), zmax).values()];
    if (list.length > 30000) return toast(`Vùng quá lớn (${list.length} ô). Hãy phóng to hoặc giảm zoom tối đa.`, 4000);
    if (!confirm(`Tải ${list.length} ô bản đồ (~${(list.length * 0.025).toFixed(0)} MB)? Có thể đóng bảng này, việc tải vẫn chạy.`)) return;
    downloadTiles(list, S.set.base, 'khung nhìn');
  };
  $('#olClr').onclick = async () => { if (confirm('Xóa toàn bộ ô bản đồ đã tải?')) { await DB.clear('tiles'); S.tileCount = 0; toast('Đã xóa'); } };
  $('#mbAdd').onclick = async () => { const f = await pickFile('.mbtiles'); if (f) { toast('Đang mở…'); await addMBTiles(await f.arrayBuffer(), f.name, true, 1, true); showTop(); } };
  const rl = $('#refL');
  rl.innerHTML = [...S.refs.values()].map(o => { const m = o.meta; return `<li style="flex-wrap:wrap"><input type="checkbox" data-rv="${m.id}" ${m.visible ? 'checked' : ''}>
    <div class="grow"><div class="t">${esc(m.name)}</div><div class="s">${m.count} đối tượng</div></div>
    <input type="color" value="${m.color}" data-rc="${m.id}" style="width:40px;height:34px;padding:2px">
    <button class="btn" data-rz="${m.id}">🔍</button><button class="btn danger" data-rd="${m.id}">✕</button>
    <div style="flex-basis:100%;display:flex;gap:8px;align-items:center;margin-top:6px">
      <span class="muted">Nhãn</span><select data-rlab="${m.id}" style="flex:1"><option value="">— không —</option>${m.fields.some(f => /^lo$/i.test(f)) ? `<option value="@lo_ldlr" ${m.label === '@lo_ldlr' ? 'selected' : ''}>Lô + hiện trạng</option><option value="@tk_k_lo" ${m.label === '@tk_k_lo' ? 'selected' : ''}>TK.Khoảnh.Lô</option>` : ''}${m.fields.map(f => `<option ${f === m.label ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>
      <input type="range" min="0.2" max="1" step="0.1" value="${m.opacity}" data-ro="${m.id}" style="flex:1">
      <button class="btn" data-rcp="${m.id}" title="Chuyển cả lớp vào dữ liệu thu thập">⇩</button></div>
    <div style="flex-basis:100%;margin-top:6px"><button class="btn block" data-rdl="${m.id}">⬇ Tải ảnh nền offline cho vùng của lớp này</button></div>${refLegend(o)}
    <div style="flex-basis:100%;display:flex;gap:8px;margin-top:6px"><input data-rq="${m.id}" placeholder="🔎 Tìm lô: VD 572 11 13 (TK khoảnh lô)" style="flex:1"><button class="btn" data-rqb="${m.id}" style="flex:none">Tìm</button></div></li>`; }).join('') || '<li class="muted">Chưa có lớp tham chiếu</li>';
  const R = id => S.refs.get(id);
  rl.querySelectorAll('[data-rcls]').forEach(c => c.onchange = () => { const [id, k] = c.dataset.rcls.split('|'); const o = R(id); const h = new Set(o.meta.hiddenClasses || []); c.checked ? h.delete(k) : h.add(k); o.meta.hiddenClasses = [...h]; renderRef(o); saveRefMeta(); });
  rl.querySelectorAll('[data-rst]').forEach(c => c.onchange = () => { const o = R(c.dataset.rst); o.meta.useStyle = c.checked; renderRef(o); saveRefMeta(); });
  const findLo = id => {
    const o = R(id), q = rl.querySelector(`[data-rq="${id}"]`).value.trim().toLowerCase().split(/[\s.,\-/]+/).filter(Boolean);
    if (!q.length) return;
    const hit = (o.gj.features || []).find(f => { const p = f.properties || {}; const v = [pick(p, 'tk'), pick(p, 'khoanh'), pick(p, 'lo')].map(x => String(x == null ? '' : x).toLowerCase()); return q.length >= 3 ? v[0] === q[0] && v[1] === q[1] && v[2] === q[2] : q.length === 2 ? v[1] === q[0] && v[2] === q[1] : v[2] === q[0]; });
    if (!hit) return toast('Không tìm thấy lô ' + q.join('.'));
    if (!o.meta.visible) { o.meta.visible = true; o.layer.addTo(map); saveRefMeta(); }
    const b = L.geoJSON(hit).getBounds(); closeSheet(); S.follow = false; map.fitBounds(b, { maxZoom: 18, padding: [40, 40] });
    setTimeout(() => refPopup(o, hit, b.getCenter()), 400);
  };
  rl.querySelectorAll('[data-rdl]').forEach(c => c.onclick = async () => {
    const o = R(c.dataset.rdl); if (!baseLayer) return toast('Chưa chọn bản đồ nền');
    const out = new Map(), zmax = Math.min(17, allBases()[S.set.base].mz || 17);
    const all = o.big ? o.big.bounds : L.geoJSON(o.gj).getBounds(); if (!all.isValid()) return;
    tilesForBounds(all.pad(0.1), 10, 13, out); // toàn vùng ở mức tổng quan
    (o.gj.features || []).forEach(f => { try { const b = L.geoJSON(f).getBounds(); const pad = 0.004; tilesForBounds(L.latLngBounds([b.getSouth() - pad, b.getWest() - pad], [b.getNorth() + pad, b.getEast() + pad]), 14, zmax, out); } catch (e) { } });
    const list = [...out.values()];
    if (list.length > 40000) return toast('Vùng quá lớn (' + list.length + ' ô). Hãy tách lớp nhỏ hơn.', 4000);
    if (!confirm(`Tải ảnh nền "${allBases()[S.set.base].n}" cho vùng lớp "${o.meta.name}":\n${list.length} ô (~${(list.length * 0.025).toFixed(0)} MB), mức zoom 10–${zmax}.\nNên tải khi có wifi. Có thể đóng bảng, việc tải vẫn chạy.`)) return;
    closeSheet(); downloadTiles(list, S.set.base, 'cho lớp ' + o.meta.name);
  });
  rl.querySelectorAll('[data-rqb]').forEach(c => c.onclick = () => findLo(c.dataset.rqb));
  rl.querySelectorAll('[data-rq]').forEach(c => c.onkeydown = e => { if (e.key === 'Enter') findLo(c.dataset.rq); });
  rl.querySelectorAll('[data-rv]').forEach(c => c.onchange = () => { const o = R(c.dataset.rv); o.meta.visible = c.checked; c.checked ? o.layer.addTo(map) : o.layer.remove(); saveRefMeta(); });
  rl.querySelectorAll('[data-rc]').forEach(c => c.onchange = () => { const o = R(c.dataset.rc); o.meta.color = c.value; renderRef(o); saveRefMeta(); });
  rl.querySelectorAll('[data-ro]').forEach(c => c.onchange = () => { const o = R(c.dataset.ro); o.meta.opacity = +c.value; renderRef(o); saveRefMeta(); });
  rl.querySelectorAll('[data-rlab]').forEach(c => c.onchange = () => { const o = R(c.dataset.rlab); o.meta.label = c.value; renderRef(o); saveRefMeta(); });
  rl.querySelectorAll('[data-rz]').forEach(c => c.onclick = () => { const o = R(c.dataset.rz); if (!o.meta.visible) { o.meta.visible = true; o.layer.addTo(map); saveRefMeta(); } const b = o.layer.getBounds(); if (b.isValid()) { closeSheet(); S.follow = false; map.fitBounds(b, { maxZoom: 17 }); } });
  rl.querySelectorAll('[data-rd]').forEach(c => c.onclick = async () => { const o = R(c.dataset.rd); if (!confirm(`Xóa lớp "${o.meta.name}"? (Dữ liệu thu thập không bị ảnh hưởng)`)) return; o.layer.remove(); S.refs.delete(o.meta.id); await DB.del('files', o.meta.id); await saveRefMeta(); showTop(); });
  rl.querySelectorAll('[data-rcp]').forEach(c => c.onclick = async () => { const o = R(c.dataset.rcp); if (!confirm(`Sao chép toàn bộ ${o.meta.count} đối tượng của lớp "${o.meta.name}" vào dữ liệu thu thập (để sửa, gắn ảnh, xuất báo cáo)?`)) return; const n = await refToData(o); toast('Đã sao chép ' + n + ' đối tượng'); });
  $('#refAdd').onclick = () => importFile();
  const ml = $('#mbL');
  ml.innerHTML = [...S.mbt.values()].map(o => `<li><input type="checkbox" data-v="${esc(o.key)}" ${o.visible ? 'checked' : ''}><div class="grow"><div class="t">${esc(o.name)}</div><div class="s">${o.layer.isVector ? 'Vector' : 'Raster ' + o.mb.format} · z${o.mb.minz}-${o.mb.maxz}</div>
    <input type="range" min="0.1" max="1" step="0.1" value="${o.opacity}" data-o="${esc(o.key)}"></div><button class="btn" data-z="${esc(o.key)}">🔍</button><button class="btn danger" data-d="${esc(o.key)}">✕</button></li>`).join('') || '<li class="muted">Chưa có lớp MBTiles</li>';
  ml.querySelectorAll('[data-v]').forEach(c => c.onchange = () => { const o = S.mbt.get(c.dataset.v); o.visible = c.checked; c.checked ? o.layer.addTo(map) : o.layer.remove(); persistMB(o); });
  ml.querySelectorAll('[data-o]').forEach(c => c.oninput = () => { const o = S.mbt.get(c.dataset.o); o.opacity = +c.value; o.layer.setOpacity(o.opacity); persistMB(o); });
  ml.querySelectorAll('[data-z]').forEach(c => c.onclick = () => { const o = S.mbt.get(c.dataset.z); if (o.mb.bounds) { closeSheet(); S.follow = false; map.fitBounds(o.mb.bounds); } });
  ml.querySelectorAll('[data-d]').forEach(c => c.onclick = async () => { if (!confirm('Gỡ lớp MBTiles?')) return; const o = S.mbt.get(c.dataset.d); o.layer.remove(); o.mb.close(); S.mbt.delete(o.key); await DB.del('files', o.key); showTop(); });
  const sl = $('#satL');
  sl.innerHTML = [...S.sat.values()].map(o => `<li><div class="grow"><div class="t">${esc(o.name)}</div><input type="range" min="0.1" max="1" step="0.1" value="${o.layer.options.opacity}" data-so="${o.id}"></div><button class="btn danger" data-sd="${o.id}">✕</button></li>`).join('') || '<li class="muted">Không có</li>';
  sl.querySelectorAll('[data-so]').forEach(c => c.oninput = () => S.sat.get(c.dataset.so).layer.setOpacity(+c.value));
  sl.querySelectorAll('[data-sd]').forEach(c => c.onclick = () => { const o = S.sat.get(c.dataset.sd); o.layer.remove(); o.fp.remove(); S.sat.delete(o.id); showTop(); });
});
async function addMBTiles(buf, name, visible, opacity, store) {
  const key = 'mbt:' + name;
  if (S.mbt.has(key)) { const o = S.mbt.get(key); o.layer.remove(); o.mb.close(); }
  const mb = await MBT.open(buf, name);
  const layer = MBT.makeLayer(mb, { opacity: opacity || 1, zIndex: 50 });
  const o = { key, name, mb, layer, visible, opacity: opacity || 1 };
  S.mbt.set(key, o);
  if (visible) layer.addTo(map);
  if (store) {
    try { await DB.put('files', key, { buf, name, visible, opacity: o.opacity }); }
    catch (e) { toast('Không đủ bộ nhớ lưu MBTiles, chỉ dùng trong phiên này', 4000); }
    if (mb.bounds) { S.follow = false; map.fitBounds(mb.bounds); }
    toast(`Đã mở ${name} (${layer.isVector ? 'vector: ' + (mb.vlayers.join(', ') || '') : 'raster'}). ${layer.isVector ? 'Chạm vào đối tượng để xem thuộc tính.' : ''}`, 4000);
  }
  return o;
}
async function persistMB(o) { const r = await DB.get('files', o.key); if (r) { r.visible = o.visible; r.opacity = o.opacity; await DB.put('files', o.key, r); } }

/* ======= Ảnh vệ tinh Landsat 8 / Sentinel 2 ======= */
const PC = 'https://planetarycomputer.microsoft.com/api';
const satSheet = sheetFn('Ảnh vệ tinh', body => {
  const today = new Date(), from = new Date(Date.now() - 60 * 864e5);
  body.innerHTML = `<label class="f">Nguồn ảnh</label><select id="saC"><option value="sentinel-2-l2a">Sentinel-2 (10 m, chu kỳ ~5 ngày)</option><option value="landsat-c2-l2">Landsat 8/9 (30 m, chu kỳ 16 ngày)</option></select>
    <div class="row"><div><label class="f">Từ ngày</label><input type="date" id="saF" value="${from.toISOString().slice(0, 10)}"></div><div><label class="f">Đến ngày</label><input type="date" id="saT" value="${today.toISOString().slice(0, 10)}"></div></div>
    <label class="f">Mây tối đa: <b id="saCl">30</b>%</label><input type="range" id="saCc" min="0" max="100" value="30">
    <label class="f">Tổ hợp màu</label><select id="saR"><option value="true">Màu tự nhiên</option><option value="false">Hồng ngoại (phân biệt thực vật, vết cháy)</option></select>
    <div class="gap"></div><button class="btn primary block" id="saGo">🔎 Tìm ảnh trong khung bản đồ</button>
    <div class="note">Nguồn: kho dữ liệu mở Microsoft Planetary Computer (cần Internet). Dùng để phát hiện mất rừng, nương rẫy, điểm cháy mới.</div>
    <ul class="list" id="saL"></ul>`;
  $('#saCc').oninput = () => $('#saCl').textContent = $('#saCc').value;
  $('#saGo').onclick = async () => {
    const col = $('#saC').value, b = map.getBounds();
    $('#saL').innerHTML = '<li class="muted">Đang tìm…</li>';
    const q = { collections: [col], bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], datetime: $('#saF').value + 'T00:00:00Z/' + $('#saT').value + 'T23:59:59Z', limit: 40, sortby: [{ field: 'datetime', direction: 'desc' }], query: { 'eo:cloud_cover': { lt: +$('#saCc').value } } };
    if (col.startsWith('landsat')) q.query.platform = { in: ['landsat-8', 'landsat-9'] };
    try {
      const r = await fetch(PC + '/stac/v1/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const js = await r.json();
      const items = js.features || [];
      $('#saL').innerHTML = items.map((it, i) => `<li data-i="${i}">${it.assets.rendered_preview ? `<img src="${esc(it.assets.rendered_preview.href)}" style="width:56px;height:56px;object-fit:cover;border-radius:6px" loading="lazy">` : ''}<div class="grow"><div class="t">${new Date(it.properties.datetime).toLocaleDateString('vi-VN')} · ${esc(it.properties.platform || '')}</div><div class="s">Mây ${(+it.properties['eo:cloud_cover']).toFixed(1)}% · ${esc(it.id)}</div></div><span>➕</span></li>`).join('') || '<li class="muted">Không có ảnh phù hợp. Thử nới khoảng thời gian/độ mây.</li>';
      $('#saL').querySelectorAll('[data-i]').forEach(li => li.onclick = () => addSat(items[+li.dataset.i], col, $('#saR').value === 'true'));
    } catch (e) { $('#saL').innerHTML = `<li class="muted">Lỗi kết nối kho ảnh: ${esc(e.message)}. Kiểm tra Internet.</li>`; }
  };
});
async function addSat(it, col, natural) {
  try {
    let url;
    if (natural && it.assets.tilejson) url = it.assets.tilejson.href;
    else {
      const p = new URLSearchParams({ collection: col, item: it.id, format: 'png' });
      if (col.startsWith('sentinel')) {
        if (natural) { p.append('assets', 'visual'); p.append('asset_bidx', 'visual|1,2,3'); p.append('nodata', '0'); }
        else { ['B08', 'B04', 'B03'].forEach(a => p.append('assets', a)); p.append('rescale', '0,4000'); p.append('nodata', '0'); }
      } else {
        (natural ? ['red', 'green', 'blue'] : ['nir08', 'red', 'green']).forEach(a => p.append('assets', a));
        p.append('color_formula', 'gamma RGB 2.7, saturation 1.5, sigmoidal RGB 15 0.55'); p.append('nodata', '0');
      }
      url = PC + '/data/v1/item/tilejson.json?' + p.toString();
    }
    const tj = await (await fetch(url)).json();
    const id = it.id + (natural ? '' : '_nir');
    if (S.sat.has(id)) return toast('Ảnh đã hiển thị');
    const layer = L.tileLayer(tj.tiles[0], { maxZoom: 22, maxNativeZoom: Math.max(tj.maxzoom || 14, 14), minZoom: 8, opacity: 1, zIndex: 40, bounds: tj.bounds ? [[tj.bounds[1], tj.bounds[0]], [tj.bounds[3], tj.bounds[2]]] : undefined }).addTo(map);
    const fp = L.geoJSON(it.geometry, { style: { color: '#ffeb3b', weight: 1, fill: false }, interactive: false }).addTo(map);
    S.sat.set(id, { id, name: (col.startsWith('sentinel') ? 'Sentinel-2 ' : 'Landsat ') + new Date(it.properties.datetime).toLocaleDateString('vi-VN') + (natural ? '' : ' (hồng ngoại)'), layer, fp });
    toast('Đã thêm ảnh vệ tinh. Chỉnh độ trong suốt ở mục Bản đồ nền.'); closeSheet();
  } catch (e) { toast('Không tải được ảnh: ' + e.message); }
}

/* ======= La bàn ======= */
const compassSheet = sheetFn('La bàn số', body => {
  body.innerHTML = `<div class="compass"><div class="needle"></div><div class="rose">
      <span style="transform:translate(-50%,-125px);color:var(--red)">B</span><span style="transform:translate(105px,-50%)">Đ</span>
      <span style="transform:translate(-50%,100px)">N</span><span style="transform:translate(-120px,-50%)">T</span></div></div>
    <div class="compass-val" id="compassVal">--</div>
    <p class="muted" style="text-align:center">Đặt điện thoại nằm ngang. Lắc máy theo hình số 8 để hiệu chuẩn nếu sai lệch.<br>Hướng là phương vị từ (Bắc từ).</p>
    <button class="btn block" id="cpStart">Bật la bàn</button><div class="gap"></div>
    <button class="btn block" id="cpMark">📍 Đánh dấu điểm theo phương vị & khoảng cách</button>`;
  $('#cpStart').onclick = async () => { if (await startCompass()) toast('La bàn đã bật'); };
  startCompass();
  $('#cpMark').onclick = () => {
    const d = parseFloat(prompt('Khoảng cách từ vị trí hiện tại (m):', '50')); if (!(d > 0) || !S.pos) return toast('Cần GPS và khoảng cách hợp lệ');
    const b = parseFloat(prompt('Phương vị (độ):', S.heading != null ? Math.round(S.heading) : '0')); if (isNaN(b)) return;
    const ll = dest(S.pos.ll, b, d);
    const f = newFeature('point', { type: 'Point', coordinates: [+ll.lng.toFixed(7), +ll.lat.toFixed(7)] }, { note: `Giao hội từ GPS: ${d} m, phương vị ${b}°` });
    saveFeature(f).then(() => openFeature(f.id, true));
  };
});

/* ======= Cài đặt ======= */
const settingsSheet = sheetFn('Cài đặt', body => {
  body.innerHTML = `<label class="f">Hệ tọa độ hiển thị & tính diện tích</label>${crsSelect('seC', S.set.crs)}
    <label class="f">Người thu thập (ghi vào dữ liệu và ảnh)</label><input id="seU" value="${esc(S.set.surveyor)}" placeholder="Họ tên, tổ/chốt BVR">
    <div class="sec">Tracklog</div>
    <div class="row"><div><label class="f">Ghi điểm khi di chuyển ≥ (m)</label><input id="seD" type="number" value="${S.set.trackMinDist}"></div><div><label class="f">Bỏ điểm sai số > (m)</label><input id="seA" type="number" value="${S.set.trackMaxAcc}"></div></div>
    <label class="f">Khoảng cách tự động thêm đỉnh khi vẽ (m)</label><input id="seV" type="number" value="${S.set.autoVertexDist}">
    <label class="f">Số lần đo lấy trung bình khi tạo điểm</label><input id="seN" type="number" value="${S.set.avgCount}">
    <div class="sec">Hiển thị & ảnh</div>
    <label class="f"><input type="checkbox" id="seL" ${S.set.labels ? 'checked' : ''}>Hiện nhãn tên đối tượng</label>
    <label class="f"><input type="checkbox" id="seAC" ${S.set.autoCache !== false ? 'checked' : ''}>Tự lưu ảnh nền đã xem để dùng khi mất mạng (đang lưu ${S.tileCount} ô)</label>
    <label class="f"><input type="checkbox" id="seS" ${S.set.stampPhoto ? 'checked' : ''}>Đóng dấu thời gian, tọa độ VN2000 lên ảnh</label>
    <label class="f"><input type="checkbox" id="seG" ${S.set.saveGallery ? 'checked' : ''}>Tự động lưu ảnh vào Bộ sưu tập (album "LN DaTeh GPS")${NATIVE ? '' : ' — chỉ bản APK'}</label>
    <label class="f">Kích thước ảnh tối đa (px)</label><select id="seP">${[1024, 1600, 2048, 3000].map(v => `<option ${v === S.set.photoMax ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <div class="gap"></div><button class="btn primary block" id="seOk">Lưu cài đặt</button>`;
  $('#seOk').onclick = async () => {
    Object.assign(S.set, { crs: $('#seC').value, surveyor: $('#seU').value.trim(), trackMinDist: +$('#seD').value || 5, trackMaxAcc: +$('#seA').value || 30, autoVertexDist: +$('#seV').value || 10, avgCount: Math.max(2, +$('#seN').value || 10), labels: $('#seL').checked, autoCache: $('#seAC').checked, stampPhoto: $('#seS').checked, saveGallery: $('#seG').checked, photoMax: +$('#seP').value });
    await saveSet(); updateCrsLabel(); updateStatus(); S.feats.forEach(render); toast('Đã lưu cài đặt'); closeSheet();
  };
});

/* ======= Hướng dẫn ======= */
function openGuide() { if (NATIVE) window.location.href = GUIDE_URL; else window.open(GUIDE_URL, '_blank'); }
const aboutSheet = sheetFn('Giới thiệu & bản quyền', body => {
  body.innerHTML = `<div style="text-align:center"><img src="icons/logo-256.png" alt="" style="width:120px;height:120px">
    <h2 style="margin:8px 0 2px;color:var(--green2)">LN DaTeh GPS</h2>
    <div class="muted">Ứng dụng thu thập dữ liệu không gian thực địa phục vụ quản lý, bảo vệ rừng</div></div>
    <table class="kv" style="margin-top:14px">
      <tr><td>Phiên bản</td><td><b>${esc(APP_VERSION)}</b> ${NATIVE ? '(APK Android)' : '(web)'}</td></tr>
      <tr><td>Tác giả, chủ sở hữu</td><td><b>Trần Trọng Hùng</b><br>Giám đốc Công ty TNHH MTV Lâm nghiệp Đạ Tẻh</td></tr>
      <tr><td>Đơn vị sử dụng</td><td>Công ty TNHH MTV Lâm nghiệp Đạ Tẻh<br>tỉnh Lâm Đồng</td></tr>
      <tr><td>Năm phát hành</td><td>2026</td></tr>
      <tr><td>Phạm vi sử dụng</td><td>Công ty TNHH MTV Lâm nghiệp Đạ Tẻh được sử dụng miễn phí; không phân phối thương mại</td></tr>
      <tr><td>Thư viện mã nguồn mở</td><td>Leaflet, Leaflet-Rotate, Proj4js, sql.js, SheetJS, toGeoJSON, jsQR, qrcode-generator, Capacitor</td></tr>
      <tr><td>Dữ liệu bản đồ nền</td><td>© OpenStreetMap, © OpenTopoMap, © Esri, © Mapbox; ảnh vệ tinh Sentinel-2, Landsat qua Microsoft Planetary Computer</td></tr>
    </table>
    <p class="muted" style="text-align:center;margin-top:16px">© 2026 Trần Trọng Hùng. Bảo lưu mọi quyền.</p>
    <button class="btn block" id="abUpd">🔄 Kiểm tra cập nhật</button>`;
  $('#abUpd').onclick = () => { closeSheet(); checkUpdate(true); };
});
const GUIDE_URL = 'https://hung300880.github.io/ln-dateh-gps/huong-dan/SoTay_HuongDan_LN_DaTeh_GPS.pdf';
const helpSheet = sheetFn('Hướng dẫn nhanh', body => {
  body.innerHTML = `<button class="btn primary block" id="hpPdf">📘 Mở Sổ tay hướng dẫn đầy đủ (PDF, có hình ảnh)</button>
  <div class="sec">Cài đặt lên điện thoại</div>
  <p><b>Android:</b> cài file APK tải tại github.com/hung300880/ln-dateh-gps/releases/latest. <b>iPhone:</b> mở hung300880.github.io/ln-dateh-gps bằng Safari → nút Chia sẻ → <b>Thêm vào MH chính</b>. Chi tiết từng bước có hình trong Sổ tay ở trên.</p>
  <div class="sec">Thu thập</div>
  <p>📍 <b>Điểm</b>: tại GPS, lấy trung bình, tâm bản đồ, chạm, nhập tọa độ.<br>〰️ <b>Đường</b> / ⬠ <b>Vùng</b>: chạm bản đồ, nút "Đỉnh tại GPS", hoặc "🚶 Tự động" để đi bộ quanh lô — máy tự thêm đỉnh.<br>🛰️ <b>Tracklog</b>: bấm để bắt đầu/dừng; có thể vẽ điểm/đường/vùng cùng lúc.<br>📐 <b>Đo</b>: đo nhanh chiều dài, chu vi, diện tích (m², ha).</p>
  ${NATIVE ? '<div class="note">Bản APK: tracklog ghi nền cả khi tắt màn hình (có thông báo trên thanh trạng thái). Hãy cấp quyền vị trí "Luôn cho phép" và tắt tối ưu pin cho ứng dụng.</div>' : '<div class="note warn">Bản web: ứng dụng giữ màn hình sáng khi ghi tracklog. Nếu tắt màn hình, một số máy tạm dừng GPS của trình duyệt (dữ liệu không mất). Dùng bản APK để ghi nền hoàn toàn.</div>'}
  <div class="sec">Mẹo</div>
  <p>• Nhấn giữ bản đồ: xem tọa độ VN2000 tại điểm, tạo điểm, dẫn đường.<br>• Chạm dòng hệ tọa độ trên thanh trạng thái để đổi hệ VN2000 theo tỉnh.<br>• Chạm đối tượng trên lớp MBTiles vector để xem thuộc tính.<br>• Mẫu biểu chia sẻ qua QR: Menu → Mẫu biểu → QR.</p>`;
  $('#hpPdf').onclick = openGuide;
});


let _logo;
function logoImg() { if (!_logo) _logo = new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = 'icons/logo-256.png'; }); return _logo; }

/* ================= Lớp bản đồ tham chiếu ================= */
const REF_COLORS = ['#ffeb3b', '#00e5ff', '#ff4081', '#76ff03', '#ff9100', '#e040fb', '#ffffff'];
S.refs = new Map(); // id -> {meta, gj, layer}
const refRenderer = L.canvas({ padding: 0.3 });
async function saveRefMeta() { scheduleRefLabels(); await DB.put('kv', 'refLayers', [...S.refs.values()].map(o => o.meta)); }
function guessLabel(fields) {
  return fields.find(f => /^(so_?lo|lo|lô|ma_?lo|malo|ten_?lo)$/i.test(f)) || fields.find(f => /^(name|ten|tên|label)$/i.test(f)) || fields.find(f => /lo|khoanh|tk/i.test(f)) || '';
}
function refFields(gj) { const k = new Set(); (gj.features || []).slice(0, 500).forEach(f => Object.keys(f.properties || {}).forEach(x => { if (x[0] !== '_' && typeof f.properties[x] !== 'object') k.add(x); })); return [...k]; }
const REF_ALIAS = { tinh: 'Tỉnh', huyen: 'Huyện', xa: 'Xã', tk: 'Tiểu khu', khoanh: 'Khoảnh', lo: 'Lô', ldlr: 'Hiện trạng (mã)', ldlr1: 'Hiện trạng phụ', loaicay: 'Loài cây', namtrong: 'Năm trồng', malr3: 'Mục đích (mã)', chuquanly: 'Chủ quản lý', dtich: 'Diện tích (ha)', dtich1: 'Diện tích 1 (ha)', dt_tinh_ha: 'Diện tích tính lại (ha)', ghichu1: 'Ghi chú 1', ghichu2: 'Ghi chú 2', hm1: 'HM1', hm2: 'HM2' };
const pick = (p, ...ks) => { for (const k of ks) for (const x of Object.keys(p)) if (x.toLowerCase() === k) return p[x]; return undefined; };
function refLabel(m, p) {
  if (!m.label || !p) return null;
  if (m.label === '@lo_ldlr') { const lo = pick(p, 'lo', 'lô', 'so_lo'), ht = pick(p, 'ldlr', 'trang_thai', 'hientrang'); return lo == null ? null : esc(lo) + (ht ? '<br><small>' + esc(ht) + '</small>' : ''); }
  if (m.label === '@tk_k_lo') { const t = [pick(p, 'tk'), pick(p, 'khoanh'), pick(p, 'lo')].filter(v => v != null && v !== ''); return t.length ? esc(t.join('.')) : null; }
  const v = p[m.label]; return v == null || v === '' ? null : esc(v);
}
function refLegend(o) {
  if (!refStyled(o.gj)) return '';
  const m = o.meta, hidden = new Set(m.hiddenClasses || []), g = {};
  (o.gj.features || []).forEach(f => { const p = f.properties || {}, k = refClassKey(p); const e = g[k] || (g[k] = { fill: p._fill, n: 0, ha: 0 }); e.n++; e.ha += +(pick(p, 'dtich', 'dt_tinh_ha') || 0); });
  const rows = Object.keys(g).sort().map(k => `<label style="display:flex;align-items:center;gap:8px;padding:3px 0;font-size:13px"><input type="checkbox" data-rcls="${m.id}|${esc(k)}" ${hidden.has(k) ? '' : 'checked'}><span style="width:22px;height:14px;border:1px solid #333;border-radius:3px;background:${esc(g[k].fill || '#ccc')}"></span><b style="min-width:44px">${esc(k)}</b><span class="muted">${g[k].n} lô · ${g[k].ha.toFixed(2)} ha</span></label>`).join('');
  return `<div style="flex-basis:100%;margin-top:6px;border-top:1px dashed var(--line);padding-top:6px"><label style="font-size:13px;display:flex;align-items:center;gap:6px"><input type="checkbox" data-rst="${m.id}" ${m.useStyle !== false ? 'checked' : ''}>Dùng màu hiện trạng gốc của file</label><div class="muted" style="margin:4px 0 2px">Chú giải hiện trạng (bỏ tích để ẩn):</div>${rows}</div>`;
}
function refStyled(gj) { return (gj.features || []).some(f => f.properties && f.properties._fill); }
function refClassKey(p) { return String(pick(p, 'ldlr', 'trang_thai', 'hientrang') || p._fill || '?'); }
// Lớp tham chiếu lớn (hàng nghìn lô): vẽ theo ô bằng geojson-vt, chỉ những ô đang xem → nhẹ, không treo máy
const REF_BIG = 1500;
function walkXY(c, fn) { if (typeof c[0] === 'number') fn(c[0], c[1]); else c.forEach(x => walkXY(x, fn)); }
function refBigPrep(o) {
  const feats = o.gj.features || [], n = feats.length, bb = new Float64Array(n * 4);
  feats.forEach((f, i) => { let w = 180, s = 90, e = -180, nn = -90; if (f.geometry) walkXY(f.geometry.coordinates, (x, y) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > nn) nn = y; }); bb[i * 4] = w; bb[i * 4 + 1] = s; bb[i * 4 + 2] = e; bb[i * 4 + 3] = nn; });
  let W = 180, Sx = 90, E = -180, N = -90; for (let i = 0; i < n; i++) if (bb[i * 4] <= bb[i * 4 + 2]) { W = Math.min(W, bb[i * 4]); Sx = Math.min(Sx, bb[i * 4 + 1]); E = Math.max(E, bb[i * 4 + 2]); N = Math.max(N, bb[i * 4 + 3]); }
  return { bb, bounds: L.latLngBounds([Sx, W], [N, E]), lab: new Array(n), idxKey: null, idx: null, keep: null };
}
function ringsOf(g) { return g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
function inRing(x, y, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function inPoly(x, y, g) { return ringsOf(g).some(pl => inRing(x, y, pl[0]) && !pl.slice(1).some(h => inRing(x, y, h))); }
// Điểm đặt nhãn: giữa đoạn cắt ngang dài nhất tại vĩ độ giữa của vòng ngoài lớn nhất
function refLabelPos(g) {
  if (g.type === 'Point') return [g.coordinates[0], g.coordinates[1]];
  let best = null, bl = -1;
  ringsOf(g).forEach(pl => { const r = pl[0]; let s = 90, n = -90; r.forEach(c => { if (c[1] < s) s = c[1]; if (c[1] > n) n = c[1]; }); const y = (s + n) / 2, xs = [];
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1])); }
    xs.sort((a, b) => a - b); for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > bl) { bl = xs[k + 1] - xs[k]; best = [(xs[k] + xs[k + 1]) / 2, y]; } });
  if (best) return best;
  let x = 0, y = 0, c = 0; walkXY(g.coordinates, (a, b) => { x += a; y += b; c++; }); return c ? [x / c, y / c] : null;
}
function refStyleOf(o, p) {
  const m = o.meta, useStyle = m.useStyle !== false && refStyled(o.gj);
  if (useStyle && p && p._fill) return { color: p._stroke || '#000', weight: p._weight === 0 ? 0 : Math.max(1, p._weight || 1), opacity: Math.min(1, m.opacity + 0.1), fillColor: p._fill, fillOpacity: m.opacity * 0.6 };
  return { color: m.color, weight: 2, opacity: m.opacity, fillColor: m.color, fillOpacity: m.opacity * 0.12 };
}
function renderRefBig(o) {
  const m = o.meta; o.big = o.big || refBigPrep(o);
  const B = o.big, hidden = new Set(m.hiddenClasses || []), key = [...hidden].sort().join('|');
  if (B.idxKey !== key || !B.idx) {
    const feats = o.gj.features || [], keep = [];
    feats.forEach((f, i) => { if (f.geometry && (!hidden.size || !hidden.has(refClassKey(f.properties || {})))) keep.push(i); });
    B.keep = keep; B.idxKey = key;
    B.idx = VT.geojsonvt({ type: 'FeatureCollection', features: keep.map(i => feats[i]) }, { maxZoom: 18, indexMaxZoom: 4, indexMaxPoints: 100000, tolerance: 2, extent: 4096, buffer: 64, generateId: true });
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const Grid = L.GridLayer.extend({
    createTile(c) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 256 * dpr;
      const t = B.idx.getTile(c.z, c.x, c.y); if (!t) return cv;
      const ctx = cv.getContext('2d'), k = 256 * dpr / 4096; ctx.lineJoin = 'round';
      for (const f of t.features) {
        const st = refStyleOf(o, f.tags);
        if (f.type === 1) { ctx.fillStyle = m.color; ctx.strokeStyle = '#000'; f.geometry.forEach(p => { ctx.beginPath(); ctx.arc(p[0] * k, p[1] * k, 5 * dpr, 0, 7); ctx.globalAlpha = m.opacity; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke(); }); continue; }
        ctx.beginPath();
        f.geometry.forEach(r => { r.forEach((p, j) => j ? ctx.lineTo(p[0] * k, p[1] * k) : ctx.moveTo(p[0] * k, p[1] * k)); if (f.type === 3) ctx.closePath(); });
        if (f.type === 3 && st.fillOpacity) { ctx.globalAlpha = st.fillOpacity; ctx.fillStyle = st.fillColor; ctx.fill('evenodd'); }
        if (st.weight) { ctx.globalAlpha = st.opacity; ctx.strokeStyle = st.color; ctx.lineWidth = st.weight * dpr; ctx.stroke(); }
        ctx.globalAlpha = 1;
      }
      return cv;
    }
  });
  o.layer = new Grid({ maxNativeZoom: 18, maxZoom: 22, zIndex: 30, bounds: B.bounds.pad(0.02), updateWhenZooming: false, keepBuffer: 1 });
  o.layer.getBounds = () => B.bounds;
  if (m.visible) o.layer.addTo(map);
  scheduleRefLabels();
}
// Chạm vào lô của lớp lớn → tìm lô chứa điểm chạm
function refBigHit(ll) {
  const x = ll.lng, y = ll.lat;
  for (const o of [...S.refs.values()].reverse()) {
    if (!o.big || !o.layer || !map.hasLayer(o.layer)) continue;
    const bb = o.big.bb, feats = o.gj.features;
    for (const i of o.big.keep) {
      if (x < bb[i * 4] || x > bb[i * 4 + 2] || y < bb[i * 4 + 1] || y > bb[i * 4 + 3]) continue;
      const g = feats[i].geometry;
      if (/Polygon/.test(g.type) && inPoly(x, y, g)) return { o, f: feats[i] };
    }
  }
  return null;
}
function renderRef(o) {
  if (o.layer) o.layer.remove();
  if ((o.gj.features || []).length > REF_BIG) return renderRefBig(o);
  const m = o.meta;
  const st = { color: m.color, weight: 2, opacity: m.opacity, fillOpacity: m.opacity * 0.12, renderer: refRenderer };
  const useStyle = m.useStyle !== false && refStyled(o.gj);
  const hidden = new Set(m.hiddenClasses || []);
  o.layer = L.geoJSON(o.gj, {
    filter: f => !hidden.size || !hidden.has(refClassKey(f.properties || {})),
    style: f => useStyle && f.properties && f.properties._fill ? { color: f.properties._stroke || '#000', weight: f.properties._weight === 0 ? 0 : Math.max(1, f.properties._weight || 1), stroke: f.properties._weight !== 0, opacity: Math.min(1, m.opacity + 0.1), fillColor: f.properties._fill, fillOpacity: m.opacity * 0.6, renderer: refRenderer } : st,
    pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 5, color: '#000', weight: 1, fillColor: m.color, fillOpacity: m.opacity, renderer: refRenderer }),
    onEachFeature: (f, l) => {
      // Nhãn không gắn sẵn cho từng lô (hàng nghìn nhãn làm treo máy) – vẽ theo khung nhìn trong updateRefLabels()
      l.on('click', e => { L.DomEvent.stop(e); if (S.draw) return addVertex(e.latlng); refPopup(o, f, e.latlng); });
    }
  });
  if (m.visible) o.layer.addTo(map);
  scheduleRefLabels();
}
// Nhãn lớp tham chiếu: chỉ các lô trong khung nhìn, từ zoom 15, tối đa 400 nhãn
const REF_LABEL_MAX = 400;
let refLabelLayer = null, refLabelTimer = 0;
function scheduleRefLabels() { clearTimeout(refLabelTimer); refLabelTimer = setTimeout(updateRefLabels, 120); }
function updateRefLabels() {
  if (!refLabelLayer) refLabelLayer = L.layerGroup().addTo(map);
  refLabelLayer.clearLayers();
  if (map.getZoom() < 15) return;
  const vb = map.getBounds().pad(0.05); let n = 0;
  for (const o of S.refs.values()) {
    const m = o.meta;
    if (!m.label || !o.layer || !map.hasLayer(o.layer)) continue;
    if (o.big) {
      const bb = o.big.bb, feats = o.gj.features, W = vb.getWest(), E = vb.getEast(), Sx = vb.getSouth(), N = vb.getNorth();
      for (const i of o.big.keep) {
        if (n >= REF_LABEL_MAX) break;
        if (bb[i * 4 + 2] < W || bb[i * 4] > E || bb[i * 4 + 3] < Sx || bb[i * 4 + 1] > N) continue;
        const pos = o.big.lab[i] || (o.big.lab[i] = refLabelPos(feats[i].geometry)); if (!pos || !vb.contains([pos[1], pos[0]])) continue;
        const v = refLabel(m, feats[i].properties); if (!v) continue;
        L.tooltip({ permanent: true, direction: 'center', className: 'ref-label', interactive: false }).setLatLng([pos[1], pos[0]]).setContent(v).addTo(refLabelLayer); n++;
      }
      continue;
    }
    o.layer.eachLayer(l => {
      if (n >= REF_LABEL_MAX) return;
      let pos;
      if (l.getLatLng) { pos = l.getLatLng(); if (!vb.contains(pos)) return; }
      else { const b = l.getBounds(); if (!vb.intersects(b)) return; try { pos = l.getCenter(); } catch (e) { pos = b.getCenter(); } if (!vb.contains(pos)) pos = b.getCenter(); }
      const v = refLabel(m, l.feature && l.feature.properties); if (!v) return;
      L.tooltip({ permanent: true, direction: 'center', className: 'ref-label', interactive: false }).setLatLng(pos).setContent(v).addTo(refLabelLayer); n++;
    });
  }
}
function refPopup(o, f, ll) {
  const p = f.properties || {}, div = document.createElement('div');
  const keys = Object.keys(p).filter(k => k[0] !== '_' && typeof p[k] !== 'object');
  let extra = '';
  try { if (f.geometry.type === 'Polygon' && p.dt_tinh_ha == null) { const a = areaOf(f.geometry.coordinates[0].slice(0, -1).map(c => L.latLng(c[1], c[0]))); extra = `<tr><td>Diện tích đo trên bản đồ</td><td>${(a / 10000).toFixed(4)} ha</td></tr>`; } } catch (e) { }
  const tk = pick(p, 'tk'), kh = pick(p, 'khoanh'), lo = pick(p, 'lo');
  const head = tk || kh || lo ? `TK ${esc(tk || '?')} · Khoảnh ${esc(kh || '?')} · Lô ${esc(lo || '?')}` : esc(o.meta.name);
  const sw = p._fill ? `<span style="display:inline-block;width:14px;height:14px;border:1px solid #333;background:${esc(p._fill)};vertical-align:middle;margin-right:6px;border-radius:3px"></span>` : '';
  div.innerHTML = `<b>${sw}${head}</b><div class="muted">${esc(o.meta.name)}</div><table class="kv">${keys.map(k => `<tr><td>${esc(REF_ALIAS[k.toLowerCase()] || k)}</td><td>${esc(p[k])}</td></tr>`).join('')}${extra}</table>
    <div class="row" style="margin-top:6px"><button class="btn" data-a="c">⇩ Sao chép vào dữ liệu của tôi</button></div>`;
  const pop = L.popup({ maxWidth: 300, maxHeight: 320, autoPanPaddingTopLeft: L.point(10, 150), autoPanPaddingBottomRight: L.point(10, 80) }).setLatLng(ll).setContent(div).openOn(map);
  div.querySelector('[data-a=c]').onclick = async () => {
    map.closePopup(pop);
    const kind = f.geometry.type === 'Point' ? 'point' : f.geometry.type === 'LineString' ? 'line' : f.geometry.type === 'Polygon' ? 'polygon' : 'import';
    const nf = newFeature(kind, f.geometry, { name: String(p[o.meta.label] || p.name || p.ten || ''), note: 'Sao chép từ lớp ' + o.meta.name });
    keys.forEach(k => nf.values[k] = p[k]);
    await saveFeature(nf); openFeature(nf.id);
  };
}
async function addRefLayer(gj, name, quiet) {
  const id = 'ref_' + uid();
  const fields = refFields(gj);
  const styled = refStyled(gj), lf = fields.map(f => f.toLowerCase());
  const label = styled && lf.includes('lo') && lf.includes('ldlr') ? '@lo_ldlr' : guessLabel(fields);
  const meta = { id, name, visible: true, color: REF_COLORS[S.refs.size % REF_COLORS.length], opacity: styled ? 0.75 : 0.9, label, fields, count: (gj.features || []).length, useStyle: true, hiddenClasses: [] };
  await DB.put('files', id, gj);
  const o = { meta, gj }; S.refs.set(id, o); renderRef(o); await saveRefMeta();
  if (!quiet) { const b = o.layer.getBounds(); if (b.isValid()) { S.follow = false; map.fitBounds(b, { maxZoom: 17 }); } }
  return o;
}
async function loadRefs() {
  const metas = (await DB.get('kv', 'refLayers')) || [];
  for (const m of metas) { const gj = await DB.get('files', m.id); if (gj) { const o = { meta: m, gj }; S.refs.set(m.id, o); renderRef(o); } }
  // Chuyển dữ liệu đã nạp từ file ở các bản trước sang lớp tham chiếu
  if (await DB.get('kv', 'refMigrated')) return;
  const groupsByFile = {};
  for (const f of S.feats.values()) {
    if (!f.layer || f.layer === 'saoluu.geojson' || /\.(xlsx|xls|csv)$/i.test(f.layer) || f.kind === 'marker' || f.kind === 'check' || (f.photos || []).length || f.formId) continue;
    (groupsByFile[f.layer] = groupsByFile[f.layer] || []).push(f);
  }
  for (const name of Object.keys(groupsByFile)) {
    const fs = groupsByFile[name];
    await addRefLayer({ type: 'FeatureCollection', features: fs.map(f => ({ type: 'Feature', geometry: f.geom, properties: Object.assign({ name: f.name }, f.values) })) }, name, true);
    for (const f of fs) await deleteFeature(f.id);
  }
  await DB.put('kv', 'refMigrated', 1);
  if (Object.keys(groupsByFile).length) toast('Đã chuyển ' + Object.keys(groupsByFile).length + ' file đã nạp sang mục Lớp bản đồ tham chiếu (nút 🗺️)', 5000);
}
async function refToData(o) {
  let n = 0;
  for (const f of o.gj.features || []) {
    if (!f.geometry) continue;
    const p = f.properties || {};
    const kind = f.geometry.type === 'Point' ? 'point' : f.geometry.type === 'LineString' ? 'line' : f.geometry.type === 'Polygon' ? 'polygon' : 'import';
    const nf = newFeature(kind, f.geometry, { name: String(p[o.meta.label] || p.name || ''), note: 'Từ lớp ' + o.meta.name });
    Object.keys(p).forEach(k => { if (k !== '_lndt' && typeof p[k] !== 'object') nf.values[k] = p[k]; });
    await saveFeature(nf); n++;
  }
  return n;
}
const lowZoom = () => map.getContainer().classList.toggle('lowzoom', map.getZoom() < 13);
map.on('zoomend', lowZoom); lowZoom();

/* ================= Lưu ảnh vào Bộ sưu tập ================= */
async function saveToGallery(blob, t, name, notify) {
  const d = new Date(t || Date.now()), p = n => String(n).padStart(2, '0');
  const fn = `LNDT_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` + (name && !/^Ảnh \d/.test(name) ? '_' + slug(name).slice(0, 40) : '') + '_' + Math.random().toString(36).slice(2, 5);
  if (NATIVE && PLG.Gallery) {
    await PLG.Gallery.saveImage({ data: await blobToDataURL(blob), fileName: fn });
    if (notify) toast('Đã lưu vào Bộ sưu tập › album "LN DaTeh GPS"');
  } else await shareBlob(blob, fn + '.jpg');
}
async function saveAllToGallery() {
  let n = 0;
  for (const f of S.feats.values()) for (const pid of f.photos || []) {
    const p = await DB.get('photos', pid); if (!p) continue;
    try { await saveToGallery(p.blob, p.t, f.name); n++; } catch (e) { }
    if (!NATIVE) break; // trình duyệt: chỉ chia sẻ từng ảnh
  }
  toast(NATIVE ? `Đã lưu ${n} ảnh vào album "LN DaTeh GPS"` : 'Trình duyệt không lưu hàng loạt được — dùng nút ⬇ trên từng ảnh', 4000);
}

/* ================= Cập nhật phiên bản ================= */
const verNum = v => String(v || '').replace(/^v/, '').split('.').map(x => parseInt(x, 10) || 0);
function newer(a, b) { const x = verNum(a), y = verNum(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
function showUpdBar(text, onGo) {
  $('#updText').textContent = text; $('#updBar').classList.remove('hidden');
  $('#updGo').onclick = onGo; $('#updX').onclick = () => $('#updBar').classList.add('hidden');
}
async function checkUpdate(manual) {
  if (!NATIVE) { // bản web: service worker tự cập nhật
    if (manual) { const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r) await r.update(); toast('Bản web tự cập nhật khi có mạng. Phiên bản: ' + APP_VERSION); }
    return;
  }
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rel = await r.json();
    const asset = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
    if (asset && (APP_VERSION === 'dev' || newer(rel.tag_name, APP_VERSION))) {
      showUpdBar(`Có phiên bản mới ${rel.tag_name} (đang dùng ${APP_VERSION})`, () => {
        $('#updBar').classList.add('hidden');
        alert('Trình duyệt sẽ tải file cập nhật. Tải xong, bấm "Mở" → "Cập nhật". Dữ liệu đã thu thập được giữ nguyên.');
        window.location.href = asset.browser_download_url;
      });
    } else if (manual) toast('Đang dùng phiên bản mới nhất: ' + APP_VERSION);
  } catch (e) { if (manual) toast('Không kiểm tra được cập nhật (cần Internet)'); }
}

/* ================= Camera hiện trường ================= */
const CAM = { stream: null, facing: 'environment', featId: null, multi: false, timer: null, busy: false };
function camInfoText() {
  const lines = [`<b>🕒 ${fmtDate(Date.now())}</b>`];
  if (S.pos) {
    const r = CRS.fromWGS(S.set.crs, S.pos.ll.lng, S.pos.ll.lat);
    lines.push(`${r.la}: <b>${r.a}</b>   ${r.lb}: <b>${r.b}</b>`);
    lines.push(`±${S.pos.acc.toFixed(0)} m · Cao ${S.pos.alt != null ? S.pos.alt.toFixed(0) + ' m' : '--'} · ${esc(CRS.BY[S.set.crs].name)}`);
  } else lines.push('Đang chờ tín hiệu GPS…');
  if (S.heading != null) lines.push(`Hướng chụp: ${Math.round(S.heading)}° ${dirName(S.heading)}`);
  return lines.join('\n');
}
function camTargetText() {
  const f = CAM.featId && S.feats.get(CAM.featId);
  $('#camTarget').textContent = f ? `Ảnh lưu vào: ${f.name || KIND[f.kind].n} (${(f.photos || []).length} ảnh)` : (CAM.multi ? 'Ảnh đầu tiên tạo điểm mới, các ảnh sau gộp vào điểm đó' : 'Mỗi ảnh tạo một điểm mới tại vị trí GPS');
  $('#camMode').classList.toggle('on', CAM.multi);
  $('#camMode').innerHTML = CAM.multi ? 'Nhiều ảnh<br>1 điểm' : '1 ảnh<br>1 điểm';
}
async function startStream() {
  if (CAM.stream) CAM.stream.getTracks().forEach(t => t.stop());
  CAM.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: CAM.facing }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  const v = $('#camVideo'); v.srcObject = CAM.stream; await v.play().catch(() => { });
}
async function openCamera(featId) {
  CAM.featId = featId || null; CAM.fixed = !!featId;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return cameraFallback();
  $('#camera').classList.remove('hidden');
  startCompass(); keepAwake(true);
  try { await startStream(); }
  catch (e) { closeCamera(); toast('Không mở được camera tích hợp, dùng camera của máy'); return cameraFallback(); }
  $('#camInfo').innerHTML = camInfoText(); camTargetText();
  if (!S.set.surveyor) toast('Gợi ý: nhập Họ tên người thu thập trong Menu → Cài đặt để in lên ảnh', 4000);
  CAM.timer = setInterval(() => { $('#camInfo').innerHTML = camInfoText(); }, 500);
  history.pushState({ cam: 1 }, '');
}
function closeCamera() {
  clearInterval(CAM.timer);
  if (CAM.stream) CAM.stream.getTracks().forEach(t => t.stop()); CAM.stream = null;
  $('#camera').classList.add('hidden');
  if (!S.track && !(S.draw && S.draw.auto)) keepAwake(false);
  const f = CAM.featId && S.feats.get(CAM.featId);
  if (CAM.fixed && f) openFeature(f.id);
}
window.addEventListener('popstate', () => { if (!$('#camera').classList.contains('hidden')) closeCamera(); });
async function cameraFallback() {
  const file = await pickPhoto(true); if (!file) return;
  await savePhotoShot(file, Date.now());
}
async function savePhotoShot(blob, t, hdg) {
  if (hdg === undefined) hdg = S.heading;
  let f = CAM.featId && S.feats.get(CAM.featId);
  if (!f) {
    if (!S.pos) { toast('Chưa có GPS — ảnh được lưu tại tâm bản đồ'); }
    const ll = S.pos ? S.pos.ll : map.getCenter();
    f = newFeature('point', { type: 'Point', coordinates: [+ll.lng.toFixed(7), +ll.lat.toFixed(7)] }, { name: 'Ảnh ' + fmtDate(t).slice(3), acc: S.pos ? S.pos.acc : null, alt: S.pos ? S.pos.alt : null, note: hdg != null ? `Hướng chụp ${Math.round(hdg)}° ${dirName(hdg)}` : '' });
    if (CAM.multi || CAM.fixed) CAM.featId = f.id;
  }
  const pid = await storePhoto(blob, f, t, hdg);
  f.photos = f.photos || []; f.photos.push(pid);
  await saveFeature(f);
  if (!CAM.multi && !CAM.fixed) CAM.lastId = f.id; else CAM.lastId = f.id;
  return f;
}
$('#camShot').onclick = async () => {
  if (CAM.busy) return; CAM.busy = true;
  const v = $('#camVideo'), t = Date.now(), hdg = S.heading;
  try {
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    $('#camFlash').classList.add('on'); setTimeout(() => $('#camFlash').classList.remove('on'), 60);
    if (navigator.vibrate) navigator.vibrate(30);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    const f = await savePhotoShot(blob, t, hdg);
    const p = await DB.get('photos', f.photos[f.photos.length - 1]);
    if (p) { const u = URL.createObjectURL(p.blob); $('#camThumb').style.backgroundImage = `url(${u})`; }
    camTargetText(); toast('Đã lưu ảnh · ' + (f.name || 'điểm'), 1200);
  } catch (e) { toast('Lỗi chụp ảnh: ' + e.message); }
  CAM.busy = false;
};
$('#camClose').onclick = () => { if (history.state && history.state.cam) history.back(); else closeCamera(); };
$('#camFlip').onclick = async () => { CAM.facing = CAM.facing === 'environment' ? 'user' : 'environment'; try { await startStream(); } catch (e) { toast('Không đổi được camera'); } };
$('#camMode').onclick = () => { if (CAM.fixed) return toast('Đang chụp cho đối tượng đã chọn'); CAM.multi = !CAM.multi; CAM.featId = null; camTargetText(); };
$('#camThumb').onclick = () => { const id = CAM.lastId; if (!id) return; CAM.fixed = false; if (history.state && history.state.cam) history.back(); else closeCamera(); setTimeout(() => { const f = S.feats.get(id); if (f) { zoomTo(f); openFeature(id); } }, 300); };

/* ================= Khởi động ================= */
// Cho phép mở file bằng kéo-thả trên máy tính
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) importFile(f); });
// Mở file được chia sẻ tới ứng dụng (File Handling API)
if ('launchQueue' in window) launchQueue.setConsumer(async p => { for (const h of p.files || []) importFile(await h.getFile()); });

loadAll().then(() => { startGPS();
  // Tự bật la bàn nếu máy không yêu cầu xin quyền (Android); iPhone cần chạm nút 🧭
  if (!(typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function')) startCompass(); if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); })
  .catch(e => { console.error(e); toast('Lỗi khởi động: ' + e.message, 5000); startGPS(); });
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !NATIVE) {
  const hadCtrl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(() => { });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl) showUpdBar('Đã tải phiên bản mới của ứng dụng', () => location.reload()); });
}
setTimeout(() => checkUpdate(false), 4000);
$('#btnLocate').classList.add('active');
window.LNDT = { S, map, CRS, onHeading, startCompass }; // gỡ lỗi
})();
