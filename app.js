{
const $ = id => document.getElementById(id);
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n, d = 2, min = d) => (Number(n) || 0).toLocaleString('de-DE', { minimumFractionDigits: min, maximumFractionDigits: d });
const eur = n => nf(n) + ' €';
const gram = n => Math.abs(n) >= 1000 ? nf(n / 1000, 2) + ' kg' : nf(n, 0) + ' g';
const pad = n => String(n).padStart(2, '0');
const today = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const de = s => s ? String(s).slice(0, 10).split('-').reverse().join('.') : '';
const plusDays = (s, n) => { const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); };
// "1.234,50", "12,5" und "12.5" werden verstanden. Leer ergibt 0.
const num = v => { let s = String(v ?? '').replace(/[\s€]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return Number.isFinite(n) && n > 0 ? n : 0; };
const inp = n => n || n === 0 ? String(n).replace('.', ',') : '';
// Bilder liegen im Gerätespeicher oder in Drive: <img data-b="Kennung"> wird nachgeladen.
const hydrate = () => document.querySelectorAll('img[data-b]:not([src])').forEach(i => { if (i.dataset.wait) return; i.dataset.wait = 1; Store.url(i.dataset.b).then(u => i.src = u).catch(() => { i.alt = i.alt || 'Bild noch nicht geladen'; }); });
new MutationObserver(hydrate).observe(document.body, { childList: true, subtree: true });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const color = c => /^#[0-9a-f]{6}$/i.test(c) ? c : '#8a9a9c';

/* ---------- Daten ---------- */
let db = null, assets = null, fresh = false;
const D = { jobs: [], belege: [], expenses: [], filaments: [], files: [], customers: [] };
const COLS = Object.keys(D);
let S = structuredClone(DEFAULTS);
const byId = (c, id) => D[c].find(x => x.id === id);
const priceOf = id => (byId('filaments', id)?.priceKg) ?? S.priceKg;
const body = o => { const { id, ...r } = o; return JSON.parse(JSON.stringify(r)); };
const errText = e => e?.user ? e.message : 'Das hat nicht geklappt. Versuch es noch einmal.';
const fail = msg => { const e = new Error(msg); e.user = true; return e; };
const need = () => { if (!db || !fresh) throw fail('Die Daten sind noch nicht geladen. Speichern geht erst mit Verbindung.'); };
const wait = ms => new Promise(r => setTimeout(r, ms));
// Danach kurz warten, bis D den neuen Stand hat
const put = async (c, id, data) => { need(); await db.doc(c + '/' + id).set(body(data)); await wait(2); };
const del = async (c, id) => { need(); await db.doc(c + '/' + id).delete(); await wait(2); };

function net(t) { $('net').textContent = t || ''; $('net').hidden = !t; }
async function boot() {
  db = await Store.use('db'); assets = await Store.use('assets');
  if (!Store.status().local) net('Dieser Browser speichert nichts dauerhaft. Öffne die App in einem normalen Fenster.');
  const open = new Set([...COLS, 'settings']);
  const got = (k, s) => { if (!s.metadata.fromCache && open.delete(k) && !open.size) { fresh = true; if (!S.setup && !later) setup(1); } render(); };
  for (const c of COLS) db.collection(c).onSnapshot(s => { D[c] = s.docs.map(d => ({ ...d.data(), id: d.id })); got(c, s); });
  db.doc('settings/main').onSnapshot(s => { if (step > 1 && !s.exists) return; const v = s.exists ? s.data() : {}; S = { ...structuredClone(DEFAULTS), ...structuredClone(v), seller: { ...DEFAULTS.seller, ...v.seller } }; if (!trying) paint(S.theme); got('settings', s); if (step === 1 && S.setup && Store.status().linked && !working) close(); });
}

/* ---------- Meldungen und Dialoge ---------- */
let tt;
function toast(t) { const e = $('toast'); e.textContent = t; try { e.hidePopover(); } catch {} try { e.showPopover(); } catch {} clearTimeout(tt); tt = setTimeout(() => { try { e.hidePopover(); } catch {} }, 4000); }
function ask(text, yes = 'Ja', bad = false, no = 'Abbrechen') {
  const d = $('askDlg');
  d.className = ''; d.innerHTML = `<form method="dialog"><p>${h(text)}</p><div class="row"><button class="btn ${bad ? 'bad' : 'p'}" value="y">${h(yes)}</button><button class="btn" value="n">${no}</button></div></form>`;
  d.returnValue = 'n'; d.showModal();
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'y'), { once: true }));
}
let detail = null; // offener Auftrag, damit der Dialog bei neuen Daten mitläuft
function show(title, html, onSubmit) {
  const d = $('dlg'); detail = null; step = 0;
  const head = `<div class="row sp" style="flex-wrap:nowrap"><h2>${h(title)}</h2><button type="button" class="x" data-a="close" aria-label="Schließen">×</button></div>`;
  d.innerHTML = onSubmit ? `<form>${head}${html}</form>` : `<div class="in">${head}${html}</div>`;
  if (onSubmit) d.firstChild.addEventListener('submit', async e => { e.preventDefault(); await busy(e.submitter, () => onSubmit(d.firstChild)); });
  if (!d.open) d.showModal(); d.scrollTop = 0;
}
const close = () => { detail = null; $('dlg').close(); };
$('dlg').addEventListener('close', () => { detail = null; step = 0; });
let working = false;
async function busy(btn, fn) {
  if (working) return; working = true; if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { if (!e?.user && !e?.code) console.error(e); toast(errText(e)); } finally { working = false; if (btn) btn.disabled = false; }
}
const opt = (v, t, sel) => `<option value="${h(v)}"${v === sel ? ' selected' : ''}>${h(t)}</option>`;
const fld = (id, label, val = '', extra = '') => `<label class="f">${label}<input id="${id}" value="${h(val)}" ${extra}></label>`;
const ufld = (id, label, unit, val = '') => `<label class="f">${label}<span class="unit"><input id="${id}" inputmode="decimal" value="${h(inp(val))}"><i>${unit}</i></span></label>`;

