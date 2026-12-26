// La Montante – les calculs repris des applis (PronoStats, PronoHockey, PronoBasket)
export const poi = (k, l) => { let v = Math.exp(-l); for (let i = 1; i <= k; i++) v *= l / i; return v; };
const cdf = (k, l) => { let s = 0; for (let i = 0; i <= k; i++) s += poi(i, l); return s; };
const over = (l, k) => 1 - cdf(k, l);
export function phi(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
  const q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - q : q; }

/* Un pari est-il gagné ? (même règle dans l'appli) */
export function gagne(c, h, a) {
  const t = h + a, n = +c.slice(1);
  switch (c) { case '1': return h > a; case '2': return a > h; case '1N': return h >= a; case 'N2': return a >= h; case '12': return h !== a;
    case 'BO': return h > 0 && a > 0; case 'BN': return !(h > 0 && a > 0); }
  if (c[0] === 'O') return t > n; if (c[0] === 'U') return t < n; if (c[0] === 'D') return h > n; if (c[0] === 'E') return a > n;
  return null;
}
const v = n => String(n).replace('.', ',');
export function libelle(c, dom, ext, sport) {
  const but = sport === 'basket' ? 'points' : 'buts';
  return { '1': `Victoire ${dom}`, '2': `Victoire ${ext}`, '1N': `${dom} ou match nul`, 'N2': `${ext} ou match nul`, '12': 'Pas de match nul',
    BO: 'Les deux équipes marquent', BN: 'Les deux équipes ne marquent pas toutes les deux' }[c]
    || (c[0] === 'O' ? `Plus de ${v(c.slice(1))} ${c === 'O1.5' ? 'but' : but}` : c[0] === 'U' ? `Moins de ${v(c.slice(1))} ${but}`
      : `${c[0] === 'D' ? dom : ext} marque ${c.slice(1) === '0.5' ? 'au moins 1 but' : 'au moins 2 buts'}`);
}

/* ---------- Foot : modèle de PronoStats ---------- */
// DOM : avantage du terrain, absent de PronoStats. PRIOR : prudence quand une équipe a peu joué. (réglés sur 13 000 matchs réels)
export const P = { AL: 0.30, K: 0.6, PRIOR: 10, BETA: 0.10, REF: 0.45, DOM: 1.12 };
export class Foot {
  constructor() { this.eq = {}; this.b = 0; this.n = 0; }
  ajoute(m) {
    (this.eq[m.dom] ||= []).push([m.h, m.a]); (this.eq[m.ext] ||= []).push([m.a, m.h]); this.b += m.h + m.a; this.n++;
  }
  profil(e) {
    const l = this.eq[e]; if (!l) return null;
    const s = (r, i) => r.reduce((t, x) => t + x[i], 0), d = l.slice(-5);
    return { n: l.length, gf: s(l, 0) / l.length, ga: s(l, 1) / l.length, f5: s(d, 0) / d.length, a5: s(d, 1) / d.length,
      pts: d.length < 5 ? null : d.reduce((t, x) => t + (x[0] > x[1] ? 3 : x[0] === x[1] ? 1 : 0), 0) / 15,
      forme: d.map(x => x[0] > x[1] ? 'V' : x[0] === x[1] ? 'N' : 'D').join('') };
  }
  prono(dom, ext, min = 6) {
    const a = this.profil(dom), b = this.profil(ext); if (!a || !b || a.n < min || b.n < min || this.n < 20) return null;
    const L = this.b / (2 * this.n);
    const li = (p, s, r) => { const al = Math.min(P.AL, P.K * 5 / p.n); return (p.n * ((1 - al) * p[s] + al * p[r]) + P.PRIOR * L) / (p.n + P.PRIOR); };
    const f = p => p.pts == null ? 1 : 1 + P.BETA * (p.pts - P.REF), bo = x => Math.max(0.2, Math.min(4.5, x));
    const lD = bo(P.DOM * li(a, 'gf', 'f5') * li(b, 'ga', 'a5') / L * f(a) * (2 - f(b)));
    const lE = bo(1 / P.DOM * li(b, 'gf', 'f5') * li(a, 'ga', 'a5') / L * f(b) * (2 - f(a)));
    let p1 = 0, pN = 0, p2 = 0;
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) { const p = poi(i, lD) * poi(j, lE); if (i > j) p1 += p; else if (i < j) p2 += p; else pN += p; }
    const G = lD + lE, bt = over(lD, 0) * over(lE, 0);
    return { a, b, lD, lE, p: { '1': p1, '2': p2, '1N': p1 + pN, 'N2': p2 + pN, '12': p1 + p2, 'O1.5': over(G, 1), 'O2.5': over(G, 2), 'U2.5': cdf(2, G), 'U3.5': cdf(3, G),
      BO: bt, BN: 1 - bt, 'D0.5': over(lD, 0), 'E0.5': over(lE, 0), 'D1.5': over(lD, 1), 'E1.5': over(lE, 1) } };
  }
}

