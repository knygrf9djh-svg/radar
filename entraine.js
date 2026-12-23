// Entraînement des 500 salariés : rejoue seconde par seconde les prix depuis le dernier passage
const fs = require("fs");
const API = "https://data-api.binance.vision/api/v3/";
const json = async u => { const r = await fetch(API + u); if (!r.ok) throw new Error("Binance " + r.status); return r.json(); };
const hasard = (a, b) => a + Math.random() * (b - a);
const creer = (i, m) => ({ i, st: m ? m.st : i % 8, seuil: (m ? m.seuil : hasard(.0008, .006)) * hasard(.85, 1.15), obj: (m ? m.obj : hasard(.004, .025)) * hasard(.85, 1.15), stop: (m ? m.stop : hasard(.003, .015)) * hasard(.85, 1.15), max: (m ? m.max : hasard(12e4, 18e5)) * hasard(.85, 1.15), n: 0, ok: 0, t: 0, pos: null });
const note = b => { if (b.n < 10) return -1; if (!b.ex) { if (b.t <= 0) return -1; b.ex = { n: b.n, t: b.t }; } const n = b.n - b.ex.n; if (n < 10) return -1; const m = (b.t - b.ex.t) / n; return m > 0 ? m : -1; };

(async () => {
  const e = fs.existsSync("employes.json") ? JSON.parse(fs.readFileSync("employes.json"))
    : { bots: Array.from({ length: 500 }, (_, i) => creer(i)), vires: 0, maj: Date.now() - 600000 };
  const bots = e.bots;
  // Second cerveau : au-dessus des managers, il peut refuser un achat du PDG et baisser les mises
  const c = e.cerveau = e.cerveau || { mode: "normal", equipes: [], bloquees: {}, refus: 0, ordres: [] };
  const ordre = (t, txt) => { c.ordres.unshift({ t, txt }); c.ordres.length = Math.min(c.ordres.length, 30); };
  const autorise = (st, sym, T) => {
    const ok = !(c.bloquees[sym] > T) && c.equipes[st]?.avis !== "suspendue";
    if (!ok) c.refus++;
    return ok;
  };
  const d = e.demo = e.demo || { solde: 1000, depot: 1000, ref: 1000, pos: {}, journal: [], stats: {}, frais: 0, pilote: true };
  // Tout est automatique : mode micro et PDG activés
  if (!e.auto) { e.auto = true; d.micro = true; d.pilote = true; }
  const REG = e.reg = e.reg || { mise: 10, part: 40, perte: 20, off: [], effectif: 500 };
  const pauses = e.pauses = e.pauses || {};
  let elite = new Set(e.elite || []), achats = 0, ventes = 0, taux = 1;
  const cours = {};
  const valeur = s => d.pos[s].qte * (cours[s] || d.pos[s].qte && d.pos[s].mise / d.pos[s].qte) / (cours[s] ? taux : 1) * (cours[s] ? .999 : 1);
  const engage = () => Object.values(d.pos).reduce((t, a) => t + a.mise, 0);
  const fonds = () => Object.keys(d.pos).reduce((t, s) => t + valeur(s), d.solde);
  const fin = Math.floor(Date.now() / 1000) * 1000 - 1000;
  // Stage accéléré, une seule fois : les salariés révisent les 3 dernières heures (le PDG n'achète pas sur le passé)
  const avant = e.maj, stage = !e.stage;
  if (stage) { e.stage = true; for (const b of bots) b.pos = null; }
  const debut = Math.floor((stage ? fin - 10800000 : Math.max(e.maj, fin - 10800000)) / 1000) * 1000; // au plus 1 h de rattrapage
  const marche = await json("ticker/24hr");
  const eur = marche.find(t => t.symbol === "EURUSDT");
  if (!eur) throw new Error("Taux euro introuvable");
  taux = +eur.lastPrice;
  const top = marche
    .filter(t => t.symbol.endsWith("USDT") && +t.count > 0 && !/^(USDC|U|FDUSD|TUSD|USD1|EUR)USDT$/.test(t.symbol))
    .sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 150);
  const ouverts = new Set([...Object.keys(d.pos), ...bots.filter(b => b.pos).map(b => b.pos.s)]);
  const liste = [...top, ...marche.filter(t => ouverts.has(t.symbol) && !top.includes(t))];
  const dansTop = new Set(top.map(t => t.symbol));
  REG.mise = d.miseChoisie || 2;
  if (process.env.NTFY_TOPIC) {
    try {
      const r = await fetch("https://ntfy.sh/" + process.env.NTFY_TOPIC.trim().slice(0, 57) + "-ordres/json?poll=1&since=12h");
      for (const ligne of (await r.text()).split("\n").filter(Boolean)) {
        const m = JSON.parse(ligne);
        if (m.event !== "message" || (e.lus || []).includes(m.id)) continue;
        e.lus = [...(e.lus || []), m.id].slice(-200);
        const [quoi, val] = m.message.split(":");
        const t = marche.find(x => x.symbol === val), maintenant = m.time ? m.time * 1000 : Date.now();
        // Prix au moment exact du clic sur le site
        const prixClic = async sym => { try { const k = await json(`klines?symbol=${sym}&interval=1s&startTime=${maintenant}&limit=1`); return +k[0][4]; } catch (x) { return +marche.find(y => y.symbol === sym).lastPrice; } };
        const vendre = async sym => {
          const a = d.pos[sym], x = marche.find(y => y.symbol === sym);
          if (!a || !x) return;
          const recu = a.qte * await prixClic(sym) / taux * .999, gain = recu - a.mise;
          d.solde += recu; d.frais += a.mise * .002; delete d.pos[sym];
          d.journal.unshift({ c: a.c, t: maintenant, h: new Date().toLocaleString("fr", { timeZone: "Europe/Paris" }), s: sym, recu, gain });
        };
        let fait = true;
        if (quoi === "stop") d.pilote = false;
        else if (quoi === "start") d.pilote = true;
        else if (quoi === "tout") { for (const sym of Object.keys(d.pos)) await vendre(sym); }
        else if (quoi === "vendre" && d.pos[val]) await vendre(val);
        else if (quoi === "mise" && [1, 2, 5, 10].includes(+val)) REG.mise = d.miseChoisie = +val;
        else if (quoi === "exigence") d.exigence = val === "on";
        else if (quoi === "micro") d.micro = val === "on";
        else if (quoi === "acheter" && t && +t.lastPrice > 0 && val.endsWith("USDT") && !d.pos[val] && d.solde >= REG.mise) {
          const p = await prixClic(val);
          d.pos[val] = { c: "Toi", sens: 1, t: maintenant, max: 36e5, mise: REG.mise, qte: REG.mise * .999 * taux / p, obj: p * 1.02, stop: p * .985 };
          d.solde -= REG.mise;
        } else fait = false;
        ordre(maintenant, (fait ? "Ordre exécuté : " : "Ordre impossible : ") + m.message);
      }
    } catch (x) { console.log("Ordres illisibles", x.message); }
  }
  for (const sym in d.pos) if (!liste.some(t => t.symbol === sym)) { const t = marche.find(x => x.symbol === sym); if (t) liste.push(t); }
  const series = new Map();
  for (const t of liste) {
    try {
      const m = new Map();
      for (let d = debut - 20000; d <= fin;) {
        const k = await json(`klines?symbol=${t.symbol}&interval=1s&startTime=${d}&endTime=${fin}&limit=1000`);
        if (!k.length) break;
        for (const x of k) m.set(x[0], +x[4]);
        d = k.at(-1)[0] + 1000;
      }
      series.set(t.symbol, m);
    } catch (x) { console.log(t.symbol, x.message); }
  }
  if (!series.size) throw new Error("Aucun prix reçu");

  const hist = {};
  let sec = 0;
  for (let T = debut - 20000; T <= fin; T += 1000) {
    const prets = [], prix = new Map();
    for (const t of liste) {
      const p = series.get(t.symbol)?.get(T);
      if (p === undefined) continue;
      const h = hist[t.symbol] = hist[t.symbol] || [];
      h.push(p); if (h.length > 20) h.shift();
      prix.set(t.symbol, p);
      cours[t.symbol] = p;
      if (h.length === 20 && dansTop.has(t.symbol)) prets.push(t);
    }
    if (T <= debut || !prets.length) continue;
    // Positions du PDG : objectif, limite de perte ou temps écoulé
    for (const sym in T > avant ? d.pos : {}) {
      const a = d.pos[sym], p = prix.get(sym);
      if (!p || !(T - a.t > a.max || p >= a.obj || p <= a.stop)) continue;
      const recu = valeur(sym), gain = recu - a.mise, k = d.stats[a.c] = d.stats[a.c] || { n: 0, ok: 0, t: 0 };
      k.n++; k.ok += gain > 0; k.t += gain; d.frais += a.mise * .002; d.solde += recu; delete d.pos[sym];
      d.journal.unshift({ c: a.c, t: T, h: new Date(T).toLocaleString("fr", { timeZone: "Europe/Paris" }), s: sym, recu, gain });
      d.journal.length = Math.min(d.journal.length, 200); ventes++;
    }
    for (const b of bots) {
      const q = b.pos;
      if (q) {
        const p = prix.get(q.s); if (!p) continue;
        const v = p / q.e - 1;
        if (v >= b.obj || v <= -b.stop || T - q.t > b.max) { const g = v - .002; b.n++; b.ok += g > 0; b.t += g; b.pos = null; e.essais = (e.essais || 0) + 1;
          (e.fil = e.fil || []).push({ t: T, i: b.i, s: q.s, g }); if (e.fil.length > 40) e.fil.shift(); }
        continue;
      }
      for (let k = 0; k < 3; k++) {
        const t = prets[Math.random() * prets.length | 0], h = hist[t.symbol], p = h[19], m = p / h[14] - 1;
        if (!REG.off.includes(b.st) && [() => m > b.seuil, () => h[18] / h[0] - 1 < -b.seuil * 2 && p > h[18], () => +t.priceChangePercent > 3 && m > b.seuil / 2, () => p / h[0] - 1 > b.seuil && h[10] > h[0], () => m > b.seuil / 3 && p > h[18], () => p > Math.max(...h.slice(0, 19)) * (1 + b.seuil / 3), () => +t.priceChangePercent < -3 && m > b.seuil / 2, () => p > h[13] && h[13] > h[6] && h[6] > h[0]][b.st]()) {
          b.pos = { s: t.symbol, e: p, t: T };
          const mise = d.micro ? 1 : REG.mise;
          // Mode micro : le PDG copie le premier tiers des salariés, même non certifiés
          if (T > avant && (d.micro ? b.i % 3 === 0 : (d.exigence === false ? elite.has(b.i) : b.n >= 20 && b.ok / b.n >= .8 && note(b) > 0) && autorise(b.st, t.symbol, T)) && d.pilote && !d.pos[t.symbol] && d.solde >= mise && engage() + mise <= REG.part / 100 * fonds() && fonds() >= d.ref - REG.perte) {
            d.pos[t.symbol] = { c: "PDG", sens: 1, t: T, max: d.micro ? Math.min(b.max, 18e4) : b.max, mise, qte: mise * .999 * taux / p, obj: p * (1 + b.obj), stop: p * (1 - b.stop) };
            d.solde -= mise; achats++;
          }
          break;
        }
      }
    }
    // Toutes les 30 s : les perdants sont remplacés par des variantes des meilleurs
    if (++sec % 30 === 0) {
      const tri = [...bots].sort((a, b) => note(b) - note(a));
      elite = new Set(tri.filter(b => note(b) > 0 && !REG.off.includes(b.st)).slice(0, 20).map(b => b.i));
      for (const b of bots.filter(b => b.n >= 15 && b.t < 0 && !b.pos).sort((a, b) => note(a) - note(b)).slice(0, 500)) {
        bots[b.i] = creer(b.i, note(tri[0]) > 0 ? tri[Math.random() * 10 | 0] : null); e.vires++;
        bots[b.i].emb = T; bots[b.i].gen = (b.gen || 1) + 1;
        (e.rh = e.rh || []).unshift({ t: T, i: b.i, st: b.st, n: b.n, res: b.t }); e.rh.length = Math.min(e.rh.length, 30);
      }
    }
    // Toutes les minutes : les directeurs règlent l'entreprise
    if (sec % 60 === 0 && d.pilote) {
      for (let i = 0; i < 8; i++) {
        const eq = bots.filter(b => b.st === i), v = eq.reduce((a, b) => a + b.n, 0), g = eq.reduce((a, b) => a + b.t, 0), off = REG.off.includes(i);
        if (!off && v >= 100 && g < 0 && REG.off.length < 6) { REG.off.push(i); pauses[i] = T; }
        else if (off && T - pauses[i] > 18e5) { REG.off = REG.off.filter(x => x !== i); delete pauses[i]; for (const b of eq) { b.n = 0; b.ok = 0; b.t = 0; delete b.ex; } }
      }
      REG.mise = d.miseChoisie || 2;
      REG.part = top.filter(t => +t.priceChangePercent > 0).length < .4 * top.length ? 20 : 40;
    }
    // Toutes les 5 minutes : chaque manager note son équipe, puis le second cerveau décide
    if (sec % 300 === 0) {
      const eq = Array.from({ length: 8 }, (_, i) => {
        const m = bots.filter(b => b.st === i), n = m.reduce((a, b) => a + b.n, 0);
        return { i, effectif: m.length, n, moy: n ? m.reduce((a, b) => a + b.t, 0) / n : 0, avis: "active" };
      });
      // Les 2 équipes les moins bonnes (avec assez de ventes) ne sont plus copiées
      for (const q of eq.filter(q => q.n >= 50).sort((a, b) => a.moy - b.moy).slice(0, 2)) q.avis = "suspendue";
      c.equipes = eq;
      // Une crypto qui vient de faire perdre 2 fois le PDG est évitée pendant 1 h
      for (const sym of new Set(d.journal.map(j => j.s))) {
        if (!(c.bloquees[sym] > T) && d.journal.filter(j => j.s === sym && j.gain < 0 && T - j.t < 36e5).length >= 2) {
          c.bloquees[sym] = T + 36e5; ordre(T, sym.replace("USDT", "") + " évitée pendant 1 h après 2 pertes");
        }
      }
      for (const sym in c.bloquees) if (c.bloquees[sym] <= T) delete c.bloquees[sym];
      const mode = top.filter(t => +t.priceChangePercent > 0).length < .4 * top.length ? "prudent" : "normal";
      if (mode !== c.mode) { c.mode = mode; ordre(T, "Mode " + mode + (mode === "prudent" ? " : mises réduites" : "")); }
    }
    if (c.mode === "prudent") REG.mise = Math.min(d.miseChoisie || 2, 1);
  }
  e.elite = [...elite];
  e.maj = fin;
  e.bilan = { t: fin, top: bots.filter(b => b.n >= 10).sort((a, b) => b.t / b.n - a.t / a.n).slice(0, 10)
    .map(b => ({ i: b.i, st: b.st, n: b.n, ok: b.ok, moy: b.t / b.n })), a80: bots.filter(b => b.n >= 20 && b.ok / b.n >= .8 && b.t > 0).length };
  fs.writeFileSync("employes.json", JSON.stringify(e));
  console.log(sec + " s rejouées, " + bots.reduce((a, b) => a + b.n, 0) + " ventes, " + bots.filter(b => note(b) > 0).length + " certifiés");
  if (process.env.NTFY_TOPIC)
    await fetch("https://ntfy.sh/" + process.env.NTFY_TOPIC, { method: "POST", body: `Bilan : capital ${fonds().toFixed(2)} €, ${achats} achat(s), ${ventes} vente(s)\n` +
      e.bilan.top.slice(0, 3).map((x, k) => `${k + 1}. salarié n°${x.i} : ${Math.round(100 * x.ok / x.n)} % gagnantes, ${(100 * x.moy).toFixed(2)} % par vente`).join("\n") });
})().catch(x => { console.error(x); process.exit(1); });