/* ---------- Rechner ---------- */
const fresh0 = () => ({ id: null, name: '', group: 'vk', fil: [{ id: '', g: '' }], h: '', m: '', planMin: '', watch: 0, incl: false, imp: '', photo: null, qty: '', changes: '', nach: '', zub: '', versand: '', own: '', cust: '', note: '', fileIds: [], plates: null, src: {} }); // src: Herkunft von Gramm (g), Druckzeit (t), Farbwechseln (c): file, est oder hand
let C = fresh0(), pending = [], shot = null; // shot: Vorschaubild aus der Druckdatei
try { const d = JSON.parse(localStorage.getItem('rechner') || 'null'); if (d?.fil) { if (d.planMin == null) d.planMin = d.plan ? String(d.plan * 30) : ''; delete d.plan; C = { ...C, ...d }; } } catch {}
const F = ['name', 'h', 'm', 'planMin', 'qty', 'changes', 'nach', 'zub', 'versand', 'own', 'cust', 'note'];
const keep = () => { try { localStorage.setItem('rechner', JSON.stringify(C)); } catch {} };
const parsed = (group = C.group) => ({ group, fil: C.fil.map(f => ({ id: f.id, g: num(f.g), label: f.label || '' })), h: num(C.h), m: num(C.m), planMin: Math.round(num(C.planMin)), incl: !!C.incl, qty: num(C.qty) || 1, changes: num(C.changes), nach: num(C.nach), zub: num(C.zub), versand: num(C.versand), own: String(C.own).trim() === '' ? null : num(C.own), plates: C.plates?.sel.length ? C.plates : null, src: C.src || {} });
const SRC = { file: 'aus der Datei', est: 'geschätzt', hand: 'von Hand' }, SRCN = { g: 'Gramm', t: 'Druckzeit', c: 'Farbwechsel' };
const byHand = () => { const x = C.src || {}; return Object.keys(SRCN).filter(k => x[k] === 'hand' && (k === 'g' ? C.fil.some(f => num(f.g)) : k === 't' ? num(C.h) || num(C.m) : num(C.changes))); };
function filOptions(sel, label) {
  return opt('', `${label || 'Standard'}, ${nf(S.priceKg, 2, 0)} €/kg`, sel) + D.filaments.filter(f => !f.hidden || f.id === sel).map(f => opt(f.id, `${f.name}, ${gram(rest(f))} übrig`, sel)).join('');
}
function drawFils() {
  $('fils').innerHTML = C.fil.map((f, i) => `<div class="fil"><select id="fil-${i}" data-fil="${i}" aria-label="Filamentsorte ${i + 1}">${filOptions(f.id, f.label)}</select><span class="unit"><input id="g-${i}" data-g="${i}" inputmode="decimal" placeholder="0" aria-label="Gramm ${i + 1}" value="${h(f.g)}"><i>g</i></span>${C.fil.length > 1 ? `<button type="button" data-a="delFil" data-i="${i}" aria-label="Farbe entfernen">×</button>` : ''}</div>`).join('');
}
function fillCalc() {
  for (const k of F) $('c-' + k).value = C[k];
  $('c-incl').checked = C.incl;
  $('more').open = ['qty', 'note', 'changes', 'nach', 'zub', 'versand', 'own'].some(k => C[k]);
  drawFils(); drawPend(); drawCalc();
}
function drawCalc() {
  document.querySelector('[data-next=rechnung]').hidden = !biz();
  const r = calcJob(parsed(), S, priceOf);
  $('bigPrice').textContent = eur(r.preis);
  $('calcTitle').textContent = C.id ? 'Auftrag bearbeiten' : 'Verkaufspreis';
  $('saveJob').textContent = C.id ? 'Änderungen speichern' : 'Speichern';
  $('seg').innerHTML = Object.entries(GROUPS).map(([k, t]) => `<button type="button" data-a="group" data-g="${k}" aria-pressed="${k === C.group}">${h(t)}<b>${eur(calcJob(parsed(k), S, priceOf).preis)}</b></button>`).join('');
  $('inclRow').hidden = !(C.incl || num(C.changes)); $('imp').textContent = C.imp; $('imp').hidden = !C.imp;
  const x = C.src || {}, K = Object.keys(SRCN).filter(k => x[k]); $('src').hidden = !K.some(k => x[k] !== 'hand'); $('src').textContent = K.map(k => `${SRCN[k]} ${SRC[x[k]]}`).join(', ') + '. Alles lässt sich von Hand ändern.';
  $('ffHint').hidden = !(C.group === 'ff' && num(C.planMin));
  const L = [['Umsatzsteuer', r.ust, '#cfe5e6'], [r.own ? 'Anpassung' : 'Aufschlag', r.auf, '#ff8a3d'], ['Versand', r.versand, '#f3b6c8'], ['Zusatzkosten', r.extra - r.wear, '#c9b8f0'], ['Verschleiß', r.wear, '#e3cf9a'], ['Planung', r.planung, '#ffffff'], ['Strom', r.strom, '#ffd25e'], ['Verlust', r.verlust, '#b7e3a1'], ['Material', r.material, '#7fd4cf']].filter(l => l[1] > 0.0001);
  const top = Math.max(...L.map(l => l[1]), 1);
  $('layers').innerHTML = `<svg viewBox="0 0 46 44" aria-hidden="true"><path d="M8 0h30v18H8z" fill="#cfd9da"/><path d="M8 5h30M8 10h30" stroke="#7b8e90" stroke-width="2"/><path d="M13 18h20v9l-7 11h-6l-7-11z" fill="#e0a944"/><path d="M21 38h4v6h-4z" fill="#ff8a3d"/></svg>` +
    (L.length ? L.map(l => `<div style="flex-grow:${(l[1] / top * 10).toFixed(3)};background-color:${l[2]}"><span>${l[0]}</span><span>${eur(l[1])}</span></div>`).join('') : '<div style="background-color:#cfe5e6;flex-grow:0">Gib Filament und Druckzeit ein</div>');
  const info = [];
  if (r.auf < -0.004) info.push(`Dein eigener Preis liegt ${eur(-r.auf)} unter den Kosten.`);
  if (r.kwh) info.push(`${nf(r.kwh, 2)} kWh Strom.`);
  if (r.grams) info.push(`Vom Bestand gehen ca. ${gram(r.grams + r.loss)} ab${r.loss ? `, davon ${nf(r.loss, 1, 0)} g Verlust` : ''}.`);
  $('calcInfo').textContent = info.join(' ');
  const sh = short({ calc: r }); $('short').textContent = sh; $('short').hidden = !sh;
}
// Reicht das Filament? Leerer Text heißt ja.
const short = j => D.filaments.filter(f => j.calc.use[f.id] > rest(f)).map(f => `${f.name} reicht nicht: gebraucht werden ca. ${gram(j.calc.use[f.id])}, da sind noch ca. ${gram(rest(f))}.`).join(' ');
function drawRecent() {
  const L = D.jobs.slice().sort((a, b) => desc(a.createdAt, b.createdAt)).slice(0, 3);
  $('recent').hidden = !L.length; $('recent').innerHTML = `<div class="row sp" style="margin-bottom:10px"><h2>Zuletzt gespeichert</h2><button class="btn" data-a="go" data-v="jobs">Alle Aufträge</button></div><div class="list">${L.map(jobRow).join('')}</div>`;
}
/* Stoppuhr: merkt sich die Startzeit, läuft also auch nach dem Schließen weiter */
const five = ms => Math.max(5, Math.round(ms / 3e5) * 5);
function tick() {
  const b = $('watch'), t = C.watch ? Date.now() - C.watch : 0; b.classList.toggle('run', !!C.watch);
  b.textContent = C.watch ? `Stopp bei ${Math.floor(t / 36e5)}:${pad(Math.floor(t / 6e4) % 60)}:${pad(Math.floor(t / 1e3) % 60)}` : 'Stoppuhr starten';
}
setInterval(() => { if (C.watch && view === 'calc') tick(); }, 1000);
/* Werte aus der Druckdatei */
function matchFil(f) { // nächste Farbe im Bestand, wenn sie ähnlich genug ist und das Material im Namen passt
  const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); if (!/^#[0-9a-f]{6}$/i.test(f.color)) return '';
  const a = rgb(f.color), mat = f.type.toLowerCase().split(/[ -]/)[0];
  const L = D.filaments.filter(x => !x.hidden && !(/\b(pla|petg|abs|asa|tpu|pa|pc|pva)\b/i.test(x.name) && mat && !x.name.toLowerCase().includes(mat))).map(x => [Math.hypot(...rgb(color(x.color)).map((v, i) => v - a[i])), x.id]).sort((p, q) => p[0] - q[0]);
  return L[0]?.[0] < 70 ? L[0][1] : '';
}
const hm = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} Std ${m % 60} min`; };
const plateText = p => `${p.sel.length > 1 ? 'Platten' : 'Platte'} ${p.sel.map((n, i) => n + (p.names?.[i] ? ` (${p.names[i]})` : '')).join(', ')} von ${p.all}`;
// Datei mit mehreren Platten: auswählen, was gerechnet wird. Ergebnis: Nummern oder null bei Abbruch.
function choosePlates(P, name, sel, warn) {
  const urls = [], okP = p => P.est || p.ok, on = p => okP(p) && (!sel || sel.includes(p.index));
  show('Platten auswählen', `<form style="display:grid;gap:12px;padding:0"><p style="overflow-wrap:anywhere">${h(name)} hat ${P.list.length} Platten. Welche willst du berechnen?</p>
  <div class="plates">${P.list.map(p => { let u = ''; if (p.png) urls.push(u = URL.createObjectURL(p.png)); return `<label class="plate${okP(p) ? '' : ' off'}"><input type="checkbox" value="${p.index}"${on(p) ? ' checked' : ''}${okP(p) ? '' : ' disabled'}>${u ? `<img src="${u}" alt="">` : '<i></i>'}<span><b>Platte ${p.index}${p.name ? ', ' + h(p.name) : ''}</b><br>${P.est ? `ca. ${gram(p.g)}, ca. ${hm(p.sec)}` : p.ok ? `${gram(p.g)}, ${hm(p.sec)}${p.fil.length > 1 ? `, ${p.fil.length} Filamente` : ''}` : 'Nicht geslict, daher keine Werte'}</span></label>`; }).join('')}</div>
  ${P.est ? '<p class="warn">Diese Datei ist nicht geslict. Gramm und Druckzeit sind aus Form und Druckeinstellungen geschätzt.</p>' : P.list.some(p => !p.ok) ? '<p class="warn">Nicht geslicte Platten kannst du erst mitrechnen, wenn du sie in Bambu Studio slicst und die Datei neu speicherst.</p>' : ''}${warn ? '<p>Deine bisherigen Werte für Gramm und Druckzeit werden ersetzt.</p>' : ''}
  <p id="plSum" role="status" style="font-weight:600"></p><button class="btn p">Übernehmen</button></form>`);
  const d = $('dlg'), form = d.querySelector('form'), pick = () => [...form.querySelectorAll('input:checked')].map(x => +x.value);
  const draw = () => { const L = P.list.filter(p => pick().includes(p.index)); $('plSum').textContent = L.length ? `${L.length === 1 ? '1 Platte' : L.length + ' Platten'}: ${P.est ? 'ca. ' : ''}${gram(L.reduce((a, p) => a + p.g, 0))}, ${P.est ? 'ca. ' : ''}${hm(L.reduce((a, p) => a + p.sec, 0))}` : 'Wähle mindestens eine Platte.'; form.querySelector('.btn').disabled = !L.length; };
  form.addEventListener('change', draw); draw();
  return new Promise(ok => { let r = null; form.addEventListener('submit', e => { e.preventDefault(); r = pick(); close(); }); d.addEventListener('close', () => { urls.forEach(u => URL.revokeObjectURL(u)); ok(r); }, { once: true }); });
}
// Werte einer 3MF übernehmen. false: Datei enthält keine Druckdaten und nur eine Platte.
async function takePlates(blob, name, P, filled) {
  const multi = P.list.length > 1, old = C.plates?.file === name ? C.plates : null; let sel = P.list.map(p => p.index);
  if (multi) {
    sel = await choosePlates(P, name, old?.sel.length ? old.sel : null, filled && !old && !byHand().length);
    if (!sel) { if (old) return; C.plates = { file: name, sel: [], all: P.list.length }; C.imp = 'Noch nichts übernommen. Tippe bei der Datei auf „Platten wählen“.'; return; }
  } else if (filled && !byHand().length && !await ask(`Gramm und Druckzeit aus ${name} übernehmen? Deine bisherigen Werte werden ersetzt.`, 'Übernehmen')) { C.imp = ''; return; }
  const mine = byHand(), stay = mine.length && !await ask(`${mine.map(k => SRCN[k]).join(' und ')} hast du von Hand eingetragen. Durch die Werte aus der Datei ersetzen?`, 'Ersetzen', false, 'Meine Werte behalten') ? mine : [];
  $('imp').textContent = `${name} wird gelesen …`; $('imp').hidden = false;
  const s = await P.sum(sel), min = Math.round(s.sec / 60), g = s.fil.reduce((a, x) => a + x.g, 0);
  C.plates = multi ? { file: name, sel, all: P.list.length, names: sel.map(n => P.list.find(p => p.index === n).name) } : null; const which = multi ? ` ${plateText(C.plates)}.` : '';
  shot = s.png; if (!C.name.trim()) C.name = name.replace(/(\.gcode)?\.3mf$/i, '').replace(/_/g, ' ');
  const several = P.est && P.list.some(p => sel.includes(p.index) && p.fil.length > 1);
  if (!stay.includes('g')) C.fil = s.fil.map(x => ({ id: matchFil(x), g: inp(Math.round(x.g * 100) / 100), label: x.type || '' })), C.incl = !P.est; if (!stay.includes('t')) { C.h = String(Math.floor(min / 60)); C.m = String(min % 60); }
  if (!stay.includes('c')) C.changes = s.changes ? String(s.changes) : ''; const from = P.est ? 'est' : 'file'; C.src = { g: from, t: from, ...(P.est ? {} : { c: from }), ...Object.fromEntries(stay.map(k => [k, 'hand'])) };
  C.imp = P.est ? `Geschätzt: ca. ${gram(g)}${s.sup >= 0.5 ? `, davon ca. ${gram(s.sup)} Stützen` : ''}, ca. ${hm(s.sec)} mit Aufheizen.${which} Grundlage sind die Einstellungen in der Datei: ${P.cfgText}. Die Zeit kann um ein Viertel abweichen.${several ? ' Trag die Farbwechsel unten selbst ein.' : ''} Genaue Werte bringt die geslicte Datei.`
    : `Aus ${name} übernommen: ${gram(g)}, ${hm(s.sec)}, ${s.changes} Farbwechsel.${which}${s.fil.length > 1 ? ' Prüfe kurz, ob die Filamentsorten stimmen.' : ''}`;
}
async function readFiles(list) {
  const say = t => { C.imp = t; $('imp').textContent = t; $('imp').hidden = !t; };
  const filled = C.fil.some(f => num(f.g)) || num(C.h) || num(C.m);
  let est = 0, sec = 0, first = null;
  for (const f of list) {
    say(`${f.name} wird gelesen …`);
    const P = Model.kind(f.name) === '3mf' ? await Model.plates(f) : null;
    if (P) { await takePlates(f, f.name, P, filled); keep(); drawPend(); return fillCalc(); }
    const r = Model.estimate(await Model.mesh(f, f.name)); est += r.g; sec += r.sec; first ||= f;
  }
  if (!first) return say('');
  if (!C.name.trim()) C.name = first.name.replace(/\.\w+$/, '').replace(/_/g, ' ');
  if (!C.fil.some(f => num(f.g))) { C.fil[0].g = inp(Math.round(est * 10) / 10); C.incl = false; C.src = { ...C.src, g: 'est' }; sec += Model.READY; if (!num(C.h) && !num(C.m)) { C.src.t = 'est'; const m = Math.round(sec / 60); C.h = String(Math.floor(m / 60)); C.m = String(m % 60); } C.imp = `Geschätzt: ca. ${gram(est)}, ca. ${hm(sec)} mit Aufheizen. Gerechnet mit 0,2 mm Schicht, 15 % Füllung und ohne Stützen, denn diese Datei enthält keine Druckeinstellungen. Genaue Werte bringt die geslicte 3MF.`; }
  else C.imp = 'Datei gelesen. Deine Werte sind unverändert, weil genaue Angaben nur in einer geslicten 3MF stehen.';
  keep(); fillCalc();
}
function drawPend() {
  const have = C.fileIds.map(i => byId('files', i)).filter(Boolean), pl = (name, attr) => `<button type="button" class="btn" data-a="plates" ${attr}>Platten wählen</button>`;
  $('pend').innerHTML = have.map(f => `<li><span>${h(f.name)} <span class="sm mut">gespeichert</span></span>${/\.3mf$/i.test(f.name) ? pl(f.name, `data-id="${h(f.id)}"`) : ''}</li>`).join('') + pending.map((f, i) => `<li><span>${h(f.name)} <span class="sm mut">${nf(f.size / 1e6, 1)} MB</span></span><span class="row" style="flex-wrap:nowrap">${C.plates?.file === f.name ? pl(f.name, `data-i="${i}"`) : ''}<button type="button" class="x" data-a="unpend" data-i="${i}" aria-label="Datei entfernen">×</button></span></li>`).join('');
}
$('calcForm').addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'c-incl') { C.incl = t.checked; keep(); return drawCalc(); }
  const sk = t.dataset.g != null ? 'g' : t.id === 'c-h' || t.id === 'c-m' ? 't' : t.id === 'c-changes' ? 'c' : ''; if (sk) C.src = { ...C.src, [sk]: 'hand' };
  if (t.dataset.g != null) C.fil[+t.dataset.g].g = t.value;
  else if (t.dataset.fil != null) C.fil[+t.dataset.fil].id = t.value;
  else if (t.id.startsWith('c-') && F.includes(t.id.slice(2))) C[t.id.slice(2)] = t.value;
  else return;
  keep(); drawCalc();
});
$('calcForm').addEventListener('submit', e => { e.preventDefault(); const next = e.submitter?.dataset.next; busy(e.submitter || $('saveJob'), () => saveJob(next)); });
async function saveJob(next) {
  need();
  if (C.watch) A.watch();
  if (next === 'rechnung' && !sellerOk()) return askSeller();
  const p = parsed(), old = C.id && byId('jobs', C.id);
  if (!C.name.trim()) { $('c-name').focus(); throw fail('Gib dem Auftrag einen Namen.'); }
  const calc = calcJob(p, S, priceOf);
  if (!calc.preis && !calc.grams && !calc.hours) throw fail('Trag zuerst Filament oder Druckzeit ein.');
  if (old && activeInvoice(old.id)) throw fail(HASINV());
  const id = C.id || uid();
  if (old?.printedAt) await put('expenses', 'strom-' + id, powerExpense({ id, name: C.name.trim(), calc, ist: old.ist }, old.printedAt));
  const fileIds = [...C.fileIds];
  const job = { ...(old || { status: 'entwurf', createdAt: new Date().toISOString() }), ...p, name: C.name.trim(), cust: C.cust.trim(), note: C.note.trim(), photo: C.photo || old?.photo || null, fileIds, calc };
  delete job.plan;
  if (shot && !job.photo && assets) try { job.photo = (await assets.upload(shot, { type: 'image/png', name: `Foto ${job.name}.png` })).id; } catch {}
  await put('jobs', id, job); C.id = id; keep();
  let bad = '';
  const big = [];
  while (pending.length) {
    const f = pending[0];
    try { fileIds.push(await storeFile(f)); await put('jobs', id, { ...job, fileIds }); C.fileIds = fileIds; pending.shift(); }
    catch (e) { if (e.big) { big.push(f.name); pending.shift(); continue; } bad = `Auftrag gespeichert, aber ${f.name} nicht: ${errText(e)}`; break; }
  }
  if (bad) { drawPend(); drawCalc(); return toast(bad); }
  C = fresh0(); shot = null; keep(); fillCalc();
  const now = { ...job, fileIds, id }, i = D.jobs.findIndex(j => j.id === id); if (i < 0) D.jobs.push(now); else D.jobs[i] = now;
  toast(big.length ? `Gespeichert, aber ohne ${big.join(', ')}: größer als 100 MB.` : 'Gespeichert.');
  if (next === 'angebot') await offerNow(id); else if (next === 'rechnung') makeBeleg('rechnung', id); else openJob(id);
}

/* ---------- Druckdateien: in Stücken in der Datenbank ---------- */
const EXT = /\.(3mf|stl|step|stp|obj)$/i, MAXFILE = 1e8;
function pick(list) {
  const ok = [];
  for (const f of list) { if (!EXT.test(f.name)) toast(`${f.name} geht nicht. Erlaubt sind 3MF, STL, OBJ und STEP.`); else if (!f.size) toast(`${f.name} ist leer.`); else ok.push(f); }
  return ok;
}
async function storeFile(f) {
  need(); if (f.size > MAXFILE) { const e = fail('Die Datei ist größer als 100 MB.'); e.big = true; throw e; }
  const id = uid(), a = await assets.upload(f, { name: f.name, id }); await put('files', a.id, { name: f.name, size: f.size, at: today() }); return a.id;
}
const loadFile = f => Store.blob(f.id);
async function dropFile(id) { if (!byId('files', id)) return; await del('files', id); await assets.delete(id); }
async function save(filename, data) {
  filename = filename.replace(/[\\/:*?"<>|]/g, '-'); const b = data instanceof Blob ? data : new Blob([data]);
  if (window.claude?.use) { // Vorschau in Claude
    const dl = await claude.use('downloads').catch(() => null); if (!dl) throw fail('Dateien speichern geht in dieser Vorschau nicht.');
    try { await dl.save({ filename, data: b }); } catch (e) { if (e?.code !== 'declined') throw fail('Dateien speichern geht in dieser Vorschau nicht.'); } return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// PDF, Excel und Sicherung: herunterladen und eine Kopie in Google Drive ablegen
async function saveExport(filename, b) { await save(filename, b); const st = Store.status(); if (st.linked && st.token) { await Store.keepExport(filename, b); toast(`${filename} gespeichert, auch in Google Drive.`); } }
const canShare = f => { try { return !window.claude && !!navigator.canShare?.({ files: [f] }); } catch { return false; } };
const pdfShare = canShare(new File(['x'], 'x.pdf', { type: 'application/pdf' }));
const dz = $('drop');
for (const x of ['dragover', 'dragleave', 'drop']) addEventListener(x, e => { const z = e.target.closest?.('.drop'); e.preventDefault(); if (z) z.classList.toggle('on', x === 'dragover'); });
addEventListener('drop', e => { const z = e.target.closest?.('.drop'); if (z) takeFiles(z, e.dataTransfer.files); });
document.addEventListener('change', e => { if (e.target.id === 'c-file') { takeFiles(dz, e.target.files); e.target.value = ''; } if (e.target.id === 'j-photo' && e.target.files[0]) { const f = e.target.files[0], id = detail; e.target.value = ''; busy(null, async () => { const p = (await upReceipt(f)).receipt, j = byId('jobs', id), old = j.photo; await put('jobs', id, { ...j, photo: p }); await dropPhoto(old, id); toast('Foto gespeichert.'); }); } if (e.target.id === 'j-file') { takeFiles($('jdrop'), e.target.files); e.target.value = ''; } });
function takeFiles(zone, list) {
  const ok = pick([...list]);
  if (zone === dz) { if (!ok.length) return; pending.push(...ok); drawPend(); return busy(null, async () => { try { await readFiles(ok); } catch (e) { C.imp = ''; $('imp').hidden = true; throw e; } }); }
  const id = detail; if (!id || !ok.length) return;
  busy(null, async () => { for (const f of ok) { toast(`${f.name} wird gespeichert …`); const fid = await storeFile(f); const j = byId('jobs', id); await put('jobs', id, { ...j, fileIds: [...(j.fileIds || []), fid] }); } toast('Gespeichert.'); });
}

async function dropPhoto(p, jid) { if (p && !D.jobs.some(o => o.id !== jid && o.photo === p)) await assets?.delete(p).catch(() => {}); }
/* ---------- Aufträge, Angebote, Rechnungen ---------- */
let jobTab = 'jobs', q = '', jf = 'offen';
const offersOf = id => D.belege.filter(b => b.jobId === id && b.type === 'angebot');
const activeInvoice = id => D.belege.find(b => b.jobId === id && b.type === 'rechnung' && !b.storno);
const STAT = { entwurf: 'Berechnet', angebot: 'Angebot offen', angenommen: 'Angenommen', abgelehnt: 'Abgelehnt' };
const tags = j => `<span class="tag${j.printedAt ? ' ok' : ''}">${j.printedAt ? 'Gedruckt' : STAT[j.status] || 'Berechnet'}</span>` + (j.paidAt ? '<span class="tag ok">Bezahlt</span>' : biz() && activeInvoice(j.id) ? '<span class="tag w">Rechnung offen</span>' : '');
// Echte Werte nach dem Druck (j.ist) gelten für Bestand, Strom und Übersicht. Der vereinbarte Preis bleibt.
const real = j => { const c = j.calc, all = c.grams + c.loss, g = j.ist?.g ?? all, hours = j.ist?.min != null ? j.ist.min / 60 : c.hours, f = c.hours ? hours / c.hours : 0; return { g, hours, kwh: c.hours ? c.kwh * f : hours * S.watt / 1000, strom: c.hours ? c.strom * f : hours * S.watt / 1000 * S.ct / 100, use: id => (c.use[id] || 0) * (all ? g / all : 1) }; };
const powerExpense = (j, date) => ({ type: 'strom', date, amount: round2(real(j).strom), kwh: real(j).kwh, text: 'Strom für ' + j.name, jobId: j.id });
const desc = (a, b) => a < b ? 1 : a > b ? -1 : 0;
const lastOffer = id => offersOf(id).filter(shown).sort((a, b) => desc(a.id, b.id))[0];
// Der eine Schritt, der bei diesem Auftrag gerade dran ist: [Text, Aktion, Zusatz]
function nextStep(j) {
  const inv = activeInvoice(j.id);
  if (j.status === 'abgelehnt' && !j.printedAt) return ['Nochmal drucken', 'repeat'];
  if (!j.printedAt && !j.paidAt && !inv) { if (j.status === 'angebot') return ['Angebot angenommen', 'offer', 'data-s="angenommen"']; if (j.status !== 'angenommen' && j.group !== 'ff') return ['Angebot senden', 'offerNow']; }
  if (!j.printedAt) return ['Druck abgeschlossen', 'print'];
  if (!j.paidAt) return inv || j.group === 'ff' || !biz() ? ['Bezahlt', 'pay'] : ['Rechnung erstellen', 'mk', 'data-t="rechnung"'];
  return ['Nochmal drucken', 'repeat'];
}
const nextBtn = (j, cls) => { const n = nextStep(j); return `<button class="btn ${cls}" data-a="${n[1]}" ${n[2] || ''} data-id="${h(j.id)}">${n[0]}</button>`; };
const jobRow = j => `<div class="itw${j.photo ? ' ph' : ''}">${j.photo ? `<img data-b="${h(j.photo)}" alt="" loading="lazy">` : ''}<button class="it" data-a="job" data-id="${h(j.id)}"><b>${h(j.name)}</b><span class="r">${eur(j.calc.preis)}</span><span class="sm mut">${h([j.cust, GROUPS[j.group], de(j.createdAt)].filter(Boolean).join(' · '))}</span><span>${tags(j)}</span></button>${nextBtn(j, 'nx')}</div>`;
function drawJobs() {
  const v = $('jobs'), foc = document.activeElement?.id === 'q';
  const T = { jobs: 'Aufträge', angebot: 'Angebote', rechnung: 'Rechnungen' }; if (!biz()) { delete T.rechnung; if (jobTab === 'rechnung') jobTab = 'jobs'; }
  const hit = s => s.toLowerCase().includes(q.toLowerCase());
  let list;
  if (jobTab === 'jobs') {
    const js = D.jobs.filter(j => hit(j.name + ' ' + j.cust + ' ' + j.note) && (q || jf === 'alle' || (jf === 'offen') === !(j.printedAt && j.paidAt || j.status === 'abgelehnt'))).sort((a, b) => desc(a.createdAt, b.createdAt));
    list = js.map(jobRow).join('');
  } else list = D.belege.filter(b => shown(b) && (jobTab === 'angebot' ? b.type === 'angebot' : b.type !== 'angebot') && hit(b.id + b.customer.name + b.text)).sort((a, b) => desc(a.date + a.id, b.date + b.id)).map(b => {
    const j = byId('jobs', b.jobId), st = b.type === 'storno' ? 'Storno' : b.storno ? 'Storniert' : b.type === 'angebot' ? (j?.status === 'abgelehnt' ? 'Abgelehnt' : j?.status === 'angebot' ? 'Offen' : 'Angenommen') : j?.paidAt ? 'Bezahlt' : b.until < today() ? 'Überfällig' : 'Offen';
    return `<button class="it" data-a="beleg" data-id="${h(b.id)}"><b>${h(b.id)}</b><span class="r">${eur(b.total)}</span><span class="sm mut">${h([b.customer.name, b.text, de(b.date)].filter(Boolean).join(' · '))}</span><span><span class="tag${st === 'Bezahlt' || st === 'Angenommen' ? ' ok' : st === 'Überfällig' ? ' w' : ''}">${st}</span></span></button>`;
  }).join('');
  v.innerHTML = `<div class="row sp"><h1>${T[jobTab]}</h1><button class="btn p" data-a="go" data-v="calc">Neu berechnen</button></div>
  <div class="tabs">${Object.entries(T).map(([k, t]) => `<button data-a="jobTab" data-t="${k}" aria-pressed="${k === jobTab}">${t}</button>`).join('')}</div>
  <div class="row"><input id="q" type="search" placeholder="Suchen" aria-label="Suchen" value="${h(q)}" style="flex:1 1 180px;width:auto">${jobTab === 'jobs' ? `<div class="tabs"><button data-a="jf" data-t="offen" aria-pressed="${jf === 'offen'}">Offen</button><button data-a="jf" data-t="fertig" aria-pressed="${jf === 'fertig'}">Erledigt</button><button data-a="jf" data-t="alle" aria-pressed="${jf === 'alle'}">Alle</button></div>` : ''}</div>` +
    (list ? `<div class="list">${list}</div>` : `<div class="empty"><h2>${q ? 'Nichts gefunden' : 'Hier ist noch nichts'}</h2><p>${jobTab === 'jobs' ? 'Berechne einen Druck und speichere ihn, dann steht er hier.' : 'Öffne einen Auftrag und erstelle daraus ' + (jobTab === 'angebot' ? 'ein Angebot.' : 'eine Rechnung.')}</p></div>`);
  if (foc) { const e = $('q'); e.focus(); e.setSelectionRange(q.length, q.length); }
}
document.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; drawJobs(); } });
function printed(j) {
  const x = real(j), m = Math.round(x.hours * 60), again = !!j.printedAt;
  show(again ? 'Echte Werte' : 'Druck abgeschlossen', `<p>${again ? '' : 'Prima. '}Was hat der Druck wirklich gebraucht? Dann stimmen Bestand und Strom. Weißt du es nicht, lass die Werte stehen.</p>
  ${ufld('r-g', 'Filament insgesamt', 'g', Math.round(x.g * 10) / 10)}<div class="g2">${ufld('r-h', 'Druckzeit', 'Std', Math.floor(m / 60))}${ufld('r-m', '&nbsp;', 'Min', m % 60)}</div>
  <p class="sm mut">Gerechnet waren ${gram(j.calc.grams + j.calc.loss)} und ${hm(j.calc.hours * 3600)}. Der Preis von ${eur(j.calc.preis)} ändert sich dadurch nicht.</p><button class="btn p">${again ? 'Speichern' : 'Als gedruckt buchen'}</button>`, async () => {
    need(); const g = num($('r-g').value), min = Math.round(num($('r-h').value) * 60 + num($('r-m').value)), same = Math.abs(g - Math.round(x.g * 10) / 10) < 0.01 && min === m, n = { ...j, printedAt: j.printedAt || today(), ist: same ? j.ist || null : { g, min } };
    await put('expenses', 'strom-' + j.id, powerExpense(n, n.printedAt)); await put('jobs', j.id, n); await wait(5); toast(`Gebucht: ${gram(real(n).g)} Filament und ${eur(real(n).strom)} Strom.`); openJob(j.id);
  });
}
function openJob(id) {
  const j = byId('jobs', id); if (!j) return close();
  const c = j.calc, inv = biz() && activeInvoice(id), at = $('dlg').scrollTop, same = detail === id, open = same && $('j-more')?.open;
  const lines = [['Material', c.material], ['Verlust (Spülen, Farbwechsel)', c.verlust || 0], ['Strom', c.strom], ['Planung', c.planung], ['Verschleiß', c.wear || 0], ['Zusatzkosten', c.extra - (c.wear || 0)], ['Versand', c.versand], [c.own ? 'Anpassung' : 'Aufschlag', c.auf], ['Umsatzsteuer', c.ust || 0]].filter(l => Math.abs(l[1]) > 0.0001);
  show(j.name, `<div>${tags(j)}</div>
  <p class="mut">${h([j.cust, GROUPS[j.group], j.qty > 1 ? j.qty + ' Stück' : '', gram(c.grams), nf(c.hours, 1, 0) + ' Std Druck'].filter(Boolean).join(' · '))}</p>${j.plates ? `<p class="mut" style="overflow-wrap:anywhere">${h(plateText(j.plates))} aus ${h(j.plates.file)}</p>` : ''}${j.note ? `<p>${h(j.note)}</p>` : ''}
  ${j.ist ? `<p class="mut">Wirklich gebraucht: ${gram(j.ist.g)}, ${hm(j.ist.min * 60)}</p>` : ''}
  <div class="cost">${lines.map(l => `<span>${l[0]}</span><span>${eur(l[1])}</span>`).join('')}<b>Preis</b><b style="text-align:end">${eur(c.preis)}</b></div>
  ${j.photo ? `<img class="phto" data-b="${h(j.photo)}" alt="Foto zu ${h(j.name)}">` : ''}${!j.printedAt && short(j) ? `<p class="warn">${h(short(j))}</p>` : ''}
  <div class="big3">${nextBtn(j, 'p')}<button class="btn" data-a="offerNow" data-id="${id}">Angebot</button>${inv ? `<button class="btn" data-a="beleg" data-id="${h(inv.id)}">${h(inv.id)}</button>` : biz() ? `<button class="btn" data-a="mk" data-t="rechnung" data-id="${id}">Rechnung</button>` : ''}</div>
  <div><h3>Druckdateien</h3><ul class="files">${(j.fileIds || []).map(i => byId('files', i)).filter(Boolean).map(f => `<li><span>${h(f.name)}</span><span class="row" style="flex-wrap:nowrap;gap:6px"><button class="btn" data-a="getFile" data-id="${h(f.id)}">Laden</button><button class="x" data-a="rmFile" data-id="${h(f.id)}" data-j="${id}" aria-label="Datei löschen">×</button></span></li>`).join('')}</ul>
  <label class="drop" id="jdrop" for="j-file">Datei ablegen oder antippen</label><input type="file" id="j-file" multiple hidden></div>
  <details id="j-more"${open ? ' open' : ''}><summary>Weitere Aktionen</summary><div class="row"><label class="btn" for="j-photo">${j.photo ? 'Foto ersetzen' : 'Foto hinzufügen'}</label><input type="file" id="j-photo" accept="image/*" hidden>
  ${j.printedAt ? `<button class="btn" data-a="realEdit" data-id="${id}">Echte Gramm und Zeit</button><button class="btn" data-a="unprint" data-id="${id}">Doch nicht gedruckt</button>` : `<button class="btn" data-a="print" data-id="${id}">Druck abgeschlossen</button>`}
  ${j.paidAt ? `<button class="btn" data-a="unpay" data-id="${id}">Doch nicht bezahlt</button>` : `<button class="btn" data-a="pay" data-id="${id}">Bezahlt</button>`}
  ${j.status === 'angebot' ? `<button class="btn" data-a="offer" data-s="abgelehnt" data-id="${id}">Angebot abgelehnt</button>` : ''}
  <button class="btn" data-a="repeat" data-id="${id}">Nochmal drucken</button><button class="btn" data-a="edit" data-id="${id}">Bearbeiten</button><button class="btn bad" data-a="rmJob" data-id="${id}">Löschen</button></div></details>`);
  detail = id; if (same) $('dlg').scrollTop = at;
}
function toCalc(j, copy) {
  C = { ...fresh0(), id: copy ? null : j.id, name: j.name, group: j.group, fil: j.fil.map(f => ({ id: f.id, g: inp(f.g || ''), label: f.label })), planMin: inp(planMinutes(j) || ''), incl: !!j.incl, photo: j.photo || null, cust: j.cust, note: j.note, fileIds: [...(j.fileIds || [])], plates: j.plates || null, src: { ...j.src } };
  for (const k of ['h', 'm', 'changes', 'nach', 'zub', 'versand']) C[k] = inp(j[k] || '');
  C.qty = j.qty > 1 ? String(j.qty) : ''; C.own = inp(j.own ?? '');
  pending = []; shot = null; keep(); fillCalc(); close(); go('calc');
}

/* ---------- Belege ---------- */
const taxOf = b => b.tax ?? 'klein'; // ältere Belege
// Privat und Gewerbe sind getrennt: Im Privatmodus sind Rechnungen und gewerbliche Angebote ausgeblendet, nicht gelöscht.
const shown = b => biz() || taxOf(b) === 'privat';
const NOTE19 = 'Steuerfrei nach § 19 Abs. 1 UStG (Kleinunternehmerregelung). Es wird keine Umsatzsteuer berechnet.';
async function nextNr(prefix, date) {
  const st = Store.status(); let tail = '';
  if (st.linked) { // erst den Stand der anderen Geräte holen, damit keine Nummer doppelt vergeben wird
    const ok = await Store.sync(); if (!ok && prefix === 'RE') throw fail('Rechnungsnummern brauchen den Abgleich mit Google Drive. Geh online und tippe oben auf „Abgleichen“.');
    if (!ok) tail = '-' + st.device.slice(-3); await wait(30);
  }
  const p = `${prefix}-${date.slice(0, 4)}-`;
  let n = Math.max(0, ...D.belege.filter(b => b.id.startsWith(p)).map(b => parseInt(b.id.slice(p.length), 10) || 0)) + 1;
  while ((await db.doc('belege/' + p + pad3(n) + tail).get()).exists) n++;
  return p + pad3(n) + tail;
}
const pad3 = n => String(n).padStart(3, '0');
const taxSnap = j => ({ tax: biz() ? S.taxMode : 'privat', vat: S.vat, ust: j.calc.ust || 0 });
// Privat: Angebote ohne Steuerangaben, keine Rechnungen. Ohne Auswahl (ältere Daten) gilt Gewerbe.
const biz = (m = S.mode) => m !== 'privat', taxNow = () => biz() ? S.taxMode : '';
const PRIVNOTE = 'Privates Angebot, keine gewerbliche Tätigkeit. Es wird keine Umsatzsteuer ausgewiesen.';
// Private Angebote tragen den Namen der App, keine Angaben zur Person.
const sellerSnap = () => Object.fromEntries(SELLER.map(k => [k, biz() ? S.seller[k] : '']));
const MADE = 'Dieses Angebot wurde erstellt mit M.A.R.I.A.N. 3.0';
const HASINV = () => biz() ? 'Dazu gibt es schon eine Rechnung. Storniere sie zuerst.' : 'Zu diesem Auftrag gibt es im Gewerbemodus eine Rechnung. Leg ihn mit „Nochmal drucken“ neu an, wenn du etwas ändern willst.';
const hasFirm = () => !!(S.logo || S.taxMode || SELLER.some(k => S.seller[k]));
const sellerOk = () => S.taxMode && ['name', 'owner', 'address', 'tax'].every(k => S.seller[k].trim());
const taxFits = j => (taxNow() === 'regel') === !!j.calc.ust ? '' : `Dieser Auftrag wurde ${j.calc.ust ? 'mit' : 'ohne'} Umsatzsteuer berechnet. Öffne „Bearbeiten“ und speichere ihn neu.`;
const askSeller = () => { close(); go('more-view'); $('s-name')?.focus(); toast('Für Rechnungen fehlen noch Angaben: Unternehmen, Inhaber, Anschrift, Umsatzsteuer und Steuernummer.'); };
const custOf = name => D.customers.find(c => c.name === name);
const matOf = j => [...new Set(j.fil.map(f => byId('filaments', f.id)?.name || f.label).filter(Boolean))].join(', ');
async function upCust(name, v) { if (!name) return; const k = custOf(name), n = { address: '', phone: '', ...k, ...v, name }; if (!k || n.address !== (k.address || '') || n.phone !== (k.phone || '')) await put('customers', k?.id || uid(), n); }
// Der Kunde sieht weder Verschleiß noch Aufschlag. Der Verschleiß steckt im Material (costItems), bei Druckzeit ohne Filament im Strom. Der Betrag steckt in „Planung und Arbeitszeit“, dann ohne Minuten. Auch für früher gespeicherte Angebote.
const WORK = 'Planung und Arbeitszeit', isUp = x => /^(Aufschlag|Anpassung)$/.test(x.t) && x.sum > 0;
function hideUp(L) {
  const wear = L?.find(x => x.t === 'Verschleiß und Fehldrucke'); if (wear) { const to = L.find(x => x.t.startsWith('Material ')) || L.find(x => x.t === 'Strom'); if (to) L = L.filter(x => x !== wear).map(x => x === to ? { ...x, sum: round2(x.sum + wear.sum) } : x); }
  const up = L?.find(isUp); if (!up) return L;
  const at = L.find(x => x.t === WORK) || up; return L.filter(x => x === at || x !== up).map(x => x === at ? { t: WORK, q: '', sum: at === up ? up.sum : round2(at.sum + up.sum) } : x);
}
// Kostenaufstellung aus der Berechnung. Rundungsreste gehen auf die Arbeitszeit mit Aufschlag, sonst auf den größten Posten, damit die Summe auf den Cent stimmt.
function costItems(j) {
  const c = j.calc, w = j.fil.map(f => f.g * priceOf(f.id)), W = w.reduce((a, x) => a + x, 0), min = planMinutes(j), all = c.extra - (j.nach || 0) - (j.zub || 0), wear = c.wear ?? all, fail = all - wear; // ältere Aufträge kennen nur die Summe aus Verschleiß und Fehldrucken
  const L = hideUp([...j.fil.map((f, i) => ({ t: 'Material ' + (byId('filaments', f.id)?.name || f.label || 'Filament'), q: gram(f.g * j.qty), sum: W ? (c.material + wear) * w[i] / W : 0 })),
    { t: 'Filament für Spülen und Farbwechsel', q: gram(c.loss), sum: c.verlust || 0 }, { t: 'Strom', q: hm(c.hours * 3600) + ' Druck', sum: c.strom + (W ? 0 : wear) }, { t: WORK, q: min + ' min', sum: c.planung }, { t: 'Nacharbeit', q: '', sum: j.nach || 0 }, { t: 'Zubehör', q: '', sum: j.zub || 0 }, { t: 'Fehldrucke', q: '', sum: fail },
    { t: c.auf < 0 ? 'Nachlass' : c.own ? 'Anpassung' : 'Aufschlag', q: '', sum: c.auf }, { t: 'Versand', q: '', sum: c.versand || 0 }].map(x => ({ ...x, sum: round2(x.sum) })).filter(x => x.sum));
  const d = round2(c.preis - (c.ust || 0) - L.reduce((a, x) => a + x.sum, 0)); if (d && L.length) { const m = L.find(x => x.t === WORK && !x.q) || L.reduce((a, x) => x.sum > a.sum ? x : a); m.sum = round2(m.sum + d); }
  return L;
}
const offerParts = j => ({ items: costItems(j), split: !biz(), parts: j.plates ? plateText(j.plates) : '' });
// Angebot mit einem Tipp. Ein unverändertes Angebot wird wieder geöffnet statt doppelt angelegt.
async function offerNow(jid) {
  need(); const j = byId('jobs', jid); if (taxFits(j)) return toast(taxFits(j)); const o = lastOffer(jid), k = custOf(j.cust), mat = matOf(j), text = '3D-Druck: ' + j.name;
  if (o && o.total === j.calc.preis && o.qty === j.qty && o.jobName === j.name && (o.jobMat ?? '') === mat && o.customer.name === j.cust && taxOf(o) === taxSnap(j).tax && JSON.stringify(hideUp(o.items)) === JSON.stringify(costItems(j)) && o.until >= today()) return openBeleg(o.id);
  const b = { type: 'angebot', date: today(), until: today(S.validDays), leistung: '', jobId: jid, customer: { name: j.cust, address: k?.address || '' }, text, jobName: j.name, jobMat: mat, material: mat, versand: j.versand || 0, qty: j.qty, total: j.calc.preis, ...taxSnap(j), note: '', seller: sellerSnap(), ...docSnap(), ...offerParts(j) };
  const nr = await nextNr('AN', b.date); await put('belege', nr, b); await upCust(j.cust, {}); Store.sync();
  if (j.status !== 'angenommen') await put('jobs', jid, { ...j, status: 'angebot' });
  openBeleg(nr, { ...b, id: nr });
}
function editOffer(id) {
  const b = byId('belege', id), k = custOf(b.customer.name);
  show(id + ' ändern', `<div class="g2">${fld('b-name', 'Kunde', b.customer.name, 'maxlength="120"')}${fld('b-phone', 'WhatsApp-Nummer', k?.phone, 'type="tel" maxlength="30"')}</div>
  <label class="f">Anschrift<textarea id="b-addr" maxlength="400">${h(b.customer.address)}</textarea></label>${fld('b-text', 'Bezeichnung', b.text, 'required maxlength="200"')}
  <div class="g2">${fld('b-mat', 'Material und Farbe', b.material, 'maxlength="160"')}${fld('b-until', 'Gültig bis', b.until, 'type="date" required')}</div>
  <label class="f">Text für den Kunden${taxOf(b) === 'privat' ? ' (steht nur im PDF)' : ''}<textarea id="b-note" maxlength="600" placeholder="z. B. Fertig bis Freitag, Abholung möglich">${h(b.note)}</textarea></label>${b.items?.length ? `<label class="c"><input type="checkbox" id="b-split"${b.split ? ' checked' : ''}>Kosten einzeln aufführen (Material, Strom, Planung ...)</label>` : ''}<button class="btn p">Speichern</button>`, async () => {
    const g = i => $('b-' + i).value.trim(), n = { ...b, split: !!$('b-split')?.checked, until: g('until'), text: g('text'), material: g('mat'), note: g('note'), customer: { name: g('name'), address: g('addr') } };
    if (n.until < n.date) throw fail('Das Enddatum liegt vor dem Angebotsdatum.');
    await put('belege', id, n); await upCust(g('name'), { address: g('addr'), phone: g('phone') });
    const j = byId('jobs', b.jobId); if (j && j.cust !== g('name')) await put('jobs', j.id, { ...j, cust: g('name') });
    openBeleg(id, n);
  });
}
function waText(b) {
  if (b.type === 'angebot' && taxOf(b) === 'privat') return [`*Angebot für den 3D-Druck (${b.text.replace(/^3D-Druck: /, '')})*`, '', ...(b.split && b.items?.length ? [...hideUp(b.items).map(i => `${i.t}: ${eur(i.sum)}`), ''] : []), `*Gesamtkosten: ${eur(b.total)}*`, '', 'Liebe Grüße'].join('\n');
  const s = taxOf(b) === 'privat' ? DEFAULTS.seller : b.seller.name ? b.seller : S.seller, L = [`*${TITLE[b.type]} ${b.id}*`, `Hallo${b.customer.name ? ' ' + b.customer.name : ''},`, b.type === 'angebot' ? 'hier ist dein Angebot:' : 'hier ist deine Rechnung. Das PDF schicke ich dir dazu.', '', `*${b.text}*`, `Menge: ${b.qty} Stück`];
  if (b.material) L.push('Material: ' + b.material); if (b.split && b.items) L.push('', ...hideUp(b.items).map(i => `${i.t}${i.q ? ` (${i.q})` : ''}: ${eur(i.sum)}`), ...(b.ust ? [`Umsatzsteuer: ${eur(b.ust)}`] : []), ''); else if (b.versand) L.push('Versand ist im Preis enthalten.');
  L.push(`*Preis: ${eur(b.total)}*`, `${b.type === 'angebot' ? 'Gültig bis' : 'Zahlbar bis'}: ${de(b.until)}`);
  if (b.type === 'rechnung' && s.bank) L.push('Bankverbindung: ' + s.bank);
  if (b.note) L.push('', b.note);
  if (steuer(b)) L.push('', steuer(b)); L.push('', 'Viele Grüße'); if (s.name) L.push(s.name); if (taxOf(b) === 'privat') L.push('', MADE); return L.join('\n');
}
// 0171… wird zu 49171…, +43… bleibt. Ohne Nummer fragt WhatsApp nach dem Kontakt.
const waNr = p => { const t = String(p || '').trim(), d = t.replace(/\(0\)/, '').replace(/\D/g, ''); return !d ? '' : t.startsWith('+') ? d : d.startsWith('00') ? d.slice(2) : d.startsWith('0') ? '49' + d.slice(1) : d; };
const waLink = b => `https://wa.me/${waNr(custOf(b.customer.name)?.phone)}?text=${encodeURIComponent(waText(b))}`;
function makeBeleg(type, jid) {
  const j = byId('jobs', jid), rg = type === 'rechnung', s = S.seller;
  if (rg && !biz()) return toast('Rechnungen gibt es nur in der Nutzung „Gewerbe“. Umstellen kannst du das unter „Mehr“.');
  if (rg && !sellerOk()) return askSeller();
  if (taxFits(j)) return toast(taxFits(j));
  const k = D.customers.find(c => c.name === j.cust);
  show(rg ? 'Rechnung erstellen' : 'Angebot erstellen', `${fld('b-name', 'Kunde', j.cust, 'required maxlength="120"')}
  <label class="f">Anschrift<textarea id="b-addr" maxlength="400" ${rg && j.calc.preis > 250 ? 'required' : ''} placeholder="Straße, PLZ, Ort">${h(k?.address)}</textarea></label>
  ${fld('b-text', 'Bezeichnung', '3D-Druck: ' + j.name, 'required maxlength="200"')}
  <div class="g2">${fld('b-date', 'Datum', today(), 'type="date" required')}${rg ? fld('b-lst', 'Lieferdatum', j.printedAt || today(), 'type="date" required') : ''}${fld('b-until', rg ? 'Zahlbar bis' : 'Gültig bis', today(rg ? S.payDays : S.validDays), 'type="date" required')}</div>
  <label class="f">Text für den Kunden${biz() ? '' : ' (steht nur im PDF)'}<textarea id="b-note" maxlength="600"></textarea></label>
  <p>${j.qty > 1 ? j.qty + ' Stück, ' : ''}Gesamt <b>${eur(j.calc.preis)}</b>.${rg ? ' Eine fertige Rechnung lässt sich nur noch stornieren.' : ''}</p><button class="btn p">${rg ? 'Rechnung' : 'Angebot'} erstellen</button>`, async () => {
    need(); const g = i => $('b-' + i).value.trim();
    if (rg && activeInvoice(jid)) throw fail('Zu diesem Auftrag gibt es schon eine Rechnung.');
    const b = { type, date: g('date'), until: g('until'), leistung: rg ? g('lst') : '', jobId: jid, customer: { name: g('name'), address: g('addr') }, text: g('text'), material: matOf(j), versand: j.versand || 0, qty: j.qty, total: j.calc.preis, ...taxSnap(j), note: g('note'), seller: sellerSnap(), ...docSnap(), ...(rg ? {} : offerParts(j)) };
    if (b.until < b.date) throw fail('Das Enddatum liegt vor dem Belegdatum.');
    const nr = await nextNr(rg ? 'RE' : 'AN', b.date);
    await put('belege', nr, b); Store.sync();
    await upCust(b.customer.name, { address: b.customer.address });
    const nj = { ...byId('jobs', jid), cust: b.customer.name }; if (!rg && nj.status !== 'angenommen') nj.status = 'angebot';
    await put('jobs', jid, nj); openBeleg(nr, { ...b, id: nr }); toast(nr + ' erstellt.');
  });
}
const TITLE = { angebot: 'Angebot', rechnung: 'Rechnung', storno: 'Stornorechnung' };
const meta = b => [[TITLE[b.type] + ' Nr.', b.id], ['Datum', de(b.date)], b.ref && ['Storno zu', b.ref], b.leistung && ['Lieferdatum', de(b.leistung)], b.type !== 'storno' && [b.type === 'angebot' ? 'Gültig bis' : 'Zahlbar bis', de(b.until)]].filter(Boolean);
const steuer = b => taxOf(b) === 'privat' ? PRIVNOTE : taxOf(b) === 'regel' ? `Im Preis sind ${nf(b.vat, 1, 0)} % Umsatzsteuer enthalten (${eur(b.ust)}).` : taxOf(b) !== 'klein' ? '' : b.type === 'angebot' ? 'Als Kleinunternehmer nach § 19 UStG berechne ich keine Umsatzsteuer.' : NOTE19;
function openBeleg(id, b = byId('belege', id)) {
  if (!b) return; const s = b.seller, j = byId('jobs', b.jobId), an = b.type === 'angebot', wa = b.type !== 'storno' && !b.storno, priv = an && taxOf(b) === 'privat';
  const pdfBtn = pdfShare ? `<button class="btn${priv ? '' : ' p'}" data-a="sharePdf" data-id="${h(b.id)}">PDF senden</button>` : '', waBtn = `<a class="btn wa" href="${h(waLink(b))}" target="_blank" rel="noopener">${pdfShare && !priv ? 'Nur Text per WhatsApp' : 'Per WhatsApp senden'}</a>`;
  show(b.id, `${wa ? `${priv ? waBtn + pdfBtn : (an ? `<pre class="bub">${h(waText(b))}</pre>` : '') + pdfBtn + waBtn}
  <div class="row"><button class="btn" data-a="copyWa" data-id="${h(b.id)}">Text kopieren</button>${an ? `<button class="btn" data-a="editOffer" data-id="${h(b.id)}">Angebot ändern</button>` : ''}<button class="btn" data-a="pdf" data-id="${h(b.id)}">PDF speichern</button></div>
  <p class="sm mut">${priv ? 'Den Text kannst du in WhatsApp vor dem Senden noch ändern. ' : ''}${custOf(b.customer.name)?.phone ? '' : 'WhatsApp fragt dich gleich, an wen die Nachricht geht. '}${pdfShare ? '„PDF senden“ öffnet das Teilen-Menü. Dort wählst du WhatsApp oder eine andere App.' : 'Der grüne Knopf schickt den Text. Das PDF speicherst du und hängst es im Chat an.'}</p>` : ''}
  <details${an ? '' : ' open'}><summary>So sieht das PDF aus</summary>${paper(b)}</details>
  <div class="row">${wa ? '' : `<button class="btn p" data-a="pdf" data-id="${h(b.id)}">PDF speichern</button>`}${j ? `<button class="btn" data-a="job" data-id="${h(j.id)}">Zum Auftrag</button>` : ''}
  ${b.type === 'rechnung' && !b.storno ? (j && !j.paidAt ? `<button class="btn" data-a="pay" data-id="${h(j.id)}">Bezahlt</button>` : '') + `<button class="btn bad" data-a="storno" data-id="${h(b.id)}">Stornieren</button>` : ''}
  ${b.type === 'angebot' ? `<button class="btn bad" data-a="rmBeleg" data-id="${h(b.id)}">Löschen</button>` : ''}</div>`);
}
const lib = {};
const load = src => lib[src] ||= new Promise((r, j) => { const s = document.createElement('script'); s.src = src; s.onload = r; s.onerror = () => { delete lib[src]; j(fail('Ein Baustein konnte nicht geladen werden. Prüfe die Verbindung.')); }; document.head.append(s); });
/* Angebot und Rechnung: ein Aufbau für Ansicht und PDF. Pflichtangaben nach § 34a UStDV (Kleinunternehmer) und § 14 Abs. 4 UStG. */
const HEX = /^#[0-9a-f]{6}$/i, docCol = d => ({ acc: HEX.test(d?.acc) ? d.acc : DEFAULTS.doc.acc, head: HEX.test(d?.head) ? d.head : DEFAULTS.doc.head });
const docSnap = () => ({ logo: biz() && S.logo || '', doc: docCol(S.doc) }); // Belege behalten Logo und Farben vom Tag der Ausstellung
// Zu helle Akzentfarbe wäre auf weißem Papier nicht lesbar, dann gilt sie nur für Linien.
const docInk = b => { const c = docCol(b.doc); return { ...c, tx: contrast(c.head, '#222222') >= 4.5 ? '#222222' : '#ffffff', title: contrast(c.acc, '#ffffff') >= 4.5 ? c.acc : '#222222' }; };
function belegDoc(b) {
  const an0 = b.type === 'angebot', priv = taxOf(b) === 'privat', s = priv ? DEFAULTS.seller : b.seller, T = TITLE[b.type], regel = taxOf(b) === 'regel', net = round2(b.total - (b.ust || 0)), sgn = b.type === 'storno' ? -1 : 1, sep = b.versand && Math.abs(net) > b.versand, ware = round2(net - (sep ? sgn * b.versand : 0)), one = round2(ware / b.qty), even = Math.abs(one * b.qty - ware) < 0.005;
  const rows = [{ t: b.text, sub: [b.material && 'Material: ' + b.material, b.versand && !sep && 'inklusive Versand'].filter(Boolean).join(', '), q: `${b.qty} Stk.`, one: even ? nf(one, 2) : 'pauschal', sum: nf(ware, 2) }]; const split = an0 && b.split && b.items?.length > 0; if (split) rows.splice(0, 1, ...hideUp(b.items).map(i => ({ t: i.t, sub: '', q: i.q, sum: nf(i.sum, 2) }))); else if (sep) rows.push({ t: 'Versand', sub: '', q: '1', one: nf(sgn * b.versand, 2), sum: nf(sgn * b.versand, 2) });
  const an = b.type === 'angebot', rg = b.type === 'rechnung', who = b.customer.name, from = [s.name, ...s.address.split(/\n|,\s*/)].map(x => x.trim()).filter(Boolean);
  const text = [regel ? '' : steuer(b)]; if (b.note) text.push(b.note);
  if (rg && !b.storno) text.push(`Bitte überweise den Betrag bis zum ${de(b.until)}${s.bank ? ' auf das unten genannte Konto' : ''}. Gib dabei die Rechnungsnummer ${b.id} an.`);
  if (rg && b.storno) text.push(`Diese Rechnung wurde mit ${b.storno} storniert.`);
  if (an) text.push(`Dieses Angebot gilt bis zum ${de(b.until)}. Bei Fragen melde dich gern.`);
  return { T, priv, from: from.join(' · '), to: [who, ...b.customer.address.split('\n')].map(x => x.trim()).filter(Boolean),
    info: [[T + 's-Nr.', b.id], ...meta(b).slice(1), s.contact && ['Telefon', s.contact], s.mail && ['E-Mail', s.mail]].filter(Boolean).map(([k, v]) => [k.replace('Stornorechnungs', 'Rechnungs'), v]),
    subject: `${T} ${b.id}`, hello: who ? `Hallo ${who},` : 'Guten Tag,', intro: an ? 'danke für deine Anfrage. Gern biete ich dir Folgendes an:' : rg ? 'danke für deinen Auftrag. Ich berechne dir folgende Leistung:' : `hiermit storniere ich die Rechnung ${b.ref}. Folgende Beträge entfallen:`,
    split, lead: split ? [b.text, [`Menge: ${b.qty} Stück`, b.material && 'Material: ' + b.material].filter(Boolean).join(', '), b.parts].filter(Boolean) : [], rows, sums: regel ? [['Nettobetrag', eur(net)], [`zzgl. ${nf(b.vat, 1, 0)} % Umsatzsteuer`, eur(b.ust)]] : [], total: eur(b.total), text: text.filter(Boolean), bye: priv ? [] : ['Viele Grüße', s.owner || s.name].filter(Boolean),
    foot: priv ? [[MADE]] : [[s.name, ...s.address.split('\n'), s.owner && s.owner !== s.name && 'Inhaber/in: ' + s.owner, s.tax && (/^[A-Z]{2}\s?\d/i.test(s.tax) ? 'USt-IdNr.: ' : 'Steuernummer: ') + s.tax], ['Kontakt', s.contact && 'Telefon: ' + s.contact, s.mail && 'E-Mail: ' + s.mail], b.type === 'storno' || !s.bank ? [] : ['Bankverbindung', ...s.bank.split(/\n|,\s*/)]].map(c => c.filter(Boolean)).map(c => c.length < 2 && c[0] === 'Kontakt' ? [] : c) };
}
function paper(b) {
  const d = belegDoc(b), c = docInk(b);
  return `<div class="paper" style="--dacc:${c.title};--dhead:${c.head};--dtx:${c.tx}">${d.priv || !b.logo ? '<img class="lg own" src="icons/schriftzug-fuer-hell.svg" alt="M.A.R.I.A.N. 3.0">' : `<img class="lg" data-b="${h(b.logo)}" alt="Logo">`}<div class="top"><div>${d.from ? `<div class="from">${h(d.from)}</div>` : ''}<pre>${h(d.to.join('\n'))}</pre></div><div><h2>${d.T}</h2><dl>${d.info.map(i => `<dt>${h(i[0])}</dt><dd>${h(i[1])}</dd>`).join('')}</dl></div></div>
  <b>${h(d.subject)}</b><p>${h(d.hello)}</p><p>${h(d.intro)}</p>
  ${d.split ? `<div><b>${h(d.lead[0])}</b>${d.lead.slice(1).map(x => `<br>${h(x)}`).join('')}</div>` : ''}
  <table><tr><th>Beschreibung</th><th>Menge</th>${d.split ? '' : '<th>Einzelpreis €</th>'}<th>${d.split ? 'Betrag' : 'Gesamt'} €</th></tr>${d.rows.map(r => `<tr><td>${d.split ? h(r.t) : `<b>${h(r.t)}</b>`}${r.sub ? `<br>${h(r.sub)}` : ''}</td><td>${r.q}</td>${d.split ? '' : `<td>${r.one}</td>`}<td>${r.sum}</td></tr>`).join('')}</table>
  <div class="sum">${d.sums.map(x => `<span>${x[0]}</span><span>${x[1]}</span>`).join('')}<b>Gesamtbetrag</b><b>${d.total}</b></div>${d.text.map(t => `<pre>${h(t)}</pre>`).join('')}<pre>${h(d.bye.join('\n'))}</pre>
  <div class="foot${d.priv ? ' own' : ''}">${d.foot.map(f => `<div>${f.map((x, i) => i ? h(x) : `<b>${h(x)}</b>`).join('<br>')}</div>`).join('')}</div></div>`;
}
// Rubik deckt auch Namen wie Şahin oder Müller-Łuk ab, die eingebauten PDF-Schriften nicht
async function pdfBlob(b) {
  const p = new jspdf.jsPDF(), d = belegDoc(b), c = docInk(b), L = 25, R = 185, END = 258; let y = 0;
  await load('lib/rubik-pdf.js'); const F = RUBIK; ['normal', 'bold'].forEach((st, i) => { p.addFileToVFS(`r${i}.ttf`, F[i]); p.addFont(`r${i}.ttf`, 'Rubik', st); });
  const set = (z, bold, col = '#222222') => { p.setFont('Rubik', bold ? 'bold' : 'normal'); p.setFontSize(z); p.setTextColor(col); }, put = (t, x, yy = y, o) => p.text(String(t), x, yy, o), right = (t, x, yy = y) => put(t, x, yy, { align: 'right' });
  const room = n => { if (y + n > END) { p.addPage(); y = 25; } }, wrap = (t, w) => p.splitTextToSize(String(t), w), para = (t, w = R - L, dy = 4.8) => { for (const l of wrap(t, w)) { room(dy); put(l, L); y += dy; } };
  p.setProperties({ title: `${d.T} ${b.id}` });
  if (d.priv || !b.logo) { await load('lib/marke-pdf.js'); // ohne eigenes Logo steht immer das der App oben
    const i = p.getImageProperties(MARKE), w = 116; p.addImage(MARKE, 'PNG', 105 - w / 2, 10, w, w * i.height / i.width); }
  else try { const u = await new Promise(async (ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(await Store.blob(b.logo)); }), i = p.getImageProperties(u), k = Math.min(70 / i.width, 28 / i.height); p.addImage(u, 'PNG', 105 - i.width * k / 2, 9 + (28 - i.height * k) / 2, i.width * k, i.height * k); } catch { toast('Das Logo ist gerade nicht erreichbar und fehlt im PDF.'); }
  // Anschriftfeld für Fensterumschläge (DIN 5008 Form B)
  set(7, false, '#555555'); const from = wrap(d.from, 82)[0]; if (from) put(from, L, 50); p.setDrawColor('#999999'); p.setLineWidth(0.1); if (from) p.line(L, 51, L + p.getTextWidth(from), 51); set(10.5); let ya = 57; for (const l of d.to.flatMap(x => wrap(x, 82)).slice(0, 7)) { put(l, L, ya); ya += 4.9; }
  set(18, false, c.title); put(d.T, 122, 50); let yi = 58; for (const [k, v] of d.info) { set(8.5, false, '#555555'); put(k, 122, yi); set(8.5); for (const l of wrap(v, 40)) { right(l, R, yi); yi += 4.4; } }
  y = Math.max(ya, yi, 90) + 8; set(11.5, true); para(d.subject); y += 4; set(10); para(d.hello); y += 2; para(d.intro); y += 3; if (d.split) { set(11, true); para(d.lead[0], R - L, 5.4); set(9.5, false, '#444444'); for (const t of d.lead.slice(1)) para(t); y += 2; }
  const X = [L + 2, L + 11, 135, 160, R - 2], head = () => { p.setFillColor(c.head); p.rect(L, y, R - L, 7.5, 'F'); set(8.5, true, c.tx); y += 5; put('Pos.', X[0]); put('Beschreibung', X[1]); right('Menge', d.split ? X[3] : X[2]); if (!d.split) right('Einzelpreis €', X[3]); right(d.split ? 'Betrag €' : 'Gesamt €', X[4]); y += 7.5; };
  room(30); head(); d.rows.forEach((r, i) => { set(10, !d.split); const t = wrap(r.t, 88); set(8.5); const u = r.sub ? wrap(r.sub, 88) : [], H = t.length * 4.8 + u.length * 4.2 + 4; if (y + H > END) { p.addPage(); y = 25; head(); } set(10); put(i + 1 + '.', X[0]); right(r.q, d.split ? X[3] : X[2]); if (!d.split) right(r.one, X[3]); right(r.sum, X[4]); set(10, !d.split); for (const l of t) { put(l, X[1]); y += 4.8; } set(8.5, false, '#555555'); for (const l of u) { put(l, X[1]); y += 4.2; } p.setDrawColor('#dddddd'); p.setLineWidth(0.2); p.line(L, y - 1.5, R, y - 1.5); y += 4; });
  room(12 + d.sums.length * 5.5); y += 2; set(10); for (const [k, v] of d.sums) { put(k, 105); right(v, R - 2); y += 5.5; }
  p.setDrawColor(c.acc); p.setLineWidth(0.6); p.line(103, y - 1, R, y - 1); y += 5; set(11.5, true); put('Gesamtbetrag', 105); right(d.total, R - 2); y += 12;
  set(10); for (const t of d.text) { para(t); y += 2.5; } room(12); y += 2; for (const t of d.bye) para(t);
  const N = p.getNumberOfPages(); for (let i = 1; i <= N; i++) {
    p.setPage(i); p.setDrawColor('#999999'); p.setLineWidth(0.2); p.line(L, 266, R, 266); if (i === 1) for (const m of [105, 148.5, 210]) p.line(4, m, m === 148.5 ? 9 : 7, m);
    if (d.priv) { set(9.5, true, c.title); put(MADE, 105, 274, { align: 'center' }); } else d.foot.forEach((f, k) => { let q = 270.5; const x = [L, 84, 134][k]; f.forEach((t, n) => { set(7, !n, '#444444'); for (const l of wrap(t, [55, 46, 51][k])) if (q < 293) { put(l, x, q); q += 3.4; } }); }); set(7, false, '#444444'); right(`Seite ${i} von ${N}`, R, 293);
  }
  return p.output('blob');
}
// Muster mit erfundenem Kunden, wird nicht gespeichert
function demoBeleg() {
  const o = S; S = { ...S, doc: { acc: $('s-dacc').value, head: $('s-dhead').value }, seller: readSeller('s-'), mode: $('s-mode').value, taxMode: $('s-taxMode').value }; const firm = biz();
  const net = 24, ust = taxNow() === 'regel' ? round2(net * S.vat / 100) : 0, b = { id: `${firm ? 'RE' : 'AN'}-${today().slice(0, 4)}-000`, type: firm ? 'rechnung' : 'angebot', date: today(), until: today(firm ? S.payDays : S.validDays), leistung: firm ? today() : '', customer: { name: 'Muster Kunde', address: 'Beispielweg 1\n12345 Musterstadt' }, text: '3D-Druck: Handyhalter', material: 'PLA Schwarz', versand: 4, qty: 2, total: net + ust, split: !firm, items: firm ? null : [{ t: 'Material PLA Schwarz', q: '100 g', sum: 2.2 }, { t: 'Strom', q: '5 Std 0 min Druck', sum: .26 }, { t: WORK, q: '', sum: 17.54 }, { t: 'Versand', q: '', sum: 4 }], tax: firm ? S.taxMode : 'privat', vat: S.vat, ust, note: '', seller: sellerSnap(), ...docSnap() }; S = o;
  show('Muster', `<p class="sm mut">So ${firm ? 'sehen deine Rechnungen' : 'sehen deine Angebote'} aus. Die Farben gelten nach dem Speichern der Einstellungen.</p>${paper(b)}`); hydrate();
}

