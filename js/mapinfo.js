/* LN DaTeh GPS – Bộ đọc bản đồ MapInfo (TAB/MAP/DAT/ID và MIF/MID) viết bằng JavaScript thuần.
   Chạy hoàn toàn trong máy (trình duyệt hoặc Node), không gửi dữ liệu ra ngoài.
   © 2026 Trần Trọng Hùng – Giám đốc Công ty TNHH MTV Lâm nghiệp Đạ Tẻh */
(function (root) {
  'use strict';
  const VN2000_TOWGS84 = '-191.90441429,-39.30318279,-111.45032835,-0.00928836,0.01975479,-0.00427372,0.252906278';

  // ---------- Tiện ích chung ----------
  const hex = n => '#' + ((n >>> 0) & 0xffffff).toString(16).padStart(6, '0');
  const rgbHex = (r, g, b) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');

  function makeDecoder(charset) {
    const cs = String(charset || '').toLowerCase();
    let fallback = 'windows-1252';
    if (/vietnam/.test(cs)) fallback = 'windows-1258';
    else if (/utf-?8/.test(cs)) fallback = 'utf-8';
    let utf8, fb;
    try { utf8 = new TextDecoder('utf-8', { fatal: true }); } catch (e) { }
    try { fb = new TextDecoder(fallback); } catch (e) { fb = new TextDecoder('latin1'); }
    return bytes => {
      if (utf8) { try { return utf8.decode(bytes); } catch (e) { } }
      return fb.decode(bytes);
    };
  }

  // ---------- Chuyển mã TCVN3 (ABC, font .VnTime) → Unicode ----------
  const TCVN3 = { 0xA1: 'Ă', 0xA2: 'Â', 0xA3: 'Ê', 0xA4: 'Ô', 0xA5: 'Ơ', 0xA6: 'Ư', 0xA7: 'Đ', 0xA8: 'ă', 0xA9: 'â', 0xAA: 'ê', 0xAB: 'ô', 0xAC: 'ơ', 0xAD: 'ư', 0xAE: 'đ',
    0xB5: 'à', 0xB6: 'ả', 0xB7: 'ã', 0xB8: 'á', 0xB9: 'ạ', 0xBB: 'ằ', 0xBC: 'ẳ', 0xBD: 'ẵ', 0xBE: 'ắ', 0xC6: 'ặ',
    0xC7: 'ầ', 0xC8: 'ẩ', 0xC9: 'ẫ', 0xCA: 'ấ', 0xCB: 'ậ', 0xCC: 'è', 0xCE: 'ẻ', 0xCF: 'ẽ', 0xD0: 'é', 0xD1: 'ẹ',
    0xD2: 'ề', 0xD3: 'ể', 0xD4: 'ễ', 0xD5: 'ế', 0xD6: 'ệ', 0xD7: 'ì', 0xD8: 'ỉ', 0xDC: 'ĩ', 0xDD: 'í', 0xDE: 'ị',
    0xDF: 'ò', 0xE1: 'ỏ', 0xE2: 'õ', 0xE3: 'ó', 0xE4: 'ọ', 0xE5: 'ồ', 0xE6: 'ổ', 0xE7: 'ỗ', 0xE8: 'ố', 0xE9: 'ộ',
    0xEA: 'ờ', 0xEB: 'ở', 0xEC: 'ỡ', 0xED: 'ớ', 0xEE: 'ợ', 0xEF: 'ù', 0xF1: 'ủ', 0xF2: 'ũ', 0xF3: 'ú', 0xF4: 'ụ',
    0xF5: 'ừ', 0xF6: 'ử', 0xF7: 'ữ', 0xF8: 'ứ', 0xF9: 'ự', 0xFA: 'ỳ', 0xFB: 'ỷ', 0xFC: 'ỹ', 0xFD: 'ý', 0xFE: 'ỵ' };
  // Chuỗi đã giải mã theo Windows-1252/Latin-1: mã ký tự 0xA1–0xFE trùng với byte gốc
  function tcvn3(str) { return typeof str !== 'string' ? str : str.replace(/[¡-þ]/g, c => TCVN3[c.charCodeAt(0)] || c); }
  // Đoán dữ liệu có phải TCVN3: có các ký tự đặc trưng (§ = Đ, © = â, ª = ê, ¬ = ơ, ­ = ư, ¨ = ă, ¾ = ắ …) xen giữa chữ thường
  function looksTCVN3(strings) {
    let hit = 0, n = 0;
    for (const s of strings) { if (typeof s !== 'string') continue; n++; if (/[a-z][¨-®µ-¾Æ-þ]|[§©ª®]/.test(s) && !/[Ā-￿]/.test(s)) hit++; }
    return n > 0 && hit / n > 0.05;
  }

  // ---------- Hệ tọa độ ----------
  // Trả về {proj4, label, projected}. Nhận dạng VN2000 theo tham số dịch chuyển datum.
  function buildCRS(o) {
    // o: {projId, datumShift:[dx,dy,dz,...], datumId, ellipsoid, params:[...], units}
    const sh = o.datumShift || [];
    const isVN2000 = Math.abs((sh[0] || 0) + 191.904) < 0.5 && Math.abs((sh[1] || 0) + 39.303) < 0.5;
    const isWGS = (o.datumId === 104) || (!isVN2000 && sh.every(v => !v) && (o.ellipsoid === 28 || o.datumId === 104 || o.ellipsoid == null));
    let datum, dname;
    if (isVN2000) { datum = '+ellps=WGS84 +towgs84=' + VN2000_TOWGS84; dname = 'VN2000'; }
    else if (isWGS) { datum = '+datum=WGS84'; dname = 'WGS84'; }
    else if (sh.some(v => v)) { datum = '+ellps=WGS84 +towgs84=' + sh.slice(0, 3).join(','); dname = 'datum riêng (' + sh.slice(0, 3).map(v => +(+v).toFixed(2)).join(', ') + ')'; }
    else { datum = '+datum=WGS84'; dname = 'không rõ datum – coi như WGS84'; }
    const p = o.params || [];
    if (o.projId === 1) return { proj4: '+proj=longlat ' + datum + ' +no_defs', label: dname + ' – Kinh/Vĩ độ', projected: false };
    if (o.projId === 8 || o.projId === 24) {
      const units = o.units === 1 ? 'km' : 'm';
      const lon0 = +p[0], k = +p[2];
      let label = dname + ` TM KTT ${fmtDeg(lon0)}, k=${k}`;
      if (isVN2000 && Math.abs(k - 0.9999) < 1e-9) label = `VN2000 múi 3° KTT ${fmtDeg(lon0)}`;
      if (isVN2000 && Math.abs(k - 0.9996) < 1e-9) label = `VN2000 UTM múi 6° KTT ${fmtDeg(lon0)}`;
      if (!isVN2000 && datum === '+datum=WGS84' && Math.abs(k - 0.9996) < 1e-9 && +p[3] === 500000) label = `WGS84 UTM múi ${Math.round((lon0 + 183) / 6)}N (KTT ${fmtDeg(lon0)})`;
      return { proj4: `+proj=tmerc +lat_0=${+p[1] || 0} +lon_0=${lon0} +k=${k} +x_0=${+p[3] || 0} +y_0=${+p[4] || 0} ${datum} +units=${units} +no_defs`, label, projected: true };
    }
    if (o.projId === 0) return { proj4: null, label: 'NonEarth (không có hệ tọa độ) – cần chọn hệ VN2000', projected: true, unknown: true };
    return { proj4: null, label: 'Phép chiếu MapInfo số ' + o.projId + ' chưa hỗ trợ – cần chọn hệ tọa độ', projected: true, unknown: true };
  }
  function fmtDeg(v) { const d = Math.floor(v + 1e-9), m = Math.round((v - d) * 60); return d + '°' + String(m).padStart(2, '0') + '′'; }

  // ---------- Hình học: ghép vòng thành đa giác (vòng nào nằm trong vòng nào) ----------
  function ringArea(r) { let a = 0; for (let i = 0, n = r.length; i < n - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a / 2; }
  function inRing(pt, r) {
    let c = false; const x = pt[0], y = pt[1];
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }
  function closeRing(r) { if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([r[0][0], r[0][1]]); return r; }
  function ringsToPolygons(rings) {
    rings = rings.filter(r => r.length >= 3).map(closeRing);
    if (!rings.length) return null;
    const info = rings.map((r, i) => ({ r, i, a: Math.abs(ringArea(r)) })).sort((a, b) => b.a - a.a);
    const polys = [];
    info.forEach((cur, k) => {
      let parent = null;
      for (let j = k - 1; j >= 0; j--) {
        const p = info[j];
        if (p.a > cur.a && inRing(midPoint(cur.r), p.r)) { parent = p; break; }
      }
      if (parent && parent.poly) { parent.poly.push(cur.r); cur.hole = true; }
      else { cur.poly = [cur.r]; cur.poly.i = cur.i; polys.push(cur.poly); }
    });
    polys.sort((a, b) => a.i - b.i);
    polys.forEach(p => { const o = p[0]; const h = p.slice(1).sort((a, b) => rings.indexOf(a) - rings.indexOf(b)); p.length = 1; p.push(...h); });
    return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
  }
  // điểm đại diện của vòng (trung điểm cạnh đầu, tránh trùng đỉnh chung giữa 2 vòng)
  function midPoint(r) { return [(r[0][0] + r[1][0]) / 2, (r[0][1] + r[1][1]) / 2]; }

  function ellipseRing(x1, y1, x2, y2, n) {
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2, r = [];
    for (let i = 0; i <= n; i++) { const t = 2 * Math.PI * i / n; r.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
    return r;
  }
  const rectRing = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];

  // ---------- Đọc file .TAB (định nghĩa bảng) ----------
  function parseTAB(text) {
    const t = { fields: [], charset: '', type: '' };
    const cs = text.match(/!charset\s+(\S+)/i); if (cs) t.charset = cs[1];
    const ty = text.match(/^\s*Type\s+(\w+)(?:\s+Charset\s+"([^"]*)")?/im);
    if (ty) { t.type = ty[1].toUpperCase(); if (ty[2]) t.charset = ty[2]; }
    const fm = text.match(/Fields\s+(\d+)\s*\r?\n([\s\S]*)/i);
    if (fm) {
      const lines = fm[2].split(/\r?\n/);
      for (let i = 0, n = +fm[1]; i < lines.length && t.fields.length < n; i++) {
        const m = lines[i].match(/^\s*(?:"([^"]+)"|(\S+))\s+(\w+)\s*(?:\(\s*(\d+)\s*(?:,\s*(\d+))?\s*\))?/);
        if (m) t.fields.push({ name: m[1] || m[2], type: m[3].toLowerCase(), width: +m[4] || 0, dec: +m[5] || 0 });
      }
    }
    const fn = text.match(/^\s*File\s+"([^"]+)"/im); if (fn) t.file = fn[1];
    return t;
  }

  // ---------- Đọc .DAT / .DBF ----------
  function readDAT(buf, tabFields, decode) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const n = dv.getUint32(4, true), hl = dv.getUint16(8, true), rl = dv.getUint16(10, true);
    const fd = [];
    for (let o = 32; o < hl - 1 && u8[o] !== 0x0d; o += 32) {
      let name = ''; for (let i = 0; i < 11 && u8[o + i]; i++) name += String.fromCharCode(u8[o + i]);
      fd.push({ name, code: String.fromCharCode(u8[o + 11]), len: u8[o + 16], dec: u8[o + 17] });
    }
    const NATIVE = { C: 'char', N: 'decimal', I: 'integer', S: 'smallint', F: 'float', L: 'logical', D: 'date' };
    const native = tabFields === 'native'; if (native) tabFields = fd.map(f => ({ name: f.name, type: NATIVE[f.code] || 'char' }));
    const types = fd.map((f, i) => {
      const tf = tabFields && tabFields[i];
      return { name: tf ? tf.name : f.name, type: tf ? tf.type : ({ C: 'char', N: 'decimal', F: 'float', L: 'logical', D: 'date' }[f.code] || 'char'), len: f.len, dbf: !tabFields };
    });
    const rows = [];
    for (let r = 0; r < n; r++) {
      let o = hl + r * rl;
      if (o + rl > buf.byteLength) break;
      const deleted = u8[o] === 0x2a; o++;
      const row = {};
      types.forEach(f => {
        let v = null;
        const b = u8.subarray(o, o + f.len);
        switch (f.dbf ? (f.type === 'date' ? 'dbfdate' : f.type === 'char' ? 'char' : 'decimal') : f.type) {
          case 'integer': v = dv.getInt32(o, true); break;
          case 'smallint': v = dv.getInt16(o, true); break;
          case 'largeint': v = Number(dv.getBigInt64(o, true)); break;
          case 'float': v = dv.getFloat64(o, true); break;
          case 'logical': v = b[0] === 84 || b[0] === 116 || b[0] === 1 ? true : b[0] ? false : null; break;
          case 'date': { const d = dv.getInt32(o, true); v = d ? String(d).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : null; break; }
          case 'dbfdate': { const s = String.fromCharCode(...b).trim(); v = s ? s.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : null; break; }
          case 'decimal': case 'numeric': { const s = String.fromCharCode(...b).replace(/\0/g, '').trim(); v = s === '' ? null : +s; if (Number.isNaN(v)) v = s; break; }
          default: {
            let e = b.length; while (e > 0 && (b[e - 1] === 0 || b[e - 1] === 32)) e--;
            let s = 0; while (s < e && b[s] === 32) s++;
            v = e > s ? decode(b.subarray(s, e)) : null;
          }
        }
        row[f.name] = v;
        o += f.len;
      });
      rows.push(deleted ? null : row);
    }
    return { fields: types.map(t => ({ name: t.name, type: t.type })), rows };
  }

  // ---------- Đọc .MAP (nhị phân) ----------
  function readMAP(buf, idBuf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), N = buf.byteLength;
    const warn = new Set();
    if (dv.getInt32(0x100, true) !== 42424242) throw new Error('File .MAP không hợp lệ (sai mã nhận dạng)');
    const H = {
      ver: dv.getInt16(0x104, true), bs: dv.getInt16(0x106, true) || 512,
      firstTool: dv.getInt32(0x138, true),
      quadrant: u8[0x161], reflect: u8[0x162],
      datumId: dv.getInt16(0x16a, true), projId: u8[0x16d], ellipsoid: u8[0x16e], units: u8[0x16f],
      xs: dv.getFloat64(0x170, true), ys: dv.getFloat64(0x178, true), xd: dv.getFloat64(0x180, true), yd: dv.getFloat64(0x188, true),
      params: [0, 1, 2, 3, 4, 5].map(i => dv.getFloat64(0x190 + 8 * i, true)),
      datumShift: [0, 1, 2].map(i => dv.getFloat64(0x1c0 + 8 * i, true)).concat([0, 1, 2, 3, 4].map(i => 0x1d8 + 8 * i + 8 <= 0x200 ? dv.getFloat64(0x1d8 + 8 * i, true) : 0)),
    };
    const q = H.quadrant;
    const X = n => (q === 2 || q === 3 || q === 0) ? -(n + H.xd) / H.xs : (n - H.xd) / H.xs;
    const Y = n => (q === 3 || q === 4 || q === 0) ? -(n + H.yd) / H.ys : (n - H.yd) / H.ys;
    const P = (x, y) => [X(x), Y(y)];

    // Bảng kiểu nét/tô (tool blocks)
    const pens = [null], brushes = [null], symbols = [null];
    try {
      let blk = H.firstTool, guard = 0;
      while (blk > 0 && blk < N && guard++ < 10000) {
        const used = dv.getInt16(blk + 2, true), next = dv.getInt32(blk + 4, true);
        let o = blk + 8; const end = blk + 8 + used;
        while (o < end) {
          const t = u8[o];
          if (t === 1) { const w = u8[o + 5], pat = u8[o + 6], pw = u8[o + 7]; pens.push({ width: w || Math.max(1, Math.round(pw / 10)), pattern: pat, color: rgbHex(u8[o + 8], u8[o + 9], u8[o + 10]) }); o += 11; }
          else if (t === 2) { brushes.push({ pattern: u8[o + 5], transparent: u8[o + 6], fg: rgbHex(u8[o + 7], u8[o + 8], u8[o + 9]), bg: rgbHex(u8[o + 10], u8[o + 11], u8[o + 12]) }); o += 13; }
          else if (t === 3) { o += 37; }
          else if (t === 4) { symbols.push({ no: dv.getInt16(o + 5, true), size: dv.getInt16(o + 7, true), color: rgbHex(u8[o + 10], u8[o + 11], u8[o + 12]) }); o += 13; }
          else break;
        }
        blk = next;
      }
    } catch (e) { warn.add('Không đọc được bảng màu: ' + e.message); }

    // Đọc dòng tọa độ trải qua nhiều khối toạ độ nối tiếp nhau
    function coordReader(ptr) {
      let pos = ptr, blk = Math.floor(ptr / H.bs) * H.bs;
      function ensure(n) {
        const end = blk + 8 + dv.getInt16(blk + 2, true);
        if (pos + n > end) {
          const next = dv.getInt32(blk + 4, true);
          if (!next || next >= N) throw new Error('hết dữ liệu toạ độ');
          blk = next; pos = next + 8;
        }
      }
      return {
        i16() { ensure(2); const v = dv.getInt16(pos, true); pos += 2; return v; },
        i32() { ensure(4); const v = dv.getInt32(pos, true); pos += 4; return v; },
      };
    }

    const ids = new DataView(idBuf), nObj = Math.floor(idBuf.byteLength / 4), out = []; let failed = 0;
    for (let f = 0; f < nObj; f++) {
      const off = ids.getInt32(f * 4, true);
      if (!off || off >= N) { out.push(null); continue; }
      try { out.push(readObj(off)); }
      catch (e) { warn.add('Đối tượng #' + (f + 1) + ': ' + e.message); out.push(null); failed++; }
    }

    function readObj(off) {
      const type = u8[off];
      if (!type) return null;
      const comp = type % 3 === 1;
      const blk = Math.floor(off / H.bs) * H.bs;
      const cx = dv.getInt32(blk + 4, true), cy = dv.getInt32(blk + 8, true);
      let o = off + 5;
      const i16 = () => { const v = dv.getInt16(o, true); o += 2; return v; };
      const i32 = () => { const v = dv.getInt32(o, true); o += 4; return v; };
      const byte = () => u8[o++];
      const xy = () => comp ? [i16() + cx, i16() + cy] : [i32(), i32()];
      const style = {};
      const pen = id => { const p = pens[id]; if (p) { style.stroke = p.color; style.weight = p.width; } };
      const brush = id => { const b = brushes[id]; if (b) { style.fill = b.fg; style.brush = b.pattern; if (b.pattern === 1) style.noFill = true; } };
      const T = type;
      // Điểm
      if (T === 0x01 || T === 0x02 || T === 0x28 || T === 0x29 || T === 0x2b || T === 0x2c) {
        const p = xy(); const sid = byte(); const s = symbols[sid]; if (s) style.color = s.color;
        if (T === 0x28 || T === 0x29) { o += 1; const sz = byte(); o++; const rgb = [byte(), byte(), byte()]; style.color = rgbHex(...rgb); }
        return { geometry: { type: 'Point', coordinates: P(...p) }, style };
      }
      // Đoạn thẳng
      if (T === 0x04 || T === 0x05) {
        const a = xy(), b = xy(); pen(byte());
        return { geometry: { type: 'LineString', coordinates: [P(...a), P(...b)] }, style };
      }
      // Đường gấp khúc / vùng / đa đường
      const isPline = T === 0x07 || T === 0x08;
      const isMulti = T === 0x25 || T === 0x26 || T === 0x31 || T === 0x32 || T === 0x40 || T === 0x41;
      const isRegion = T === 0x0d || T === 0x0e || T === 0x2e || T === 0x2f || T === 0x3d || T === 0x3e;
      if (isPline || isMulti || isRegion) {
        const v450 = T >= 0x2e; const v800 = T >= 0x3d;
        const cptr = i32(); let csize = i32(); if (csize & 0x80000000) csize &= 0x7fffffff;
        let nsec = 1;
        if (!isPline) nsec = v800 ? i32() : i16(); // số phần: int16 (V300/V450), int32 chỉ từ V800 – theo GDAL/mitab
        if (v800) o += 33;
        let orgX = cx, orgY = cy;
        if (comp) { i16(); i16(); orgX = i32(); orgY = i32(); o += 8; } else { i32(); i32(); o += 16; }
        pen(byte()); if (isRegion) brush(byte());
        const rd = coordReader(cptr);
        const vtx = () => comp ? [rd.i16() + orgX, rd.i16() + orgY] : [rd.i32(), rd.i32()];
        if (isPline) {
          const np = Math.round(csize / (comp ? 4 : 8));
          const pts = []; for (let i = 0; i < np; i++) pts.push(P(...vtx()));
          return { geometry: { type: 'LineString', coordinates: pts }, style };
        }
        const secs = [];
        for (let s = 0; s < nsec; s++) {
          const nv = v450 ? rd.i32() : rd.i16(); const nh = rd.i16(); // V450+: số đỉnh int32, số lỗ int16
          if (comp) { rd.i16(); rd.i16(); rd.i16(); rd.i16(); } else { rd.i32(); rd.i32(); rd.i32(); rd.i32(); }
          const doff = rd.i32();
          secs.push({ nv, nh, doff });
        }
        // Vị trí đỉnh của từng phần tính theo dataOffset (quy về kích thước không nén: 24 byte/phần V300, 28 byte V450; 8 byte/đỉnh)
        // dataOffset nhỏ nhất ứng với đỉnh đầu tiên ngay sau phần đầu các phần
        const d0 = Math.min(...secs.map(s => s.doff));
        secs.forEach(s => { s.start = Math.max(0, Math.round((s.doff - d0) / 8)); });
        const total = Math.max(...secs.map(s => s.start + s.nv));
        const all = []; for (let i = 0; i < total; i++) all.push(P(...vtx()));
        const parts = secs.map(s => all.slice(s.start, s.start + s.nv));
        if (isRegion) return { geometry: ringsToPolygons(parts), style };
        const lines = parts.filter(p => p.length >= 2);
        return { geometry: lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines }, style };
      }
      // Hình chữ nhật / chữ nhật bo góc / elip → vùng
      if (T === 0x13 || T === 0x14 || T === 0x16 || T === 0x17 || T === 0x19 || T === 0x1a) {
        if (T === 0x16 || T === 0x17) { comp ? (i16(), i16()) : (i32(), i32()); }
        const a = xy(), b = xy(); pen(byte()); brush(byte());
        const [x1, y1] = P(...a), [x2, y2] = P(...b);
        const ring = (T === 0x19 || T === 0x1a) ? ellipseRing(x1, y1, x2, y2, 72) : rectRing(x1, y1, x2, y2);
        return { geometry: { type: 'Polygon', coordinates: [ring] }, style };
      }
      if (T === 0x10 || T === 0x11) { warn.add('Bỏ qua đối tượng chữ (Text) – chỉ giữ thuộc tính'); return null; }
      if (T === 0x0a || T === 0x0b) { warn.add('Bỏ qua cung tròn (Arc)'); return null; }
      warn.add('Bỏ qua kiểu đối tượng MapInfo chưa hỗ trợ (mã ' + T + ')');
      return null;
    }

    return { header: H, objects: out, failed, warnings: [...warn], crs: buildCRS({ projId: H.projId, datumShift: H.datumShift, datumId: H.datumId, ellipsoid: H.ellipsoid, params: H.params, units: H.units }) };
  }

  // ---------- Đọc bộ TAB ----------
  // files: { 'ten.tab': ArrayBuffer, 'ten.map': ..., 'ten.dat': ..., 'ten.id': ... } (không phân biệt hoa thường)
  function readTABSet(files, base) {
    const get = ext => { const k = Object.keys(files).find(n => n.toLowerCase() === (base + '.' + ext).toLowerCase()); return k ? files[k] : null; };
    const tabBuf = get('tab');
    // Thiếu .TAB: vẫn đọc được từ .MAP/.ID (hình học, hệ tọa độ) và .DAT (tên, kiểu trường lấy từ đầu file .DAT)
    const tab = tabBuf ? parseTAB(new TextDecoder('latin1').decode(tabBuf)) : { type: 'NATIVE', charset: 'WindowsLatin1', fields: 'native', synth: true };
    if (tab.type === 'RASTER') throw new Error('Đây là ảnh nền raster MapInfo (không phải lớp bản đồ vector) – dùng Công cụ MBTiles cho ảnh');
    if (tab.type && tab.type !== 'NATIVE' && tab.type !== 'DBF') throw new Error('Bảng MapInfo kiểu ' + tab.type + ' chưa hỗ trợ (chỉ NATIVE/DBF). Hãy mở trong MapInfo và Save Copy As… hoặc xuất MIF/MID');
    const decode = makeDecoder(tab.charset);
    let dat = null;
    if (tab.type === 'DBF') { const k = Object.keys(files).find(n => /\.dbf$/i.test(n) && n.toLowerCase().startsWith(base.toLowerCase())); if (k) dat = readDAT(files[k], null, decode); }
    else { const d = get('dat'); if (d) dat = readDAT(d, tab.fields, decode); }
    const mapBuf = get('map'), idBuf = get('id');
    if (!mapBuf || !idBuf) throw new Error('Thiếu file .MAP hoặc .ID (bảng không có hình học?)');
    const m = readMAP(mapBuf, idBuf);
    const warnings = m.warnings.slice();
    if (tab.synth) warnings.push('Không có file .TAB – đã đọc trực tiếp .MAP/.DAT/.ID. Nên chọn kèm file .TAB để chắc chắn đúng tên, kiểu trường và bảng mã.');
    if (!dat) warnings.push('Thiếu file .DAT – không có thuộc tính');
    const n = Math.max(m.objects.length, dat ? dat.rows.length : 0), features = [];
    for (let i = 0; i < n; i++) {
      const row = dat ? dat.rows[i] : {};
      if (dat && dat.rows[i] === null) continue; // dòng đã xoá
      const ob = m.objects[i];
      if (!ob || !ob.geometry) continue;
      features.push({ props: row || {}, geometry: ob.geometry, style: ob.style || {} });
    }
    const nGeom = m.objects.filter(Boolean).length;
    if (m.failed || !nGeom) warnings.push(`Đọc được ${features.length}/${n} dòng có hình học (${m.failed} đối tượng lỗi). Cách khắc phục: trong MapInfo chọn Table → Maintenance → Pack Table (hoặc File → Save Copy As… ra bảng mới), rồi chuyển lại; hoặc Table → Export… sang .MIF và kéo-thả file .MIF + .MID vào công cụ.`);
    return { name: base, fields: dat ? dat.fields : (Array.isArray(tab.fields) ? tab.fields : []), features, crs: m.crs, charset: tab.charset, warnings, total: n };
  }

  // ---------- Đọc MIF/MID ----------
  function csvSplit(line, delim) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === delim) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }
  function parseCoordSys(s) {
    if (!s) return { projId: 0 };
    if (/NonEarth/i.test(s)) return { projId: 0 };
    const m = s.match(/Projection\s+([\d.,\s\-"\w]+?)(?:\s+Bounds|\s*$)/i);
    if (!m) return { projId: 0 };
    const toks = m[1].split(',').map(t => t.trim().replace(/^"|"$/g, ''));
    const projId = +toks[0] % 1000; // bỏ cờ affine/bounds (1000/2000/3000)
    const datumId = +toks[1];
    let i = 2, datumShift = [0, 0, 0];
    if (datumId === 999) { i = 3; datumShift = toks.slice(3, 6).map(Number); i = 6; }
    else if (datumId === 9999) { datumShift = toks.slice(3, 10).map(Number); i = 11; }
    const out = { projId, datumId, datumShift, ellipsoid: datumId >= 999 ? +toks[2] : null };
    if (projId === 1) return out;
    out.units = /^km$/i.test(toks[i]) ? 1 : 7;
    out.params = toks.slice(i + 1).map(Number);
    return out;
  }

  function readMIF(mifText, midText) {
    const L = mifText.split(/\r?\n/);
    let i = 0, delim = '\t', charset = '', coordsys = '';
    const fields = [];
    for (; i < L.length; i++) {
      const s = L[i].trim();
      let m;
      if ((m = s.match(/^Delimiter\s+"(.)"/i))) delim = m[1];
      else if ((m = s.match(/^Charset\s+"([^"]*)"/i))) charset = m[1];
      else if (/^CoordSys/i.test(s)) coordsys = s;
      else if ((m = s.match(/^Columns\s+(\d+)/i))) {
        const n = +m[1];
        for (let k = 0; k < n; k++) { i++; const f = L[i].trim().match(/^(?:"([^"]+)"|(\S+))\s+(\w+)/); if (f) fields.push({ name: f[1] || f[2], type: f[3].toLowerCase() }); }
      }
      else if (/^Data\b/i.test(s)) { i++; break; }
    }
    const crs = buildCRS(parseCoordSys(coordsys));
    const warn = new Set();
    // thuộc tính
    let rows = [];
    if (midText != null) {
      rows = midText.split(/\r?\n/).filter((l, k, a) => !(k === a.length - 1 && l === '')).map(l => {
        const v = csvSplit(l, delim), r = {};
        fields.forEach((f, k) => {
          let x = v[k] == null ? null : v[k].trim();
          if (x === '') x = null;
          else if (/^(integer|smallint|largeint|float|decimal)$/.test(f.type)) { const n = +x; if (!Number.isNaN(n)) x = n; }
          r[f.name] = x;
        });
        return r;
      });
    }
    // hình học
    const toks = [];
    const objs = [];
    const num = () => { while (i < L.length) { if (toks.length) return +toks.shift(); const s = L[i++].trim(); if (s) toks.push(...s.split(/\s+/)); } return NaN; };
    const pt = () => { const x = num(), y = num(); return [x, y]; };
    let cur = null;
    while (i < L.length) {
      const s = L[i].trim(); i++;
      if (!s) continue;
      const w = s.split(/\s+/), k = w[0].toLowerCase();
      if (k === 'none') { cur = { geometry: null, style: {} }; objs.push(cur); continue; }
      if (k === 'point') { cur = { geometry: { type: 'Point', coordinates: [+w[1], +w[2]] }, style: {} }; objs.push(cur); continue; }
      if (k === 'line') { cur = { geometry: { type: 'LineString', coordinates: [[+w[1], +w[2]], [+w[3], +w[4]]] }, style: {} }; objs.push(cur); continue; }
      if (k === 'pline') {
        const multi = /multiple/i.test(w[1] || '');
        const nsec = multi ? +w[2] : 1;
        const parts = [];
        for (let s2 = 0; s2 < nsec; s2++) {
          let np;
          if (!multi && w[1]) np = +w[1]; else np = num();
          const r = []; for (let p = 0; p < np; p++) r.push(pt()); parts.push(r);
        }
        cur = { geometry: parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts }, style: {} }; objs.push(cur); continue;
      }
      if (k === 'region') {
        const nr = +w[1], rings = [];
        for (let r = 0; r < nr; r++) { const np = num(); const ring = []; for (let p = 0; p < np; p++) ring.push(pt()); rings.push(ring); }
        cur = { geometry: ringsToPolygons(rings), style: {} }; objs.push(cur); continue;
      }
      if (k === 'rect' || k === 'roundrect' || k === 'ellipse') {
        toks.length = 0; toks.push(...w.slice(1));
        const a = pt(), b = pt(); if (k === 'roundrect') num();
        cur = { geometry: { type: 'Polygon', coordinates: [k === 'ellipse' ? ellipseRing(a[0], a[1], b[0], b[1], 72) : rectRing(a[0], a[1], b[0], b[1])] }, style: {} }; objs.push(cur); continue;
      }
      if (k === 'multipoint') {
        const np = +w[1], pts = []; for (let p = 0; p < np; p++) pts.push(pt());
        cur = { geometry: { type: 'MultiPoint', coordinates: pts }, style: {} }; objs.push(cur); continue;
      }
      if (k === 'arc' || k === 'text' || k === 'collection') {
        warn.add('Bỏ qua đối tượng ' + w[0] + ' (chưa hỗ trợ)');
        cur = { geometry: null, style: {} }; objs.push(cur);
        if (k === 'text') i++; // dòng toạ độ của chữ
        continue;
      }
      // dòng kiểu
      let m;
      if (cur && (m = s.match(/^Pen\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i))) { const wv = +m[1]; cur.style.weight = wv > 10 ? Math.max(1, Math.round((wv - 10) / 10)) : wv || 1; cur.style.stroke = hex(+m[3]); continue; }
      if (cur && (m = s.match(/^Brush\s*\(\s*(\d+)\s*,\s*(\d+)/i))) { cur.style.brush = +m[1]; cur.style.fill = hex(+m[2]); if (+m[1] === 1) cur.style.noFill = true; continue; }
      if (cur && (m = s.match(/^Symbol\s*\(\s*\d+\s*,\s*(\d+)/i))) { cur.style.color = hex(+m[1]); continue; }
      if (cur && (m = s.match(/^Symbol\s*\(\s*"[^"]*"\s*,\s*(\d+)/i))) { cur.style.color = hex(+m[1]); continue; }
    }
    const features = [];
    const n = Math.max(objs.length, rows.length);
    for (let k = 0; k < n; k++) { const ob = objs[k]; if (ob && ob.geometry) features.push({ props: rows[k] || {}, geometry: ob.geometry, style: ob.style }); }
    // giải mã ký tự đã được TextDecoder lo khi đọc file
    return { fields, features, crs, charset, warnings: [...warn], total: n };
  }

  // =====================================================================
  // ---------- GHI file MapInfo MIF/MID (từ GeoJSON WGS84) ----------
  // =====================================================================
  const TCVN3_REV = {}; Object.keys(TCVN3).forEach(b => { TCVN3_REV[TCVN3[b]] = +b; });
  const stripVN = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  // Mã hoá chuỗi thành byte theo bảng mã chọn
  function encoder(charset) {
    if (charset === 'utf8') { const te = new TextEncoder(); return s => te.encode(s); }
    return s => {
      s = String(s).normalize('NFC'); const out = [];
      for (const ch of s) {
        const c = ch.codePointAt(0);
        if (c < 0x80) { out.push(c); continue; }
        if (charset === 'tcvn3') {
          let b = TCVN3_REV[ch];
          if (b == null) { const lo = ch.toLowerCase(); if (lo !== ch && TCVN3_REV[lo] != null && !'ăâêôơưđ'.includes(lo)) b = TCVN3_REV[lo]; } // TCVN3 không có chữ hoa có dấu thanh
          if (b != null) { out.push(b); continue; }
        }
        const a = stripVN(ch); for (const x of a) { const k = x.codePointAt(0); out.push(k < 0x80 ? k : 0x3f); }
      }
      return Uint8Array.from(out);
    };
  }
  // Dòng CoordSys MapInfo từ chuỗi proj4
  function mifCoordSys(def) {
    const g = k => { const m = def.match(new RegExp('\\+' + k + '=([^ ]+)')); return m ? m[1] : null; };
    const tw = g('towgs84');
    const vn = tw && Math.abs(parseFloat(tw) + 191.904) < 0.5;
    const datum = vn ? '9999, 28, -191.90441429, -39.30318279, -111.45032835, 0.00928836, -0.01975479, 0.00427372, 0.252906278, 0' : '104';
    if (/\+proj=longlat/.test(def)) return { line: 'CoordSys Earth Projection 1, ' + datum, geo: true };
    let lon0, k, fe = +(g('x_0') || 0), fn = +(g('y_0') || 0), lat0 = +(g('lat_0') || 0);
    if (/\+proj=utm/.test(def)) { const z = +g('zone'); lon0 = z * 6 - 183; k = 0.9996; fe = 500000; fn = /\+south/.test(def) ? 10000000 : 0; }
    else { lon0 = +g('lon_0'); k = +(g('k') || g('k_0') || 1); }
    return { line: `CoordSys Earth Projection 8, ${datum}, "m", ${lon0}, ${lat0}, ${k}, ${fe}, ${fn} Bounds (-1000000, -1000000) (3000000, 4000000)`, geo: false };
  }
  // Tên trường hợp lệ MapInfo: không dấu, chữ/số/_ , ≤ 31 ký tự, không bắt đầu bằng số, không trùng
  function fieldNames(keys) {
    const used = new Set(), out = {};
    keys.forEach(k => {
      let n = stripVN(String(k)).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'truong';
      if (/^[0-9]/.test(n)) n = 'f_' + n;
      n = n.slice(0, 31); let b = n, i = 2;
      while (used.has(n.toLowerCase())) { const sfx = '_' + i++; n = b.slice(0, 31 - sfx.length) + sfx; }
      used.add(n.toLowerCase()); out[k] = n;
    });
    return out;
  }
  // màu theo loại đối tượng của LN DaTeh GPS
  const LOAI_COLOR = { 'Điểm': '#1e88e5', 'Đường': '#ef6c00', 'Vùng': '#2e7d32', 'Điểm mốc': '#c62828', 'Điểm kiểm tra': '#d81b60', 'Tracklog': '#7b1fa2', 'Dữ liệu nhập': '#455a64' };
  const hexInt = h => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); return m ? parseInt(m[1], 16) : null; };

  // fc: FeatureCollection WGS84; opts: { proj: chuỗi proj4 đích (dùng proj4 toàn cục), charset: 'tcvn3'|'utf8'|'ascii', proj4: hàm proj4 }
  function writeMIF(fc, opts) {
    const P4 = opts.proj4 || root.proj4;
    const cs = mifCoordSys(opts.proj);
    const tr = P4('WGS84', opts.proj);
    const dec = cs.geo ? 8 : 3;
    const enc = encoder(opts.charset);
    const fmt = v => { const s = (+v).toFixed(dec); return s.replace(/\.?0+$/, '') || '0'; };
    const T = c => { const q = tr.forward([c[0], c[1]]); return fmt(q[0]) + ' ' + fmt(q[1]); };
    const feats = (fc.features || []).filter(f => f && f.geometry);
    // Cột thuộc tính: bỏ trường nội bộ (_…) và giá trị dạng đối tượng
    const keys = [];
    feats.forEach(f => Object.keys(f.properties || {}).forEach(k => {
      const v = f.properties[k];
      if (k[0] === '_' || (v !== null && typeof v === 'object') || keys.includes(k)) return;
      keys.push(k);
    }));
    const extra = { dt_ha: 'Diện tích (ha) tính lại', dai_m: 'Chiều dài (m) tính lại' };
    const names = fieldNames(keys.concat(Object.keys(extra).filter(k => !keys.includes(k))));
    const allKeys = Object.keys(names);
    const types = {};
    allKeys.forEach(k => {
      if (extra[k] && !keys.includes(k)) { types[k] = 'Float'; return; }
      let allNum = true, allInt = true, any = false, maxLen = 1;
      feats.forEach(f => {
        const v = (f.properties || {})[k];
        if (v === null || v === undefined || v === '') return;
        any = true;
        if (typeof v === 'number' && isFinite(v)) { if (!Number.isInteger(v) || Math.abs(v) > 2147483647) allInt = false; }
        else allNum = false;
        maxLen = Math.max(maxLen, enc(String(v)).length);
      });
      types[k] = any && allNum ? (allInt ? 'Integer' : 'Float') : 'Char(' + Math.min(254, Math.max(10, maxLen)) + ')';
    });
    // Diện tích, chiều dài tính theo hệ phẳng đích (nếu đích là kinh/vĩ độ thì dùng VN2000 Lâm Đồng)
    const planar = cs.geo ? P4('WGS84', '+proj=tmerc +lat_0=0 +lon_0=107.75 +k=0.9999 +x_0=500000 +y_0=0 +ellps=WGS84 +towgs84=' + VN2000_TOWGS84 + ' +units=m +no_defs') : tr;
    const PL = r => r.map(c => planar.forward([c[0], c[1]]));
    const lenOf = r => { const p = PL(r); let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; };

    const L = [], M = [];
    L.push('Version 300', 'Charset "' + (opts.charset === 'utf8' ? 'UTF-8' : 'WindowsLatin1') + '"', 'Delimiter ","', cs.line, 'Columns ' + allKeys.length);
    allKeys.forEach(k => L.push('  ' + names[k] + ' ' + types[k]));
    L.push('Data', '');
    const openRing = r => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) ? r.slice(0, -1) : r;
    feats.forEach(f => {
      const g = f.geometry, p = f.properties || {};
      const kc = hexInt(LOAI_COLOR[p.loai]);
      const fill = hexInt(p._fill || p.fill), stroke = hexInt(p._stroke || p.stroke) ?? kc, col = hexInt(p._color || p['marker-color']) ?? kc;
      const w = Math.max(1, Math.min(7, Math.round(p._weight || p['stroke-width'] || 2)));
      const calc = {};
      const pen = c => p._weight === 0 ? '    Pen (1,1,0)' : `    Pen (${w},2,${c})`; // _weight 0 = không viền
      switch (g.type) {
        case 'Point': L.push('Point ' + T(g.coordinates), `    Symbol (35,${col != null ? col : 16711680},12)`); break;
        case 'MultiPoint': L.push('Multipoint ' + g.coordinates.length); g.coordinates.forEach(c => L.push(T(c))); L.push(`    Symbol (35,${col != null ? col : 16711680},12)`); break;
        case 'LineString': L.push('Pline ' + g.coordinates.length); g.coordinates.forEach(c => L.push(T(c))); L.push(pen(stroke != null ? stroke : 16711680)); calc.dai_m = lenOf(g.coordinates); break;
        case 'MultiLineString': L.push('Pline Multiple ' + g.coordinates.length); g.coordinates.forEach(l => { L.push('  ' + l.length); l.forEach(c => L.push(T(c))); }); L.push(pen(stroke != null ? stroke : 16711680)); calc.dai_m = g.coordinates.reduce((s, l) => s + lenOf(l), 0); break;
        case 'Polygon': case 'MultiPolygon': {
          const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
          const rings = polys.flat();
          L.push('Region ' + rings.length);
          rings.forEach(r => { const o = openRing(r); L.push('  ' + o.length); o.forEach(c => L.push(T(c))); });
          L.push(pen(stroke != null ? stroke : (fill != null ? 0 : 16711680)), fill != null ? `    Brush (2,${fill},16777215)` : '    Brush (1,0,16777215)');
          let a = 0; polys.forEach(pl => pl.forEach((r, i) => { const v = Math.abs(ringArea(PL(r))); a += i ? -v : v; }));
          calc.dt_ha = a / 10000; break;
        }
        default: L.push('none');
      }
      const vals = allKeys.map(k => {
        let v = extra[k] && !keys.includes(k) ? calc[k] : p[k];
        if (k === 'dt_ha' && v == null) v = calc.dt_ha;
        if (v === null || v === undefined || v === '') return types[k].startsWith('Char') ? '""' : '';
        if (types[k] === 'Integer') return String(Math.round(v));
        if (types[k] === 'Float') return String(+(+v).toFixed(k === 'dt_ha' ? 4 : 6));
        return '"' + String(v).replace(/[\r\n]+/g, ' ').replace(/"/g, '""') + '"';
      });
      M.push(vals.join(','));
    });
    const join = (arr) => { const parts = arr.map(s => enc(s + '\r\n')); const n = parts.reduce((s, x) => s + x.length, 0); const u = new Uint8Array(n); let o = 0; parts.forEach(x => { u.set(x, o); o += x.length; }); return u; };
    return { mif: join(L), mid: join(M), fields: allKeys.map(k => ({ src: k, name: names[k], type: types[k] })), count: feats.length };
  }

  // Gói nhiều file thành .zip (không nén) để tải về 1 lần
  function zip(files) { // files: [{name, data:Uint8Array}]
    const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
    const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = crcT[(c ^ d[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const te = new TextEncoder(), chunks = [], cen = []; let off = 0;
    const now = new Date(), dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)), dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate());
    files.forEach(f => {
      const nm = te.encode(f.name), c = crc(f.data), h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true);
      h.setUint32(14, c, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      chunks.push(new Uint8Array(h.buffer), nm, f.data);
      const e = new DataView(new ArrayBuffer(46));
      e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint16(10, 0, true); e.setUint16(12, dt, true); e.setUint16(14, dd, true);
      e.setUint32(16, c, true); e.setUint32(20, f.data.length, true); e.setUint32(24, f.data.length, true); e.setUint16(28, nm.length, true); e.setUint32(42, off, true);
      cen.push(new Uint8Array(e.buffer), nm);
      off += 30 + nm.length + f.data.length;
    });
    const cs = cen.reduce((s, x) => s + x.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cs, true); end.setUint32(16, off, true);
    return new Blob(chunks.concat(cen, [new Uint8Array(end.buffer)]), { type: 'application/zip' });
  }

  root.MapInfo = { writeMIF, mifCoordSys, zip, tcvn3, looksTCVN3, readTABSet, readMIF, parseTAB, buildCRS, ringsToPolygons, ringArea, makeDecoder, VN2000_TOWGS84 };
  if (typeof module !== 'undefined') module.exports = root.MapInfo;
})(typeof window !== 'undefined' ? window : globalThis);
