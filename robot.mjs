// La Montante – robot : va chercher les données de toutes les applis, choisit 1 ou 2 paliers par jour, note les résultats.
import fs from 'node:fs'; import vm from 'node:vm';
import { Foot, Hockey, Etalon, ajusteBasket, pronoBasket, gagne, libelle } from './modeles.mjs';

const GH = process.env.GH_BASE || 'https://raw.githubusercontent.com/tranainthomas25-spec/';
const ESPN = process.env.ESPN_BASE || 'https://site.api.espn.com/apis/site/v2/sports/';
const NOW = process.env.NOW ? Date.parse(process.env.NOW) : Date.now(), H = 3600e3, J = 24 * H;
const lire = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const ecrire = (f, o) => fs.writeFileSync(f, JSON.stringify(o));
const pause = ms => new Promise(r => setTimeout(r, ms));
async function getJ(u) {
  for (let i = 0; ; i++) {
    try { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(40000) }); if (r.ok) return await r.json(); throw new Error(r.status + ' ' + u); }
    catch (e) { if (i >= 2) throw e; await pause(1500 * (i + 1)); }
  }
}
async function pool(l, n, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < l.length) await f(l[i++]); })); }
const paris = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(t));
const heureP = t => +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(new Date(t));
const JOUR = paris(NOW - 6 * H);                       // la journée va de 6 h à 6 h (pour garder les matchs de la nuit)
const FIN = (() => { let t = Date.parse(JOUR + 'T06:00:00Z') + J - 2 * H; while (heureP(t) < 6) t += H; return t; })();
const enJeu = t => t > NOW + H && t < FIN;
const n1 = x => x.toFixed(1).replace('.', ',');

const MATCHS = {}, CAND = [], SRC = {};                // matchs (pour les résultats), paris possibles, état de chaque appli
const FIAB = new Etalon();

/* Lecture d'un calendrier ESPN */
const am = o => { const x = o && (o.close || o.open || o).odds, n = parseFloat(String(x ?? '').replace(/even/i, '100')); return n ? (n > 0 ? 100 / (n + 100) : -n / (-n + 100)) : null; };
function marche(o) {                                   // probabilités des bookmakers américains, marge retirée
  if (!o) return {}; const r = {}, m = o.moneyline || {}, h = am(m.home), a = am(m.away), n = am(m.draw), t = o.total || {};
  if (h && a) { const s = h + a + (n || 0); r['1'] = h / s; r['2'] = a / s; if (n) { r['1N'] = (h + n) / s; r['N2'] = (a + n) / s; r['12'] = (h + a) / s; } }
  const ov = am(t.over), un = am(t.under), l = parseFloat(String((t.over && (t.over.close || t.over.open) || {}).line || '').replace(/[a-z]/gi, ''));
  if (ov && un && l % 1 === 0.5) { r['O' + l] = ov / (ov + un); r['U' + l] = un / (ov + un); }
  return r;
}
function evs(j, src, slug) {
  return (j.events || []).map(e => {
    const c = (e.competitions || [])[0], D = c && c.competitors.find(x => x.homeAway === 'home'), E = c && c.competitors.find(x => x.homeAway === 'away');
    if (!D || !E || (e.season && e.season.type === 1 && src !== 'foot')) return null;
    const s = e.status.type, x = { id: `${src}:${slug}:${e.id}`, t: Date.parse(e.date), etat: s.completed ? 'post' : s.state === 'pre' ? 'pre' : s.state === 'in' ? 'in' : 'X', prol: /AET|PEN|EXTRA/i.test(s.name || ''),
      dom: String(D.team.id), ext: String(E.team.id), nD: D.team.shortDisplayName || D.team.displayName, nE: E.team.shortDisplayName || E.team.displayName,
      logoD: D.team.logo, logoE: E.team.logo, h: +D.score, a: +E.score, espn: { p: slug, id: e.id }, mk: s.state === 'pre' ? marche((c.odds || [])[0]) : {} };
    if (/POSTPONED|CANCEL|ABANDON|SUSPEND/i.test(s.name || '')) x.etat = 'X';
    return x;
  }).filter(Boolean);
}
const joues = l => l.filter(m => m.etat === 'post' && Number.isFinite(m.h) && Number.isFinite(m.a)).sort((x, y) => x.t - y.t);

