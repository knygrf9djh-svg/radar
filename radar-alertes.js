// Radar Tchoupinshallah : même note que le site, notification via ntfy
const fs = require("fs");
const API = "https://data-api.binance.vision/api/v3/";
const SUJET = process.env.NTFY_TOPIC;

// Tes alertes de prix, exemple : { s: "BTCUSDT", prix: 100000, sens: "monte" } (ou "descend")
const PRIX = [];

function analyser(k){
const c=k.map(x=>({time:x[0]/1000,open:+x[1],high:+x[2],low:+x[3],close:+x[4],vol:+x[5]}));
let g=0,p=0,a=c[0].close,b=a;
c.forEach((v,i)=>{const d=i?v.close-c[i-1].close:0;g=(g*13+Math.max(d,0))/14;p=(p*13+Math.max(-d,0))/14;
v.rsi=g+p?100*g/(g+p):50;a+=(v.close-a)*2/51;b+=(v.close-b)*2/201;v.e50=a;v.e200=b;
const f=c.slice(Math.max(0,i-19),i+1).map(x=>x.close),m=f.reduce((s,x)=>s+x,0)/f.length,e=2*Math.sqrt(f.reduce((s,x)=>s+(x-m)**2,0)/f.length);
v.bb=m-e;v.bh=m+e;v.etat=i>50&&v.close<v.bb&&v.rsi<30?"bas":i>50&&v.close>v.bh&&v.rsi>70?"haut":"normal";
const t=c.slice(Math.max(1,i-13),i+1);v.atr=t.reduce((s,x,j)=>{const q=c[Math.max(0,i-t.length+j)].close;return s+Math.max(x.high,q)-Math.min(x.low,q)},0)/(t.length||1)});
return c}

const moy=a=>a.reduce((x,y)=>x+y,0)/(a.length||1);
function noter(c){let a=c[0].close,b=a,sig=0;c.forEach((v,i)=>{a+=(v.close-a)*2/13;b+=(v.close-b)*2/27;sig+=(a-b-sig)*.2;
const vol=moy(c.slice(Math.max(0,i-23),i+1).map(x=>x.vol)),avant=moy(c.slice(Math.max(0,i-119),Math.max(1,i-23)).map(x=>x.vol));
const tests=[[25,v.close>v.e200,"au-dessus de sa moyenne longue"],[20,v.e50>v.e200,"tendance haussière"],[20,a-b>sig,"élan vers le haut"],
[15,v.rsi>=40&&v.rsi<=65,"RSI équilibré"],[10,vol>avant,"volume en hausse"],[10,v.close<v.bh-(v.bh-v.bb)*.15,"pas trop haut"]];
v.note=tests.reduce((x,t)=>x+(t[1]?t[0]:0),0);v.pourquoi=tests.filter(t=>t[1]).map(t=>t[2])});
let n=0,ok=0;const res=[];for(let i=200;i<c.length-1;i++){const v=c[i];if(v.note<70||c[i-1].note>=70)continue;
for(let k=i+1;k<c.length;k++){const bas=c[k].low<=v.close-1.5*v.atr;if(bas||c[k].high>=v.close+2*v.atr){const g=(bas?-1.5:2)*v.atr/v.close-.002;n++;ok+=g>0;res.push(g);break}}}
return{...c.at(-1),gain:moy(res),recent:moy(res.slice(-Math.ceil(res.length/2))),n,taux:n?100*ok/n:0}}

const nom = s => s.replace("USDT", "");
const json = async u => {
  const r = await fetch(API + u);
  if (!r.ok) throw new Error("Binance " + r.status);
  return r.json();
};
async function envoyer(message) {
  const r = await fetch("https://ntfy.sh/" + SUJET, { method: "POST", body: message });
  if (!r.ok) throw new Error("ntfy " + r.status);
}

(async () => {
  if (!SUJET) throw new Error("Secret NTFY_TOPIC manquant");
  // Si etat.json existe mais est abîmé, on s'arrête au lieu d'effacer le portefeuille
  const etat = Object.assign({ bons: [], prix: [], solde: 1000, pos: {}, journal: [], arret: false },
    fs.existsSync("etat.json") ? JSON.parse(fs.readFileSync("etat.json")) : {});

  const marche = await json("ticker/24hr");
  const tous = marche
    .filter(t => t.symbol.endsWith("USDT") && +t.count > 0 && !/^(USDC|FDUSD|TUSD|USD1|EUR)USDT$/.test(t.symbol))
    .sort((a, b) => b.quoteVolume - a.quoteVolume);
  const top = tous.filter(t => !(Math.abs(t.lastPrice - 1) < .02 && Math.abs(t.priceChangePercent) < 1)).slice(0, 50);

  const bons = [], infos = {};
  for (const t of top) {
    try {
      const c = analyser(await json(`klines?symbol=${t.symbol}&interval=1h&limit=1000`));
      if (c.length < 500) continue;
      const x = noter(c);
      if (x.note >= 80 && x.n >= 12 && x.gain > 0 && x.recent > 0) {
        bons.push(t.symbol);
        infos[t.symbol] = x;
        if (!etat.bons.includes(t.symbol))
          await envoyer(`Achat à étudier (démo) : ${nom(t.symbol)} à ${x.close}, note ${x.note}/100`);
      }
    } catch (e) {
      console.log(t.symbol, e.message);
      if (etat.bons.includes(t.symbol)) bons.push(t.symbol);
    }
  }

  const prix = [];
  for (const a of PRIX) {
    const t = tous.find(x => x.symbol === a.s);
    if (!t) continue;
    const cle = `${a.s} ${a.sens} ${a.prix}`;
    if (a.sens === "monte" ? +t.lastPrice >= a.prix : +t.lastPrice <= a.prix) {
      prix.push(cle);
      if (!etat.prix.includes(cle)) await envoyer(`${nom(a.s)} a atteint ${a.prix}`);
    }
  }

  Object.assign(etat, { bons, prix });
  fs.writeFileSync("etat.json", JSON.stringify(etat));
  console.log(top.length + " cryptos vérifiées, " + bons.length + " validée(s) ");
})().catch(e => { console.error(e); process.exit(1); });
