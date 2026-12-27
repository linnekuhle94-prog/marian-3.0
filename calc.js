// Reine Rechenlogik, ohne Seite und ohne Datenbank.
const DEFAULTS = {
  priceKg: 22, watt: 150, ct: 35, planH: 20,
  wear: 0.38, failPct: 0, minPrice: 0,
  start: 1, change: 0.6, lossIn: true, // g je Druckstart und Farbwechsel; lossIn: kostet auch Geld
  bounds: [20, 50, 100],
  pctBek: [12.5, 10, 7.5, 5],
  pctVk: [25, 20, 15, 10],
  payDays: 14, validDays: 14, look: 'dark', theme: null, printer: '', mode: '', taxMode: '', vat: 19, // mode: 'privat' oder 'gewerbe', taxMode: 'klein' oder 'regel'
  seller: { name: '', owner: '', address: '', tax: '', contact: '', mail: '', bank: '' }, logo: '', doc: { acc: '#0b4f57', head: '#e8edf0' }, // doc: Farben auf Angebot und Rechnung
};
const GROUPS = { ff: 'Freunde & Familie', bek: 'Bekannte', vk: 'Verkauf' };
const planMinutes = j => j.planMin ?? (j.plan || 0) * 30;
const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

// Jeder Prozentsatz gilt nur für den Teil des Betrags, der in seiner Stufe liegt.
function markup(cost, bounds, pcts) {
  let sum = 0, from = 0;
  for (let i = 0; i < pcts.length; i++) {
    const to = i < bounds.length ? bounds[i] : Infinity;
    if (cost > from) sum += (Math.min(cost, to) - from) * pcts[i] / 100;
    from = to;
  }
  return sum;
}

/* j: {group, fil:[{id,g}], h, m, planMin (alte Aufträge: plan in halben Stunden), incl (Gramm enthält Farbwechsel schon), src.g 'file' (Gramm aus geslicter Datei, enthält das Spülen vor dem Start schon), qty, changes, nach, zub, versand, own}
   Gramm, Druckzeit und Farbwechsel gelten je Stück, die Planung einmal für den Auftrag. */
function calcJob(j, S, priceOf) {
  const qty = Math.max(1, Math.round(j.qty || 1));
  const model = j.fil.reduce((a, f) => a + (f.g || 0), 0);
  const loss1 = model > 0 ? (j.src?.g === 'file' ? 0 : S.start * (j.plates?.sel.length || 1)) + (j.incl ? 0 : S.change * (j.changes || 0)) : 0;
  const use = {};
  let material = 0, verlust = 0;
  for (const f of j.fil) {
    if (!f.g) continue;
    const loss = loss1 * f.g / model;
    use[f.id || ''] = (use[f.id || ''] || 0) + (f.g + loss) * qty;
    material += f.g * qty * priceOf(f.id) / 1000; if (S.lossIn) verlust += loss * qty * priceOf(f.id) / 1000;
  }
  const hours = ((j.h || 0) + (j.m || 0) / 60) * qty;
  const kwh = hours * S.watt / 1000;
  const strom = kwh * S.ct / 100;
  const wear = hours * S.wear;
  const fail = (material + verlust + strom + wear) * S.failPct / 100;
  const planung = j.group === 'ff' ? 0 : planMinutes(j) / 60 * S.planH;
  const extra = wear + fail + (j.nach || 0) + (j.zub || 0);
  const cost = material + verlust + strom + planung + extra;
  let auf = j.group === 'ff' ? 0 : markup(cost, S.bounds, j.group === 'bek' ? S.pctBek : S.pctVk);
  if (j.group !== 'ff' && cost > 0 && cost + auf < S.minPrice) auf = S.minPrice - cost;
  const versand = j.versand || 0;
  const vat = S.taxMode === 'regel' && S.mode !== 'privat' ? S.vat / 100 : 0, own = j.own != null && j.own !== ''; // eigener Preis gilt inklusive Umsatzsteuer
  let net = round2(cost + auf + versand), preis = round2(net * (1 + vat));
  if (own) { preis = round2(j.own); net = round2(preis / (1 + vat)); auf = net - cost - versand; }
  const ust = round2(preis - net);
  return { grams: model * qty, loss: loss1 * qty, use, hours, kwh, material, verlust, strom, planung, extra, wear, cost, auf, versand, ust, preis, own };
}
if (typeof module !== 'undefined') module.exports = { DEFAULTS, GROUPS, planMinutes, round2, markup, calcJob };