function propose(m, src, app, sport, lig, code, brut, et, fam, pourquoi, dur) {
  const c = et.corrige(fam, brut), mk = m.mk && m.mk[code];
  const p = mk ? (c.p + mk) / 2 : c.p;
  CAND.push({ id: m.id, src, app, sport, lig, t: m.t, dom: m.nD, ext: m.nE, logoD: m.logoD, logoE: m.logoE, code, pari: libelle(code, m.nD, m.nE, sport), p: +p.toFixed(3), modele: +c.p.toFixed(3), marche: mk ? +mk.toFixed(3) : null,
    n: c.n, pourquoi, dur, espn: m.espn });
}

/* ---------- PronoStats (+ les championnats de PenaltyGames) ---------- */
const LIG = [['fra.1', 'Ligue 1'], ['fra.2', 'Ligue 2'], ['eng.1', 'Premier League'], ['eng.2', 'Championship'], ['esp.1', 'Liga'], ['esp.2', 'Liga 2'], ['ita.1', 'Serie A'], ['ita.2', 'Serie B'],
  ['ger.1', 'Bundesliga'], ['ger.2', '2. Bundesliga'], ['por.1', 'Liga Portugal'], ['ned.1', 'Eredivisie'], ['bel.1', 'Pro League'], ['sco.1', 'Premiership (Écosse)'], ['tur.1', 'Süper Lig'], ['gre.1', 'Super League (Grèce)'],
  ['aut.1', 'Bundesliga (Autriche)'], ['den.1', 'Superliga (Danemark)'], ['ksa.1', 'Saudi Pro League'], ['aus.1', 'A-League'], ['mex.1', 'Liga MX'], ['jpn.1', 'J1 League'], ['uefa.champions', 'Ligue des champions'], ['uefa.europa', 'Ligue Europa'], ['uefa.europa.conf', 'Conference League'],
  ['nor.1', 'Eliteserien', 1], ['swe.1', 'Allsvenskan', 1], ['usa.1', 'MLS', 1], ['bra.1', 'Brasileirão', 1], ['arg.1', 'Liga Argentine', 1], ['col.1', 'Primera A (Colombie)', 1], ['chi.1', 'Primera (Chili)', 1]];
const PARIS_FOOT = ['1', '2', '1N', 'N2', 'O1.5', 'U3.5', 'D0.5', 'E0.5'];
async function foot() {
  const E = new Etalon(); E.t = lire('data/foot-etalon.json', {}); let nb = 0, okL = 0;
  const y = new Date(NOW).getUTCFullYear(), mo = new Date(NOW).getUTCMonth(), t0a = Date.UTC(mo >= 6 ? y : y - 1, 6, 1), aVenir = [];
  await pool(LIG, 4, async ([code, nom, civil]) => {
    const t0 = civil ? Date.UTC(y, 0, 1) : t0a, ans = [...new Set([new Date(t0).getUTCFullYear(), y, new Date(NOW + 2 * J).getUTCFullYear()])], l = {};
    for (const a of ans) try { evs(await getJ(`${ESPN}soccer/${code}/scoreboard?dates=${a}&limit=1000`), 'foot', 'soccer/' + code).forEach(m => { if (m.t >= t0) l[m.id] = m; }); okL++; } catch (e) { console.log('foot', code, a, e.message); }
    const ms = Object.values(l), F = new Foot(); let att = [], cur = '';
    joues(ms).forEach(m => {                           // rejoue la saison pour mesurer la fiabilité
      const d = paris(m.t); if (d !== cur) { att.forEach(x => F.ajoute(x)); att = []; cur = d; }
      const r = !m.prol && F.prono(m.dom, m.ext); if (r) for (const c of PARIS_FOOT) E.note(c, r.p[c], gagne(c, m.h, m.a)); att.push(m);
    });
    att.forEach(x => F.ajoute(x));
    ms.forEach(m => { if (m.t > NOW - 4 * J) MATCHS[m.id] = m; });
    ms.filter(m => m.etat === 'pre' && enJeu(m.t)).forEach(m => { const r = F.prono(m.dom, m.ext); if (r) { nb++; aVenir.push([m, nom, r]); } });
  });
  aVenir.forEach(([m, nom, r]) => PARIS_FOOT.forEach(c => propose(m, 'foot', 'PronoStats', 'foot', nom, c, r.p[c], E, c,
    [`Buts attendus : ${n1(r.lD)} – ${n1(r.lE)}`, `Forme ${m.nD} : ${r.a.forme} · ${m.nE} : ${r.b.forme}`], 125)));
  if (!okL) throw new Error('ESPN foot injoignable');
  SRC.pronostats = { etat: 'ok', nb, txt: `${nb} matchs analysés aujourd'hui` };
}