/* ---------- Ausgaben ---------- */
const ETYPE = { filament: 'Filament', strom: 'Strom', sonst: 'Sonstiges' };
let ef = 'alle', year = new Date().getFullYear();
const years = () => [...new Set([new Date().getFullYear(), ...D.expenses.map(e => +e.date.slice(0, 4)), ...D.jobs.flatMap(j => [j.paidAt, j.printedAt]).filter(Boolean).map(d => +d.slice(0, 4))])].sort((a, b) => b - a);
const yearSel = id => `<select id="${id}" data-year aria-label="Jahr" style="width:auto">${years().map(y => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select>`;
function drawExp() {
  const all = D.expenses.filter(e => e.date.startsWith(String(year))), L = all.filter(e => ef === 'alle' || e.type === ef).sort((a, b) => desc(a.date, b.date));
  $('exp').innerHTML = `<div class="row sp"><h1>Ausgaben</h1><div class="row">${yearSel('y1')}<button class="btn p" data-a="addExp">Ausgabe eintragen</button></div></div>
  <div class="tabs">${[['alle', 'Alle'], ...Object.entries(ETYPE)].map(([k, t]) => `<button data-a="ef" data-t="${k}" aria-pressed="${k === ef}">${t}</button>`).join('')}</div>
  ${L.length ? `<p>Summe <b class="num">${eur(L.reduce((a, e) => a + e.amount, 0))}</b></p><div class="list">${L.map(e => `<button class="it" data-a="exp" data-id="${h(e.id)}"><b>${h(e.text || ETYPE[e.type])}</b><span class="r">${eur(e.amount)}</span><span class="sm mut">${h([de(e.date), e.vendor, e.grams ? gram(e.grams) : '', e.kwh ? nf(e.kwh, 2) + ' kWh, automatisch' : ''].filter(Boolean).join(' · '))}</span><span>${e.receipt ? '<span class="tag ok">Beleg</span>' : ''}</span></button>`).join('')}</div>` : '<div class="empty"><h2>Keine Ausgaben in diesem Bereich</h2><p>Trag hier deinen Filamenteinkauf mit Rechnung ein. Stromkosten kommen von selbst dazu, sobald du einen Druck abschließt.</p></div>'}`;
}
function editExp(id, type = 'filament') {
  const e = byId('expenses', id) || { type, date: today(), amount: '', grams: 1000 };
  if (e.type === 'strom') return show(e.text, `<div class="cost"><span>Datum</span><span>${de(e.date)}</span><span>Verbrauch</span><span>${nf(e.kwh, 2)} kWh</span><span>Kosten</span><span>${eur(e.amount)}</span></div><p class="mut">Diese Ausgabe gehört zum Auftrag und ändert sich mit ihm.</p>${byId('jobs', e.jobId) ? `<button class="btn" data-a="job" data-id="${h(e.jobId)}">Zum Auftrag</button>` : ''}`);
  show(id ? 'Ausgabe bearbeiten' : 'Ausgabe eintragen', `<label class="f">Art<select id="e-type">${opt('filament', 'Filament', e.type)}${opt('sonst', 'Sonstiges', e.type)}</select></label>
  <div id="e-fil" style="display:grid;gap:16px"><label class="f">Filamentsorte<select id="e-fid">${D.filaments.filter(f => !f.hidden || f.id === e.filId).map(f => opt(f.id, f.name, e.filId)).join('')}<option value="+"${D.filaments.some(f => !f.hidden) ? '' : ' selected'}>Neue Sorte anlegen</option></select></label>
  <div class="g2" id="e-new">${fld('e-fname', 'Name der neuen Sorte', '', 'maxlength="60" placeholder="z. B. PLA Schwarz"')}<label class="f">Farbe<input type="color" id="e-fcol" value="#2b2b2b"></label></div>
  ${ufld('e-g', 'Menge', 'g', e.grams || '')}</div>
  <div id="e-txt">${fld('e-text', 'Bezeichnung', e.type === 'sonst' ? e.text : '', 'maxlength="120" placeholder="z. B. Düse, Versandkartons"')}</div>
  <div class="g2">${ufld('e-amt', 'Betrag', '€', e.amount)}${fld('e-date', 'Datum', e.date, 'type="date" required')}</div>${fld('e-vendor', 'Händler', e.vendor, 'maxlength="80"')}
  <label class="f">Rechnung (Foto oder PDF)<input type="file" id="e-file" accept="image/*,application/pdf" style="min-height:44px;color:var(--ink)"></label>
  ${e.receipt ? `<div class="row"><button type="button" class="btn" data-a="receipt" data-id="${h(e.id)}">Gespeicherte Rechnung ansehen</button></div>` : ''}
  <div class="row"><button class="btn p">Speichern</button>${id ? `<button type="button" class="btn bad" data-a="rmExp" data-id="${h(id)}">Löschen</button>` : ''}</div>`, async () => {
    need(); const t = $('e-type').value, amount = round2(num($('e-amt').value)), file = $('e-file').files[0];
    if (!amount) throw fail('Trag den Betrag ein.');
    const o = { type: t, date: $('e-date').value, amount, vendor: $('e-vendor').value.trim() };
    let nf0 = null;
    if (t === 'filament') {
      o.grams = num($('e-g').value); if (!o.grams) throw fail('Trag die Menge in Gramm ein.');
      let fid = $('e-fid').value;
      if (fid === '+') { const name = $('e-fname').value.trim(); if (!name) throw fail('Gib der neuen Sorte einen Namen.'); fid = uid(); nf0 = { id: fid, name, color: $('e-fcol').value, priceKg: S.priceKg, warn: 200, korr: 0 }; }
      o.filId = fid; o.text = (nf0 || byId('filaments', fid)).name;
    } else { o.text = $('e-text').value.trim(); if (!o.text) throw fail('Trag eine Bezeichnung ein.'); }
    if (e.receipt) Object.assign(o, { receipt: e.receipt, receiptType: e.receiptType });
    if (file) Object.assign(o, await upReceipt(file));
    if (nf0) await put('filaments', nf0.id, nf0);
    await put('expenses', id || uid(), o);
    if (file && e.receipt) assets?.delete(e.receipt).catch(() => {});
    close(); toast('Ausgabe gespeichert.');
  });
  const sync = () => { const f = $('e-type').value === 'filament'; $('e-fil').hidden = !f; $('e-txt').hidden = f; $('e-new').hidden = $('e-fid').value !== '+'; $('e-fil').style.display = f ? 'grid' : 'none'; };
  $('e-type').onchange = $('e-fid').onchange = sync; sync();
}
async function upReceipt(file) {
  let blob = file, type = file.type;
  if (type !== 'application/pdf') { // Fotos verkleinern, damit der Speicher reicht
    let bm; try { bm = await createImageBitmap(file); } catch { throw fail('Dieses Bildformat geht nicht. Nimm JPG, PNG oder PDF.'); }
    const k = Math.min(1, 2000 / Math.max(bm.width, bm.height)), c = document.createElement('canvas'); c.width = bm.width * k; c.height = bm.height * k;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bm, 0, 0, c.width, c.height);
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85)); type = 'image/jpeg';
  }
  try { const a = await assets.upload(blob, { type, name: file.name }); return { receipt: a.id, receiptType: type }; }
  catch (e) { throw e?.user ? e : fail('Das Bild oder PDF konnte nicht gespeichert werden.'); }
}

