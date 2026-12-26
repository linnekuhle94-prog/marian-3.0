/* Daten liegen zuerst auf dem Gerät (IndexedDB) und werden mit Google Drive abgeglichen.
   Jedes Gerät schreibt nur seine eigene Datei in Drive und liest die der anderen. So überschreibt
   nie ein Gerät die Datei eines anderen. Je Eintrag gewinnt die neueste Änderung. */
const Store = (() => {
  /* Aufbau der Daten. Ändert eine neue App-Version den Aufbau, DATA_V um 1 erhöhen und den Umbau in MIGRATE eintragen:
     MIGRATE[2] = (pfad, daten) => neueDaten. Er muss auf jedem Gerät dasselbe ergeben, also ohne Datum oder Zufall.
     Neue freiwillige Felder brauchen das nicht. Ein Gerät mit älterer App gleicht nicht ab, bis es aktualisiert ist. */
  const DATA_V = 1, MIGRATE = {};
  const OLD = 'Ein anderes Gerät nutzt schon eine neuere Version der App.';
  const lift = (list, v = 1) => { for (let n = v + 1; n <= DATA_V; n++) list = list.map(r => r?.d ? { ...r, d: MIGRATE[n](r.p, clone(r.d)) } : r); return list; };
  const recs = new Map(), subs = new Set(), watchers = new Set(), API = 'https://www.googleapis.com/drive/v3/files', UP = 'https://www.googleapis.com/upload/drive/v3/files';
  let idb = null, meta = {}, clock = 0, behind = false, frozen = false;
  const err = (m, code) => { const e = new Error(m); e.user = true; if (code) e.kind = code; return e; };
  const clone = x => x == null ? undefined : JSON.parse(JSON.stringify(x));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  /* Gerätespeicher */
  const tx = (store, mode, fn) => new Promise((ok, no) => { if (!idb) return ok(undefined); const t = idb.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(err(t.error?.name === 'QuotaExceededError' ? 'Der Speicher auf diesem Gerät ist voll.' : 'Speichern auf diesem Gerät hat nicht geklappt.')); });
  const mem = new Map();
  const blobs = { get: id => idb ? tx('blobs', 'readonly', s => s.get(id)) : Promise.resolve(mem.get(id)), all: () => idb ? tx('blobs', 'readonly', s => s.getAll()) : Promise.resolve([...mem.values()]), put: b => idb ? tx('blobs', 'readwrite', s => s.put(b)) : Promise.resolve(mem.set(b.id, b)), del: id => idb ? tx('blobs', 'readwrite', s => s.delete(id)) : Promise.resolve(mem.delete(id)) };
  const saveMeta = () => tx('meta', 'readwrite', s => s.put(meta, 'meta'));
  const chan = 'BroadcastChannel' in self ? new BroadcastChannel('druckpreis') : null;
  const ready = (async () => {
    try {
      idb = await new Promise((ok, no) => { const r = indexedDB.open('druckpreis', 1); r.onupgradeneeded = () => { r.result.createObjectStore('recs', { keyPath: 'p' }); r.result.createObjectStore('blobs', { keyPath: 'id' }); r.result.createObjectStore('meta'); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      for (const r of await tx('recs', 'readonly', s => s.getAll())) { recs.set(r.p, r); clock = Math.max(clock, r.t); }
      meta = await tx('meta', 'readonly', s => s.get('meta')) || {};
    } catch (e) { console.warn('Kein Gerätespeicher', e); idb = null; }
    if (!meta.device) { meta.device = uid(); await saveMeta(); }
    meta.seen ||= {}; meta.trash ||= [];
    const v = recs.size ? meta.v || 1 : DATA_V;
    if (v > DATA_V) behind = frozen = true;
    else {
      if (v < DATA_V) { // erst sichern, dann umbauen; alles in einem Schritt, damit nie ein halber Umbau übrig bleibt
        await snapshot(`${dayStr()} vor Umstellung auf Stand ${DATA_V}`, v); const L = lift([...recs.values()], v); meta.v = DATA_V; meta.dirty = stamp();
        await new Promise((ok, no) => { const t = idb.transaction(['recs', 'meta'], 'readwrite'); for (const r of L) t.objectStore('recs').put(r); t.objectStore('meta').put(meta, 'meta'); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
        for (const r of L) recs.set(r.p, r);
      } else if (meta.v !== v) { meta.v = v; await saveMeta(); }
      tell([]); await snapshot();
    }
  })();
  // Tägliche Kopie auf dem Gerät, die letzten 7 bleiben. Hilft gegen Versehen, nicht gegen ein verlorenes Gerät.
  const dayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  async function snapshot(name = dayStr(), v = meta.v) {
    if (!idb || ![...recs.values()].some(r => r.d)) return; const keys = (await tx('meta', 'readonly', s => s.getAllKeys())).filter(k => String(k).startsWith('snap:'));
    if (keys.includes('snap:' + name)) return; await tx('meta', 'readwrite', s => { s.put({ app: 'druckpreis', v, recs: [...recs.values()] }, 'snap:' + name); for (const k of keys.sort().reverse().slice(6)) s.delete(k); });
  }
  const stamp = () => clock = Math.max(Date.now(), clock + 1);
  let queued = false; const fire = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; for (const s of [...subs]) s(); }); };
  const notify = () => { for (const w of watchers) w(status()); };
  async function write(p, d) {
    await ready; if (frozen) throw err('Diese App-Version ist zu alt für deine Daten. Schließ die App und öffne sie neu.'); const r = { p, t: stamp(), d: d === null ? null : clone(d) };
    await tx('recs', 'readwrite', s => s.put(r)); recs.set(p, r); meta.dirty = r.t; await saveMeta(); tell([r]); fire(); soon();
    if (!meta.asked && navigator.storage?.persist) { meta.asked = true; navigator.storage.persist().catch(() => {}); }
  }
  const newer = (a, b) => !b || a.t > b.t || a.t === b.t && JSON.stringify(a.d) > JSON.stringify(b.d);
  function merge(list) { const L = list.filter(r => r && typeof r.p === 'string' && Number.isFinite(r.t) && newer(r, recs.get(r.p))); for (const r of L) { recs.set(r.p, r); clock = Math.max(clock, r.t); } if (L.length) fire(); return L; }
  const tell = L => chan?.postMessage({ v: DATA_V, recs: L });
  if (chan) chan.onmessage = e => { if (e.data === 'wipe') return location.reload(); if (e.data.v > DATA_V) { behind = frozen = true; notify(); } else if (e.data.v === DATA_V) merge(e.data.recs); };
  const snap = p => { const r = recs.get(p); return { id: p.split('/').pop(), exists: !!r?.d, data: () => clone(r?.d), metadata: { fromCache: false } }; };
  const listen = (fn, next) => { let dead = false; const f = () => { if (!dead) next(fn()); }; ready.then(() => { if (!dead) { subs.add(f); f(); } }); return () => { dead = true; subs.delete(f); }; };
  const db = {
    doc: p => ({ get: async () => { await ready; return snap(p); }, set: d => write(p, d), delete: () => write(p, null), onSnapshot: n => listen(() => snap(p), n) }),
    collection: c => ({ onSnapshot: n => listen(() => ({ docs: [...recs.values()].filter(r => r.d && r.p.startsWith(c + '/') && !r.p.slice(c.length + 1).includes('/')).map(r => snap(r.p)).sort((a, b) => a.id < b.id ? -1 : 1), metadata: { fromCache: false } }), n) }),
  };
  const assets = {
    async upload(blob, { type, name, id } = {}) { await ready; const b = { id: id || uid(), blob: new Blob([blob], { type: type || blob.type || 'application/octet-stream' }), name: name || 'Datei', up: false }; await blobs.put(b); soon(); return { id: b.id }; },
    async delete(id) { await ready; const b = await blobs.get(id); await blobs.del(id); urls.delete(id); if (!b || b.up) { meta.trash.push(id); await saveMeta(); soon(); } },
  };
  const urls = new Map();
  async function blob(id) {
    await ready; const b = await blobs.get(id); if (b) return b.blob;
    if (!linked()) throw err('Diese Datei ist auf diesem Gerät nicht vorhanden.');
    if (!token()) throw err('Diese Datei liegt in Google Drive. Tippe zuerst oben auf „Abgleichen“.');
    const f = (await list(`appProperties has { key='bid' and value='${id}' }`))[0]; if (!f) throw err('Diese Datei wurde in Google Drive nicht gefunden.');
    const r = await (await call(`${API}/${f.id}?alt=media`)).blob(), v = new Blob([r], { type: f.mimeType }); await blobs.put({ id, blob: v, name: f.name, up: true }); return v;
  }
  const url = id => { if (!urls.has(id)) urls.set(id, blob(id).then(b => URL.createObjectURL(b)).catch(e => { urls.delete(id); throw e; })); return urls.get(id); };

  /* Google-Anmeldung: Zugriff nur auf Dateien, die diese App selbst angelegt hat (drive.file) */
  const SCOPE = 'https://www.googleapis.com/auth/drive.file', clientId = () => self.CONFIG?.googleClientId || '';
  let tok = null; try { tok = JSON.parse(localStorage.getItem('gtok') || 'null'); } catch {}
  const token = () => tok && tok.exp > Date.now() + 60000 ? tok.t : null, linked = () => !!meta.linked;
  const setTok = t => { tok = t; try { t ? localStorage.setItem('gtok', JSON.stringify(t)) : localStorage.removeItem('gtok'); } catch {} };
  let gis = null;
  const loadGis = () => gis ||= new Promise((ok, no) => { if (self.google?.accounts?.oauth2) return ok(); const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = () => ok(); s.onerror = () => { gis = null; s.remove(); no(err('Google ist gerade nicht erreichbar. Prüfe die Verbindung.')); }; document.head.append(s); });
  async function link() {
    if (!clientId()) throw err('Die Google-Verbindung ist in dieser App noch nicht eingerichtet.');
    await ready; await loadGis();
    const r = await new Promise((ok, no) => google.accounts.oauth2.initTokenClient({ client_id: clientId(), scope: SCOPE, login_hint: meta.email || undefined, callback: x => x.error ? no(err('Google hat die Verbindung abgelehnt.')) : ok(x), error_callback: x => no(err(x.type === 'popup_failed_to_open' ? 'Der Browser hat das Google-Fenster blockiert. Erlaube Pop-ups für diese Seite.' : 'Die Anmeldung bei Google wurde abgebrochen.')) }).requestAccessToken({ prompt: '' }));
    if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) throw err('Ohne den Haken für Google Drive kann die App nichts abgleichen. Versuch es noch einmal und setz den Haken.');
    setTok({ t: r.access_token, exp: Date.now() + r.expires_in * 1000 });
    const who = (await (await call('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json()).user?.emailAddress || '';
    if (meta.email && who && meta.email !== who) { const old = meta.email; setTok(null); throw err(`Diese App ist mit ${old} verbunden. Trenne zuerst die Verbindung unter „Mehr“, wenn du das Konto wechseln willst.`); }
    if (!meta.linked) { meta.linked = true; meta.dirty ||= recs.size ? stamp() : 0; } meta.email = who; await saveMeta(); notify(); await sync();
  }
  async function unlink() { // Daten bleiben auf dem Gerät und in Drive
    try { if (token() && self.google) google.accounts.oauth2.revoke(tok.t, () => {}); } catch {}
    setTok(null); for (const b of await blobs.all()) if (b.up) await blobs.put({ ...b, up: false });
    Object.assign(meta, { linked: false, email: '', seen: {}, mine: null, root: null, last: 0, backup: '', shared: null, checked: 0, dirty: recs.size ? stamp() : 0, trash: [] }); await saveMeta(); notify();
  }
  async function call(u, o = {}) {
    const t = token(); if (!t) { notify(); throw err('Die Anmeldung bei Google ist abgelaufen. Tippe auf „Abgleichen“.', 'auth'); }
    for (let i = 0; ; i++) {
      let r; try { r = await fetch(u, { ...o, headers: { ...o.headers, Authorization: 'Bearer ' + t } }); } catch { throw err('Keine Verbindung zu Google Drive.', 'net'); }
      if (r.ok || r.status === 308) return r;
      if (r.status === 401) { setTok(null); notify(); throw err('Die Anmeldung bei Google ist abgelaufen. Tippe auf „Abgleichen“.', 'auth'); }
      const x = await r.text(); if (/storageQuotaExceeded/.test(x)) throw err('Dein Google Drive ist voll.');
      if (i < 4 && (r.status === 429 || r.status >= 500 || /rateLimitExceeded/i.test(x))) { await new Promise(k => setTimeout(k, 800 * 2 ** i + Math.random() * 400)); continue; }
      const e = err(`Google Drive meldet einen Fehler (${r.status}).`); e.status = r.status; throw e;
    }
  }
  async function list(q) { const out = []; let pt = ''; if (!/trashed=/.test(q)) q += ' and trashed=false'; do { const j = await (await call(`${API}?${new URLSearchParams({ q, spaces: 'drive', pageSize: '1000', orderBy: 'createdTime', fields: 'nextPageToken,files(id,name,mimeType,md5Checksum,appProperties,shared,webViewLink,trashed)', ...(pt && { pageToken: pt }) })}`)).json(); out.push(...j.files); pt = j.nextPageToken; } while (pt); return out; }
  const kind = k => list(`appProperties has { key='kind' and value='${k}' }`);
  async function upload(m, b, id) {
    const u = `${UP}${id ? '/' + id : ''}?uploadType=resumable&fields=id,md5Checksum`, s = await call(u, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': b.type || 'application/octet-stream' }, body: JSON.stringify(m) });
    return (await call(s.headers.get('Location'), { method: 'PUT', headers: { 'Content-Type': b.type || 'application/octet-stream' }, body: b })).json();
  }
  const trash = id => call(`${API}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' });
  const NAMES = { root: 'M.A.R.I.A.N. 3.0', files: 'Druckdateien und Belege', exports: 'Angebote, Rechnungen, Excel', backups: 'Sicherungen' };
  let dirs = null;
  async function folder(k) {
    dirs ||= {}; if (dirs[k]) return dirs[k];
    const f = (await kind('dir-' + k))[0]; if (f) return dirs[k] = f.id;
    const parents = k === 'root' ? undefined : [await folder('root')];
    return dirs[k] = (await (await call(API + '?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: NAMES[k], mimeType: 'application/vnd.google-apps.folder', parents, appProperties: { kind: 'dir-' + k } }) })).json()).id;
  }
  const day = () => dayStr();
  const dump = () => new Blob([JSON.stringify({ app: 'druckpreis', v: DATA_V, recs: [...recs.values()] })], { type: 'application/json' });

  // Alle Dateien, die diese App in Drive sieht, sind ihre eigenen. Ist eine davon für andere freigegeben?
  async function checkShared() { const f = (await list("'me' in owners")).filter(x => x.shared); meta.shared = f.map(x => ({ name: x.name, link: /^https:\/\//.test(x.webViewLink || '') ? x.webViewLink : '' })); meta.checked = Date.now(); await saveMeta(); notify(); return meta.shared; }
  /* Sicherungen ansehen und zurückholen */
  async function backups() {
    await ready; const L = idb ? (await tx('meta', 'readonly', s => s.getAllKeys())).filter(k => String(k).startsWith('snap:')).map(k => ({ where: 'device', id: k, name: k.slice(5) })) : [];
    if (linked() && token()) L.push(...(await kind('backup')).map(f => ({ where: 'drive', id: f.id, name: f.name.replace(/^Sicherung |\.json$/g, '') })));
    return L.sort((a, b) => a.name < b.name ? 1 : a.name > b.name ? -1 : a.where < b.where ? 1 : -1);
  }
  async function readBackup(b) { const j = b.where === 'device' ? await tx('meta', 'readonly', s => s.get(b.id)) : await (await call(`${API}/${b.id}?alt=media`)).json(); if (j?.app !== 'druckpreis' || !Array.isArray(j.recs)) throw err('Diese Sicherung ist nicht lesbar.'); if (j.v > DATA_V) throw err('Diese Sicherung stammt aus einer neueren App-Version. Aktualisiere zuerst die App.'); return { ...j, v: DATA_V, recs: lift(j.recs, j.v) }; }
  const fixed = r => r?.d && r.p.startsWith('belege/') && r.d.type !== 'angebot'; // ausgestellte Rechnungen bleiben immer
  async function keep(why) {
    await ready; const d = new Date(), tag = `${day()} ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')} ${why}`;
    if (idb) await snapshot(tag); if (linked() && token()) await upload({ name: `Sicherung ${tag}.json`, parents: [await folder('backups')], appProperties: { kind: 'backup' } }, dump());
  }
  async function rollback(j) {
    if (frozen) throw err(OLD, 'old'); await keep('vor Wiederherstellung');
    const old = new Map(j.recs.filter(r => r && typeof r.p === 'string' && r.d).map(r => [r.p, r])), hold = new Set([...recs.values()].filter(fixed).flatMap(r => ['jobs/' + r.d.jobId, 'expenses/strom-' + r.d.jobId])), L = [];
    for (const r of recs.values()) if (r.d && !old.has(r.p) && !fixed(r) && !hold.has(r.p)) L.push({ p: r.p, t: stamp(), d: null });
    for (const r of old.values()) if (!fixed(recs.get(r.p)) && JSON.stringify(recs.get(r.p)?.d) !== JSON.stringify(r.d)) L.push({ p: r.p, t: stamp(), d: r.d });
    if (L.length) { await tx('recs', 'readwrite', s => { for (const r of L) s.put(r); }); for (const r of L) recs.set(r.p, r); meta.dirty = L.at(-1).t; tell(L); }
    const ids = new Set(); for (const r of recs.values()) if (r.d) { if (r.p.startsWith('files/')) ids.add(r.p.slice(6)); for (const k of ['photo', 'receipt', 'logo']) if (r.d[k]) ids.add(r.d[k]); }
    meta.trash = meta.trash.filter(x => !ids.has(x)); await saveMeta(); fire(); let missing = 0;
    for (const id of ids) if (!await blobs.get(id)) { // gelöschte Dateien liegen noch bis zu 30 Tage im Drive-Papierkorb
      if (!linked() || !token()) { missing++; continue; } const q = `appProperties has { key='bid' and value='${id}' }`;
      if ((await list(q)).length) continue; const f = (await list(q + ' and trashed=true'))[0];
      if (f) await call(`${API}/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":false}' }); else missing++;
    }
    await sync(); return { changed: L.length, missing };
  }
  // Alles auf diesem Gerät löschen. Google Drive bleibt unberührt.
  async function wipe() {
    await ready; await sync().catch(() => {}); setTok(null); recs.clear(); mem.clear(); clearTimeout(timer); meta = {};
    for (const s of ['recs', 'blobs', 'meta']) await tx(s, 'readwrite', o => o.clear()); chan?.postMessage('wipe');
  }

  let running = null, again = false, timer = 0, state = 'idle', problem = '';
  async function run() {
    if (frozen) throw err(OLD, 'old'); const files = await kind('data'); behind = files.some(f => +(f.appProperties.v || 1) > DATA_V); if (behind) throw err(OLD, 'old');
    for (const f of files) if (f.appProperties.dev !== meta.device && meta.seen[f.id] !== f.md5Checksum) {
      const j = await (await call(`${API}/${f.id}?alt=media`)).json(); if (j.app !== 'druckpreis') continue; if (j.v > DATA_V) { behind = true; throw err(OLD, 'old'); }
      const L = merge(lift(j.recs, j.v)); if (L.length) await tx('recs', 'readwrite', s => { for (const r of L) s.put(r); });
      if (L.length) tell(L); meta.seen[f.id] = f.md5Checksum; await saveMeta();
    }
    for (const b of await blobs.all()) if (!b.up) { await upload({ name: b.name, parents: [await folder('files')], appProperties: { kind: 'blob', bid: b.id } }, b.blob); await blobs.put({ ...b, up: true }); }
    for (const id of [...meta.trash]) { for (const f of await list(`appProperties has { key='bid' and value='${id}' }`)) await trash(f.id); meta.trash = meta.trash.filter(x => x !== id); await saveMeta(); }
    if (meta.dirty) {
      const at = meta.dirty, mine = files.find(f => f.appProperties.dev === meta.device);
      await upload({ appProperties: { kind: 'data', dev: meta.device, v: String(DATA_V) }, ...(!mine && { name: `Daten ${meta.device}.json`, parents: [await folder('root')] }) }, dump(), mine?.id);
      if (meta.dirty === at) meta.dirty = 0; await saveMeta();
    }
    if (recs.size && meta.backup !== day()) {
      const old = await kind('backup'), name = `Sicherung ${day()}.json`;
      if (!old.some(f => f.name === name)) await upload({ name, parents: [await folder('backups')], appProperties: { kind: 'backup' } }, dump());
      for (const f of old.sort((a, b) => a.name < b.name ? 1 : -1).slice(29)) await trash(f.id);
      meta.backup = day(); await checkShared();
    }
    meta.last = Date.now(); await saveMeta();
  }
  async function sync() {
    await ready; if (!linked() || !token()) return false;
    if (running) { again = true; return running; }
    running = (async () => { state = 'run'; notify(); try { do { again = false; await run(); } while (again); problem = ''; return true; } catch (e) { if (e.status === 404) dirs = null; problem = e.user ? e.message : 'Der Abgleich hat nicht geklappt.'; if (!e.user) console.error(e); return false; } finally { state = 'idle'; running = null; notify(); } })();
    return running;
  }
  const soon = () => { notify(); clearTimeout(timer); timer = setTimeout(sync, 2500); };
  ready.then(sync); addEventListener('online', () => sync()); document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  setInterval(() => { if (!document.hidden) { notify(); sync(); if (meta.device) snapshot().catch(() => {}); } }, 60000);
  const status = () => ({ google: !!clientId(), linked: linked(), token: !!token(), run: state === 'run', problem, behind, last: meta.last || 0, email: meta.email || '', dirty: !!meta.dirty, backup: meta.backup || '', shared: meta.shared || null, checked: meta.checked || 0, local: !!idb, device: meta.device });
  // Ausgegebene Dateien zusätzlich in Drive ablegen, gleicher Name ersetzt die alte Fassung
  async function keepExport(name, b) { if (!linked() || !token()) return false; const f = (await kind('export')).find(x => x.name === name); await upload(f ? {} : { name, parents: [await folder('exports')], appProperties: { kind: 'export' } }, b, f?.id); return true; }
  return { ready, dataV: DATA_V, lift, snapshot, backups, readBackup, rollback, keep, wipe, checkShared, use: async n => { await ready; return { db, assets }[n] || null; }, blob, url, link, unlink, sync, status, keepExport, watch: f => { watchers.add(f); ready.then(() => f(status())); }, blobs: () => blobs.all(), clientId };
})();