/* ---------- HoopRadar : absents NBA et NHL ---------- */
let HR = null;
async function absents() {
  const mem = {}, w = {}; const ctx = vm.createContext({ window: w, localStorage: { getItem: k => mem[k] ?? null, setItem: (k, x) => { mem[k] = x; } }, fetch, console, setTimeout, Date, Math, JSON });
  vm.runInContext(fs.readFileSync('modules/absents.js', 'utf8'), ctx);
  const r = await Promise.allSettled([w.HR.load('nba'), w.HR.load('nhl')]); if (r.every(x => x.status === 'rejected')) throw r[0].reason;
  HR = w.HR; SRC.hoopradar = { etat: 'ok', txt: 'Absents NBA et NHL pris en compte' };
}
async function saison(slug, mois1) {                   // tous les matchs depuis le début de saison, mois par mois
  const d = new Date(NOW), l = {}, y = d.getUTCMonth() + 1 >= mois1 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, ms = [];
  for (let x = Date.UTC(y, mois1 - 1, 1); x <= NOW + 2 * J; x = Date.UTC(new Date(x).getUTCFullYear(), new Date(x).getUTCMonth() + 1, 1)) ms.push(new Date(x).toISOString().slice(0, 7).replace('-', ''));
  await pool(ms, 3, async mo => evs(await getJ(`${ESPN}${slug}/scoreboard?dates=${mo}&limit=1000`), slug.split('/')[1], slug).forEach(m => { l[m.id] = m; }));
  return Object.values(l);
}