/* ---------- Filament ---------- */
const used = id => D.jobs.reduce((a, j) => a + (j.printedAt ? real(j).use(id) : 0), 0);
const bought = id => D.expenses.reduce((a, e) => a + (e.type === 'filament' && e.filId === id ? e.grams : 0), 0);
const rest = f => Math.round(bought(f.id) + (f.korr || 0) - used(f.id));
function spool(f, r) { // Wickel schrumpft mit dem Rest, eine volle Spule sind 1000 g
  const k = Math.max(0, Math.min(1, r / 1000)), R = Math.sqrt(22 ** 2 + k * (58 ** 2 - 22 ** 2)), c = color(f.color);
  let rings = ''; for (let i = 25; i < R; i += 4) rings += `<circle cx="66" cy="66" r="${i}" fill="none" stroke="#0003"/>`;
  return `<svg viewBox="0 0 132 132" aria-hidden="true"><circle cx="66" cy="66" r="64" fill="var(--soft)" stroke="var(--line)" stroke-width="2"/><circle cx="66" cy="66" r="${R.toFixed(1)}" fill="${c}" stroke="var(--mut)" stroke-width=".7"/>${rings}<circle cx="66" cy="66" r="22" fill="var(--bg)" stroke="var(--line)" stroke-width="2"/><circle cx="66" cy="66" r="9" fill="var(--soft)" stroke="var(--line)" stroke-width="2"/></svg>`;
}
function drawStock() {
  const L = D.filaments.filter(f => !f.hidden).sort((a, b) => a.name.localeCompare(b.name));
  $('stock').innerHTML = `<div class="row sp"><h1>Filamentbestand</h1><div class="row"><button class="btn" data-a="fil">Sorte anlegen</button><button class="btn p" data-a="addExp">Einkauf eintragen</button></div></div>` +
    (L.length ? `<div class="spools">${L.map(f => { const r = rest(f); return `<button class="spool" data-a="fil" data-id="${h(f.id)}">${spool(f, r)}<b>${h(f.name)}</b><span class="num">ca. ${gram(r)}</span>${r <= f.warn ? `<span class="tag w">${r <= 0 ? 'Leer' : 'Bald leer'}</span>` : ''}</button>`; }).join('')}</div>` : '<div class="empty"><h2>Noch kein Filament eingetragen</h2><p>Trag einen Einkauf ein oder leg eine angefangene Spule mit ihrem Restgewicht an.</p></div>') +
    `<p class="mut">Der Rest ist geschätzt: Einkauf minus gedruckte Aufträge minus Verlust. Pro Druck werden ${nf(S.start, 1, 0)} g für das Spülen vor dem Start und ${nf(S.change, 2, 0)} g je Farbwechsel gerechnet. Bei Gramm aus einer geslicten Datei ist das Spülen schon enthalten und kommt nicht dazu. Beide Werte änderst du unter „Mehr“.</p>`;
}
function editFil(id) {
  const f = byId('filaments', id) || { name: '', color: '#2b2b2b', priceKg: S.priceKg, warn: 200, korr: 0 }, r = id ? rest(f) : '';
  show(id ? f.name : 'Sorte anlegen', `<div class="g2">${fld('f-name', 'Name', f.name, 'required maxlength="60" placeholder="z. B. PLA Schwarz"')}<label class="f">Farbe<input type="color" id="f-col" value="${color(f.color)}"></label>
  ${ufld('f-price', 'Preis', '€/kg', f.priceKg)}${ufld('f-warn', 'Warnen ab', 'g', f.warn)}</div>${ufld('f-rest', 'Rest jetzt, gern nachgewogen ohne Spule', 'g', r === '' ? '' : Math.max(0, r))}
  <div class="row"><button class="btn p">Speichern</button>${id ? `<button type="button" class="btn bad" data-a="rmFil" data-id="${h(id)}">Entfernen</button>` : ''}</div>`, async () => {
    need(); const txt = $('f-rest').value, neu = num(txt), nid = id || uid(), cur = id ? rest(byId('filaments', id)) : 0;
    const changed = id ? txt !== inp(Math.max(0, r)) : true;
    await put('filaments', nid, { ...f, name: $('f-name').value.trim(), color: $('f-col').value, priceKg: num($('f-price').value), warn: num($('f-warn').value), korr: (f.korr || 0) + (changed ? neu - cur : 0) });
    close(); toast('Gespeichert.');
  });
}

