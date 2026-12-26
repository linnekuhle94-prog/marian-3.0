// Druckdateien lesen: ZIP, geslicte 3MF, STL, OBJ, 3MF, STEP. Läuft ganz im Browser.
const Model = (() => {
  const bad = msg => { const e = new Error(msg); e.user = true; return e; };
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const attr = (s, n) => { const m = s.match(new RegExp('(?:^|\\s)' + n + '="([^"]*)"')); return m ? m[1] : null; };

  /* ZIP */
  async function unzip(blob) {
    const at = Math.max(0, blob.size - 65557), tail = new DataView(await blob.slice(at).arrayBuffer());
    let e = tail.byteLength - 22; while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw bad('Diese 3MF-Datei ist beschädigt.');
    const n = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), off = tail.getUint32(e + 16, true);
    if (off === 0xffffffff) throw bad('Diese 3MF-Datei ist zu groß.');
    const dir = new DataView(await blob.slice(off, off + size).arrayBuffer()), td = new TextDecoder(), out = new Map();
    for (let i = 0, p = 0; i < n && p + 46 <= dir.byteLength; i++) {
      const nl = dir.getUint16(p + 28, true), xl = dir.getUint16(p + 30, true), cl = dir.getUint16(p + 32, true);
      const name = td.decode(new Uint8Array(dir.buffer, p + 46, nl)).replace(/\\/g, '/').replace(/^\//, '');
      out.set(name, { method: dir.getUint16(p + 10, true), csize: dir.getUint32(p + 20, true), size: dir.getUint32(p + 24, true), off: dir.getUint32(p + 42, true) });
      p += 46 + nl + xl + cl;
    }
    const stream = async name => {
      const f = out.get(name), h = new DataView(await blob.slice(f.off, f.off + 30).arrayBuffer()), s = f.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const raw = blob.slice(s, s + f.csize).stream();
      return f.method === 8 ? raw.pipeThrough(new DecompressionStream('deflate-raw')) : raw;
    };
    return { names: [...out.keys()], has: n => out.has(n), size: n => out.get(n)?.size || 0, stream, text: async n => new Response(await stream(n)).text(), blob: async n => new Response(await stream(n)).blob() };
  }
  const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
  async function zip(files) {
    const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
    for (const [name, text] of files) {
      const n = enc.encode(name), raw = text instanceof Blob ? new Uint8Array(await text.arrayBuffer()) : enc.encode(text), c = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
      const rec = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); v.setUint32(0, sig, true); let p = 4; if (extra) { v.setUint16(p, 20, true); p += 2; } v.setUint16(p, 20, true); v.setUint16(p + 2, 0x800, true); v.setUint16(p + 4, 8, true); v.setUint16(p + 8, 33, true); v.setUint32(p + 10, crc(raw), true); v.setUint32(p + 14, c.length, true); v.setUint32(p + 18, raw.length, true); v.setUint16(p + 22, n.length, true); if (extra) v.setUint32(42, off, true); return v; };
      dir.push(rec(0x02014b50, true), n); parts.push(rec(0x04034b50), n, c); off += 30 + n.length + c.length;
    }
    const size = dir.reduce((a, x) => a + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...dir, e], { type: 'model/3mf' });
  }

  const READY = 360; // Aufheizen, Leveln und Spülen vor jedem Druck, in Sekunden (Annahme für den X1C)
  /* Platten einer 3MF. Geslicte Platten bringen Gramm und Druckzeit mit (slice_info), die übrigen stehen nur im Projekt (model_settings).
     Ist gar nichts geslict, wird je Platte aus dem Modell geschätzt. null: keine Bambu-Datei oder keine Platte mit Inhalt. */
  async function plates(blob) {
    const z = await unzip(blob), find = re => z.names.find(n => re.test(n)), info = find(/^Metadata\/slice_info\.config$/i), set = find(/^Metadata\/model_settings\.config$/i), L = new Map();
    const metas = p => Object.fromEntries([...p.children].filter(m => m.localName === 'metadata').map(m => [m.getAttribute('key'), m.getAttribute('value')]));
    if (set) for (const p of xml(await z.text(set)).querySelectorAll('plate')) {
      const m = metas(p), index = +m.plater_id; if (!index) continue;
      L.set(index, { index, name: m.plater_name || '', ok: false, items: [...p.children].filter(x => x.localName === 'model_instance').map(x => { const q = metas(x); return `${q.object_id}/${q.instance_id || 0}`; }) });
    }
    if (info) for (const p of xml(await z.text(info)).querySelectorAll('plate')) {
      const m = metas(p), index = +m.index || 1, sec = +m.prediction || 0, weight = +m.weight || 0; if (!sec && !weight) continue;
      const fil = [...p.querySelectorAll('filament')].map(f => ({ type: f.getAttribute('type') || '', color: (f.getAttribute('color') || '').slice(0, 7), g: +f.getAttribute('used_g') || 0 })).filter(f => f.g > 0);
      if (!fil.length) fil.push({ type: '', color: '', g: weight });
      L.set(index, { ...L.get(index), index, ok: true, sec, fil, g: fil.reduce((a, f) => a + f.g, 0) });
    }
    let list = [...L.values()].filter(p => p.ok || p.items.length).sort((a, b) => a.index - b.index); const est = !list.some(p => p.ok);
    let cfgText = '';
    if (est) {
      if (!list.length) return null;
      const pj = find(/^Metadata\/project_settings\.config$/i); let j = {}; try { if (pj) j = JSON.parse(await z.text(pj)); } catch {}
      const obj = {}; for (const o of xml(await z.text(set)).querySelectorAll('config > object')) obj[o.getAttribute('id')] = metas(o);
      const base = printCfg(j), groups = []; // je Platte nach Filament und abweichenden Einstellungen trennen
      list.forEach((p, i) => { for (const it of p.items) { const o = obj[it.split('/')[0]] || {}, ex = Math.max(1, +o.extruder || 1), cfg = printCfg(j, o), key = i + '|' + ex + '|' + JSON.stringify(cfg); let g = groups.find(x => x.key === key); if (!g) groups.push(g = { key, i, ex, cfg, set: new Set() }); g.set.add(it); } });
      const T = await mf3(blob, groups.map(g => g.set)); for (const p of list) Object.assign(p, { g: 0, sec: 0, sup: 0, fil: [] });
      for (let k = 0; k < groups.length; k++) {
        const g = groups[k]; if (!T[k].length) continue; await new Promise(r => setTimeout(r)); const p = list[g.i], one = { ...g.cfg, dens: parseFloat([j.filament_density].flat()[g.ex - 1]) || g.cfg.dens }, r = estimate(T[k], one);
        p.g += r.g; p.sec += r.sec; p.sup += r.sup; const type = [j.filament_type].flat()[g.ex - 1] || '', color = ([j.filament_colour].flat()[g.ex - 1] || '').slice(0, 7), f = p.fil.find(x => x.ex === g.ex); f ? f.g += r.g : p.fil.push({ ex: g.ex, type, color, g: r.g });
      }
      for (const p of list) p.sec += READY; list = list.filter(p => p.g > 0); if (!list.length) return null;
      cfgText = `Schicht ${String(base.lh).replace('.', ',')} mm, ${Math.round(base.fill * 100)} % Füllung, ${base.walls} Wände, Stützen ${base.support ? 'an' : 'aus'}`;
    }
    for (const p of list) { const n = `Metadata/plate_${p.index}.png`; p.png = z.has(n) ? new Blob([await z.blob(n)], { type: 'image/png' }) : null; }
    return { est, list, cfgText, async sum(sel) { // gewählte Platten zusammenzählen
      const fil = []; let changes = 0, sec = 0; const P = list.filter(p => sel.includes(p.index)), sup = P.reduce((a, p) => a + (p.sup || 0), 0);
      for (const p of P) {
        sec += p.sec; for (const f of p.fil) { const o = fil.find(x => x.type === f.type && x.color === f.color); o ? o.g += f.g : fil.push({ ...f }); }
        const g = `Metadata/plate_${p.index}.gcode`; if (p.changes == null) p.changes = !est && p.fil.length > 1 && z.has(g) ? await countChanges(await z.stream(g)) : 0; changes += p.changes;
      }
      return { fil, sec, changes, sup, png: P[0]?.png };
    } };
  }
  // Bambu lädt Filament mit "M620 S<Nummer>A"; 255 heißt entladen. Gezählt wird jeder Wechsel zu einer anderen Nummer.
  async function countChanges(stream) {
    const r = stream.pipeThrough(new TextDecoderStream()).getReader(); let rest = '', cur = null, n = 0;
    const scan = s => { for (const m of s.matchAll(/^[ \t]*M620 S(\d+)/gm)) if (m[1] !== '255') { if (cur !== null && cur !== m[1]) n++; cur = m[1]; } };
    for (;;) { const { done, value } = await r.read(); if (done) break; const s = rest + value, k = s.lastIndexOf('\n') + 1; scan(s.slice(0, k)); rest = s.slice(k); }
    scan(rest); return n;
  }

  /* Netze: Float32Array mit 9 Zahlen je Dreieck, Maße in mm */
  function stl(buf) {
    const v = new DataView(buf), n = buf.byteLength >= 84 ? v.getUint32(80, true) : -1;
    if (n > 0 && buf.byteLength >= 84 + n * 50 && (buf.byteLength === 84 + n * 50 || !/^\s*solid/.test(new TextDecoder().decode(buf.slice(0, 80))))) {
      const t = new Float32Array(n * 9); for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) t[i * 9 + k] = v.getFloat32(84 + i * 50 + 12 + k * 4, true); return t;
    }
    const a = []; for (const m of new TextDecoder().decode(buf).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) a.push(+m[1], +m[2], +m[3]);
    return Float32Array.from(a.slice(0, a.length - a.length % 9));
  }
  function obj(text) {
    const v = [], t = [];
    for (const l of text.replace(/\\\r?\n/g, ' ').split('\n')) {
      const p = l.trim().split(/\s+/);
      if (p[0] === 'v') v.push([+p[1], +p[2], +p[3]]);
      else if (p[0] === 'f') { const f = p.slice(1).map(x => { const i = parseInt(x, 10); return v[i < 0 ? v.length + i : i - 1]; }); for (let i = 2; i < f.length; i++) if (f[0] && f[i - 1] && f[i]) t.push(...f[0], ...f[i - 1], ...f[i]); }
    }
    return Float32Array.from(t);
  }
  const UNIT = { micron: .001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
  async function mf3(blob, groups) { // groups: je Platte die Teile als "objekt/instanz", dann kommt je Platte ein Netz zurück
    const z = await unzip(blob), files = {}, skip = new Set();
    const root = z.has('_rels/.rels') && [...(await z.text('_rels/.rels')).matchAll(/<Relationship\b([^>]*)>/g)].map(m => m[1]).find(a => /3dmodel$/.test(attr(a, 'Type') || ''));
    const main = (root && attr(root, 'Target') || '3D/3dmodel.model').replace(/^\//, '');
    if (!z.has(main)) throw bad('In dieser 3MF steckt kein 3D-Modell.');
    if (z.has('Metadata/model_settings.config')) for (const o of xml(await z.text('Metadata/model_settings.config')).querySelectorAll('object')) for (const p of o.querySelectorAll('part')) if ((p.getAttribute('subtype') || 'normal_part') !== 'normal_part') skip.add(o.getAttribute('id') + '/' + p.getAttribute('id'));
    async function file(path) {
      if (files[path]) return files[path];
      if (!z.has(path)) throw bad('In dieser 3MF fehlt ein Teil des Modells.');
      if (z.size(path) > 4e8) throw bad('Dieses Modell ist zu groß für den Browser.');
      const s = await z.text(path), o = {};
      for (const m of s.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
        const v = [], t = [], c = [];
        for (const k of m[2].matchAll(/<(vertex|triangle|component)\b([^>]*)>/g)) {
          const a = k[2];
          if (k[1] === 'vertex') v.push(+attr(a, 'x'), +attr(a, 'y'), +attr(a, 'z')); else if (k[1] === 'triangle') t.push(+attr(a, 'v1'), +attr(a, 'v2'), +attr(a, 'v3'));
          else c.push({ id: attr(a, 'objectid'), path: (attr(a, 'p:path') || a.match(/:path="([^"]*)"/)?.[1] || path).replace(/^\//, ''), m: attr(a, 'transform') });
        }
        o[attr(m[1], 'id')] = { v, t, c };
      }
      const items = [...(s.match(/<build\b[\s\S]*?<\/build>/)?.[0] || '').matchAll(/<item\b([^>]*)>/g)].map(m => ({ id: attr(m[1], 'objectid'), m: attr(m[1], 'transform'), path: (m[1].match(/:path="([^"]*)"/)?.[1] || path).replace(/^\//, ''), off: attr(m[1], 'printable') === '0' }));
      return files[path] = { o, items, unit: UNIT[s.match(/<model\b[^>]*\bunit="([^"]*)"/)?.[1]] || 1 };
    }
    let out = [];
    async function add(path, id, ms, depth) {
      const f = await file(path), o = f.o[id]; if (!o || depth > 8) return;
      const pt = i => { let x = o.v[i * 3], y = o.v[i * 3 + 1], w = o.v[i * 3 + 2]; for (const m of ms) [x, y, w] = [x * m[0] + y * m[3] + w * m[6] + m[9], x * m[1] + y * m[4] + w * m[7] + m[10], x * m[2] + y * m[5] + w * m[8] + m[11]]; out.push(x, y, w); };
      for (const i of o.t) pt(i);
      for (const c of o.c) if (!skip.has(id + '/' + c.id)) await add(c.path, c.id, c.m ? [c.m.trim().split(/\s+/).map(Number), ...ms] : ms, depth + 1);
    }
    const f = await file(main);
    const seen = {}; for (const i of f.items) { seen[i.id] ??= 0; i.key = `${i.id}/${seen[i.id]++}`; }
    const build = async keep => {
      out = []; for (const i of f.items) if (keep ? keep.has(i.key) : !i.off) await add(i.path, i.id, i.m ? [i.m.trim().split(/\s+/).map(Number)] : [], 0);
      const t = Float32Array.from(out); if (f.unit !== 1) for (let i = 0; i < t.length; i++) t[i] *= f.unit; return t;
    };
    if (!groups) return build(); const T = []; for (const g of groups) T.push(await build(g)); return T;
  }
  function step(buf) {
    return new Promise((ok, no) => {
      const w = new Worker('step-worker.js'), end = () => { clearTimeout(tm); w.terminate(); };
      const tm = setTimeout(() => { end(); no(bad('Diese STEP-Datei ist zu aufwendig für den Browser.')); }, 180000);
      w.onerror = () => { end(); no(bad('Der STEP-Leser konnte nicht geladen werden.')); };
      w.onmessage = e => { end(); e.data ? ok(e.data) : no(bad('Diese STEP-Datei lässt sich nicht lesen.')); };
      w.postMessage(buf, [buf]);
    });
  }
  const kind = name => /\.(3mf|stl|obj|step|stp)$/i.exec(name)?.[1].toLowerCase().replace('stp', 'step');
  async function mesh(blob, name) {
    if (blob.size > 1e8) throw bad('Die Datei ist zu groß. Bis 100 MB geht es.');
    const k = kind(name), t = k === 'stl' ? stl(await blob.arrayBuffer()) : k === 'obj' ? obj(await blob.text()) : k === '3mf' ? await mf3(blob) : k === 'step' ? await step(await blob.arrayBuffer()) : null;
    if (!t) throw bad('Dieses Format kann ich nicht lesen.');
    if (!t.length || t.some(x => !Number.isFinite(x))) throw bad('In dieser Datei steckt kein lesbares 3D-Modell.');
    return t;
  }
  // Schätzung ohne Slicer: Modell in Schichten rastern, Wände, Deckschichten, Füllung und Stützen getrennt zählen.
  const PRINT = { lh: 0.2, first: 0.2, walls: 2, wOut: 0.42, wIn: 0.45, fill: 0.15, top: 5, topT: 1, bot: 3, botT: 0, dens: 1.24, flow: 0.98, support: false, plateOnly: false, bridges: true, angle: 30, gap: 2.5, vOut: 200, vIn: 300, vFill: 270, vSolid: 250, vTop: 200, vSup: 150, vFirst: 50, acc: 10000, accOut: 5000, vol: 22 };
  // Beide Werte und die Zeitkonstanten unten sind an 21 mit PrusaSlicer geslicten Vergleichsdrucken bestimmt (Gramm im Mittel 1 % daneben, Zeit rund 20 %).
  const GROW = 0.7, ANCH = 0.18; // mm: Deckschichten unter Schrägen, Füllbahn entlang der Wand
  // Inseln und Löcher einer Schicht: Inseln über verbundene Läufe, Löcher über die Eulerzahl
  function count(g, nx, ny) {
    let chi = 0, isl = 0, prev = [], par = []; const root = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
    for (let y = 1; y < ny; y++) {
      const cur = []; let j = 0;
      for (let x = 0; x < nx; x++) if (g[y * nx + x]) { const a = x; while (x < nx && g[y * nx + x]) x++; const id = par.push(par.length) - 1; isl++; cur.push([a, x, id]);
        while (j < prev.length && prev[j][1] <= a) j++; for (let q = j; q < prev.length && prev[q][0] < x; q++) { chi--; const u = root(prev[q][2]), w = root(id); if (u !== w) { par[u] = w; isl--; } } chi++; }
      prev = cur;
    }
    return 2 * isl - chi; // Inseln + Löcher
  }
  function estimate(t, cfg = {}) {
    const c = { ...PRINT, ...cfg }; let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < t.length; i += 3) { x0 = Math.min(x0, t[i]); x1 = Math.max(x1, t[i]); y0 = Math.min(y0, t[i + 1]); y1 = Math.max(y1, t[i + 1]); z0 = Math.min(z0, t[i + 2]); z1 = Math.max(z1, t[i + 2]); }
    const real = Math.max(1, Math.round((z1 - z0 - c.first) / c.lh) + 1);
    // Höchstens rund 16 Mio. Zellen: große Modelle gröber rastern, Schichten notfalls zusammenfassen
    let s = 0.4, step = 1; const size = () => ((x1 - x0) / s + 4) * ((y1 - y0) / s + 4) * real / step;
    while (size() > 1.6e7) if (step * c.lh < s * 0.75) step++; else s *= 1.15;
    const nx = Math.ceil((x1 - x0) / s) + 4, ny = Math.ceil((y1 - y0) / s) + 4, nz = Math.max(1, Math.ceil(real / step)), N = nx * ny, h = c.lh * step, ox = x0 - 2 * s, oy = y0 - 2 * s;
    const zOf = k => z0 + (k === 0 ? c.first / 2 : c.first + (k * step - step / 2 - (step - 1) / 2) * c.lh), occ = [], rows = Array.from({ length: ny }, () => []);
    const at = Array.from({ length: nz }, () => []); // Dreiecke je Schicht
    for (let i = 0; i < t.length; i += 9) { const a = Math.min(t[i + 2], t[i + 5], t[i + 8]), b = Math.max(t[i + 2], t[i + 5], t[i + 8]); for (let k = Math.max(0, Math.floor((a - z0) / h) - 1); k < nz && zOf(k) < b; k++) if (zOf(k) >= a) at[k].push(i); }
    const area = new Float64Array(nz), per = new Float64Array(nz);
    for (let k = 0; k < nz; k++) {
      const z = zOf(k), g = new Uint8Array(N); for (const r of rows) r.length = 0;
      for (const i of at[k]) {
        const p = []; for (let e = 0; e < 3; e++) { const a = i + e * 3, b = i + (e + 1) % 3 * 3, za = t[a + 2], zb = t[b + 2]; if (za < z !== zb < z) { const f = (z - za) / (zb - za); p.push(t[a] + f * (t[b] - t[a]), t[a + 1] + f * (t[b + 1] - t[a + 1]), za < zb ? 1 : 0); } }
        if (p.length !== 6) continue; const u = p[2] ? 0 : 3, X0 = p[u], Y0 = p[u + 1], X1 = p[3 - u], Y1 = p[4 - u]; per[k] += Math.hypot(X1 - X0, Y1 - Y0);
        const lo = Math.min(Y0, Y1), hi = Math.max(Y0, Y1), d = Y1 > Y0 ? 1 : -1;
        for (let r = Math.max(0, Math.ceil((lo - oy) / s - 0.5)); r < ny; r++) { const y = oy + (r + 0.5) * s; if (y >= hi) break; if (y >= lo) rows[r].push([X0 + (y - Y0) / (Y1 - Y0) * (X1 - X0), d]); }
      }
      for (let r = 0; r < ny; r++) { const L = rows[r]; if (L.length < 2) continue; L.sort((a, b) => a[0] - b[0]); let w = 0; for (let j = 0; j + 1 < L.length; j++) { w += L[j][1]; if (!w) continue; area[k] += (L[j + 1][0] - L[j][0]) * s; for (let q = Math.max(0, Math.ceil((L[j][0] - ox) / s - 0.5)), e = Math.min(nx, Math.ceil((L[j + 1][0] - ox) / s - 0.5)); q < e; q++) g[r * nx + q] = 1; } }
      occ.push(g);
    }
    const disc = R => { const L = [], n = Math.ceil(R / s); for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) if (Math.hypot(a, b) * s <= R) L.push([a, b]); return L; };
    const sp = w => w - 0.215 * c.lh, W = sp(c.wOut) + (c.walls - 1) * sp(c.wIn), ring = disc(W + s / 2), near = disc(Math.max(s * 1.01, c.lh / Math.tan(c.angle * Math.PI / 180))).filter(o => o[0] || o[1]);
    const nTop = Math.max(c.top, Math.ceil(c.topT / c.lh - 1e-6)) / step, nBot = Math.max(c.bot, Math.ceil(c.botT / c.lh - 1e-6)) / step;
    let loops = 0, lines = 0; const v = { wall: 0, solid: 0, top: 0, fill: 0, sup: 0, supI: 0, first: 0 }, inner = [];
    for (let k = 0; k < nz; k++) { // Innenfläche ohne Wände
      const g = occ[k], m = g.slice(); for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = y * nx + x; if (g[i] || !(g[i - 1] || g[i + 1] || g[i - nx] || g[i + nx])) continue; for (const [a, b] of ring) { const Y = y + a, X = x + b; if (Y >= 0 && Y < ny && X >= 0 && X < nx) m[Y * nx + X] = 0; } }
      inner.push(m);
    }
    // Deck- und Bodenschichten: alles, was in den nächsten Schichten frei liegt. Slicer ziehen sie ein Stück unter die Schrägen, daher GROW.
    const mark = Array.from({ length: nz }, () => new Uint8Array(N));
    for (const [from, dir, lim] of [[nz - 1, -1, nTop], [0, 1, nBot]]) for (let k = from, d = new Int32Array(N); k >= 0 && k < nz; k += dir) { const g = occ[k], m = mark[k]; for (let i = 0; i < N; i++) { d[i] = g[i] ? d[i] + 1 : 0; if (g[i] && d[i] <= Math.max(1, lim)) m[i] = d[i] === 1 && dir < 0 ? 3 : m[i] || 1; } }
    const grow = disc(GROW + s / 2);
    for (let k = 0; k < nz; k++) {
      const I = inner[k], m = mark[k], S = m.slice(), H = k ? h : c.first + (step - 1) * c.lh, q = s * s;
      for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = y * nx + x; if (!m[i] || m[i - 1] && m[i + 1] && m[i - nx] && m[i + nx]) continue; for (const [a, b] of grow) { const Y = y + a, X = x + b; if (Y >= 0 && Y < ny && X >= 0 && X < nx) S[Y * nx + X] ||= 1; } }
      // schmale Reste füllt der Slicer voll: nur was in ein 3x3-Feld passt, bleibt lockere Füllung
      const open = new Uint8Array(N); for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = y * nx + x; if (!I[i]) continue; let ok = true; for (let a = -nx; a <= nx && ok; a += nx) ok = I[i + a - 1] && I[i + a] && I[i + a + 1] && !S[i + a] && !S[i + a - 1] && !S[i + a + 1]; if (ok) for (let a = -nx; a <= nx; a += nx) open[i + a - 1] = open[i + a] = open[i + a + 1] = 1; }
      let ins = 0, a = 0, b = 0, f = 0, e = 0;
      for (let i = nx; i < N - nx; i++) if (I[i]) { ins++; const w = S[i] || !open[i] || m[i] === 3, n = p => !I[p] || w !== !!(S[p] || !open[p] || m[p] === 3); if (w) lines += n(i - 1) + n(i + 1) + n(i - nx) + n(i + nx); if (m[i] === 3) b++; else if (w) a++; else { f++; e += !I[i - 1] + !I[i + 1] + !I[i - nx] + !I[i + nx]; } }
      const A = area[k], z = ins ? Math.min(1, A / (ins * q)) : 0; ins *= q * z; v.wall += (A - ins) * H; v.solid += a * q * z * H; v.top += b * q * z * H; v.fill += (f * q * z * c.fill + (c.fill > 0 && c.fill < 1 ? e * s * 0.79 * ANCH : 0)) * H; if (!k) v.first = (A - ins + (a + b) * q) * H;
    }
    for (const g of occ) loops += count(g, nx, ny);
    if (c.support) for (let k = 1; k < nz; k++) {
      const g = occ[k], u = occ[k - 1], hang = [];
      for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = y * nx + x; if (g[i] && !u[i] && !near.some(([a, b]) => u[(y + a) * nx + x + b])) hang.push(i); }
      if (hang.length * s * s < 4) continue;
      for (const i of hang) { let j = k - 1; while (j >= 0 && !occ[j][i]) j--; if (j >= 0 && c.plateOnly) continue; const n = (k - 1 - j) * step - 1; if (n < 1) continue; const I = Math.min(n, 3); v.supI += I * c.lh * s * s * 0.9; v.sup += (n - I) * c.lh * s * s * (0.42 / (0.42 + c.gap)) + (j < 0 ? c.first * s * s * 0.6 : 0); }
    }
    const len = per.reduce((a, b) => a + b, 0) * step, way = (x, w, v0) => x / c.lh / w / v0, gr = x => x * c.flow * c.dens / 1000;
    const sec = 1.1 * (len / c.vOut + Math.max(0, v.wall / c.lh / c.wIn - len) / c.vIn + way(v.solid, 0.42, c.vSolid) + way(v.top, 0.42, c.vTop) + way(v.fill, 0.45, c.vFill) + way(v.sup + v.supI, 0.42, c.vSup) + v.first / c.first / 0.5 / c.vFirst + 1.7 * loops * step + 0.001 * lines * s * step + real);
    return { g: gr(v.wall + v.solid + v.top + v.fill + v.sup + v.supI), sup: gr(v.sup + v.supI), sec };
  }
  // Druckeinstellungen aus einer Bambu-Projektdatei
  function printCfg(j, over = {}) {
    const n = (k, d) => { const x = parseFloat([over[k] ?? j[k]].flat()[0]); return Number.isFinite(x) ? x : d; }, on = k => String([over[k] ?? j[k]].flat()[0]) === '1', P = PRINT;
    const wid = (k, d) => { const x = [over[k] ?? j[k]].flat()[0]; return /%/.test(x) ? parseFloat(x) / 100 * 0.4 : parseFloat(x) || d; };
    return { lh: n('layer_height', P.lh) || P.lh, first: n('initial_layer_print_height', P.first) || P.first, walls: n('wall_loops', P.walls), wOut: wid('outer_wall_line_width', P.wOut), wIn: wid('inner_wall_line_width', P.wIn), fill: Math.min(1, n('sparse_infill_density', 15) / 100),
      top: n('top_shell_layers', P.top), topT: n('top_shell_thickness', P.topT), bot: n('bottom_shell_layers', P.bot), botT: n('bottom_shell_thickness', P.botT), dens: n('filament_density', P.dens) || P.dens, flow: n('filament_flow_ratio', P.flow) || P.flow,
      support: on('enable_support') && /auto/.test([over.support_type ?? j.support_type].flat()[0] || 'auto'), plateOnly: on('support_on_build_plate_only'), angle: Math.max(5, n('support_threshold_angle', P.angle)), gap: n('support_base_pattern_spacing', P.gap),
      vOut: n('outer_wall_speed', P.vOut) || P.vOut, vIn: n('inner_wall_speed', P.vIn) || P.vIn, vFill: n('sparse_infill_speed', P.vFill) || P.vFill, vSolid: n('internal_solid_infill_speed', P.vSolid) || P.vSolid, vTop: n('top_surface_speed', P.vTop) || P.vTop, vSup: n('support_speed', P.vSup) || P.vSup, vFirst: n('initial_layer_speed', P.vFirst) || P.vFirst };
  }
  return { plates, mesh, estimate, READY, kind, zip, unzip };
})();