/* ---------- PronoHockey ---------- */
async function hockey() {
  const E = new Etalon(); let nb = 0; const err = [];
  try {
    const ms = await saison('hockey/nhl', 10), M = new Hockey(); let att = [], cur = '';
    const aj = x => M.ajoute({ ...x, idD: x.dom, idE: x.ext }), fam = c => /^[12]$/.test(c) ? 'V' : c[0];
    joues(ms).forEach(m => { const d = paris(m.t - 12 * H); if (d !== cur) { att.forEach(aj); att = []; cur = d; }
      const r = M.prono(m.dom, m.ext); if (r) for (const c in r.p) E.note(fam(c), r.p[c], gagne(c, m.h, m.a)); att.push(m); });
    att.forEach(aj);
    ms.forEach(m => { if (m.t > NOW - 4 * J) MATCHS[m.id] = m; });
    ms.filter(m => m.etat === 'pre' && enJeu(m.t)).forEach(m => {
      const r = M.prono(m.dom, m.ext); if (!r) return; nb++;
      const w = HR && HR.nhl(m.dom, m.ext, r.lD, r.lE); if (w) { r.p['1'] = w.dom; r.p['2'] = w.ext; }
      for (const c in r.p) propose(m, 'hockey', 'PronoHockey', 'hockey', 'NHL', c, r.p[c], E, fam(c), [`Buts attendus : ${n1(r.lD)} – ${n1(r.lE)}`, 'Prolongation et tirs au but compris', ...(w ? ['Absents pris en compte (HoopRadar)'] : [])], 165);
    });
  } catch (e) { err.push('NHL'); console.log('nhl', e.message); }
  try {
    const j = await getJ(GH + 'pronohockey/main/data/liiga.json'), M = new Hockey(j.equipes);
    j.matchs.forEach(x => {
      const m = { id: 'liiga:' + x.id, t: Date.parse(x.date), etat: x.etat, dom: String(x.dom.id), ext: String(x.ext.id), nD: x.dom.nom, nE: x.ext.nom, logoD: x.dom.logo, logoE: x.ext.logo, h: +x.dom.score, a: +x.ext.score }; MATCHS[m.id] = m;
      if (m.etat !== 'pre' || !enJeu(m.t)) return; const r = M.prono(m.dom, m.ext); if (!r) return; nb++;
      for (const c in r.p) propose(m, 'hockey', 'PronoHockey', 'hockey', 'Liiga', c, r.p[c], E, /^[12]$/.test(c) ? 'V' : c[0], [`Buts attendus : ${n1(r.lD)} – ${n1(r.lE)}`, 'Prolongation et tirs au but compris'], 165);
    });
  } catch (e) { err.push('Liiga'); console.log('liiga', e.message); }
  if (err.length > 1) throw new Error('sources injoignables');
  SRC.pronohockey = { etat: err.length ? 'partiel' : 'ok', nb, txt: `${nb} matchs analysés aujourd'hui${err.length ? ' (' + err[0] + ' indisponible)' : ''}` };
}

/* ---------- PronoBasket ---------- */
const EU = { el: 'EuroLeague', ec: 'EuroCup', bcl: 'Ligue des champions FIBA', fec: 'FIBA Europe Cup', lnb: 'Betclic Élite', prob: 'Pro B', bbl: 'BBL (Allemagne)', acb: 'Liga ACB', lba: 'Lega Basket' };
async function basket() {
  const E = new Etalon(), aV = [], err = []; let nb = 0;
  const traite = (ms, lig, h0, nba) => {
    const f = joues(ms).filter(m => m.h + m.a > 40); let M = null, cur = '';
    f.forEach((m, i) => { const d = paris(m.t - 12 * H); if (d !== cur) { cur = d; M = ajusteBasket(f.slice(0, i), h0); } const r = pronoBasket(M, m.dom, m.ext); if (r) for (const c of '12') E.note('V', r.p[c], gagne(c, m.h, m.a)); });
    M = ajusteBasket(f, h0);
    ms.forEach(m => { if (m.t > NOW - 4 * J) MATCHS[m.id] = m; });
    ms.filter(m => m.etat === 'pre' && enJeu(m.t)).forEach(m => { const r = pronoBasket(M, m.dom, m.ext); if (!r) return; nb++;
      const w = nba && HR && HR.nba(m.dom, m.ext, r.mm, M.sig); if (w) { r.p['1'] = w.dom; r.p['2'] = w.ext; } aV.push([m, lig, r, w]); });
  };
  try { traite(await saison('basketball/nba', 10), 'NBA', 2.5, true); } catch (e) { err.push('NBA'); console.log('nba', e.message); }
  try {
    const j = await getJ(GH + 'pronobasket/main/data/europe.json');
    for (const [k, nom] of Object.entries(EU)) traite(Object.entries((j.l[k] || { e: {} }).e).map(([id, x]) => ({ id: `eu:${k}:${id}`, t: Date.parse(x[0]), etat: x[1], dom: x[2], ext: x[3], nD: x[2], nE: x[3], h: x[4] ?? NaN, a: x[5] ?? NaN })), nom, 3);
  } catch (e) { err.push('Europe'); console.log('basket europe', e.message); }
  aV.forEach(([m, lig, r, w]) => { for (const c of '12') propose(m, 'basket', 'PronoBasket', 'basket', lig, c, r.p[c], E, 'V',
    [`Écart attendu : ${Math.abs(r.mm).toFixed(0)} points pour ${r.mm > 0 ? m.nD : m.nE}`, 'Prolongation comprise', ...(w ? ['Absents pris en compte (HoopRadar)'] : [])], 140); });
  if (err.length > 1) throw new Error('sources injoignables');
  SRC.pronobasket = { etat: err.length ? 'partiel' : 'ok', nb, txt: `${nb} matchs analysés aujourd'hui${err.length ? ' (' + err[0] + ' indisponible)' : ''}` };
}