/* ---------- Übersicht ---------- */
const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const income = j => j.paidAt ? j.paidAmount ?? j.calc.preis : 0;
function monthly(y) {
  const M = MON.map(m => ({ m, in: 0, out: 0, g: 0, kwh: 0, std: 0 })), at = d => d?.startsWith(y + '-') ? M[+d.slice(5, 7) - 1] : null;
  for (const j of D.jobs) { const a = at(j.paidAt); if (a) a.in += income(j); const b = at(j.printedAt); if (b) { const x = real(j); b.g += x.g; b.kwh += x.kwh; b.std += x.hours; } }
  for (const e of D.expenses) { const a = at(e.date); if (a) a.out += e.amount; }
  return M;
}
let mon = new Date().getMonth();
function drawStats() {
  const M = monthly(year), sum = k => M.reduce((a, m) => a + m[k], 0), I = sum('in'), O = sum('out'), top = Math.max(1, ...M.flatMap(m => [m.in, m.out]));
  const open = D.jobs.filter(j => j.printedAt && !j.paidAt), oSum = open.reduce((a, j) => a + j.calc.preis, 0);
  const cat = Object.keys(ETYPE).map(k => [ETYPE[k], D.expenses.filter(e => e.type === k && e.date.startsWith(String(year))).reduce((a, e) => a + e.amount, 0)]).filter(c => c[1]).sort((a, b) => b[1] - a[1]);
  $('stats').innerHTML = `<div class="row sp"><h1>Übersicht</h1><div class="row">${yearSel('y2')}<button class="btn p" data-a="xlsx">Excel-Export</button></div></div>
  <div class="hero kpi"><div><span class="mut">${taxNow() === 'regel' ? 'Einnahmen minus Ausgaben, brutto' : I - O < 0 ? 'Verlust' : 'Gewinn'} ${year}</span><b style="font-size:40px">${eur(I - O)}</b></div><div><span class="mut">Einnahmen</span><b>${eur(I)}</b></div>${taxNow() === 'regel' ? `<div><span class="mut">darin Umsatzsteuer</span><b>${eur(D.jobs.filter(j => j.paidAt?.startsWith(String(year))).reduce((a, j) => a + (j.calc.ust || 0), 0))}</b></div>` : ''}<div><span class="mut">Ausgaben</span><b>${eur(O)}</b></div><div><span class="mut">Gedruckt, noch nicht bezahlt</span><b>${eur(oSum)}</b></div></div>
  <div><div class="row sp"><h2>Einnahmen und Ausgaben je Monat</h2><div class="row sm"><span class="key">Einnahmen</span><span class="key o">Ausgaben</span></div></div>
  <p class="num" id="monOut" aria-live="polite" style="min-height:48px"></p><div class="chart" role="group" aria-label="Monate">${M.map((m, i) => `<button data-mon="${i}" aria-label="${m.m}: Einnahmen ${eur(m.in)}, Ausgaben ${eur(m.out)}"><i style="height:${m.in / top * 96}%"></i><i style="height:${m.out / top * 96}%"></i></button>`).join('')}</div><div class="months" aria-hidden="true">${MON.map(m => `<span>${m[0]}</span>`).join('')}</div>
  <details id="tbl"><summary>Als Tabelle</summary><table><tr><th>Monat</th><th>Einnahmen</th><th>Ausgaben</th></tr>${M.map(m => `<tr><td>${m.m}</td><td>${eur(m.in)}</td><td>${eur(m.out)}</td></tr>`).join('')}</table></details></div>
  <div><h2 style="margin-bottom:12px">Verbrauch ${year}</h2><div class="kpi"><div><b>${gram(sum('g'))}</b><span class="mut">Filament mit Verlust</span></div><div><b>${nf(sum('kwh'), 1)} kWh</b><span class="mut">Strom</span></div><div><b>${nf(sum('std'), 1, 0)} Std</b><span class="mut">Druckzeit</span></div></div></div>
  ${cat.length ? `<div><h2 style="margin-bottom:12px">Wofür das Geld ausgegeben wurde</h2>${cat.map(c => `<div class="hb"><span>${c[0]}<b class="num">${eur(c[1])}</b></span><i style="width:${c[1] / cat[0][1] * 100}%"></i></div>`).join('')}</div>` : ''}`;
  showMon(M, mon);
  for (const b of $('stats').querySelectorAll('[data-mon]')) for (const ev of ['pointerenter', 'focus', 'click']) b.addEventListener(ev, () => { mon = +b.dataset.mon; showMon(M, mon); });
}
function showMon(M, i) { const m = M[i]; $('monOut').innerHTML = `<b>${m.m}</b>: ${eur(m.in)} eingenommen, ${eur(m.out)} ausgegeben`; $('stats').querySelectorAll('[data-mon]').forEach((b, k) => b.classList.toggle('on', k === i)); }

