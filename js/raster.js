/* LN DaTeh GPS – Đọc ảnh GeoTIFF (vệ tinh Planet, Sentinel, ảnh flycam…) và cắt thành ô ảnh bản đồ (XYZ / MBTiles)
   Dùng thư viện geotiff.js; chuyển hệ tọa độ bằng proj4. Xử lý hoàn toàn trên máy, không tải lên Internet.
   © 2026 Trần Trọng Hùng – Giám đốc. */
(function (root) {
  'use strict';
  const VNT = '-191.90441429,-39.30318279,-111.45032835,-0.00928836,0.01975479,-0.00427372,0.252906278';
  const tmDef = (lon0, k, fe, fn, lat0, ellps, tow) => `+proj=tmerc +lat_0=${lat0 || 0} +lon_0=${lon0} +k=${k} +x_0=${fe || 0} +y_0=${fn || 0} ${ellps}${tow ? ' +towgs84=' + tow : ''} +units=m +no_defs`;
  const VN3 = { 9205: 103, 9206: 104, 9207: 104.5, 9208: 104.75, 9209: 105.5, 9210: 105.75, 9211: 106, 9212: 106.25, 9213: 106.5, 9214: 107, 9215: 107.25, 9216: 107.5, 9217: 108.25, 9218: 108.5 };
  const MERC = '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs';
  const dms = l => { const d = Math.floor(l + 1e-9), m = Math.round((l - d) * 60); return d + '°' + (m ? String(m).padStart(2, '0') + '′' : ''); };

  // ---------- Hệ tọa độ từ GeoKeys của GeoTIFF ----------
  function crsFromKeys(k) {
    if (!k) return null;
    const pcs = k.ProjectedCSTypeGeoKey, gcs = k.GeographicTypeGeoKey, datum = k.GeogGeodeticDatumGeoKey;
    const cit = [k.GTCitationGeoKey, k.GeogCitationGeoKey, k.PCSCitationGeoKey].filter(Boolean).join(' ');
    const isVN = gcs === 4756 || datum === 6756 || /vn.?2000|viet\s?nam/i.test(cit);
    if ([3857, 900913, 3785, 102100, 102113].includes(pcs)) return { def: MERC, label: 'Web Mercator (EPSG:3857)' };
    if (pcs >= 32601 && pcs <= 32660) return { def: `+proj=utm +zone=${pcs - 32600} +datum=WGS84 +units=m +no_defs`, label: `WGS84 UTM ${pcs - 32600}N (EPSG:${pcs})` };
    if (pcs >= 32701 && pcs <= 32760) return { def: `+proj=utm +zone=${pcs - 32700} +south +datum=WGS84 +units=m +no_defs`, label: `WGS84 UTM ${pcs - 32700}S (EPSG:${pcs})` };
    if (pcs === 3405 || pcs === 3406) return { def: tmDef(pcs === 3405 ? 105 : 111, 0.9996, 500000, 0, 0, '+ellps=WGS84', VNT), label: `VN2000 UTM múi ${pcs === 3405 ? 48 : 49} (EPSG:${pcs})` };
    if (VN3[pcs]) return { def: tmDef(VN3[pcs], 0.9999, 500000, 0, 0, '+ellps=WGS84', VNT), label: `VN2000 múi 3° KTT ${dms(VN3[pcs])} (EPSG:${pcs})` };
    if (pcs && pcs !== 32767) return null; // mã EPSG chưa hỗ trợ → người dùng chọn tay
    if (k.GTModelTypeGeoKey === 2 || (!pcs && !k.ProjCoordTransGeoKey && gcs)) {
      if (isVN) return { def: `+proj=longlat +ellps=WGS84 +towgs84=${VNT} +no_defs`, label: 'VN2000 kinh/vĩ độ', geo: true };
      if (!gcs || gcs === 4326 || gcs === 32767 || datum === 6326) return { def: '+proj=longlat +datum=WGS84 +no_defs', label: 'WGS84 kinh/vĩ độ (EPSG:4326)', geo: true };
      return null;
    }
    if (k.ProjCoordTransGeoKey === 1) { // Transverse Mercator tự định nghĩa (thường gặp với VN2000 KTT 107°45′)
      const lon0 = k.ProjNatOriginLongGeoKey ?? k.ProjCenterLongGeoKey ?? k.ProjFalseOriginLongGeoKey;
      if (lon0 == null) return null;
      const k0 = k.ProjScaleAtNatOriginGeoKey ?? k.ProjScaleAtCenterGeoKey ?? 1;
      const fe = k.ProjFalseEastingGeoKey ?? k.ProjFalseOriginEastingGeoKey ?? 0, fn = k.ProjFalseNorthingGeoKey ?? k.ProjFalseOriginNorthingGeoKey ?? 0;
      const lat0 = k.ProjNatOriginLatGeoKey ?? k.ProjCenterLatGeoKey ?? 0;
      let tow = k.GeogTOWGS84GeoKey != null ? [].concat(k.GeogTOWGS84GeoKey).join(',') : '';
      if (!tow && isVN) tow = VNT;
      const a = k.GeogSemiMajorAxisGeoKey, rf = k.GeogInvFlatteningGeoKey;
      const el = a && rf && Math.abs(a - 6378137) > 0.5 ? `+a=${a} +rf=${rf}` : '+ellps=WGS84';
      const vn = isVN || (tow && Math.abs(parseFloat(tow) + 191.9) < 1);
      const wgs = gcs === 4326 || datum === 6326;
      return { def: tmDef(lon0, k0, fe, fn, lat0, el, tow), label: `${vn ? 'VN2000' : wgs ? 'WGS84' : ''} TM KTT ${dms(lon0)}, k=${k0}`.trim(), warn: !tow && !wgs ? 'File không ghi tham số chuyển datum – kiểm tra lại vị trí ảnh so với nền.' : '' };
    }
    return null;
  }
  // Hệ tọa độ từ file .prj (WKT)
  function crsFromWKT(w) {
    if (!w || !/PROJCS|GEOGCS|PROJCRS|GEOGCRS/i.test(w)) return null;
    const P = n => { const m = w.match(new RegExp('PARAMETER\\["' + n + '"\\s*,\\s*([-\\d.eE+]+)', 'i')); return m ? +m[1] : null; };
    const isVN = /vn.?2000|viet\s?nam/i.test(w);
    const tw = (w.match(/TOWGS84\[([^\]]+)\]/i) || [])[1];
    const wgs = /WGS_?\s?1984|WGS84/i.test(w) && !isVN;
    if (/Transverse_Mercator/i.test(w) && P('central_meridian') != null) {
      const lon0 = P('central_meridian');
      const tow = tw ? tw.replace(/\s/g, '') : isVN ? VNT : '';
      const vn = isVN || (tow && Math.abs(parseFloat(tow) + 191.9) < 1);
      return { def: tmDef(lon0, P('scale_factor') ?? 1, P('false_easting') ?? 0, P('false_northing') ?? 0, P('latitude_of_origin') ?? 0, '+ellps=WGS84', tow), label: `${vn ? 'VN2000' : wgs ? 'WGS84' : ''} TM KTT ${dms(lon0)} (file .prj)`.trim(), warn: !tow && !wgs ? 'File .prj không ghi tham số chuyển datum.' : '' };
    }
    if (/^\s*GEOGCS/i.test(w)) return isVN ? { def: `+proj=longlat +ellps=WGS84 +towgs84=${VNT} +no_defs`, label: 'VN2000 kinh/vĩ độ (file .prj)', geo: true } : { def: '+proj=longlat +datum=WGS84 +no_defs', label: 'WGS84 kinh/vĩ độ (file .prj)', geo: true };
    if (/Mercator_Auxiliary_Sphere|Pseudo.Mercator|3857/i.test(w)) return { def: MERC, label: 'Web Mercator (file .prj)' };
    try { root.proj4(w, 'WGS84'); return { def: w, label: 'Theo file .prj' }; } catch (e) { return null; }
  }

  // ---------- Mở GeoTIFF ----------
  // src: File/Blob (trình duyệt) hoặc ArrayBuffer; side: { tfw: text, prj: text }
  async function open(src, side = {}) {
    const GT = root.GeoTIFF;
    const tiff = src instanceof ArrayBuffer ? await GT.fromArrayBuffer(src) : await GT.fromBlob(src);
    const img = await tiff.getImage(0);
    const fd = img.fileDirectory;
    const W = img.getWidth(), H = img.getHeight(), spp = img.getSamplesPerPixel();
    const first = v => v == null ? v : (typeof v === 'number' ? v : v[0]);
    const bits = first(fd.BitsPerSample), sfmt = first(fd.SampleFormat) || 1;
    const pi = fd.PhotometricInterpretation;
    const extra = fd.ExtraSamples == null ? [] : (typeof fd.ExtraSamples === 'number' ? [fd.ExtraSamples] : Array.from(fd.ExtraSamples));
    const warnings = [];
    // Kênh trong suốt (alpha)
    let alphaIdx = -1;
    extra.forEach((v, i) => { if ((v === 1 || v === 2) && alphaIdx < 0) alphaIdx = spp - extra.length + i; });
    if (alphaIdx < 0 && pi === 2 && spp === 4 && bits === 8) alphaIdx = 3; // RGBA không ghi ExtraSamples
    // Các mức thu nhỏ (overview) và mặt nạ (mask) bên trong file
    const n = await tiff.getImageCount();
    const levels = [{ img, w: W, h: H, fx: 1, fy: 1 }], masks = [];
    for (let i = 1; i < n; i++) {
      const im = await tiff.getImage(i), f2 = im.fileDirectory, sub = f2.NewSubfileType || 0;
      if (sub & 4) masks.push(im);
      else if (im.getSamplesPerPixel() === spp) levels.push({ img: im, w: im.getWidth(), h: im.getHeight(), fx: W / im.getWidth(), fy: H / im.getHeight() });
    }
    levels.forEach(L => { L.mask = masks.find(m => m.getWidth() === L.w && m.getHeight() === L.h) || null; });
    levels.sort((a, b) => a.fx - b.fx);
    // Vị trí địa lý
    let ox, oy, rx, ry;
    try {
      [ox, oy] = img.getOrigin(); [rx, ry] = img.getResolution();
      const gk0 = img.getGeoKeys() || {};
      if (gk0.GTRasterTypeGeoKey === 2) { ox -= rx / 2; oy -= ry / 2; } // PixelIsPoint
    } catch (e) {
      if (!side.tfw) throw new Error('Ảnh không có thông tin vị trí (GeoTIFF). Hãy chọn kèm file .tfw (world file) cùng tên.');
    }
    if (side.tfw) {
      const v = side.tfw.trim().split(/\s+/).map(Number);
      if (v.length >= 6 && v.every(isFinite) && ox == null) {
        rx = v[0]; ry = v[3]; ox = v[4] - rx / 2; oy = v[5] - ry / 2;
        if (v[1] || v[2]) warnings.push('File .tfw có góc xoay – ảnh xoay chưa được hỗ trợ, vị trí có thể lệch.');
      }
    }
    if (fd.ModelTransformation) { const t = fd.ModelTransformation; if (t[1] || t[4]) warnings.push('Ảnh có góc xoay – chưa hỗ trợ, vị trí có thể lệch.'); }
    let crs = null, geoKeys = null;
    try { geoKeys = img.getGeoKeys(); crs = crsFromKeys(geoKeys); } catch (e) { }
    if (!crs && side.prj) crs = crsFromWKT(side.prj);
    if (crs && crs.warn) warnings.push(crs.warn);
    const nodata = img.getGDALNoData();
    // Cách đọc màu: ảnh 8-bit RGB/YCbCr/bảng màu/xám → màu thật; còn lại (Planet 4/8 kênh 16-bit…) → chọn kênh + kéo giãn
    const rgbLike = bits === 8 && (pi === 2 || pi === 6 || pi === 3 || ((pi === 0 || pi === 1) && spp - extra.length === 1));
    const R = {
      tiff, W, H, spp, bits, sfmt, pi, extra, alphaIdx, nodata, levels, geo: { ox, oy, rx, ry }, crs, geoKeys, warnings,
      mode: rgbLike ? 'rgb' : 'bands', tiled: !!fd.TileWidth,
      compression: fd.Compression, sel: [0, 1, 2], stretch: !rgbLike, blackNo: alphaIdx < 0 && nodata == null && !levels[0].mask,
    };
    R.presets = presets(R);
    if (R.mode === 'bands') R.sel = R.presets[0].sel.slice();
    return R;
  }
  // Tổ hợp kênh màu gợi ý (đánh số kênh từ 0)
  function presets(R) {
    const nb = R.spp - (R.alphaIdx >= 0 ? 1 : 0);
    if (R.mode === 'rgb') return [{ id: 'rgb', name: 'Màu thật', sel: [0, 1, 2] }];
    if (nb >= 8) return [{ id: 'true', name: 'Màu tự nhiên (Planet 8 kênh: 6-4-2)', sel: [5, 3, 1] }, { id: 'nir', name: 'Hồng ngoại – cây xanh hiện màu đỏ (8-6-4)', sel: [7, 5, 3] }];
    if (nb >= 4) return [{ id: 'true', name: 'Màu tự nhiên (Planet 4 kênh B-G-R-NIR: 3-2-1)', sel: [2, 1, 0] }, { id: 'nir', name: 'Hồng ngoại – cây xanh hiện màu đỏ (4-3-2)', sel: [3, 2, 1] }, { id: 'rgbn', name: 'Kênh 1-2-3 (ảnh RGB-NIR)', sel: [0, 1, 2] }];
    if (nb === 3) return [{ id: 'k123', name: 'Kênh 1-2-3', sel: [0, 1, 2] }];
    return [{ id: 'gray', name: 'Ảnh xám (kênh 1)', sel: [0, 0, 0] }];
  }

  // ---------- Đọc một cửa sổ ảnh ----------
  // Trả về { d: mảng xen kẽ nch kênh, nch, a: chỉ số kênh alpha hoặc -1 }
  async function readWin(R, L, win, ow, oh) {
    if (L.mem) return memWin(R, L, win, ow, oh);
    const o = { window: win, width: ow, height: oh, interleave: true };
    let d, nch, a = -1;
    if (R.mode === 'rgb') {
      if (R.pi === 2) { const s = R.alphaIdx >= 0 ? [0, 1, 2, R.alphaIdx] : [0, 1, 2]; d = await L.img.readRasters({ ...o, samples: s }); nch = s.length; if (nch === 4) a = 3; }
      else { d = await L.img.readRGB(o); nch = 3; }
    } else {
      // geotiff.js trả các kênh theo thứ tự trong file → đọc tập kênh đã sắp xếp rồi xếp lại theo R.sel
      const want = R.alphaIdx >= 0 ? [...R.sel, R.alphaIdx] : R.sel.slice();
      const uniq = [...new Set(want)].sort((x, y) => x - y), pos = want.map(b => uniq.indexOf(b));
      const raw = await L.img.readRasters({ ...o, samples: uniq }), nu = uniq.length, N = ow * oh;
      nch = want.length; if (R.alphaIdx >= 0) a = 3;
      d = new (raw.constructor)(N * nch);
      for (let i = 0; i < N; i++) for (let c = 0; c < nch; c++) d[i * nch + c] = raw[i * nu + pos[c]];
    }
    if (L.mask) { // mặt nạ trong (GDAL internal mask) → kênh alpha
      const m = await L.mask.readRasters({ ...o, samples: [0] });
      const d2 = new (d.constructor)(ow * oh * 4);
      for (let i = 0, p = 0; i < ow * oh; i++) { for (let c = 0; c < 3; c++) d2[i * 4 + c] = d[p + c]; d2[i * 4 + 3] = m[i] ? 255 : 0; p += nch; }
      return { d: d2, nch: 4, a: 3 };
    }
    return { d, nch, a };
  }
  // Ảnh thu nhỏ trong bộ nhớ (để xem trước, tính thống kê và các mức zoom nhỏ)
  function memWin(R, L, win, ow, oh) {
    const M = L.mem, ch = R.mode === 'rgb' ? null : R.sel;
    const nch = R.mode === 'rgb' ? M.nch : (R.alphaIdx >= 0 ? 4 : 3);
    const out = new (M.d.constructor)(ow * oh * nch);
    const sx = (win[2] - win[0]) / ow, sy = (win[3] - win[1]) / oh;
    for (let j = 0; j < oh; j++) {
      const r = Math.min(L.h - 1, Math.floor(win[1] + (j + 0.5) * sy));
      for (let i = 0; i < ow; i++) {
        const c = Math.min(L.w - 1, Math.floor(win[0] + (i + 0.5) * sx)), p = (r * L.w + c) * M.nch, q = (j * ow + i) * nch;
        if (!ch) for (let k = 0; k < nch; k++) out[q + k] = M.d[p + k];
        else { out[q] = M.d[p + ch[0]]; out[q + 1] = M.d[p + ch[1]]; out[q + 2] = M.d[p + ch[2]]; if (nch === 4) out[q + 3] = M.d[p + R.alphaIdx]; }
      }
    }
    return { d: out, nch, a: nch === 4 ? 3 : -1 };
  }
  // Tạo ảnh thu nhỏ trong bộ nhớ, cạnh dài ≤ maxSide điểm ảnh
  async function buildPreview(R, maxSide = 1536) {
    if (R.levels.some(L => L.mem)) return;
    const sc = Math.max(1, Math.max(R.W, R.H) / maxSide);
    // dùng mức overview nhỏ nhất mà vẫn ≥ kích thước cần
    let src = R.levels[0];
    R.levels.forEach(L => { if (L.fx <= sc && L.fx > src.fx) src = L; });
    const w = Math.max(1, Math.round(R.W / sc)), h = Math.max(1, Math.round(R.H / sc));
    const o = { window: [0, 0, src.w, src.h], width: w, height: h, interleave: true };
    let d, nch;
    if (R.mode === 'rgb') {
      if (R.pi === 2) { const s = R.alphaIdx >= 0 ? [0, 1, 2, R.alphaIdx] : [0, 1, 2]; d = await src.img.readRasters({ ...o, samples: s }); nch = s.length; }
      else { d = await src.img.readRGB(o); nch = 3; }
      if (src.mask) {
        const m = await src.mask.readRasters({ ...o, samples: [0] });
        const d2 = new Uint8Array(w * h * 4);
        for (let i = 0; i < w * h; i++) { for (let c = 0; c < 3; c++) d2[i * 4 + c] = d[i * nch + c]; d2[i * 4 + 3] = m[i] ? 255 : 0; }
        d = d2; nch = 4;
      }
    } else { d = await src.img.readRasters(o); nch = R.spp; }
    if (R.mode === 'rgb' && nch === 4 && R.alphaIdx < 0) R.alphaIdx = 3; // alpha lấy từ mặt nạ
    R.levels.push({ mem: { d, nch }, w, h, fx: R.W / w, fy: R.H / h });
    R.levels.sort((a, b) => a.fx - b.fx);
    if (R.stretch) computeStats(R);
  }
  // Kéo giãn độ tương phản: ngưỡng 2% – 98% của từng kênh đang chọn
  function computeStats(R) {
    const L = R.levels.find(l => l.mem); if (!L) return;
    const M = L.mem, N = L.w * L.h, step = Math.max(1, Math.floor(N / 250000));
    R.lut = R.sel.map(b => {
      const v = [];
      for (let i = 0; i < N; i += step) {
        const x = M.d[i * M.nch + (R.mode === 'rgb' ? Math.min(b, M.nch - 1) : b)];
        if (x === 0 || x !== x || (R.nodata != null && x === R.nodata)) continue;
        if (R.alphaIdx >= 0 && R.mode === 'bands' && !M.d[i * M.nch + R.alphaIdx]) continue;
        v.push(x);
      }
      if (!v.length) return { lo: 0, hi: 255 };
      v.sort((a, b2) => a - b2);
      const lo = v[Math.floor(v.length * 0.02)], hi = v[Math.min(v.length - 1, Math.floor(v.length * 0.98))];
      return { lo, hi: hi > lo ? hi : lo + 1 };
    });
  }

  // ---------- Vị trí, vùng phủ, zoom ----------
  function transformer(R, def) { const t = root.proj4('WGS84', def); return { fwd: (lon, lat) => t.forward([lon, lat]), inv: (x, y) => t.inverse([x, y]) }; }
  function boundsWGS(R, def) {
    const t = transformer(R, def), g = R.geo; let w = 180, s = 90, e = -180, n = -90;
    for (let i = 0; i <= 20; i++) for (const [c, r] of [[i / 20 * R.W, 0], [i / 20 * R.W, R.H], [0, i / 20 * R.H], [R.W, i / 20 * R.H]]) {
      const [lon, lat] = t.inv(g.ox + c * g.rx, g.oy + r * g.ry);
      if (!isFinite(lon) || !isFinite(lat)) continue;
      w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat);
    }
    return [w, Math.max(-85, s), e, Math.min(85, n)];
  }
  // Đường viền ảnh (để vẽ khung trên bản đồ)
  function footprint(R, def) {
    const t = transformer(R, def), g = R.geo, pts = [];
    const edge = (c0, r0, c1, r1) => { for (let i = 0; i < 10; i++) { const c = c0 + (c1 - c0) * i / 10, r = r0 + (r1 - r0) * i / 10; const [lon, lat] = t.inv(g.ox + c * g.rx, g.oy + r * g.ry); pts.push([lat, lon]); } };
    edge(0, 0, R.W, 0); edge(R.W, 0, R.W, R.H); edge(R.W, R.H, 0, R.H); edge(0, R.H, 0, 0);
    return pts;
  }
  // Độ phân giải mặt đất (m/điểm ảnh) và zoom tương ứng
  function groundRes(R, def) {
    const b = boundsWGS(R, def), lat = (b[1] + b[3]) / 2;
    const mpd = R.crs && R.crs.geo || /longlat/.test(def) ? 111320 * Math.cos(lat * Math.PI / 180) : 1;
    const isMerc = /\+proj=merc/.test(def);
    let res = Math.abs(R.geo.rx) * mpd;
    if (isMerc) res *= Math.cos(lat * Math.PI / 180);
    const z = Math.log2(156543.034 * Math.cos(lat * Math.PI / 180) / res);
    return { res, zNative: Math.max(0, Math.min(22, Math.round(z))), lat };
  }
  const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
  const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
  function tileRange(b, z) { const m = 2 ** z - 1, c = v => Math.max(0, Math.min(m, v)); return [c(lon2x(b[0], z)), c(lat2y(b[3], z)), c(lon2x(b[2], z)), c(lat2y(b[1], z))]; }
  function estimate(R, def, zmin, zmax) {
    const b = boundsWGS(R, def); let t = 0;
    for (let z = zmin; z <= zmax; z++) { const r = tileRange(b, z); t += (r[2] - r[0] + 1) * (r[3] - r[1] + 1); }
    return t;
  }

  // ---------- Vẽ ô ảnh ----------
  const G = 16, NN = 256 / G + 1;
  function mesh(R, t, z, x, y) {
    const n = 256 * 2 ** z, g = R.geo, m = new Float64Array(NN * NN * 2);
    for (let v = 0; v < NN; v++) {
      const gy = y * 256 + v * G, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * gy / n))) * 180 / Math.PI;
      for (let u = 0; u < NN; u++) {
        const lon = (x * 256 + u * G) / n * 360 - 180;
        const p = t.fwd(lon, lat), k = (v * NN + u) * 2;
        m[k] = (p[0] - g.ox) / g.rx; m[k + 1] = (p[1] - g.oy) / g.ry;
      }
    }
    return m;
  }
  // Vẽ một dải ô ảnh cùng hàng y (từ xa đến xb) ở zoom z. Trả về mảng { x, rgba } (rgba null nếu ô trống)
  async function renderRow(R, def, z, y, xa, xb, opts = {}) {
    const t = opts.t || transformer(R, def);
    const meshes = [];
    let c0 = Infinity, r0 = Infinity, c1 = -Infinity, r1 = -Infinity;
    for (let x = xa; x <= xb; x++) {
      const m = mesh(R, t, z, x, y); meshes.push(m);
      for (let i = 0; i < m.length; i += 2) { if (!isFinite(m[i]) || !isFinite(m[i + 1])) continue; c0 = Math.min(c0, m[i]); c1 = Math.max(c1, m[i]); r0 = Math.min(r0, m[i + 1]); r1 = Math.max(r1, m[i + 1]); }
    }
    const res = meshes.map((m, i) => ({ x: xa + i, rgba: null }));
    const cw = (xb - xa + 1) * 256;
    const ratio = Math.max((c1 - c0) / cw, (r1 - r0) / 256); // điểm ảnh gốc / điểm ảnh ô
    const W0 = Math.max(0, Math.floor(c0) - 1), H0 = Math.max(0, Math.floor(r0) - 1), W1 = Math.min(R.W, Math.ceil(c1) + 2), H1 = Math.min(R.H, Math.ceil(r1) + 2);
    if (!(W1 > W0 && H1 > H0)) return res;
    // chọn mức ảnh: thô nhất mà vẫn đủ chi tiết
    let L = R.levels[0];
    for (const l of R.levels) if (l.fx <= Math.max(1, ratio) * 1.001 && l.fx > L.fx && (!opts.noMem || !l.mem)) L = l;
    const lw0 = Math.floor(W0 / L.fx), lh0 = Math.floor(H0 / L.fy), lw1 = Math.min(L.w, Math.ceil(W1 / L.fx)), lh1 = Math.min(L.h, Math.ceil(H1 / L.fy));
    if (!(lw1 > lw0 && lh1 > lh0)) return res;
    const s = ratio / L.fx;
    const ww = lw1 - lw0, wh = lh1 - lh0;
    const ow = s > 2 ? Math.max(1, Math.ceil(ww * 2 / s)) : ww, oh = s > 2 ? Math.max(1, Math.ceil(wh * 2 / s)) : wh;
    const B = await readWin(R, L, [lw0, lh0, lw1, lh1], ow, oh);
    const kx = ow / ww / L.fx, ky = oh / wh / L.fy; // điểm ảnh gốc (mức 0) → điểm ảnh bộ đệm
    const bx0 = lw0 * L.fx, by0 = lh0 * L.fy;
    const nch = B.nch, d = B.d, a = B.a;
    const lut = R.stretch && R.lut ? R.lut : null;
    const nd = R.nodata, blackNo = R.blackNo && a < 0;
    const valid = p => {
      if (a >= 0) return d[p + a] > 0;
      const v0 = d[p], v1 = d[p + 1], v2 = d[p + 2];
      if (nd != null && v0 === nd && v1 === nd && v2 === nd) return false;
      if (v0 !== v0) return false;
      if (blackNo && v0 === 0 && v1 === 0 && v2 === 0) return false;
      if (lut && v0 === 0 && v1 === 0 && v2 === 0) return false;
      return true;
    };
    const to8 = lut ? [0, 1, 2].map(k => { const lo = lut[k].lo, sc = 255 / (lut[k].hi - lut[k].lo); return v => (v - lo) * sc; }) : null;
    meshes.forEach((m, ti) => {
      const out = new Uint8ClampedArray(256 * 256 * 4);
      let any = false;
      for (let j = 0; j < 256; j++) {
        const fv = (j + 0.5) / G, cv = Math.min(NN - 2, Math.floor(fv)), tv = fv - cv;
        for (let i = 0; i < 256; i++) {
          const fu = (i + 0.5) / G, cu = Math.min(NN - 2, Math.floor(fu)), tu = fu - cu;
          const k00 = (cv * NN + cu) * 2, k01 = k00 + 2, k10 = k00 + NN * 2, k11 = k10 + 2;
          const col = (m[k00] * (1 - tu) + m[k01] * tu) * (1 - tv) + (m[k10] * (1 - tu) + m[k11] * tu) * tv;
          const row = (m[k00 + 1] * (1 - tu) + m[k01 + 1] * tu) * (1 - tv) + (m[k10 + 1] * (1 - tu) + m[k11 + 1] * tu) * tv;
          if (!(col >= 0 && row >= 0 && col < R.W && row < R.H)) continue;
          const bx = (col - bx0) * kx - 0.5, by = (row - by0) * ky - 0.5;
          let x0 = Math.floor(bx), y0 = Math.floor(by); const fx = bx - x0, fy = by - y0;
          const xA = Math.max(0, Math.min(ow - 1, x0)), xB = Math.max(0, Math.min(ow - 1, x0 + 1));
          const yA = Math.max(0, Math.min(oh - 1, y0)), yB = Math.max(0, Math.min(oh - 1, y0 + 1));
          const p00 = (yA * ow + xA) * nch, p01 = (yA * ow + xB) * nch, p10 = (yB * ow + xA) * nch, p11 = (yB * ow + xB) * nch;
          const o = (j * 256 + i) * 4;
          let r, g, b;
          if (valid(p00) && valid(p01) && valid(p10) && valid(p11)) {
            const w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy;
            r = d[p00] * w00 + d[p01] * w01 + d[p10] * w10 + d[p11] * w11;
            g = d[p00 + 1] * w00 + d[p01 + 1] * w01 + d[p10 + 1] * w10 + d[p11 + 1] * w11;
            b = d[p00 + 2] * w00 + d[p01 + 2] * w01 + d[p10 + 2] * w10 + d[p11 + 2] * w11;
          } else {
            const pn = (fy < 0.5 ? (fx < 0.5 ? p00 : p01) : (fx < 0.5 ? p10 : p11));
            if (!valid(pn)) continue;
            r = d[pn]; g = d[pn + 1]; b = d[pn + 2];
          }
          if (to8) { r = to8[0](r); g = to8[1](g); b = to8[2](b); }
          out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255; any = true;
        }
      }
      if (any) res[ti].rgba = out;
    });
    return res;
  }
  async function renderTile(R, def, z, x, y, opts) { return (await renderRow(R, def, z, y, x, x, opts))[0].rgba; }

  // Thu nhỏ 4 ô con vào ô cha (trung bình 2×2, có trọng số độ trong suốt)
  function addChild(par, rgba, qx, qy) {
    const ox = qx * 128, oy = qy * 128;
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
      let sa = 0, sr = 0, sg = 0, sb = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const p = ((2 * j + dy) * 256 + 2 * i + dx) * 4, al = rgba[p + 3];
        if (!al) continue; sa += al; sr += rgba[p] * al; sg += rgba[p + 1] * al; sb += rgba[p + 2] * al;
      }
      if (!sa) continue;
      const o = ((oy + j) * 256 + ox + i) * 4;
      par[o] = sr / sa; par[o + 1] = sg / sa; par[o + 2] = sb / sa; par[o + 3] = sa / 4;
    }
  }

  // Cắt toàn bộ ảnh thành ô từ zmax xuống zmin. Ảnh gốc chỉ đọc một lần ở zmax, các zoom nhỏ hơn thu nhỏ từ ô con.
  // onTile(z, x, y, rgba) – async; onProgress(tỉ lệ 0..1)
  async function tiles(R, def, zmin, zmax, onTile, onProgress, signal) {
    const t = transformer(R, def), b = boundsWGS(R, def);
    const [tx0, ty0, tx1, ty1] = tileRange(b, zmax);
    const acc = {}; // acc[z] = Map(x → rgba) của hàng ô cha đang gom
    const emit = async (z, x, y, rgba) => {
      if (z >= zmin) await onTile(z, x, y, rgba);
      if (z - 1 >= zmin) { const m = acc[z - 1] || (acc[z - 1] = new Map()); let p = m.get(x >> 1); if (!p) { p = new Uint8ClampedArray(256 * 256 * 4); m.set(x >> 1, p); } addChild(p, rgba, x & 1, y & 1); }
    };
    const rowDone = async (z, y, last) => {
      if (z - 1 < zmin || !((y & 1) || last)) return;
      const m = acc[z - 1] || new Map(); acc[z - 1] = new Map();
      for (const x of [...m.keys()].sort((a, c) => a - c)) await emit(z - 1, x, y >> 1, m.get(x));
      await rowDone(z - 1, y >> 1, last);
    };
    // số ô mỗi lần đọc: ảnh dạng dải (strip) đọc cả hàng để khỏi giải nén lặp lại
    const per = R.tiled ? 16 : 1e9;
    const nb = R.mode === 'rgb' ? 4 : 4, bytes = R.bits > 8 ? (R.bits / 8) : 1;
    for (let y = ty0; y <= ty1; y++) {
      if (signal && signal.aborted) throw new Error('Đã dừng');
      for (let xa = tx0; xa <= tx1; xa += per) {
        let xb = Math.min(tx1, xa + per - 1);
        // giới hạn bộ nhớ ~256 MB cho mỗi lần đọc
        const maxT = Math.max(1, Math.floor(256e6 / (512 * 512 * nb * bytes)));
        for (let xs = xa; xs <= xb; xs += maxT) {
          const row = await renderRow(R, def, zmax, y, xs, Math.min(xb, xs + maxT - 1), { t, noMem: true });
          for (const it of row) if (it.rgba) await emit(zmax, it.x, y, it.rgba);
        }
      }
      await rowDone(zmax, y, y === ty1);
      onProgress && onProgress((y - ty0 + 1) / (ty1 - ty0 + 1));
    }
  }

  const api = { open, crsFromKeys, crsFromWKT, buildPreview, computeStats, boundsWGS, footprint, groundRes, estimate, tileRange, renderTile, renderRow, tiles, presets, VNT };
  root.RasterTiles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