/* ---------- PenaltyGames : lu, mais trop incertain pour une montante ---------- */
async function penalty() {
  const d = await getJ(GH + 'penaltygames/main/data/data.json'), b = d.bilan.buckets.concat(d.test.buckets).filter(x => x.a >= 0.4 && x.n), n = b.reduce((s, x) => s + x.n, 0), y = b.reduce((s, x) => s + x.n * x.reel, 0);
  SRC.penaltygames = { etat: 'ecarte', nb: d.fixtures.length, txt: `${d.fixtures.length} matchs lus, mais trop risqué pour un palier : même les meilleurs (40 % et +) n'ont un péno que ${Math.round(100 * y / n)} % du temps` };
}

/* ---------- VeryBadTour ---------- */
async function badminton() {
  const mem = {}, w = {}, ctx = vm.createContext({ window: w, localStorage: { getItem: k => mem[k] ?? null, setItem: (k, x) => { mem[k] = x; } }, fetch, console, setTimeout, Date, Math, JSON, encodeURIComponent, URLSearchParams });
  vm.runInContext(fs.readFileSync('modules/badminton.js', 'utf8'), ctx);
  const r = await w.VBT_AUTO.load({}); if (r.error) throw new Error(r.error);
  const encours = r.ev.start - J <= NOW && NOW <= r.ev.end; let nb = 0;
  const F = p => 800 * Math.log10(Math.max(1000, +p > 0 ? +p : 25000)), fo = f => { let s = 0, t = 0; (f || []).forEach((x, i) => { const q = [1, .85, .7, .55, .4][i]; s += (x === 'V' ? 1 : -1) * q; t += q; }); return t ? 55 * s / t * Math.min(1, t / 2.5) : 0; };
  r.matches.forEach(m => {
    const id = `bad:${r.ev.page}:${m.disc}:${m.round}:${m.A}`; MATCHS[id] = { id, etat: m.done ? 'post' : 'pre', h: m.win === 'A' ? 1 : 0, a: m.win === 'B' ? 1 : 0 };
    if (m.done || !encours) return; nb++;
    const d = F(m.ptsA) - F(m.ptsB) + (m.home === 'A' ? 40 : m.home === 'B' ? -40 : 0) + (m.fatA || 0) - (m.fatB || 0) + fo(m.formA) - fo(m.formB), p = 0.5 + (1 / (1 + 10 ** (-d / 400)) - 0.5) * r.coef * 0.85, A = p >= 0.5;
    CAND.push({ id, src: 'badminton', app: 'VeryBadTour', sport: 'badminton', lig: `${r.ev.name} · ${m.round}`, t: null, dom: m.A, ext: m.B, code: A ? '1' : '2', pari: `Victoire ${A ? m.A : m.B}`, p: +Math.max(p, 1 - p).toFixed(3), modele: +Math.max(p, 1 - p).toFixed(3), marche: null, n: 0, dur: 70, pourquoi: ['Points au classement mondial, forme et fatigue', "Horaire à vérifier sur l'appli de paris"] });
  });
  SRC.verybadtour = { etat: 'ok', nb, txt: encours ? `${r.ev.name} : ${nb} matchs à venir` : `Pas de tournoi en ce moment (prochain : ${r.ev.name})` };
}