/* ---------- Farben ---------- */
const PRESETS = [['Blau und Schwarz', { bg: '#0b0f17', acc: '#2f7bff', ink: '#f2f6ff' }], ['Rot und Grün', { bg: '#0f3d2a', acc: '#e0392f', ink: '#f4fff8' }], ['Blau und Weiß', { bg: '#ffffff', acc: '#1450c8', ink: '#101828' }], ['Rot und Schwarz', { bg: '#141011', acc: '#e23b3b', ink: '#fff3f1' }], ['Violett und Hell', { bg: '#f6f0ff', acc: '#6b2fc9', ink: '#21103d' }]];
const lum = c => { const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
// Schriftzug passend zum Hintergrund der App
const darkBg = () => { const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g); return !!m && lum('#' + m.slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('')) < 0.25; };
const brandImg = kurz => `<img class="wort" src="icons/schriftzug-${kurz}fuer-${darkBg() ? 'dunkel' : 'hell'}.svg" alt="M.A.R.I.A.N. 3.0, Material-, Arbeits- und Rechnungs-Instrument für Angebote und Nachkalkulation">`;
const drawBrand = () => { $('brand').innerHTML = brandImg('kurz-'); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', drawBrand); drawBrand();
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const okTheme = t => t && ['bg', 'acc', 'ink'].every(k => /^#[0-9a-f]{6}$/i.test(t[k])) ? t : null;
const VARS = ['bg', 'ink', 'soft', 'line', 'mut', 'petrol', 'act', 'acttx', 'ptx', 'hl', 'acl'];
const LOOKS = { dark: ['Dunkel', { bg: '#0b4f57', acc: '#ff8a3d', ink: '#ffffff' }], light: ['Hell', { bg: '#ffffff', acc: '#0b4f57', ink: '#0a2326' }], auto: ['Automatisch wie das Gerät'] };
function paint(t, look = S.look) {
  const r = document.documentElement; t = okTheme(t); if (!LOOKS[look]) look = 'dark'; if (look === 'auto') delete r.dataset.theme; else r.dataset.theme = look; try { localStorage.setItem('design', look); } catch {}
  for (const v of VARS) r.style.removeProperty('--' + v);
  r.style.colorScheme = t ? (lum(t.bg) < .2 ? 'dark' : 'light') : ''; r.classList.toggle('own', !!t);
  try { t ? localStorage.setItem('farben', JSON.stringify(t)) : localStorage.removeItem('farben'); } catch {}
  if (!t) return drawBrand();
  const on = contrast('#ffffff', t.acc) >= contrast('#101010', t.acc) ? '#ffffff' : '#101010', mix = p => `color-mix(in srgb,${t.ink} ${p}%,${t.bg})`;
  const v = { bg: t.bg, ink: t.ink, soft: mix(9), line: mix(24), mut: mix(76), petrol: t.acc, act: t.acc, acttx: on, ptx: on, hl: contrast(t.acc, t.bg) >= 3 ? t.acc : t.ink, acl: contrast(t.acc, t.bg) >= 4.5 ? t.acc : t.ink };
  for (const k in v) r.style.setProperty('--' + k, v[k]);
  drawBrand();
}
try { paint(JSON.parse(localStorage.getItem('farben') || 'null'), localStorage.getItem('design')); } catch {}
let trying = false;
const same = (a, b) => JSON.stringify(a && [a.bg, a.acc, a.ink]) === JSON.stringify(b && [b.bg, b.acc, b.ink]);
// Wie bei der Bildschirmauflösung: ohne Ja kommen nach 15 Sekunden die alten Farben zurück.
async function tryTheme(t) {
  if (trying) return; const old = okTheme(S.theme); if (same(t, old)) return drawColors();
  if (!db || !fresh) { drawColors(); return toast('Die Daten sind noch nicht geladen. Versuch es gleich noch einmal.'); }
  trying = true; paint(t); drawColors(t);
  const d = $('askDlg'); d.className = 'fix'; d.returnValue = 'n';
  const weak = t && contrast(t.ink, t.bg) < 4.5;
  d.innerHTML = `<form method="dialog"><h2>Einstellung beibehalten?</h2>${weak ? '<p>Die Schrift ist auf diesem Hintergrund schlecht zu lesen.</p>' : ''}<p>Ohne Antwort kommen in <b id="cd">15</b> Sekunden die alten Farben zurück.</p><div class="row"><button class="btn fixp" value="y">Ja</button><button class="btn" value="n" autofocus>Nein</button></div></form>`;
  d.showModal(); let n = 15; const iv = setInterval(() => { if (--n <= 0) d.close('n'); else $('cd').textContent = n; }, 1000);
  await new Promise(r => d.addEventListener('close', r, { once: true })); clearInterval(iv); d.className = '';
  try { if (d.returnValue === 'y') { await put('settings', 'main', { ...S, theme: t }); S.theme = t; toast('Farben gespeichert.'); } }
  catch (e) { toast(errText(e)); }
  trying = false; paint(S.theme); drawColors();
}
function drawColors(t = okTheme(S.theme)) {
  const e = $('colors'); if (!e) return; const at = t ? '' : LOOKS[S.look] ? S.look : 'dark', cur = t || LOOKS[at === 'light' ? 'light' : 'dark'][1], sw = c => `<span><i style="background:${c.bg}"></i><i style="background:${c.acc}"></i><i style="background:${c.ink}"></i></span>`;
  e.innerHTML = `<h2>Farben der App</h2><h3>Design</h3>
  <div class="pal">${Object.entries(LOOKS).map(([k, [n, c]]) => `<button data-a="look" data-l="${k}" aria-pressed="${k === at}">${c ? sw(c) : `<span><i style="background:#0b4f57;flex:1"></i><i style="background:#fff"></i></span>`}${n}</button>`).join('')}</div>
  <h3>Andere Farben</h3><p>Such dir ein Paar aus oder stell drei eigene Farben ein. Dieses Menü behält immer seine Farben.</p>
  <div class="pal">${PRESETS.map((p, i) => `<button data-a="preset" data-i="${i}" aria-pressed="${same(p[1], t)}">${sw(p[1])}${p[0]}</button>`).join('')}</div>
  <div class="g4">${[['bg', 'Hintergrund'], ['acc', 'Knöpfe und Hervorhebungen'], ['ink', 'Schrift']].map(([k, n]) => `<label class="f">${n}<input type="color" id="col-${k}" value="${cur[k]}"></label>`).join('')}</div>
  <p id="colHint" class="sm"></p><div class="row"><button class="btn fixp" id="colTry">Eigene Farben ausprobieren</button><button class="btn" data-a="look" data-l="dark">Zurücksetzen</button></div>`;
  const val = () => ({ bg: $('col-bg').value, acc: $('col-acc').value, ink: $('col-ink').value });
  const hint = () => { const v = val(); $('colHint').textContent = contrast(v.ink, v.bg) < 4.5 ? 'Achtung: Diese Schrift ist auf dem Hintergrund schlecht zu lesen.' : contrast(v.acc, v.bg) < 1.5 ? 'Achtung: Knöpfe heben sich kaum vom Hintergrund ab.' : 'Die Schrift ist gut lesbar.'; };
  for (const i of e.querySelectorAll('input')) i.oninput = hint; hint();
  $('colTry').onclick = () => tryTheme(val());
}
/* ---------- App-Sperre ---------- */
const pinFld = (id, label) => `<label class="f">${label}<input id="${id}" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" autocomplete="off" required></label>`;
Lock.show = () => {
  const d = $('lock');
  d.innerHTML = `<form><h1 id="lockT">App gesperrt</h1>${pinFld('l-pin', 'PIN')}<p id="l-msg" role="alert"></p><button class="btn p">Entsperren</button>${Lock.bio() ? '<button type="button" class="btn" id="l-bio">Mit Fingerabdruck oder Gesicht</button>' : ''}<button type="button" class="btn" id="l-lost">PIN vergessen</button></form>`;
  if (!d.open) d.showModal();
  const done = () => { Lock.open(); d.close(); d.innerHTML = ''; }, msg = t => { $('l-msg').textContent = t; };
  let run = false;
  d.firstChild.onsubmit = async e => { e.preventDefault(); if (run) return; run = true; const p = $('l-pin').value, w = Lock.wait(); if (w) msg(`Zu viele Versuche. Warte noch ${w} Sekunden.`); else if (await Lock.check(p)) return done(); else { msg(Lock.wait() ? `Falsche PIN. Warte ${Lock.wait()} Sekunden.` : 'Falsche PIN.'); $('l-pin').value = ''; $('l-pin').focus(); } run = false; };
  if (Lock.bio()) $('l-bio').onclick = async () => { if (await Lock.askBio()) done(); else msg('Das hat nicht geklappt. Gib deine PIN ein.'); };
  $('l-lost').onclick = async () => {
    await Store.ready; const s = Store.status();
    d.innerHTML = `<form><h2 id="lockT">PIN vergessen</h2><p>Die PIN lässt sich nicht auslesen. Du kannst die App auf diesem Gerät zurücksetzen. Dabei werden alle Daten auf diesem Gerät gelöscht.</p><p><b>${s.linked ? `Danach verbindest du dich wieder mit Google${s.email ? ' (' + h(s.email) + ')' : ''} und bekommst den letzten abgeglichenen Stand zurück.${s.dirty ? ' Änderungen, die noch nicht abgeglichen sind, gehen dabei verloren.' : ''}` : 'Du bist nicht mit Google Drive verbunden. Ohne eigene Sicherungsdatei sind deine Daten danach endgültig weg.'}</b></p><label class="f">Tippe zum Bestätigen LÖSCHEN<input id="l-del" autocomplete="off"></label><button class="btn bad">Gerät zurücksetzen</button><button type="button" class="btn" id="l-back">Zurück</button></form>`;
    $('l-back').onclick = () => Lock.show();
    d.firstChild.onsubmit = async e => { e.preventDefault(); if ($('l-del').value.trim().toUpperCase() !== 'LÖSCHEN') return $('l-del').focus(); await Store.wipe(); Lock.off(); for (const k of ['rechner', 'farben', 'design', 'gtok']) try { localStorage.removeItem(k); } catch {} location.reload(); };
  };
};
$('lock').addEventListener('cancel', e => e.preventDefault());
$('lock').addEventListener('close', () => { if (Lock.locked()) Lock.show(); });
if (Lock.on()) Lock.show();
function setPin() {
  show(Lock.on() ? 'PIN ändern' : 'App-Sperre einrichten', `<p>Die App fragt dann beim Öffnen und nach 5 Minuten Pause nach der PIN. Die Sperre gilt nur auf diesem Gerät.</p>${pinFld('p-1', 'Neue PIN, 4 bis 8 Ziffern')}${pinFld('p-2', 'PIN wiederholen')}<p class="warn">Merk dir die PIN gut. Vergisst du sie, hilft nur Zurücksetzen: Die Daten auf diesem Gerät werden gelöscht und kommen nur aus Google Drive oder deiner Sicherungsdatei zurück.</p><button class="btn p">Speichern</button>`, async () => {
    if ($('p-1').value !== $('p-2').value) throw fail('Die beiden PINs stimmen nicht überein.');
    await Lock.set($('p-1').value); close(); drawSafe(); toast('App-Sperre ist an.');
  });
}
/* ---------- Sicherung und Schutz ---------- */
async function drawSafe() {
  const e = $('safe'); if (!e) return; const s = Store.status(), bio = Lock.on() && await Lock.canBio(), old = s.linked && s.backup && s.backup < today(-3), u = await Store.usage(), mb = n => nf(n / 1e6, 1) + ' MB';
  const html = `<h2>Sicherung und Schutz</h2>
  <div><h3>Automatische Sicherung</h3><p>${s.linked ? (s.backup ? `Zuletzt in Google Drive gesichert am ${de(s.backup)}.` : 'Die erste Sicherung kommt mit dem nächsten Abgleich.') + ' Das passiert einmal am Tag, wenn du die App benutzt. Die letzten 30 bleiben erhalten.' : 'Einmal am Tag legt die App eine Kopie auf diesem Gerät ab. Geht das Gerät verloren, hilft das nicht. Verbinde dafür Google Drive oder speichere unten eine Sicherungsdatei.'}</p>${old ? '<p class="warn">Die letzte Sicherung ist mehr als 3 Tage alt. Tippe auf „Jetzt abgleichen“.</p>' : ''}<div class="row" style="margin-top:8px"><button class="btn" data-a="backupList">Frühere Sicherung zurückholen</button></div></div>
  ${s.linked ? `<div><h3>Wer hat Zugriff?</h3>${s.shared?.length ? `<p class="warn">Achtung: ${s.shared.length === 1 ? 'Eine Datei ist' : s.shared.length + ' Dateien sind'} in Google Drive für andere freigegeben. Öffne sie und entferne die Freigabe: ${s.shared.slice(0, 5).map(f => f.link ? `<a href="${h(f.link)}" target="_blank" rel="noopener" style="color:inherit">${h(f.name)}</a>` : h(f.name)).join(', ')}</p>` : `<p>${s.checked ? `Keine Datei der App ist in Google Drive freigegeben. Geprüft am ${new Date(s.checked).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}.` : 'Noch nicht geprüft.'}</p>`}<div class="row" style="margin-top:8px"><button class="btn" data-a="checkShared">Jetzt prüfen</button></div></div>` : ''}
  <div><h3>Speicher auf diesem Gerät</h3><p>Druckdateien, Fotos und Belege belegen hier ${mb(u.size)}.${s.linked ? (u.free ? ` Davon liegen ${mb(u.free)} schon in Google Drive und können hier weg. Die App holt sie beim Öffnen wieder, dafür brauchst du dann Internet.` : '') : ' Verbindest du Google Drive, kannst du sie dort ablegen und hier Platz schaffen.'}</p>${s.linked && u.free ? '<div class="row" style="margin-top:8px"><button class="btn" data-a="freeUp">Speicher freigeben</button></div>' : ''}</div>
  <div><h3>App-Sperre</h3><p>${Lock.on() ? 'An. Die App fragt beim Öffnen und nach 5 Minuten Pause nach der PIN.' : 'Aus. Wer dein entsperrtes Gerät in der Hand hat, kann die App öffnen.'} Sie ist ein Sichtschutz und verschlüsselt die Daten nicht.</p><div class="row" style="margin-top:8px">${Lock.on() ? `<button class="btn" data-a="lockNow">Jetzt sperren</button><button class="btn" data-a="setPin">PIN ändern</button>${bio ? `<button class="btn" data-a="bio">${Lock.bio() ? 'Fingerabdruck ausschalten' : 'Fingerabdruck oder Gesicht nutzen'}</button>` : ''}<button class="btn bad" data-a="lockOff">Sperre ausschalten</button>` : '<button class="btn" data-a="setPin">PIN einrichten</button>'}</div></div>`;
  if (e.dataset.h !== html) { e.dataset.h = html; e.innerHTML = html; }
}
/* ---------- Tour ---------- */
const TOUR = [
  ['calc', '#drop', 'Druckdatei einlesen', 'M.A.R.I.A.N. rechnet für dich. Zieh hier eine Datei rein oder tippe drauf. Aus einer geslicten 3MF kommen Gramm, Druckzeit und Farbwechsel von selbst. Bei mehreren Platten wählst du aus. Du kannst alles auch von Hand eintragen.'],
  ['calc', '#watch', 'Planung und Arbeitszeit', 'Trag die Planung in 5-Minuten-Schritten ein oder lass die Stoppuhr laufen. Sie läuft weiter, auch wenn du die App schließt.'],
  ['calc', '#seg', 'Preis für jede Kundengruppe', 'Der Preis rechnet sofort mit. Tippe auf die Gruppe, für die du druckst.'],
  ['calc', '.big3', () => biz() ? 'Speichern, Angebot, Rechnung' : 'Speichern und Angebot', 'Ein Angebot entsteht mit einem Tipp. Danach schickst du den Text direkt per WhatsApp oder speicherst das PDF.'],
  ['jobs', '.tabs', () => biz() ? 'Aufträge und Belege' : 'Aufträge und Angebote', 'Hier findest du alles wieder. Jeder Auftrag zeigt den Knopf, der gerade dran ist, zum Beispiel „Druck abgeschlossen“ oder „Bezahlt“.'],
  ['exp', '[data-a=addExp]', 'Ausgaben', 'Trag deinen Filamenteinkauf ein und häng die Rechnung als Foto oder PDF an. Strom kommt nach jedem abgeschlossenen Druck von selbst dazu.'],
  ['stock', '[data-a=fil]', 'Filamentbestand', 'Die App zieht jeden Druck vom Bestand ab und warnt dich, wenn eine Rolle nicht mehr reicht. Nachgewogen? Tippe auf die Rolle und korrigiere den Rest.'],
  ['stats', '.hero', 'Übersicht', 'Einnahmen, Ausgaben und Verbrauch auf einen Blick. Alles lässt sich als Excel-Datei speichern.'],
  ['more-view', '#drive', 'Handy und PC gleich halten', 'Über Google Drive haben beide Geräte denselben Stand. Erscheint oben ein gelber Balken, tippe einmal drauf.'],
  ['more-view', '#safe', 'Sicherung und Schutz', 'Hier siehst du die letzte Sicherung, holst einen früheren Stand zurück und richtest eine PIN ein.'],
  ['more-view', '#setForm', 'Preise und Angaben', () => biz() ? 'Ändere hier Strompreis, Aufschläge, Logo und deine Angaben für Rechnungen. Oben wechselst du zwischen Privat und Gewerbe.' : 'Ändere hier Strompreis, Aufschläge und die Farben deiner Angebote. Willst du Rechnungen schreiben, stell oben auf „Gewerbe“ um.'],
  ['more-view', '#colors', 'Farben', 'Wechsle zwischen dunklem und hellem Design oder stell eigene Farben ein. Die Tour findest du hier unter „Mehr“ wieder.'],
];
let ti = -1;
function tour(i) {
  const d = $('tour'); if (i < 0) i = 0;
  if (i >= TOUR.length) return endTour();
  ti = i; const [v, sel, t, x] = TOUR[i].map(y => typeof y === 'function' ? y() : y); if (view !== v) go(v);
  d.innerHTML = `<i id="tourBox"></i><div class="card fix"><p class="sm">${i + 1} von ${TOUR.length}</p><h2 id="tourT">${t}</h2><p>${x}</p><div class="row"><button class="btn fixp" data-a="tour" data-i="${i + 1}" autofocus>${i + 1 < TOUR.length ? 'Weiter' : 'Fertig'}</button>${i ? `<button class="btn" data-a="tour" data-i="${i - 1}">Zurück</button>` : ''}${i + 1 < TOUR.length ? '<button class="btn" data-a="tourEnd">Tour überspringen</button>' : ''}</div></div>`;
  if (!d.open) d.showModal(); place(); d.querySelector('.fixp').focus({ preventScroll: true });
}
function place() {
  if (ti < 0 || !$('tour').open) return; const [v, sel] = TOUR[ti], e = $(v).querySelector(sel), b = $('tourBox'), c = $('tour').querySelector('.card'); if (!e) { b.hidden = true; return; }
  const room = innerHeight - c.offsetHeight - 40, sticky = v === 'calc' && innerWidth < 820 && !e.closest('.price') ? document.querySelector('.price').offsetHeight : 0, navH = innerWidth < 820 ? 0 : $('nav').offsetHeight;
  if (!e.closest('.price') || innerWidth >= 820) scrollBy({ top: e.getBoundingClientRect().top - sticky - navH - 16, behavior: 'instant' });
  const r = e.getBoundingClientRect(), H = Math.min(r.height, Math.max(60, room - Math.max(0, r.top)));
  Object.assign(b.style, { left: r.left - 6 + 'px', top: r.top - 6 + 'px', width: r.width + 12 + 'px', height: H + 12 + 'px' });
  const under = r.top + H + 18; c.style.top = (under + c.offsetHeight < innerHeight - 8 ? under : Math.max(8, r.top - c.offsetHeight - 18 > 0 ? r.top - c.offsetHeight - 18 : innerHeight - c.offsetHeight - 8)) + 'px';
}
addEventListener('resize', place);
async function endTour() { const was = ti; ti = -1; $('tour').close(); $('tour').innerHTML = ''; go('calc'); if (was >= 0 && !S.tour && db && fresh) await put('settings', 'main', { ...S, tour: today() }); }
$('tour').addEventListener('cancel', e => { e.preventDefault(); endTour().catch(() => {}); });
/* ---------- Google Drive und Einrichtung ---------- */
let inst = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); inst = e; drawSync(); });
/* Neue Versionen: sw.js lädt sie im Hintergrund, gewechselt wird erst auf Antippen oder beim nächsten Start. */
let reg = null, fresher = false, asked = false;
async function initSW() {
  if (!navigator.serviceWorker || window.claude || !location.protocol.startsWith('http')) return;
  const sw = navigator.serviceWorker, had = !!sw.controller, look = () => { const f = !!(reg.waiting && sw.controller); if (f !== fresher) { fresher = f; drawSync(); } };
  sw.addEventListener('controllerchange', () => { if (!had) return; if (asked || !document.querySelector('dialog[open]')) location.reload(); else { fresher = true; drawSync(); } });
  try { reg = await sw.register('sw.js', { updateViaCache: 'none' }); } catch {} if (!reg) return;
  const see = () => reg.installing?.addEventListener('statechange', look); reg.addEventListener('updatefound', see); see(); look();
  let last = Date.now(); const check = () => { if (!document.hidden && Date.now() - last > 15 * 60000) { last = Date.now(); reg.update().catch(() => {}); } };
  document.addEventListener('visibilitychange', check); setInterval(check, 60000);
}
async function update() {
  keep(); await Store.snapshot(`${today()} vor Aktualisierung`).catch(() => {}); if (!reg) return location.reload(); asked = true;
  if (!reg.waiting) { try { await reg.update(); } catch { asked = false; throw fail('Die neue Version ist gerade nicht erreichbar. Prüfe die Verbindung.'); } for (let i = 0; reg.installing && i < 300; i++) await wait(100); }
  if (reg.waiting) reg.waiting.postMessage('los'); else if (fresher) location.reload(); else { asked = false; toast('Du hast schon die neueste Version. Sie kommt manchmal erst nach einigen Minuten an.'); }
}
function drawSync(st = Store.status()) {
  drawSafe(); const bar = $('syncbar'), up = fresher || st.behind, t = fresher ? 'Neue Version verfügbar. Tippe hier zum Aktualisieren.' : st.behind ? 'Ein anderes Gerät nutzt eine neuere Version. Tippe hier zum Aktualisieren.' : st.linked && !st.token ? 'Tippe hier, um mit Google Drive abzugleichen' : st.linked && st.problem ? st.problem + ' Tippe hier für einen neuen Versuch.' : '';
  bar.dataset.a = up ? 'update' : 'gSync'; bar.hidden = !t; bar.textContent = t; const e = $('drive'); if (!e) return;
  const at = st.last ? new Date(st.last).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const html = `<h2>Google Drive</h2>` + (st.linked ? `<p>Verbunden${st.email ? ' mit ' + h(st.email) : ''}. ${st.run ? 'Wird gerade abgeglichen …' : at ? `Zuletzt abgeglichen am ${at}.` : ''}${st.dirty && !st.run ? ' Es gibt neue Änderungen auf diesem Gerät.' : ''}</p><div class="row"><button class="btn p" data-a="gSync">Jetzt abgleichen</button><button class="btn bad" data-a="gUnlink">Verbindung trennen</button></div>` :
    st.google ? '<p>Verbinde dein Google-Konto, dann haben Handy und PC denselben Stand und alles wird in deinem Drive gesichert.</p><div class="row"><button class="btn p" data-a="gLink">Mit Google verbinden</button></div>' : '<p>Noch nicht eingerichtet. Deine Daten liegen nur auf diesem Gerät.</p>') + (inst ? '<div class="row"><button class="btn" data-a="install">App auf diesem Gerät installieren</button></div>' : '');
  if (e.dataset.h !== html) { e.dataset.h = html; e.innerHTML = html; }
}
Store.watch(drawSync);
const taxSel = (id, v = S.taxMode, r = '') => `<label class="f">Umsatzsteuer *<select id="${id}" ${r}>${opt('', 'Bitte wählen', v)}${opt('klein', 'Kleinunternehmer, keine Umsatzsteuer (§ 19 UStG)', v)}${opt('regel', `Mit ${nf(S.vat, 1, 0)} % Umsatzsteuer`, v)}</select></label><p class="sm mut">Mit Umsatzsteuer brauchen Firmenkunden bald E-Rechnungen (Übergangsfrist bis Ende 2026, bei bis zu 800.000 € Vorjahresumsatz bis Ende 2027). Die kann diese App nicht erstellen. Kleinunternehmer sind davon ausgenommen.</p>`;
let step = 0, later = false;
// Logo: verkleinert als PNG ablegen. Alte Logos bleiben, weil ausgestellte Belege auf sie zeigen.
async function takeLogo(file) {
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw fail('Nimm ein Bild als PNG, JPG, WebP oder SVG.');
  const u = URL.createObjectURL(file); try {
    const i = new Image(); await new Promise((ok, no) => { i.onload = ok; i.onerror = () => no(fail('Dieses Bild lässt sich nicht lesen.')); i.src = u; });
    const w = i.naturalWidth || 600, H = i.naturalHeight || 600, k = Math.min(900 / w, 450 / H, file.type === 'image/svg+xml' ? 9 : 1), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(H * k)); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/png')); return (await assets.upload(b, { type: 'image/png', name: 'Logo.png' })).id;
  } finally { URL.revokeObjectURL(u); }
}
const logoFld = () => `<div class="logo"><div><h3>Logo</h3><p class="sm mut">${S.logo ? 'Dein Logo steht oben auf Angeboten und Rechnungen. Entfernst du es, gilt wieder das Logo von M.A.R.I.A.N. 3.0.' : 'Oben auf Angeboten und Rechnungen steht das Logo von M.A.R.I.A.N. 3.0. Du kannst es durch dein eigenes ersetzen.'}</p></div>${S.logo ? `<img data-b="${h(S.logo)}" alt="Dein Logo">` : '<img src="icons/schriftzug-fuer-hell.svg" alt="Logo von M.A.R.I.A.N. 3.0">'}<div class="row"><label class="btn" for="logoFile">${S.logo ? 'Logo ersetzen' : 'Eigenes Logo hochladen'}</label><input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp,image/svg+xml" class="vh">${S.logo ? '<button type="button" class="btn" data-a="noLogo">Entfernen</button>' : ''}</div></div>`;
async function setLogo(id) { S = { ...S, logo: id }; if (S.setup || !$('dlg').open) await put('settings', 'main', S); for (const e of document.querySelectorAll('.logoBox')) { e.innerHTML = logoFld(); } hydrate(); }
document.addEventListener('change', e => { if (e.target.id === 'logoFile' && e.target.files[0]) { const f = e.target.files[0]; busy(null, async () => { need(); await setLogo(await takeLogo(f)); toast('Logo gespeichert.'); }); } });
// Angaben auf Belegen, einmal für die Einrichtung (w-) und einmal für „Mehr“ (s-). Gewerbliche Felder bleiben beim Umschalten erhalten.
const SELLER = ['name', 'owner', 'address', 'tax', 'contact', 'mail', 'bank'];
function sellerFlds(p, firm) {
  const s = S.seller, r = p === 'w-' && firm ? 'required ' : '', st = firm ? ' *' : '';
  return `${fld(p + 'name', (firm ? 'Name des Unternehmens' : 'Dein Name') + st, s.name, r + 'maxlength="120"')}<div class="biz" ${firm ? '' : 'hidden'}>${fld(p + 'owner', 'Inhaber, Vor- und Nachname *', s.owner, r + 'maxlength="120"')}</div>
  <label class="f">Anschrift${st}<textarea id="${p}address" ${r}maxlength="300" placeholder="Straße und Hausnummer\nPLZ und Ort">${h(s.address)}</textarea></label>
  <div class="biz" ${firm ? '' : 'hidden'}>${taxSel(p + 'taxMode', S.taxMode || (p === 'w-' ? 'klein' : ''), r)}${fld(p + 'tax', 'Steuernummer oder USt-IdNr. *', s.tax, r + 'maxlength="60"')}</div>
  <div class="g2">${fld(p + 'contact', 'Telefon', s.contact, 'maxlength="120"')}${fld(p + 'mail', 'E-Mail', s.mail, 'type="email" maxlength="120"')}</div><label class="f">Bankverbindung<textarea id="${p}bank" maxlength="200" placeholder="Bank, IBAN">${h(s.bank)}</textarea></label>`;
}
const readSeller = p => Object.fromEntries(SELLER.map(k => [k, $(p + k).value.trim()]));
const takeSeller = () => { S = { ...S, taxMode: biz() ? $('w-taxMode').value : S.taxMode, seller: readSeller('w-') }; };
// „3.0“ gehört fest zum Namen und zählt nie weiter. Den Stand trägt packen.py ein.
const STAND = '2026-12-27';
function setup(n) {
  if (n !== 1 && !fresh) return; const g = Store.status(), nav = (b, x = 'Weiter') => `<div class="row"><button class="btn p">${x}</button>${b ? `<button type="button" class="btn" data-a="setup" data-n="${b}">Zurück</button>` : ''}</div>`, T = i => $(i).value.trim();
  if (n === 1) show('Willkommen', `${brandImg('')}${resetNote()}<p>Hier berechnest du Preise für deine 3D-Drucke und machst daraus Angebote, auf Wunsch auch Rechnungen. Die Einrichtung dauert etwa zwei Minuten.</p>
    ${g.linked ? `<p>Verbunden mit ${h(g.email)}.</p><button class="btn p" data-a="setup" data-n="2">Weiter</button>` : g.google ? '<p>Mit deinem Google-Konto haben Handy und PC denselben Stand. Die App sieht nur Dateien, die sie selbst anlegt.</p><button class="btn p" data-a="gLink" style="min-height:52px">Mit Google verbinden</button><button class="btn" data-a="setup" data-n="2">Erst mal nur auf diesem Gerät</button>' : '<button class="btn p" data-a="setup" data-n="2" style="min-height:52px">Einrichten</button>'}
    <button class="btn" data-a="restore">Sicherung einspielen</button><button class="btn" data-a="setupLater">Später einrichten</button><p class="sm"><a href="datenschutz.html" style="color:inherit">Datenschutz</a></p>`);
  if (n === 2) show('Wie nutzt du die App?', `<div class="modes"><button type="button" class="btn${S.mode === 'privat' ? ' p' : ''}" data-a="mode" data-m="privat"><b>Privat</b><span>Preise ausrechnen und private Angebote verschicken. Name und Steuernummer brauchst du nicht.</span></button><button type="button" class="btn${S.mode === 'gewerbe' ? ' p' : ''}" data-a="mode" data-m="gewerbe"><b>Gewerbe</b><span>Angebote und Rechnungen mit Firmendaten, Steuernummer und Umsatzsteuer.</span></button></div><p class="sm mut">Du kannst später unter „Mehr“ wechseln. Deine Daten bleiben erhalten.</p><div class="row"><button type="button" class="btn" data-a="setup" data-n="1">Zurück</button></div>`);
  if (n === 3) show('Dein Unternehmen', `<p class="mut">Diese Angaben gehören auf jede Rechnung. Die Felder mit Stern sind Pflicht.</p><div class="logoBox">${logoFld()}</div>${sellerFlds('w-', true)}${nav(2)}<button type="button" class="btn" data-a="setupSkip">Fehlende Angaben später eintragen</button>`, async () => { takeSeller(); setup(4); });
  if (n === 4) show('Drucker und Preise', `${fld('w-printer', 'Drucker', S.printer || 'Bambu Lab X1C', 'maxlength="60"')}<div class="g2">${ufld('w-watt', 'Verbrauch im Betrieb', 'W', S.watt)}${ufld('w-ct', 'Strompreis je kWh', 'ct', S.ct)}${ufld('w-priceKg', 'Filament', '€/kg', S.priceKg)}${ufld('w-planH', 'Planung je Stunde', '€', S.planH)}</div><p class="sm mut">Aufschläge, Verschleiß und mehr stellst du später unter „Mehr“ ein.</p>${nav(biz() ? 3 : 2)}`, async () => {
    S = { ...S, printer: T('w-printer') }; for (const k of ['watt', 'ct', 'priceKg', 'planH']) S[k] = num($('w-' + k).value); setup(5); });
  if (n === 5) show('Dein erstes Filament', `<p class="mut">Weitere Sorten trägst du später unter „Filament“ ein.</p><div class="g2">${fld('w-fil', 'Name', '', 'maxlength="60" placeholder="z. B. PLA Schwarz"')}<label class="f">Farbe<input type="color" id="w-col" value="#2b2b2b"></label></div>${ufld('w-rest', 'Wie viel ist noch drauf?', 'g', 1000)}${nav(4, 'Fertig')}`, async () => {
    const name = T('w-fil'); if (name) await put('filaments', uid(), { name, color: $('w-col').value, priceKg: S.priceKg, warn: 200, korr: num($('w-rest').value) });
    S = { ...S, setup: today() }; await put('settings', 'main', S); close(); if (S.tour) go('calc'); else tour(0); });
  step = n;
}
/* ---------- Mehr: Einstellungen, Kunden, Sicherung ---------- */
function drawMore() {
  const v = $('more-view'); if (v.contains(document.activeElement) && document.activeElement.matches('input,textarea') || v.dataset.dirty) return;
  const s = S.seller, B = S.bounds, step = ['bis ' + B[0] + ' €', `${B[0]} bis ${B[1]} €`, `${B[1]} bis ${B[2]} €`, 'über ' + B[2] + ' €'];
  v.innerHTML = `<div class="row sp"><h1>Mehr</h1><div class="row"><button class="btn" data-a="tour" data-i="0">Tour starten</button><button class="btn" data-a="update">Nach neuer Version suchen</button><button class="btn fix" data-a="toColors">Farben ändern</button></div></div>
  <div id="drive" class="form" style="gap:10px"></div>
  <div id="safe" class="form" style="gap:18px"></div>
  <form id="setForm" class="form" style="gap:28px" autocomplete="off">
  <div class="form"><h2>Nutzung</h2><label class="f">Wofür nutzt du die App?<select id="s-mode">${opt('privat', 'Privat: rechnen und private Angebote', biz() ? 'gewerbe' : 'privat')}${opt('gewerbe', 'Gewerbe: Angebote und Rechnungen', biz() ? 'gewerbe' : 'privat')}</select></label>${biz() ? '<div class="row"><button type="button" class="btn" data-a="toPriv">Zurück zu Privat</button></div>' : hasFirm() ? '<p class="sm mut">Deine Firmendaten sind noch gespeichert, aber ausgeblendet. Private Angebote enthalten sie nie.</p><div class="row"><button type="button" class="btn" data-a="firmDel">Firmendaten zurücksetzen</button></div>' : ''}</div>
  <div class="form"><h2>Preise</h2><div class="g4">${ufld('s-priceKg', 'Filament', '€/kg', S.priceKg)}${ufld('s-watt', h(S.printer) || 'Drucker', 'W', S.watt)}${ufld('s-ct', 'Strom', 'ct', S.ct)}${ufld('s-planH', 'Planung je Stunde', '€', S.planH)}</div></div>
  <div class="form"><h2>Aufschlag nach Selbstkosten</h2><table><tr><th>Selbstkosten</th><th>Bekannte %</th><th>Verkauf %</th></tr>${step.map((t, i) => `<tr><td>${t}</td><td><input id="s-b${i}" aria-label="Bekannte ${t}" inputmode="decimal" value="${inp(S.pctBek[i])}"></td><td><input id="s-v${i}" aria-label="Verkauf ${t}" inputmode="decimal" value="${inp(S.pctVk[i])}"></td></tr>`).join('')}</table><p class="sm mut">Jeder Satz gilt nur für den Teil in seiner Stufe. Freunde und Familie zahlen Material, Strom und Zusatzkosten ohne Aufschlag.</p></div>
  <div class="form"><h2>Filamentverlust</h2><div class="g4">${ufld('s-start', 'Spülen vor jedem Druck', 'g', S.start)}${ufld('s-change', 'Je Farbwechsel', 'g', S.change)}</div><label class="c"><input type="checkbox" id="s-lossIn"${S.lossIn ? ' checked' : ''}>Verlust in den Preis einrechnen</label><p class="sm mut">Das Spülen vor jedem Druck kommt nur bei geschätzten und von Hand eingetragenen Gramm dazu. In einer geslicten Datei aus Bambu Studio sind Stützen, Rand und Spülen schon enthalten.</p></div>
  <div class="form"><h2>Zuschläge</h2><p class="sm mut">Der Verschleiß wird je Druckstunde gerechnet und gilt für alle Kundengruppen. Im Rechner siehst du ihn einzeln, auf dem Angebot steckt er im Material. Voreingestellt sind 0,10 €. Was auf 0 steht, ändert nichts am Preis.</p><div class="g4">${ufld('s-wear', 'Verschleiß je Stunde', '€', S.wear)}${ufld('s-failPct', 'Fehldrucke', '%', S.failPct)}${ufld('s-minPrice', 'Mindestpreis', '€', S.minPrice)}</div></div>
  <div class="form"><h2>Aussehen von ${biz() ? 'Angebot und Rechnung' : 'Angeboten'}</h2><div class="biz" ${biz() ? '' : 'hidden'}><div class="logoBox">${logoFld()}</div></div><div class="g2"><label class="f">Akzentfarbe<input type="color" id="s-dacc" value="${h(docCol(S.doc).acc)}"></label><label class="f">Tabellenkopf<input type="color" id="s-dhead" value="${h(docCol(S.doc).head)}"></label></div><div class="row"><button type="button" class="btn" data-a="docDemo">Muster ansehen</button></div><div class="biz" ${biz() ? '' : 'hidden'}><h2>Deine Angaben</h2>${sellerFlds('s-', true)}</div>
  <div class="g2"><div class="biz" ${biz() ? '' : 'hidden'}>${ufld('s-payDays', 'Zahlungsziel', 'Tage', S.payDays)}</div>${ufld('s-validDays', 'Angebot gültig', 'Tage', S.validDays)}</div></div>
  <button class="btn p">Einstellungen speichern</button></form>
  ${D.customers.length ? `<div><h2>Kunden</h2><div class="list">${D.customers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => `<button class="it" data-a="cust" data-id="${h(c.id)}"><b>${h(c.name)}</b><span class="r mut">${(n => n + (n === 1 ? ' Auftrag' : ' Aufträge'))(D.jobs.filter(j => j.cust === c.name).length)}</span><span class="sm mut">${h(c.address)}</span></button>`).join('')}</div></div>` : ''}
  <div class="form" style="gap:10px"><h2>Export und Sicherung</h2><p>Excel enthält alles zum Weiterrechnen. Die Sicherung enthält alles, auch Druckdateien, Fotos und Belege, und lässt sich hier wieder einspielen.</p><div class="row"><button class="btn" data-a="xlsx">Excel-Export</button><button class="btn" data-a="backup">Sicherung speichern</button><button class="btn" data-a="restore">Sicherung einspielen</button><input type="file" id="r-file" accept=".zip,.json" hidden></div>
  <p class="sm mut"><a href="datenschutz.html" style="color:inherit">Datenschutz</a>. Stand der App: ${de(STAND)}</p></div>
  <div class="fix" id="colors"></div>
  <div class="form" style="gap:10px"><h2>Werkseinstellung</h2><p>Löscht alle Daten der App und beginnt wieder bei der Einrichtung.${Store.status().linked ? ' Dein Google-Konto bleibt verbunden.' : ''}</p><div class="row"><button class="btn bad" data-a="factory">Auf Werkseinstellung zurücksetzen</button></div></div>`; drawColors(); drawSync();
}
$('more-view').addEventListener('input', e => { if (e.target.closest('#setForm')) $('more-view').dataset.dirty = 1; });
document.addEventListener('change', e => { if (e.target.id !== 's-mode') return; const on = biz(e.target.value), f = $('setForm'); for (const x of f.querySelectorAll('.biz')) x.hidden = !on; });
// Werkseinstellung. Reihenfolge und Drive-Ordner regelt Store.reset().
function factory() {
  const s = Store.status(), n = D.belege.filter(b => b.type !== 'angebot').length;
  show('Auf Werkseinstellung zurücksetzen', `<p>Danach fängt die App komplett von vorne an. Gelöscht werden Aufträge, Angebote, Rechnungen, Kunden, Ausgaben, Filament, Dateien, Einstellungen und App-Sperre${s.linked ? ' auf diesem Gerät und auf allen Geräten, die mit demselben Google-Konto verbunden sind' : ' auf diesem Gerät'}.${n ? ` <b>Darunter ${n === 1 ? 'ist 1 Rechnung' : `sind ${n} Rechnungen`} aus dem Gewerbemodus.</b>` : ''}</p>
  ${s.linked ? `<p>Dein Google-Konto bleibt verbunden. In Google Drive wird nichts gelöscht: Die bisherigen Dateien kommen im Ordner „M.A.R.I.A.N. 3.0“ in den Ordner „Alte Dateien“.</p><p class="warn">Willst du alles vollständig löschen, lösch danach in Google Drive den Ordner „Alte Dateien“ selbst und leere dort den Papierkorb.</p>${s.token ? '' : '<p class="warn">Dafür muss die App mit Google Drive abgeglichen sein. Tippe zuerst auf „Jetzt abgleichen“.</p>'}` : '<p class="warn">Du bist nicht mit Google Drive verbunden. Ohne Sicherungsdatei sind deine Daten danach endgültig weg.</p>'}
  <p>Mit einer Sicherungsdatei kannst du deine Daten später wieder einspielen.</p>
  <button type="button" class="btn" data-a="backup">Sicherung speichern</button>${s.linked && !s.token ? '<button type="button" class="btn p" data-a="factorySync">Jetzt abgleichen</button>' : '<button type="button" class="btn bad" data-a="factoryGo">Zurücksetzen</button>'}`);
}
async function factoryGo() {
  const s = Store.status(); if (!await ask('Bist du dir sicher? Alle vorhandenen Daten und Dateien werden ' + (s.linked ? 'auf deinen Geräten gelöscht. In Google Drive kommen sie in den Ordner „Alte Dateien“.' : 'endgültig gelöscht.'), 'Ja, alles zurücksetzen', true)) return;
  toast('Wird zurückgesetzt. Lass die App bitte offen.'); await Store.reset();
}
Store.onReset(remote => { Lock.off(); C = fresh0(); for (const k of ['rechner', 'farben', 'design']) try { localStorage.removeItem(k); } catch {} try { sessionStorage.setItem('neustart', remote ? 'fern' : 'hier'); history.replaceState(null, '', location.pathname + location.search); } catch {} location.reload(); });
// Hinweis nach dem Neustart, steht über der Einrichtung
function resetNote() {
  let w = ''; try { w = sessionStorage.getItem('neustart'); } catch {} if (!w) return ''; const g = Store.status(), id = g.oldDir;
  return `<p><b>${w === 'fern' ? 'Die App wurde auf einem anderen Gerät zurückgesetzt und beginnt deshalb auch hier von vorne.' : 'Die App ist zurückgesetzt.'}</b>${g.linked ? ` Deine bisherigen Dateien liegen in Google Drive im Ordner ${/^[\w-]+$/.test(id) ? `<a href="https://drive.google.com/drive/folders/${id}" target="_blank" rel="noopener" style="color:inherit">„Alte Dateien“</a>` : '„Alte Dateien“'}. Willst du alles vollständig löschen, lösch diesen Ordner dort selbst und leere den Papierkorb.` : ''}</p>`;
}
// Alle Dateien, auf die ein Eintrag zeigt: Kennung und Name
function fileIds() {
  const ids = new Map(); for (const f of D.files) ids.set(f.id, f.name); for (const j of D.jobs) if (j.photo) ids.set(j.photo, 'Foto.jpg'); for (const x of [S, ...D.belege]) if (x.logo) ids.set(x.logo, 'Logo.png'); for (const e of D.expenses) if (e.receipt) ids.set(e.receipt, 'Beleg' + (e.receiptType === 'application/pdf' ? '.pdf' : '.jpg'));
  return ids;
}
async function saveSettings(over = {}, text = 'Einstellungen gespeichert. Neue Berechnungen nutzen sie sofort.') {
  need(); const n = k => num($('s-' + k).value), o = { ...S, lossIn: $('s-lossIn').checked, mode: $('s-mode').value, taxMode: $('s-taxMode').value, seller: readSeller('s-') };
  for (const k of ['priceKg', 'watt', 'ct', 'planH', 'wear', 'failPct', 'minPrice', 'start', 'change', 'payDays', 'validDays']) o[k] = n(k);
  o.payDays = Math.round(o.payDays); o.validDays = Math.round(o.validDays);
  o.pctBek = [0, 1, 2, 3].map(i => n('b' + i)); o.pctVk = [0, 1, 2, 3].map(i => n('v' + i));
  o.doc = { acc: $('s-dacc').value, head: $('s-dhead').value }; Object.assign(o, over);
  if (o.seller.name || !biz(o.mode)) o.setup ||= today();
  await put('settings', 'main', o); S = o; document.activeElement.blur(); delete $('more-view').dataset.dirty; render(); toast(text);
}
$('more-view').addEventListener('submit', e => { e.preventDefault(); busy(e.submitter, () => saveSettings()); });
// Zurück zu Privat. Zurücksetzen leert nur die Firmendaten, ausgestellte Belege tragen ihre eigene Kopie davon.
async function resetFirm() {
  if (!await ask('Firmendaten zurücksetzen? Unternehmen, Inhaber, Anschrift, Steuerangaben, Kontakt, Bankverbindung und eigenes Logo werden aus den Einstellungen gelöscht. Aufträge, Bestand, Preise und ausgestellte Rechnungen bleiben gespeichert. Vorher wird eine Sicherung angelegt.', 'Zurücksetzen', true)) return;
  need(); await Store.keep('vor Zurücksetzen'); close();
  await saveSettings({ mode: 'privat', seller: { ...DEFAULTS.seller }, taxMode: DEFAULTS.taxMode, logo: DEFAULTS.logo || '' }, 'Firmendaten zurückgesetzt. Du nutzt die App jetzt privat.');
}
document.addEventListener('change', e => { if (e.target.id !== 'r-file' || !e.target.files[0]) return; const f = e.target.files[0]; e.target.value = ''; busy(null, async () => {
  need(); let j, z; try { if (/\.zip$/i.test(f.name)) { z = await Model.unzip(f); j = JSON.parse(await z.text('daten.json')); } else j = JSON.parse(await f.text()); } catch {} if (j?.app !== '3d-druck-preisrechner' || !j.data) throw fail('Das ist keine Sicherung dieser App.');
  if (j.v > Store.dataV) throw fail('Diese Sicherung stammt aus einer neueren App-Version. Aktualisiere zuerst die App.');
  const up = (p, d) => Store.lift([{ p, d }], j.v)[0].d; for (const c of COLS) if (j.data[c]) j.data[c] = j.data[c].map(r => ({ ...up(`${c}/${r.id}`, r), id: r.id })); j.settings = up('settings/main', j.settings);
  const rows = COLS.filter(c => c !== 'files' || z).flatMap(c => (j.data[c] || []).map(r => [c, r]));
  if (!await ask(`${rows.length} Einträge vom ${de(j.date)} einspielen? Einträge mit gleicher Kennung und die Einstellungen werden überschrieben.`, 'Einspielen')) return;
  let i = 0; for (const [c, r] of rows) { if (++i % 10 === 0) toast(`${i} von ${rows.length} …`); await put(c, r.id, r); }
  if (z) for (const n of z.names) { const m = n.match(/^dateien\/([^/]+)\/(.+)$/); if (m) { const b = await z.blob(n); await assets.upload(b, { id: m[1], name: m[2], type: /\.pdf$/i.test(m[2]) ? 'application/pdf' : /\.jpe?g$/i.test(m[2]) ? 'image/jpeg' : /\.png$/i.test(m[2]) ? 'image/png' : '' }); } }
  await put('settings', 'main', j.settings); toast('Sicherung eingespielt.'); close();
}); });
function workbook() {
  const day = s => s ? { t: 'n', v: Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5 + 25569, z: 'dd.mm.yyyy' } : '';
  const E = n => ({ t: 'n', v: round2(n || 0), z: '#,##0.00 "€"' }), N = n => ({ t: 'n', v: round2(n || 0), z: '#,##0.00' });
  const wb = XLSX.utils.book_new(), sheet = (name, head, rows) => { const w = XLSX.utils.aoa_to_sheet([head, ...rows]); w['!cols'] = head.map((t, i) => ({ wch: Math.min(42, Math.max(t.length, ...rows.map(r => typeof r[i] === 'object' ? 12 : String(r[i] ?? '').length)) + 2) })); w['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: head.length - 1 } }) }; XLSX.utils.book_append_sheet(wb, w, name); };
  sheet('Übersicht', ['Jahr', 'Monat', 'Einnahmen', 'Ausgaben', 'Ergebnis', 'Filament g', 'Strom kWh', 'Druckzeit Std'], years().slice().reverse().flatMap(y => monthly(y).map(m => [y, m.m, E(m.in), E(m.out), E(m.in - m.out), N(m.g), N(m.kwh), N(m.std)])));
  sheet('Aufträge', ['Erstellt', 'Auftrag', 'Kunde', 'Gruppe', 'Stück', 'Filament g', 'Verlust g', 'Druckzeit Std', 'Planung min', 'Material mit Verlust', 'Strom', 'Planung', 'Verschleiß', 'Zusatzkosten', 'Aufschlag', 'Versand', 'Preis', 'Status', 'Gedruckt am', 'Bezahlt am', 'Notiz'], D.jobs.slice().sort((a, b) => desc(b.createdAt, a.createdAt)).map(j => { const c = j.calc; return [day(j.createdAt), j.name, j.cust, GROUPS[j.group], j.qty, N(c.grams), N(c.loss), N(c.hours), planMinutes(j), E(c.material + (c.verlust || 0)), E(c.strom), E(c.planung), E(c.wear || 0), E(c.extra - (c.wear || 0)), E(c.auf), E(c.versand), E(c.preis), j.printedAt ? 'Gedruckt' : STAT[j.status], day(j.printedAt), day(j.paidAt), j.note]; }));
  const bl = (n, f) => sheet(n, ['Nummer', 'Art', 'Datum', 'Kunde', 'Anschrift', 'Bezeichnung', 'Stück', 'Betrag', 'Gültig oder zahlbar bis', 'Storniert', 'Bezahlt am'], D.belege.filter(b => shown(b) && f(b)).map(b => [b.id, TITLE[b.type], day(b.date), b.customer.name, b.customer.address.replace(/\n/g, ', '), b.text, b.qty, E(b.total), b.type === 'storno' ? '' : day(b.until), b.storno || '', b.type === 'rechnung' && !b.storno ? day(byId('jobs', b.jobId)?.paidAt) : '']));
  bl('Angebote', b => b.type === 'angebot'); if (biz()) bl('Rechnungen', b => b.type !== 'angebot');
  sheet('Ausgaben', ['Datum', 'Art', 'Bezeichnung', 'Händler', 'Betrag', 'Filament g', 'Strom kWh', 'Beleg vorhanden'], D.expenses.slice().sort((a, b) => desc(b.date, a.date)).map(e => [day(e.date), ETYPE[e.type], e.text, e.vendor || '', E(e.amount), e.grams ? N(e.grams) : '', e.kwh ? N(e.kwh) : '', e.receipt ? 'ja' : 'nein']));
  sheet('Filament', ['Sorte', 'Preis je kg', 'Gekauft g', 'Verbraucht g', 'Rest ca. g'], D.filaments.map(f => [f.name, E(f.priceKg), N(bought(f.id)), N(used(f.id)), N(rest(f))]));
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

/* ---------- Aktionen ---------- */
const A = {
  go: d => go(d.v), close, jobTab: d => { jobTab = d.t; q = ''; drawJobs(); }, jf: d => { jf = d.t; drawJobs(); }, ef: d => { ef = d.t; drawExp(); },
  group: d => { C.group = d.g; keep(); drawCalc(); $('seg').querySelector(`[data-g=${d.g}]`).focus(); },
  plan: d => { const n = num(C.planMin), v = +d.d > 0 ? Math.floor(n / 5) * 5 + 5 : Math.max(0, Math.ceil(n / 5) * 5 - 5); $('c-planMin').value = C.planMin = v ? String(v) : ''; keep(); drawCalc(); },
  watch: () => { if (!C.watch) C.watch = Date.now(); else { const m = five(Date.now() - C.watch); C.watch = 0; $('c-planMin').value = C.planMin = String(num(C.planMin) + m); toast(`${m} Minuten zur Planung dazugerechnet.`); } keep(); tick(); drawCalc(); },
  offerNow: d => offerNow(d.id), editOffer: d => editOffer(d.id),
  copyWa: async d => { try { await navigator.clipboard.writeText(waText(byId('belege', d.id))); toast('Text kopiert.'); } catch { throw fail('Kopieren geht hier nicht. Markiere den Text und kopiere ihn von Hand.'); } },
  toColors: () => $('colors').scrollIntoView({ block: 'start' }), preset: d => tryTheme(d.i === '' ? null : { ...PRESETS[+d.i][1] }),
  addFil: () => { C.fil.push({ id: '', g: '' }); keep(); drawFils(); $('fil-' + (C.fil.length - 1)).focus(); }, delFil: d => { C.fil.splice(+d.i, 1); keep(); drawFils(); drawCalc(); },
  newCalc: async () => { if ((C.name || C.watch || num(C.planMin) || C.h || C.m || C.fil.some(f => f.g)) && !await ask('Alle Eingaben im Rechner leeren?', 'Leeren')) return; C = fresh0(); pending = []; shot = null; keep(); fillCalc(); },
  plates: async d => {
    const saved = d.id && byId('files', d.id), f = saved ? await loadFile(saved) : pending[+d.i], name = saved ? saved.name : f.name, P = await Model.plates(f);
    if (!P || P.list.length < 2) return toast('In dieser Datei ist nur eine Platte.'); await takePlates(f, name, P, C.fil.some(x => num(x.g)) || num(C.h) || num(C.m)); keep(); drawPend(); fillCalc();
  },
  unpend: d => { if (pending[+d.i]?.name === C.plates?.file) C.plates = null; pending.splice(+d.i, 1); if (!pending.length) { C.imp = ''; shot = null; keep(); } drawPend(); drawCalc(); },
  job: d => openJob(d.id), beleg: d => openBeleg(d.id), exp: d => editExp(d.id), addExp: () => editExp(), fil: d => editFil(d.id), mk: d => makeBeleg(d.t, d.id),
  edit: d => { if (activeInvoice(d.id)) throw fail(HASINV()); toCalc(byId('jobs', d.id)); },
  repeat: d => { toCalc(byId('jobs', d.id), true); toast('Mit Datei und Preis übernommen. Ist die Planung schon gemacht, setz sie auf 0.'); },
  print: async d => { const j = byId('jobs', d.id); if (short(j) && !await ask(short(j) + ' Trotzdem als gedruckt buchen?', 'Buchen')) return; printed(j); }, realEdit: d => printed(byId('jobs', d.id)),
  unprint: async d => { const j = byId('jobs', d.id); await put('jobs', j.id, { ...j, printedAt: null, ist: null }); await del('expenses', 'strom-' + j.id); toast('Zurückgenommen. Strom und Filament sind wieder gutgeschrieben.'); },
  pay: async d => { const j = byId('jobs', d.id), i = activeInvoice(j.id); await put('jobs', j.id, { ...j, paidAt: today(), paidAmount: i ? i.total : j.calc.preis }); toast(`${eur(i ? i.total : j.calc.preis)} als Einnahme gebucht.`); if (!detail && $('dlg').open) openJob(j.id); },
  unpay: async d => { const j = byId('jobs', d.id); await put('jobs', j.id, { ...j, paidAt: null, paidAmount: null }); toast('Zahlung zurückgenommen.'); },
  offer: async d => { await put('jobs', d.id, { ...byId('jobs', d.id), status: d.s }); },
  getFile: async d => { const f = byId('files', d.id); toast('Datei wird geladen …'); await save(f.name, await loadFile(f)); },
  rmFile: async d => { const j = byId('jobs', d.j); if (!await ask('Datei aus diesem Auftrag löschen?', 'Löschen', true)) return; await put('jobs', j.id, { ...j, fileIds: j.fileIds.filter(i => i !== d.id) }); if (!D.jobs.some(o => o.id !== j.id && o.fileIds?.includes(d.id))) await dropFile(d.id); },
  rmJob: async d => { const j = byId('jobs', d.id); if (D.belege.some(b => b.jobId === j.id && b.type !== 'angebot')) throw fail(biz() ? 'Aufträge mit Rechnung bleiben erhalten.' : 'Zu diesem Auftrag gibt es im Gewerbemodus eine Rechnung. Er bleibt deshalb erhalten.');
    if (!await ask(`„${j.name}“ löschen?` + (j.printedAt ? ' Strom und Filament dieses Drucks werden wieder gutgeschrieben.' : '') + (j.paidAt ? ' Die Einnahme fällt weg.' : ''), 'Löschen', true)) return;
    close(); if (C.id === j.id) { C = fresh0(); keep(); fillCalc(); }
    const only = (j.fileIds || []).filter(i => !C.fileIds.includes(i) && !D.jobs.some(o => o.id !== j.id && o.fileIds?.includes(i)));
    await del('jobs', j.id); await dropPhoto(j.photo, j.id); await del('expenses', 'strom-' + j.id); for (const b of offersOf(j.id)) await del('belege', b.id); for (const i of only) await dropFile(i); toast('Gelöscht.'); },
  rmBeleg: async d => { const b = byId('belege', d.id); if (!await ask(`${d.id} löschen?`, 'Löschen', true)) return; close(); await del('belege', d.id); const j = byId('jobs', b.jobId); if (j?.status === 'angebot' && !offersOf(j.id).some(x => x.id !== d.id)) await put('jobs', j.id, { ...j, status: 'entwurf' }); },
  storno: async d => { const b = byId('belege', d.id), j = byId('jobs', b.jobId); if (!await ask(`${b.id} stornieren? Es entsteht eine Stornorechnung${j?.paidAt ? ' und die Einnahme wird zurückgenommen' : ''}.`, 'Stornieren', true)) return;
    const date = today(), nr = await nextNr('RE', date), { id, ...r } = b; await put('belege', nr, { ...r, type: 'storno', date, until: '', ref: b.id, total: -b.total, ust: -(b.ust || 0), note: '' }); await put('belege', b.id, { ...b, storno: nr }); if (j?.paidAt) await put('jobs', j.id, { ...j, paidAt: null, paidAmount: null }); openBeleg(nr, { ...r, id: nr, type: 'storno', date, ref: b.id, total: -b.total, ust: -(b.ust || 0), note: '' }); Store.sync(); },
  pdf: async d => { const b = byId('belege', d.id); await load('lib/jspdf.umd.min.js'); await saveExport(b.id + '.pdf', await pdfBlob(b)); },
  sharePdf: async d => { const b = byId('belege', d.id); await load('lib/jspdf.umd.min.js'); const f = new File([await pdfBlob(b)], b.id + '.pdf', { type: 'application/pdf' }); try { await navigator.share({ files: [f], text: waText(b) }); } catch (e) { if (e?.name !== 'AbortError') throw fail('Teilen hat nicht geklappt. Speichere das PDF und hänge es im Chat an.'); } },
  update: () => update(),
  gLink: async () => { const at = step; await Store.link(); await wait(50); toast('Mit Google Drive verbunden.'); if (at === 1 && $('dlg').open) { if (S.setup) close(); else setup(2); } },
  gSync: async () => { if (!Store.status().token) await Store.link(); else if (!await Store.sync()) throw fail(Store.status().problem || 'Der Abgleich hat nicht geklappt.'); toast('Abgeglichen.'); },
  gUnlink: async () => { if (!await ask('Verbindung zu Google Drive trennen? Deine Daten bleiben auf diesem Gerät und in Drive, werden aber nicht mehr abgeglichen.', 'Trennen', true)) return;
    const weg = await Store.absent(fileIds().keys()); let miss = 0; if (weg.length && !Store.status().token) await Store.link().catch(() => {}); // erst holen, was nur in Drive liegt
    for (const [i, id] of weg.entries()) { toast(`Datei ${i + 1} von ${weg.length} wird auf dieses Gerät geladen …`); try { await Store.blob(id); } catch { miss++; } }
    if (miss && !await ask(`${miss === 1 ? '1 Datei liegt' : miss + ' Dateien liegen'} nur in Google Drive und ließ${miss === 1 ? '' : 'en'} sich nicht laden. In der App fehl${miss === 1 ? 't sie' : 'en sie'}, bis du dich wieder verbindest. Trotzdem trennen?`, 'Trotzdem trennen', true)) return;
    await Store.unlink(); render(); },
  freeUp: async () => { if (!Store.status().token) await Store.link(); const r = await Store.free(); drawSafe(); toast(`${nf(r.size / 1e6, 1)} MB freigegeben.${r.kept ? ` ${r.kept === 1 ? '1 Datei bleibt' : r.kept + ' Dateien bleiben'} hier, bis sie sicher in Google Drive ${r.kept === 1 ? 'liegt' : 'liegen'}.` : ''}`); },
  setup: d => setup(+d.n), setupLater: () => { later = true; close(); if (!S.tour) tour(0); },
  look: async d => { if (trying) return; need(); const n = { ...S, look: d.l, theme: null }; await put('settings', 'main', n); S = n; paint(null); drawColors(); toast(`Design: ${LOOKS[d.l][0]}`); },
  mode: d => { S = { ...S, mode: d.m }; setup(biz() ? 3 : 4); }, setupSkip: () => { takeSeller(); setup(4); },
  factory: () => factory(), factoryGo: () => factoryGo(), factorySync: async () => { await A.gSync(); factory(); },
  toPriv: () => show('Zurück zu Privat', `<p>Du schreibst dann private Angebote ohne Firmendaten. Aufträge, Bestand und Preise bleiben. Rechnungen und gewerbliche Angebote werden ausgeblendet, nicht gelöscht. Sie sind wieder da, sobald du zu Gewerbe wechselst.</p><div class="modes"><button type="button" class="btn p" data-a="privKeep"><b>Firmendaten behalten</b><span>Sie sind wieder da, wenn du später zu Gewerbe wechselst.</span></button><button type="button" class="btn" data-a="firmDel"><b>Firmendaten zurücksetzen</b><span>Name, Anschrift, Steuerangaben, Bankverbindung und Logo werden gelöscht.</span></button></div>`),
  privKeep: async () => { close(); await saveSettings({ mode: 'privat' }, 'Du nutzt die App jetzt privat. Deine Firmendaten bleiben gespeichert.'); }, firmDel: () => resetFirm(),
  noLogo: () => setLogo(''), docDemo: () => demoBeleg(),
  tour: d => tour(+d.i), tourEnd: () => endTour(), setPin: () => setPin(), lockNow: () => Lock.lock(),
  lockOff: async () => { if (await ask('App-Sperre auf diesem Gerät ausschalten?', 'Ausschalten')) { Lock.off(); drawSafe(); } },
  bio: async () => { if (Lock.bio()) Lock.dropBio(); else try { await Lock.addBio(); toast('Fingerabdruck oder Gesicht ist eingerichtet. Die PIN gilt weiter.'); } catch { throw fail('Das hat auf diesem Gerät nicht geklappt. Die PIN gilt weiter.'); } drawSafe(); },
  checkShared: async () => { if (!Store.status().token) await Store.link(); const n = (await Store.checkShared()).length; toast(n ? 'Achtung: Es gibt freigegebene Dateien.' : 'Keine Datei der App ist freigegeben.'); },
  backupList: async () => { const L = await Store.backups(), s = Store.status(); show('Frühere Sicherung zurückholen', `<p>Die App geht auf den Stand dieses Tages zurück. Der heutige Stand wird vorher gesichert.${biz() ? ' Ausgestellte Rechnungen bleiben immer erhalten.' : ''}</p>${s.linked && !s.token ? '<p class="warn">Die Sicherungen in Google Drive siehst du erst nach dem Abgleichen.</p>' : ''}${L.length ? `<div class="list">${L.map(b => `<button class="it" data-a="rollback" data-id="${h(b.id)}" data-w="${b.where}" data-n="${h(b.name)}"><b>${h(de(b.name) + b.name.slice(10))}</b><span class="mut">${b.where === 'drive' ? 'Google Drive' : 'Dieses Gerät'}</span></button>`).join('')}</div>` : '<p>Noch keine Sicherung vorhanden.</p>'}`); },
  rollback: async d => { const j = await Store.readBackup({ where: d.w, id: d.id }), n = p => j.recs.filter(r => r.d && r.p.startsWith(p)).length; if (!await ask(`Stand vom ${de(d.n)}${d.n.slice(10)} zurückholen? Darin sind ${n('jobs/')} Aufträge, ${n('belege/')} Belege und ${n('expenses/')} Ausgaben. Neuere Änderungen werden ersetzt.`, 'Zurückholen')) return; const r = await Store.rollback(j); await wait(20); C = fresh0(); keep(); fillCalc(); close(); toast(`Stand zurückgeholt.${r.missing ? ` ${r.missing} Dateien waren nicht mehr vorhanden.` : ''}`); }, install: async () => { inst?.prompt(); inst = null; drawSync(); },
  rmExp: async d => { const e = byId('expenses', d.id); if (!await ask('Ausgabe löschen?' + (e.type === 'filament' ? ' Das Filament geht dann auch vom Bestand ab.' : ''), 'Löschen', true)) return; close(); await del('expenses', d.id); if (e.receipt) await assets?.delete(e.receipt).catch(() => {}); },
  receipt: async d => { const e = byId('expenses', d.id), b = await Store.blob(e.receipt); if (e.receiptType !== 'application/pdf') return show('Rechnung', `<img data-b="${h(e.receipt)}" alt="Rechnung vom ${de(e.date)}" style="width:100%">`); await save(`Rechnung ${e.date} ${e.text}.pdf`, b); },
  rmFil: async d => { const f = byId('filaments', d.id), inUse = D.jobs.some(j => j.fil.some(x => x.id === f.id)) || D.expenses.some(e => e.filId === f.id); if (!await ask(`${f.name} aus dem Bestand entfernen?` + (inUse ? ' Alte Aufträge und Einkäufe bleiben erhalten.' : ''), 'Entfernen', true)) return; close(); if (inUse) await put('filaments', f.id, { ...f, hidden: true }); else await del('filaments', f.id); },
  cust: d => { const c = byId('customers', d.id); show('Kunde', `${fld('k-name', 'Name', c.name, 'required maxlength="120"')}<label class="f">Anschrift<textarea id="k-addr" maxlength="400">${h(c.address)}</textarea></label>${fld('k-phone', 'WhatsApp-Nummer', c.phone, 'type="tel" maxlength="30"')}<div class="row"><button class="btn p">Speichern</button><button type="button" class="btn bad" data-a="rmCust" data-id="${h(c.id)}">Löschen</button></div>`, async () => { await put('customers', c.id, { name: $('k-name').value.trim(), address: $('k-addr').value.trim(), phone: $('k-phone').value.trim() }); close(); }); },
  rmCust: async d => { if (!await ask('Kunden löschen? Aufträge und Belege bleiben erhalten.', 'Löschen', true)) return; close(); await del('customers', d.id); },
  xlsx: async () => { need(); await load('lib/xlsx.full.min.js'); await saveExport(`3D-Druck ${today()}.xlsx`, workbook()); },
  backup: async () => {
    need(); const L = [['daten.json', JSON.stringify({ app: '3d-druck-preisrechner', v: Store.dataV, date: today(), settings: S, data: D }, null, 1)]], ids = fileIds(), miss = [], st = Store.status();
    if (st.linked && !st.token && (await Store.absent(ids.keys())).length) await Store.link(); // Dateien, die nur in Drive liegen, gehören mit hinein
    let i = 0; for (const [id, n] of ids) { if (++i % 5 === 1) toast(`Datei ${i} von ${ids.size} …`); try { L.push([`dateien/${id}/${n.replace(/[\\/]/g, '-')}`, await Store.blob(id, false)]); } catch { miss.push(n); } }
    if (miss.length && !await ask(`${miss.length === 1 ? '1 Datei ist' : miss.length + ' Dateien sind'} gerade nicht erreichbar und würde${miss.length === 1 ? '' : 'n'} in der Sicherung fehlen: ${miss.slice(0, 5).join(', ')}. Trotzdem speichern?`, 'Unvollständig speichern')) return;
    await saveExport(`3D-Druck Sicherung ${today()}.zip`, new Blob([await Model.zip(L)], { type: 'application/zip' }));
    if (miss.length) toast(`Sicherung gespeichert, aber ${miss.length} Dateien waren nicht erreichbar.`);
  },
  restore: () => $('r-file').click(),
};
const QUIET = new Set(['go', 'close', 'jobTab', 'jf', 'ef', 'group', 'plan', 'addFil', 'delFil', 'unpend', 'watch', 'toColors', 'preset', 'setup', 'setupLater', 'tour', 'setPin', 'lockNow']);
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; const f = A[b.dataset.a]; if (QUIET.has(b.dataset.a)) f(b.dataset); else busy(b, async () => f(b.dataset)); });
document.addEventListener('change', e => { if (e.target.dataset?.year != null) { year = +e.target.value; render(); } });

/* ---------- Seiten ---------- */
const NAV = [['calc', 'Rechner', 'M5 3h14v18H5zM8 7h8M8 12h1M12 12h0M16 12h0M8 16h1M12 16h0M16 16h0'], ['jobs', 'Aufträge', 'M6 3h9l4 4v14H6zM9 11h7M9 15h7'], ['exp', 'Ausgaben', 'M5 3v18l2.5-2 2.5 2 2-2 2 2 2.5-2 2.5 2V3zM9 8h6M9 12h6'], ['stock', 'Filament', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M21 12v9h-9'], ['stats', 'Übersicht', 'M4 21V11h4v10M10 21V4h4v17M16 21v-7h4v7M3 21h18'], ['more-view', 'Mehr', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4']];
$('nav').innerHTML = NAV.map(n => `<button data-a="go" data-v="${n[0]}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${n[2]}"/></svg>${n[1]}</button>`).join('');
let view = 'calc';
const HASH = { calc: 'rechner', jobs: 'auftraege', exp: 'ausgaben', stock: 'filament', stats: 'uebersicht', 'more-view': 'mehr' };
function go(v, set = true) { view = v; $('brand').hidden = v !== 'calc'; for (const [k] of NAV) $(k).hidden = k !== v; $('nav').querySelectorAll('button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); if (set) { try { history.replaceState(null, '', '#' + HASH[v]); } catch {} } scrollTo(0, 0); render(); }
const fromHash = () => go(Object.keys(HASH).find(k => '#' + HASH[k] === location.hash) || 'calc', false);
addEventListener('hashchange', fromHash);
function render() {
  if (view === 'calc') { tick(); drawRecent(); if (!$('fils').contains(document.activeElement)) drawFils(); drawPend(); drawCalc(); $('custs').innerHTML = D.customers.map(c => `<option value="${h(c.name)}">`).join(''); }
  if (view === 'jobs') drawJobs(); if (view === 'exp') drawExp(); if (view === 'stock') drawStock(); if (view === 'stats') drawStats(); if (view === 'more-view') drawMore();
  if (detail && $('dlg').open) openJob(detail);
}
fillCalc(); fromHash(); boot();
initSW();
if (window.__test) Object.assign(window.__test, { waNr, waText, costItems, hideUp, D, S: () => S });
}