/* ---------- Hockey : modèle de PronoHockey ---------- */
export class Hockey {
  constructor(tot) { this.eq = {}; this.b = 0; this.n = 0; if (tot) for (const [k, e] of Object.entries(tot)) { this.eq[k] = { mj: e.mj, bp: e.bp, bc: e.bc }; this.b += e.bp; this.n += e.mj; } }
  ajoute(m) { const A = this.eq[m.idD] ||= { mj: 0, bp: 0, bc: 0 }, B = this.eq[m.idE] ||= { mj: 0, bp: 0, bc: 0 };
    A.mj++; B.mj++; A.bp += m.h; A.bc += m.a; B.bp += m.a; B.bc += m.h; this.b += m.h + m.a; this.n += 2; }
  prono(d, e) {
    const A = this.eq[d], B = this.eq[e]; if (!A || !B || A.mj < 6 || B.mj < 6) return null;
    const G = this.b / this.n, f = (x, k) => 1 + x.mj / (x.mj + 10) * (x[k] / x.mj / G - 1);
    const lD = Math.max(1.2, G * f(A, 'bp') * f(B, 'bc') * 1.04), lE = Math.max(1.2, G * f(B, 'bp') * f(A, 'bc') / 1.04);
    let p1 = 0, pN = 0; const T = {};
    for (let i = 0; i <= 13; i++) for (let j = 0; j <= 13; j++) { const p = poi(i, lD) * poi(j, lE); if (i > j) p1 += p; else if (i === j) pN += p; const t = i + j + (i === j ? 1 : 0); T[t] = (T[t] || 0) + p; }
    const v1 = p1 + pN * lD / (lD + lE), o = l => Object.entries(T).reduce((s, [t, p]) => s + (+t > l ? p : 0), 0), p = { '1': v1, '2': 1 - v1 };
    for (const l of [4.5, 5.5, 6.5, 7.5]) { p['O' + l] = o(l); p['U' + l] = 1 - p['O' + l]; }
    return { lD, lE, p };
  }
}

/* ---------- Basket : modèle de PronoBasket ---------- */
export function ajusteBasket(fin, h0 = 3) {
  const eq = {}, E = n => eq[n] ||= { off: 0, def: 0, n: 0 }; let tot = 0;
  fin.forEach(x => { tot += x.h + x.a; E(x.dom).n++; E(x.ext).n++; });
  const n = fin.length; if (n < 20) return null;
  const Lm = tot / (2 * n), H = (fin.reduce((s, x) => s + x.h - x.a, 0) + h0 * 30) / (n + 30);
  for (let it = 0; it < 12; it++) {
    const so = {}, sd = {}, ad = (o, k, y) => { o[k] = (o[k] || 0) + y; };
    fin.forEach(x => { const d = eq[x.dom], e = eq[x.ext];
      ad(so, x.dom, x.h - (Lm + e.def + H / 2)); ad(sd, x.dom, x.a - (Lm + e.off - H / 2)); ad(so, x.ext, x.a - (Lm + d.def - H / 2)); ad(sd, x.ext, x.h - (Lm + d.off + H / 2)); });
    for (const k in eq) { eq[k].off = (so[k] || 0) / (eq[k].n + 3); eq[k].def = (sd[k] || 0) / (eq[k].n + 3); }
  }
  let sm = 0; fin.forEach(x => { const d = eq[x.dom], e = eq[x.ext]; sm += (x.h - x.a - (d.off + e.def + H - e.off - d.def)) ** 2; });
  return { eq, H, sig: Math.max(n >= 25 ? Math.sqrt(sm / n) * 1.15 : 0.11 * Lm, 0.1 * Lm) };
}
export function pronoBasket(M, dom, ext) {
  const d = M && M.eq[dom], e = M && M.eq[ext]; if (!d || !e || d.n < 5 || e.n < 5) return null;
  const mm = d.off + e.def + M.H - e.off - d.def, p = phi(mm / M.sig);
  return { mm, p: { '1': p, '2': 1 - p } };
}

/* ---------- Étalonnage : ce que le pourcentage annoncé donne vraiment ----------
   Chaque match déjà joué est rejoué avec ce qu'on savait avant ; on compare l'annoncé au réel, tranche par tranche. */
export class Etalon {
  constructor() { this.t = {}; }
  note(fam, p, ok) { if (p < 0.4) return; const b = this.t[fam] ||= {}, k = Math.min(18, Math.floor(p * 20)), o = b[k] ||= { n: 0, ok: 0, s: 0 }; o.n++; o.ok += ok ? 1 : 0; o.s += p; }
  corrige(fam, p) {            // moyenne avec les tranches voisines, puis prudence si peu de matchs
    const b = this.t[fam] || {}, k = Math.min(18, Math.floor(p * 20)); let n = 0, ok = 0, s = 0;
    for (const [d, w] of [[-1, .5], [0, 1], [1, .5]]) { const o = b[k + d]; if (o) { n += w * o.n; ok += w * o.ok; s += w * o.s; } }
    const ec = n ? (ok - s) / (n + 40) : 0, q = Math.max(0.03, Math.min(0.97, p + ec));
    return { p: n < 30 ? 0.5 + (q - 0.5) * 0.85 : q, n: Math.round(n), reel: n ? ok / n : null };
  }
}