/* ---------- Choix des paliers ---------- */
const EXCLUS = ['League One'];                         // championnats absents de Betclic
const CIBLE = 0.68, MIN = 0.62, MAX = 0.76;            // cote attendue autour de 1,40 – 1,50
export function choisir(cand, avec) {                  // avec : palier déjà fixé, à compléter
  const note = c => { let s = -Math.abs(c.p - CIBLE); if (c.marche) s += 0.04; if (c.n < 300) s -= 0.03; if (c.lig === 'Liiga') s -= 0.03;   // confirmé par le marché = mieux ; peu d'historique = moins bien
    const h = heureP(c.t); if (h >= 23 || h < 6) s -= 0.06; return s; };
  const ok = cand.filter(c => c.t && c.p >= MIN && c.p <= MAX && (!c.marche || Math.abs(c.marche - c.modele) <= 0.12) && c.n >= 30).map(c => ({ c, s: note(c) })).sort((x, y) => y.s - x.s).slice(0, 80);
  if (avec) { const x = ok.find(({ c }) => c.id !== avec.id && (avec.t + (avec.dur + 10) * 60e3 <= c.t || c.t + (c.dur + 10) * 60e3 <= avec.t)); return x ? [x.c] : []; }
  if (!ok.length) return [];
  let best = null;                                     // le 2e palier ne commence qu'une fois le 1er fini
  for (const A of ok) for (const B of ok) if (A.c.t + (A.c.dur + 10) * 60e3 <= B.c.t && (!best || A.s + B.s > best.s)) best = { s: A.s + B.s, l: [A.c, B.c] };
  return best ? best.l : [ok[0].c];
}
const cotes = c => ({ ...c, juste: +(1 / c.p).toFixed(2), attendue: +(0.94 / c.p).toFixed(2), mini: +Math.max(1.1, 0.9 / c.p).toFixed(2) });
function resultat(x) {
  const m = MATCHS[x.id]; if (!m || x.res) return;
  if (m.etat === 'X') { x.res = 'annule'; return; }
  if (m.etat === 'post') { x.score = x.src === 'badminton' ? '' : `${m.h} - ${m.a}`; x.res = m.prol && x.src === 'foot' ? 'verifier' : gagne(x.code, m.h, m.a) ? 'gagne' : 'perdu'; }
}

async function main() {
  fs.mkdirSync('data', { recursive: true });
  const NOMS = { pronostats: foot, hoopradar: absents, pronohockey: hockey, pronobasket: basket, penaltygames: penalty, verybadtour: badminton };
  for (const [k, f] of Object.entries(NOMS)) try { await f(); } catch (e) { SRC[k] = { etat: 'erreur', nb: 0, txt: k === 'verybadtour' && /403/.test(e.message) ? 'Le site officiel du badminton refuse le robot : pas de paris badminton ici' : 'Données injoignables pour le moment, nouvel essai dans une heure' }; console.log('échec', k, e.message); }
  const anc = lire('data/jour.json', {}); let histo = lire('data/histo.json', []);
  let paliers = anc.jour === JOUR ? anc.paliers : [];
  // le matin, si une grosse source est en panne, on attend le passage suivant avant de choisir
  const attendre = heureP(NOW) >= 6 && heureP(NOW) < 10 && ['pronostats', 'pronohockey', 'pronobasket'].some(k => SRC[k].etat === 'erreur');
  if (!paliers.length && !attendre) { paliers = choisir(CAND).map(cotes); paliers.forEach((p, i) => { p.uid = `${JOUR}-${i + 1}`; histo.push({ uid: p.uid, jour: JOUR, id: p.id, src: p.src, sport: p.sport, lig: p.lig, t: p.t, dom: p.dom, ext: p.ext, code: p.code, pari: p.pari, p: p.p, attendue: p.attendue }); }); }
  // un palier pas encore commencé dans un championnat exclu est remplacé
  const mauvais = paliers.filter(p => EXCLUS.includes(p.lig) && p.t > NOW);
  if (mauvais.length) {
    paliers = paliers.filter(p => !mauvais.includes(p)); histo = histo.filter(h => !mauvais.some(p => p.uid === h.uid));
    const neufs = (paliers.length ? choisir(CAND, paliers[0]) : choisir(CAND)).map(cotes);
    neufs.forEach((p, i) => { p.uid = `${JOUR}-r${i + 1}`; histo.push({ uid: p.uid, jour: JOUR, id: p.id, src: p.src, sport: p.sport, lig: p.lig, t: p.t, dom: p.dom, ext: p.ext, code: p.code, pari: p.pari, p: p.p, attendue: p.attendue }); });
    paliers = paliers.concat(neufs).sort((a, b) => a.t - b.t);
  }
  histo.forEach(resultat);
  paliers.forEach(p => { const h = histo.find(x => x.uid === p.uid) || {}; if (h.res) { p.res = h.res; p.score = h.score; } const m = MATCHS[p.id]; if (m) p.etat = m.etat; });
  // autres choix possibles : le meilleur pari de chaque match, les plus solides d'abord, sports mélangés
  const pris = new Set(paliers.map(p => p.id)), par = {};
  CAND.filter(c => !pris.has(c.id) && c.p >= 0.58 && c.p <= 0.8 && (!c.marche || Math.abs(c.marche - c.modele) <= 0.15)).sort((a, b) => Math.abs(a.p - CIBLE) - Math.abs(b.p - CIBLE)).forEach(c => { par[c.id] ||= c; });
  const nbS = {}, autres = Object.values(par).filter(c => (nbS[c.sport] = (nbS[c.sport] || 0) + 1) <= 6).slice(0, 18).sort((a, b) => (a.t || 9e15) - (b.t || 9e15)).map(cotes);
  // matchs très probables, à assembler par deux dans l'appli (combiné de 2 maximum) : un pari par match
  const ps = {}; CAND.filter(c => c.t && c.p >= 0.74 && c.p <= 0.88 && c.n >= 100 && !EXCLUS.includes(c.lig) && (!c.marche || Math.abs(c.marche - c.modele) <= 0.12))
    .sort((a, b) => Math.abs(a.p - 0.79) - (a.marche ? 0.03 : 0) - Math.abs(b.p - 0.79) + (b.marche ? 0.03 : 0)).forEach(c => { ps[c.id] ||= c; });
  const nbC = {}, surs = Object.values(ps).filter(c => (nbC[c.sport] = (nbC[c.sport] || 0) + 1) <= 12).map(cotes);
  ecrire('data/jour.json', { maj: NOW, jour: JOUR, paliers, autres, surs, sources: SRC }); ecrire('data/histo.json', histo.slice(-400));
  // résultats de tous les paris proposés (pour que l'appli règle aussi les « autres choix »)
  const suivi = lire('data/suivi.json', []).filter(x => x.v > NOW - 6 * J); paliers.concat(autres, surs).forEach(p => { if (!suivi.some(x => x.id === p.id && x.code === p.code)) suivi.push({ id: p.id, code: p.code, src: p.src, v: NOW }); });
  suivi.forEach(resultat); ecrire('data/suivi.json', suivi);
  console.log(JOUR, 'candidats', CAND.length, '| paliers', paliers.map(p => `${p.pari} ${p.dom}-${p.ext} ${p.p} ${p.res || p.etat || ''}`), '| autres', autres.length); console.log(SRC);
}
if (process.argv[1] && process.argv[1].endsWith('robot.mjs')) await main();
