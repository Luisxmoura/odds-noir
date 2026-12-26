'use strict';
const $ = id => document.getElementById(id);
const clamp = (v,a,b) => Math.min(b,Math.max(a,v));
const clean = s => String(s ?? '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));
const pc = x => (100*x).toFixed(1)+'%';
const sgn = x => (x>=0?'+':'')+(100*x).toFixed(1)+'%';

// ---------- Tema ----------
try {
  const savedTheme = localStorage.getItem('on_theme');
  if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme;
} catch (e) {}
$('themeBtn').onclick = () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('on_theme', next); } catch (e) {}
  render();
};
$('cfgBtn').onclick = () => $('cfgDlg').showModal();
$('cfgClose').onclick = () => $('cfgDlg').close();

// ---------- Matemática ----------
const Phi = z => {const t=1/(1+.2316419*Math.abs(z)),d=.3989423*Math.exp(-z*z/2),p=d*t*(.3193815+t*(-.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return z>0?1-p:p};
const overN = (mu,sd,line) => 1-Phi((line-mu)/sd);
const pois = (k,l) => {let p=Math.exp(-l);for(let i=1;i<=k;i++)p*=l/i;return p};
const overP = (l,line) => {let s=0;for(let k=0;k<=Math.floor(line);k++)s+=pois(k,l);return 1-s};
function dixonColes(h,a,rho=-.1){let o={casa:0,empate:0,fora:0,o25:0,btts:0},T=0;for(let i=0;i<11;i++)for(let j=0;j<11;j++){let t=1;if(!i&&!j)t=1-h*a*rho;else if(!i&&j==1)t=1+h*rho;else if(i==1&&!j)t=1+a*rho;else if(i==1&&j==1)t=1-rho;const p=pois(i,h)*pois(j,a)*t;T+=p;o[i>j?'casa':i<j?'fora':'empate']+=p;if(i+j>2)o.o25+=p;if(i&&j)o.btts+=p}for(const k in o)o[k]/=T;return o}
const hold = p => {const q=1-p;return p**4*(1+4*q+10*q*q)+20*p**3*q**3*p*p/(1-2*p*q)};
function setDist(pa,pb,aFirst){const ha=hold(pa),hb=hold(pb),tb=hold((pa+1-pb)/2),out={};(function go(a,b,pr,sv){if((a>=6||b>=6)&&Math.abs(a-b)>=2||a==7||b==7){out[a+'-'+b]=(out[a+'-'+b]||0)+pr;return}if(a==6&&b==6){go(7,6,pr*tb,sv);go(6,7,pr*(1-tb),sv);return}const w=sv?ha:1-hb;go(a+1,b,pr*w,!sv);go(a,b+1,pr*(1-w),!sv)})(0,0,1,aFirst);return out}
function match3(pa,pb){const s=Object.entries(setDist(pa,pb,true)).map(([k,p])=>{const[a,b]=k.split('-').map(Number);return{w:a>b,g:a+b,p}});let win=0,games={};(function go(x,y,g,p){if(x==2||y==2){if(x==2)win+=p;games[g]=(games[g]||0)+p;return}for(const r of s)go(x+r.w,y+!r.w,g+r.g,p*r.p)})(0,0,0,1);return{win,games}}
const elo = (a,b) => 1/(1+10**((b-a)/400));
const ev = (p,o) => p*o-1;
const kelly = (p,o,f,cap) => Math.min(cap,Math.max(0,(p*o-1)/(o-1))*f);
const median = a => {const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
const hit = (a,l,n) => a.slice(-n).filter(v=>v>l).length+'/'+Math.min(n,a.length);

// ---------- Dados / Estado Global ----------
const emptyModel = () => ({version:1,settledCount:0,greens:0,reds:0,voids:0,brierSum:0,brierBaseSum:0,slope:1,buckets:{}});
let serverSim = {bankStart:100,bankCurrent:100,model:emptyModel(),picks:[],tickets:[]};
let agentsState = {agents:[]};
let matchContext = {}, leagueStandings = {};
let bankAutoSettle = true;
try { bankAutoSettle = localStorage.getItem('prog_bank_autosettle') !== '0'; } catch (e) {}
let favTeams = [];
try { const f = JSON.parse(localStorage.getItem('prog_fav_teams_v1') || '[]'); if (Array.isArray(f)) favTeams = f; } catch (e) {}
let riskCfg = { stopLossPct: 5, maxStakePct: 2 };
try { const rc = JSON.parse(localStorage.getItem('prog_risk_cfg_v1') || 'null'); if (rc && +rc.stopLossPct > 0 && +rc.maxStakePct > 0) riskCfg = { stopLossPct: +rc.stopLossPct, maxStakePct: +rc.maxStakePct }; } catch (e) {}
let btCfg = { bank: 200, target: 'ALL', mode: 'agent' };
let gFav = false, lvFav = false, resFav = false;
let goldComboN = 3;
function isFavTeam(name) {
  const k = normMatchName(name || '');
  return Boolean(k && favTeams.includes(k));
}
function isFavMatch(home, away) {
  return isFavTeam(home) || isFavTeam(away);
}
function toggleFavTeam(name) {
  const k = normMatchName(name || '');
  if (!k) return;
  const idx = favTeams.indexOf(k);
  if (idx >= 0) favTeams.splice(idx, 1);
  else favTeams.push(k);
  try { localStorage.setItem('prog_fav_teams_v1', JSON.stringify(favTeams)); } catch (e) {}
  scheduleCloudPush();
}
let combosHistory = { updatedAt: 0, days: [] };
let serverAlerts = [];
let comboView = 'today';
let activeAgentId = 'ALL';
let simFlt = 'ALL';
let slipStake = 5;
const expandedGames = new Set();
let EVENT_RAW = {};
let EXTRA_LEGS = {};
let ALL_LEGS_BY_ID = {};
const findLeg = id => ALL_LEGS_BY_ID[id] || LEGS.find(l => l.id === id);

const DEFAULT_AGENT_UI = [
  {id:'conservador',name:'O Conservador',icon:'🛡️',color:'#38bdf8',role:'Alta probabilidade e baixa variância.',strategy:{minProb:.6,minEdge:-.01,minOdd:1.22,maxOdd:1.75,stakePct:.08,sports:['B','F','T'],mode:'singles',weights:{}}},
  {id:'valor',name:'Caçador de Valor',icon:'💎',color:'#10b981',role:'Apenas valor matemático (+EV).',strategy:{minProb:.34,minEdge:.012,minOdd:1.45,maxOdd:3.6,stakePct:.07,sports:['B','F','T'],mode:'singles',weights:{}}},
  {id:'futebol',name:'Especialista Futebol',icon:'⚽',color:'#22c55e',role:'Foco em ligas europeias de futebol.',strategy:{minProb:.38,minEdge:.005,minOdd:1.4,maxOdd:3.2,stakePct:.07,sports:['F'],mode:'singles',weights:{}}},
  {id:'basket',name:'Especialista Basket',icon:'🏀',color:'#f97316',role:'Foco em NBA e EuroLeague.',strategy:{minProb:.44,minEdge:.003,minOdd:1.35,maxOdd:2.85,stakePct:.07,sports:['B'],mode:'singles',weights:{}}},
  {id:'combinadas',name:'Estrategista Combinadas',icon:'🎯',color:'#a855f7',role:'Duplas/triplas sem correlação.',strategy:{minProb:.52,minEdge:-.005,minOdd:1.22,maxOdd:2.15,stakePct:.055,sports:['B','F','T'],mode:'combos',weights:{}}},
];
const getAgents = () => (Array.isArray(agentsState?.agents) && agentsState.agents.length) ? agentsState.agents : DEFAULT_AGENT_UI.map(a => ({...a,bankStart:100,bankCurrent:100,stats:{greens:0,reds:0,voids:0,pending:0,staked:0,pnl:0,roi:0,winRate:0},bankHistory:[],journal:[]}));

// ---------- Simulação Interativa & Aprendizagem Local dos Agentes ----------
let localAgentSim = null;
let lastAgentSimReport = null;
try {
  const savedSim = JSON.parse(localStorage.getItem('prog_agent_sim_v1'));
  if (savedSim && Array.isArray(savedSim.agents) && savedSim.agents.length) localAgentSim = savedSim;
} catch (e) {}

let _liveSettledCache = { key: '', data: null };
function gradeOutcomeClient(leg, hs, as) {
  if (leg.sport === 'T' && leg.market === 'totals') return 'VOID';
  if (!Number.isFinite(hs) || !Number.isFinite(as)) return null;
  if (leg.market === 'h2h') {
    if (leg.side === 'draw') return hs === as ? 'GREEN' : 'RED';
    if (hs === as) return (leg.threeWay || leg.sport === 'F') ? 'RED' : 'VOID';
    if (leg.side === 'home') return hs > as ? 'GREEN' : 'RED';
    if (leg.side === 'away') return as > hs ? 'GREEN' : 'RED';
  }
  if (leg.market === 'spreads') {
    const line = Number(leg.line);
    if (!Number.isFinite(line)) return null;
    if (leg.side === 'home') {
      const diff = hs + line - as;
      return diff === 0 ? 'VOID' : diff > 0 ? 'GREEN' : 'RED';
    }
    if (leg.side === 'away') {
      const diff = as + line - hs;
      return diff === 0 ? 'VOID' : diff > 0 ? 'GREEN' : 'RED';
    }
  }
  if (leg.market === 'totals') {
    const total = hs + as;
    const line = Number(leg.line);
    if (!Number.isFinite(line)) return null;
    if (total === line) return 'VOID';
    if (leg.side === 'over') return total > line ? 'GREEN' : 'RED';
    if (leg.side === 'under') return total < line ? 'GREEN' : 'RED';
  }
  if (leg.market === 'dc') {
    if (leg.side === 'dc1x' || leg.side === '1x') return hs >= as ? 'GREEN' : 'RED';
    if (leg.side === 'dcx2' || leg.side === 'x2') return as >= hs ? 'GREEN' : 'RED';
    if (leg.side === 'dc12' || leg.side === '12') return hs !== as ? 'GREEN' : 'RED';
  }
  if (leg.market === 'dnb') {
    if (hs === as) return 'VOID';
    if (leg.side === 'home') return hs > as ? 'GREEN' : 'RED';
    if (leg.side === 'away') return as > hs ? 'GREEN' : 'RED';
  }
  return null;
}
function findFinishedResultForPick(item) {
  if (!item || !item.home || !item.away || !liveScores.length) return null;
  const isT = item.sport === 'T';
  const itTime = Date.parse(item.commenceTime || '');
  for (const m of liveScores) {
    if (m.state !== 'post') continue;
    if (item.sport && m.sport && m.sport !== item.sport) continue;
    if (Number.isFinite(itTime) && m.date) {
      const mt = Date.parse(m.date);
      if (Number.isFinite(mt) && Math.abs(mt - itTime) > 36 * 36e5) continue;
    }
    const direct = teamTokensMatch(m.home, item.home, isT) && teamTokensMatch(m.away, item.away, isT);
    const swapped = !direct && teamTokensMatch(m.home, item.away, isT) && teamTokensMatch(m.away, item.home, isT);
    if (!direct && !swapped) continue;
    let rawHs = m.homeScore !== '' && m.homeScore != null ? Number(m.homeScore) : NaN;
    let rawAs = m.awayScore !== '' && m.awayScore != null ? Number(m.awayScore) : NaN;
    if (isT && (!Number.isFinite(rawHs) || !Number.isFinite(rawAs))) {
      if (m.homeWinner || m.awayWinner) {
        rawHs = m.homeWinner ? 1 : 0;
        rawAs = m.awayWinner ? 1 : 0;
      }
    }
    if (!Number.isFinite(rawHs) || !Number.isFinite(rawAs)) continue;
    const hs = swapped ? rawAs : rawHs;
    const as = swapped ? rawHs : rawAs;
    const label = isT ? (hs > as ? `Vitória ${item.home}` : `Vitória ${item.away}`) : `${hs} - ${as}`;
    return { hs, as, tennis: isT, label };
  }
  return null;
}
function getLiveSettledOfficial() {
  const picksRaw = serverSim.picks || [];
  const ticketsRaw = serverSim.tickets || [];
  const key = `${liveScoresAt}|${serverSim.updatedAt || 0}|${agentsState.updatedAt || 0}|${picksRaw.length}|${ticketsRaw.length}`;
  if (_liveSettledCache.key === key && _liveSettledCache.data) return _liveSettledCache.data;
  if (!liveScores.some(m => m.state === 'post')) {
    const res = { agents: getAgents(), picks: picksRaw, tickets: ticketsRaw };
    _liveSettledCache = { key, data: res };
    return res;
  }
  let anyMatch = false;
  for (const p of picksRaw) {
    if (p.status === 'PENDING' && findFinishedResultForPick(p)) { anyMatch = true; break; }
  }
  if (!anyMatch) {
    outerTk: for (const tk of ticketsRaw) {
      if (tk.status !== 'PENDING') continue;
      for (const l of (tk.legs || [])) {
        if (l.status === 'PENDING' && findFinishedResultForPick(l)) { anyMatch = true; break outerTk; }
      }
    }
  }
  if (!anyMatch) {
    const res = { agents: getAgents(), picks: picksRaw, tickets: ticketsRaw };
    _liveSettledCache = { key, data: res };
    return res;
  }
  const agents = JSON.parse(JSON.stringify(getAgents()));
  const picks = JSON.parse(JSON.stringify(picksRaw));
  const tickets = JSON.parse(JSON.stringify(ticketsRaw));
  const now = Date.now();
  for (const p of picks) {
    if (p.status !== 'PENDING') continue;
    const hit = findFinishedResultForPick(p);
    if (!hit) continue;
    const st = gradeOutcomeClient(p, hit.hs, hit.as);
    if (!st) continue;
    p.status = st;
    p.score = hit.label;
    p.settledAt = now;
    p.pnl = st === 'GREEN' ? +((+p.stake) * ((+p.odd) - 1)).toFixed(2) : st === 'RED' ? -(+p.stake) : 0;
    p.liveSettled = true;
  }
  for (const tk of tickets) {
    if (tk.status !== 'PENDING') continue;
    const legs = tk.legs || [];
    for (const l of legs) {
      if (l.status !== 'PENDING') continue;
      const hit = findFinishedResultForPick(l);
      if (!hit) continue;
      const st = gradeOutcomeClient(l, hit.hs, hit.as);
      if (!st) continue;
      l.status = st;
      l.score = hit.label;
      l.liveSettled = true;
    }
    if (legs.some(l => l.status === 'RED')) {
      tk.status = 'RED';
      tk.pnl = -(+tk.stake);
      tk.settledAt = now;
      tk.liveSettled = true;
    } else if (legs.length && legs.every(l => l.status === 'GREEN' || l.status === 'VOID')) {
      const eo = legs.reduce((a, l) => a * (l.status === 'GREEN' ? (+l.odd) : 1), 1);
      tk.status = eo > 1 ? 'GREEN' : 'VOID';
      tk.pnl = tk.status === 'GREEN' ? +((+tk.stake) * (eo - 1)).toFixed(2) : 0;
      tk.settledAt = now;
      tk.liveSettled = true;
    }
  }
  const allItems = [...tickets, ...picks];
  for (const ag of agents) recalcAgentStats(ag, allItems);
  const res = { agents, picks, tickets };
  _liveSettledCache = { key, data: res };
  return res;
}
function hasPendingStartedPick() {
  const now = Date.now();
  const s = getActiveSim();
  for (const p of s.picks || []) {
    if (p.status === 'PENDING' && Date.parse(p.commenceTime || '') <= now) return true;
  }
  for (const tk of s.tickets || []) {
    if (tk.status !== 'PENDING') continue;
    for (const l of tk.legs || []) {
      if (l.status === 'PENDING' && Date.parse(l.commenceTime || '') <= now) return true;
    }
  }
  return false;
}

const getActiveAgents = () => (localAgentSim && Array.isArray(localAgentSim.agents) && localAgentSim.agents.length) ? localAgentSim.agents : getLiveSettledOfficial().agents;
const getActiveSim = () => {
  if (localAgentSim) return { picks: localAgentSim.picks || [], tickets: localAgentSim.tickets || [] };
  const s = getLiveSettledOfficial();
  return { picks: s.picks, tickets: s.tickets };
};
function saveLocalAgentSim() {
  try {
    if (localAgentSim) localStorage.setItem('prog_agent_sim_v1', JSON.stringify(localAgentSim));
    else localStorage.removeItem('prog_agent_sim_v1');
  } catch (e) {}
}
function ensureLocalAgentSim() {
  if (!localAgentSim) {
    const off = getLiveSettledOfficial();
    localAgentSim = {
      updatedAt: Date.now(),
      agents: JSON.parse(JSON.stringify(off.agents)),
      picks: JSON.parse(JSON.stringify(off.picks || [])),
      tickets: JSON.parse(JSON.stringify(off.tickets || [])),
    };
    saveLocalAgentSim();
  }
  return localAgentSim;
}
function resetLocalAgentSim() {
  localAgentSim = null;
  lastAgentSimReport = null;
  saveLocalAgentSim();
  render();
}
const agSegKey = p => `${p.sport}|${p.market === 'totals' ? 'totals' : p.market === 'dc' ? 'dc' : p.market === 'dnb' ? 'dnb' : p.market === 'spreads' ? 'spreads' : 'h2h'}|${oddTier(p.odd || 1.8)}`;
const agSegLabel = k => {
  const [s, m, t] = String(k || '').split('|');
  const T = { fav: 'favoritos <1.50', mid: 'odds 1.50–2.15', dog: 'underdogs >2.15' };
  const M = { totals: 'Totais', dc: 'Dupla Hipótese', dnb: 'Empate Anula', spreads: 'Handicap/Spread', h2h: 'Vencedor' };
  return `${SP[s] || s} · ${M[m] || 'Vencedor'} · ${T[t] || t}`;
};
const PILLAR_META = [['form','Forma U5'],['off','Ataque / xG'],['def','Defesa'],['home','Fator Casa'],['inj','Boletim Médico'],['h2hRest','H2H / Fadiga']];
function agentMerit(ag) {
  const b = ag?.brain || {}, st = ag?.stats || {};
  let m = 1.0;
  if ((st.greens || 0) + (st.reds || 0) >= 3) m += clamp((+st.roi || 0) * 0.8, -0.20, 0.25);
  if ((st.clvCount || 0) >= 3) m += clamp((+st.clvAvg || 0) * 2.5, -0.10, 0.15);
  if ((b.evalCount || 0) >= 8 && b.brierMarket > 0) m += clamp((1 - b.brierModel / b.brierMarket) * 1.5, -0.15, 0.20);
  return +clamp(m, 0.75, 1.50).toFixed(2);
}
const TEAM_LOGOS = {};
function registerTeamLogo(name, sport, url) {
  if (!name || !url || !/^https:\/\//i.test(url)) return;
  const k1 = `${sport || ''}:${norm(name)}`;
  const k2 = `${sport || ''}:${normMatchName(name)}`;
  if (k1) TEAM_LOGOS[k1] = url;
  if (k2) TEAM_LOGOS[k2] = url;
}
function rebuildTeamLogos() {
  for (const k of Object.keys(TEAM_LOGOS)) delete TEAM_LOGOS[k];
  for (const m of (liveScores || [])) {
    if (m.homeLogo) registerTeamLogo(m.home, m.sport, m.homeLogo);
    if (m.awayLogo) registerTeamLogo(m.away, m.sport, m.awayLogo);
  }
  for (const [evId, ctx] of Object.entries(matchContext || {})) {
    const sp = EV[evId]?.[0] || '';
    if (ctx?.home?.logo && EV[evId]?.[1]) registerTeamLogo(EV[evId][1], sp, ctx.home.logo);
    if (ctx?.away?.logo && EV[evId]?.[2]) registerTeamLogo(EV[evId][2], sp, ctx.away.logo);
  }
}
function findTeamLogo(name, sport) {
  if (!name) return '';
  const k1 = `${sport || ''}:${norm(name)}`;
  if (TEAM_LOGOS[k1]) return TEAM_LOGOS[k1];
  const nm = normMatchName(name);
  const k2 = `${sport || ''}:${nm}`;
  if (TEAM_LOGOS[k2]) return TEAM_LOGOS[k2];
  if (nm.length >= 4) {
    const pref = `${sport || ''}:`;
    for (const [k, url] of Object.entries(TEAM_LOGOS)) {
      if (!k.startsWith(pref)) continue;
      const tk = k.slice(pref.length);
      if (tk.length >= 4 && (tk.includes(nm) || nm.includes(tk))) return url;
    }
  }
  return '';
}
function teamLogoHtml(name, sport, directUrl = '', size = 18) {
  const url = (directUrl && /^https:\/\//i.test(directUrl)) ? directUrl : findTeamLogo(name, sport);
  if (!url) return '';
  return `<img src="${clean(url)}" alt="" class="team-logo${size >= 22 ? ' lg' : ''}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">`;
}
const DYNAMIC_LEAGUE_LOGOS = {};
const LEAGUE_LOGO_CATALOG = [
  { keys: ['basketball_nba'], re: /\bnba\b/i, light: 'https://a.espncdn.com/i/teamlogos/leagues/500/nba.png', dark: 'https://a.espncdn.com/i/teamlogos/leagues/500/nba.png' },
  { keys: ['basketball_euroleague'], re: /euroleague/i, light: 'https://upload.wikimedia.org/wikipedia/commons/9/90/EuroLeague_logo.svg', dark: 'https://upload.wikimedia.org/wikipedia/commons/9/90/EuroLeague_logo.svg', lightPillDark: true },
  { keys: ['soccer_epl'], re: /\b(epl|premier league)\b/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/23.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/23.png' },
  { keys: ['soccer_portugal_primeira_liga'], re: /primeira liga|liga portugal/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/14.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500/14.png', lightPillDark: true },
  { keys: ['soccer_spain_la_liga'], re: /la ?liga/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/15.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/15.png' },
  { keys: ['soccer_efl_champ'], re: /championship/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/24.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/24.png' },
  { keys: ['soccer_germany_bundesliga'], re: /bundesliga/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/10.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/10.png' },
  { keys: ['soccer_italy_serie_a'], re: /serie a/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/12.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/12.png' },
  { keys: ['soccer_belgium_first_div'], re: /belgium|belgian|jupiler|pro league/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/6.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/6.png' },
  { keys: ['soccer_france_ligue_one'], re: /ligue 1/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/9.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/9.png' },
  { keys: ['soccer_netherlands_eredivisie'], re: /eredivisie/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/11.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/11.png' },
  { keys: ['soccer_uefa_champs_league'], re: /champions league/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/2.png' },
  { keys: ['soccer_uefa_europa_league'], re: /europa league/i, light: 'https://a.espncdn.com/i/leaguelogos/soccer/500/2310.png', dark: 'https://a.espncdn.com/i/leaguelogos/soccer/500-dark/2310.png' },
  { keys: ['tennis_live', 'tennis_atp', 'tennis_wta'], re: /\b(atp|wta|itf|tennis|tenis|united cup|grand slam|davis|billie|challenger)\b/i, light: 'https://a.espncdn.com/combiner/i?img=/redesign/assets/img/icons/ESPN-icon-tennis.png', dark: 'https://a.espncdn.com/combiner/i?img=/redesign/assets/img/icons/ESPN-icon-tennis.png' },
];
function leagueLogoHtml(leagueName, sportKey = '', size = 16) {
  const isLight = document.documentElement.dataset.theme === 'light';
  const nm = String(leagueName || '');
  const sk = String(sportKey || '');
  let entry = null;
  if (sk) entry = LEAGUE_LOGO_CATALOG.find(x => x.keys.includes(sk) || (sk.startsWith('tennis_') && x.keys.includes('tennis_live')));
  if (!entry && nm) entry = LEAGUE_LOGO_CATALOG.find(x => x.re.test(nm));
  let url = '';
  let useLightPill = false;
  if (entry) {
    url = isLight ? entry.light : entry.dark;
    useLightPill = !isLight && Boolean(entry.lightPillDark);
  } else if (nm && DYNAMIC_LEAGUE_LOGOS[norm(nm)]) {
    const dyn = DYNAMIC_LEAGUE_LOGOS[norm(nm)];
    url = isLight ? (dyn.light || dyn.dark) : (dyn.dark || dyn.light);
  }
  if (!url || !/^https:\/\//i.test(url)) return '';
  const cls = `league-logo${size >= 20 ? ' sec' : ''}${useLightPill ? ' light-pill' : ''}`;
  return `<img src="${clean(url)}" alt="" class="${cls}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">`;
}
function agentEligibleLegs() {
  const extraDcDnb = [];
  for (const arr of Object.values(EXTRA_LEGS)) {
    for (const l of arr) {
      if (l.g === 'dc' && (l.side === 'dc1x' || l.side === 'dcx2') && l.o >= 1.15 && l.o <= 4.5 && l.p <= 0.92) {
        extraDcDnb.push(l);
      } else if (l.g === 'dnb' && l.o >= 1.18 && l.o <= 4.5) {
        extraDcDnb.push(l);
      }
    }
  }
  return [...LEGS, ...extraDcDnb];
}
function findMatchingLiveLeg(item) {
  if (!item) return null;
  if (item.legId && findLeg(item.legId)) return findLeg(item.legId);
  const all = agentEligibleLegs();
  return all.find(l => l.e === item.eventId && l.g === item.market && l.side === item.side && (item.line == null || Math.abs((l.line ?? -999) - (+item.line)) < 0.1))
    || (item.home && item.away ? all.find(l => norm(EV[l.e]?.[1]) === norm(item.home) && norm(EV[l.e]?.[2]) === norm(item.away) && l.g === item.market && l.side === item.side) : null);
}
function pickDailyBetForAgent(ag, existingItems = []) {
  if (!ag || !LEGS.length) return null;
  const s = ag.strategy || {};
  const sports = s.sports || ['B', 'F', 'T'];
  const wts = s.weights || {};
  const pendingEvs = new Set();
  for (const x of existingItems) {
    if ((x.agentId || (x.legs ? 'combinadas' : 'valor')) === ag.id && x.status === 'PENDING') {
      if (x.eventId) pendingEvs.add(x.eventId);
      if (Array.isArray(x.legs)) x.legs.forEach(l => l.eventId && pendingEvs.add(l.eventId));
    }
  }
  const scoreLeg = l => scorePickForAgent(ag, l);
  const meetsFund = (c) => {
    if (!c.ctx) return true;
    if (ag.id === 'conservador') return c.fundScore >= 52 && (c.backedForm == null || c.backedForm >= 0.25) && c.backedInjScore < 3.2;
    if (ag.id === 'futebol' || ag.id === 'basket') return c.fundScore >= 48 && c.backedInjScore < 4.2;
    if (ag.id === 'combinadas') return c.fundScore >= 50 && c.backedInjScore < 3.5;
    if (ag.id === 'valor') return c.fundScore >= 42;
    return true;
  };
  const allPool = agentEligibleLegs();
  let pool = allPool.filter(l => {
    const sp = EV[l.e][0];
    if (!sports.includes(sp)) return false;
    if (IN_PLAY_EVS.has(l.e)) return false;
    if (pendingEvs.has(l.e)) return false;
    if (l.o < (s.minOdd ?? 1.2) || l.o > (s.maxOdd ?? 4.0)) return false;
    const c = evalLegContext(l);
    if (c.pAdj < (s.minProb ?? 0.35)) return false;
    if (c.evAdj < (s.minEdge ?? -0.01)) return false;
    if (!meetsFund(c)) return false;
    return true;
  });
  if (!pool.length) {
    pool = allPool.filter(l => {
      if (!sports.includes(EV[l.e][0]) || IN_PLAY_EVS.has(l.e) || pendingEvs.has(l.e)) return false;
      const c = evalLegContext(l);
      if (!meetsFund(c)) return false;
      return c.pAdj >= Math.max(0.32, (s.minProb ?? 0.4) - 0.1) && c.evAdj >= (s.minEdge ?? 0) - 0.045;
    });
  }
  if (!pool.length) {
    pool = allPool.filter(l => sports.includes(EV[l.e][0]) && !IN_PLAY_EVS.has(l.e) && !pendingEvs.has(l.e));
  }
  if (!pool.length) pool = allPool.filter(l => sports.includes(EV[l.e][0]));
  if (!pool.length) return null;
  pool.sort((a, b) => scoreLeg(b) - scoreLeg(a));

function computeDynamicStakeClient(ag, evVal, fundScore, w = 1, isCombo = false) {
  const b = Math.max(20, +(ag?.bankCurrent || 100));
  const rawBase = +(ag?.strategy?.stakePct || (isCombo ? 0.055 : 0.07));
  const basePct = rawBase >= 0.035 ? rawBase : (isCombo ? 0.055 : 0.07);
  const edgeMult = evVal >= 0.05 ? 1.25 : evVal >= 0.025 ? 1.12 : evVal >= 0 ? 1.0 : 0.85;
  const fs = +(fundScore ?? 55);
  const fundMult = fs >= 68 ? 1.2 : fs >= 58 ? 1.08 : fs < 48 ? 0.82 : 1.0;
  const peak = Math.max(+(ag?.bankStart || 100), b, ...((ag?.bankHistory || []).map(h => +h.bank || 0)));
  const dd = peak > 0 ? (peak - b) / peak : 0;
  const ddMult = dd > 0.2 ? 0.65 : dd > 0.12 ? 0.8 : 1.0;
  const minPct = isCombo ? 0.04 : 0.05, maxPct = isCombo ? 0.08 : 0.10;
  const effPct = clamp(basePct * edgeMult * fundMult * Math.sqrt(clamp(w, 0.55, 1.35)) * ddMult, minPct, maxPct);
  const minEur = Math.min(b * 0.10, b >= 50 ? (isCombo ? 4 : 5) : 2);
  const maxEur = Math.min(b * 0.12, Math.max(isCombo ? 8 : 10, b * maxPct));
  const stake = +clamp(Math.round(b * effPct * 2) / 2, minEur, Math.max(minEur, maxEur)).toFixed(2);
  const tier = effPct >= (isCombo ? 0.068 : 0.085) ? 'alta' : effPct >= (isCombo ? 0.052 : 0.065) ? 'media' : 'moderada';
  return { stake, tier, stakeReason: `Convicção ${tier} (${(effPct * 100).toFixed(1)}% banca · Fund. ${fs})` };
}

  const now = Date.now();
  const rnd = Math.random().toString(36).slice(2, 6);

  if (s.mode === 'combos') {
    const chosen = [], used = new Set();
    for (const l of pool) {
      if (used.has(l.e)) continue;
      used.add(l.e);
      chosen.push(l);
      if (chosen.length === 2) break;
    }
    if (chosen.length >= 2) {
      const ce = P(chosen) * O(chosen) - 1;
      const cf = Math.round(chosen.reduce((a, l) => a + evalLegContext(l).fundScore, 0) / chosen.length);
      const stk = computeDynamicStakeClient(ag, ce, cf, 1, true);
      return {
        id: `lsim_${ag.id}_${now}_${rnd}`,
        agentId: ag.id,
        title: `Dupla Diária · ${EV[chosen[0].e][1].split(' ')[0]} & ${EV[chosen[1].e][1].split(' ')[0]}`,
        odd: +O(chosen).toFixed(2),
        pModel: +P(chosen).toFixed(4),
        stake: stk.stake,
        stakeTier: stk.tier,
        stakeReason: stk.stakeReason,
        fundScore: cf,
        createdAt: now,
        status: 'PENDING',
        settledAt: null,
        pnl: 0,
        simulated: true,
        legs: chosen.map(l => ({
          legId: l.id,
          eventId: l.e,
          sport: EV[l.e][0],
          league: LG[l.e] || SP[EV[l.e][0]],
          home: EV[l.e][1],
          away: EV[l.e][2],
          commenceTime: TM[l.e] || new Date(now + 36e5).toISOString(),
          market: l.g,
          side: l.side,
          line: l.line ?? null,
          label: l.mkt,
          odd: l.o,
          pModel: l.p,
          score: null,
          status: 'PENDING',
        })),
      };
    }
  }

  const l = pool[0];
  const lc = evalLegContext(l);
  const wSeg = s.weights?.[agSegKey({ sport: EV[l.e][0], market: l.g, odd: l.o })] ?? 1;
  const stk = computeDynamicStakeClient(ag, lc.evAdj, lc.fundScore, wSeg, false);
  return {
    id: `lsim_${ag.id}_${now}_${rnd}`,
    agentId: ag.id,
    legId: l.id,
    eventId: l.e,
    sport: EV[l.e][0],
    league: LG[l.e] || SP[EV[l.e][0]],
    home: EV[l.e][1],
    away: EV[l.e][2],
    commenceTime: TM[l.e] || new Date(now + 36e5).toISOString(),
    market: l.g,
    side: l.side,
    line: l.line ?? null,
    label: l.mkt,
    odd: l.o,
    bookmaker: l.bestBook || 'Mercado EU',
    refSource: l.refSource || 'Mercado',
    pBase: l.pBase,
    pModel: +lc.pAdj.toFixed(4),
    ev: +lc.evAdj.toFixed(4),
    ctxDelta: +lc.adj.toFixed(4),
    fundScore: lc.fundScore,
    scouting: lc.scouting,
    formNote: lc.formNote,
    conf: l.conf,
    stake: stk.stake,
    stakeTier: stk.tier,
    stakeReason: stk.stakeReason,
    createdAt: now,
    status: 'PENDING',
    score: null,
    settledAt: null,
    pnl: 0,
    simulated: true,
  };
}
function makeSimulatedScore(item, isWin) {
  const sp = item.sport || 'F';
  const rInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  if (sp === 'T') {
    const sets = isWin ? ['2 - 0', '2 - 1'] : ['0 - 2', '1 - 2'];
    if (item.side === 'away') return isWin ? ['0 - 2', '1 - 2'][rInt(0, 1)] : ['2 - 0', '2 - 1'][rInt(0, 1)];
    return sets[rInt(0, 1)];
  }
  if (sp === 'B') {
    if (item.market === 'totals') {
      const ln = +item.line || 218.5;
      const wantOver = item.side === 'over' ? isWin : !isWin;
      const tot = wantOver ? Math.floor(ln) + rInt(3, 18) : Math.max(140, Math.floor(ln) - rInt(2, 16));
      const h = Math.round(tot / 2) + rInt(1, 6) * (Math.random() < 0.5 ? 1 : -1);
      const a = tot - h === h ? tot - h - 1 : tot - h;
      return `${h} - ${a}`;
    }
    const wantHome = item.side === 'away' ? !isWin : isWin;
    const base = rInt(96, 118), diff = rInt(3, 14);
    return wantHome ? `${base + diff} - ${base}` : `${base} - ${base + diff}`;
  }
  // Futebol
  if (item.market === 'totals') {
    const ln = +item.line || 2.5;
    const wantOver = item.side === 'over' ? isWin : !isWin;
    const tot = wantOver ? Math.max(Math.floor(ln) + 1, Math.floor(ln) + rInt(1, 2)) : Math.max(0, Math.floor(ln) - rInt(0, 2));
    const h = rInt(0, tot), a = tot - h;
    return `${h} - ${a}`;
  }
  if (item.side === 'draw') {
    if (isWin) { const g = rInt(0, 2); return `${g} - ${g}`; }
    const g = rInt(0, 2); return Math.random() < 0.5 ? `${g + 1} - ${g}` : `${g} - ${g + 1}`;
  }
  if (item.market === 'dc') {
    if (item.side === 'dc1x' || item.side === '1x') {
      if (isWin) { const lo = rInt(0, 2), hi = lo + rInt(0, 2); return `${hi} - ${lo}`; }
      const lo = rInt(0, 1), hi = lo + rInt(1, 2); return `${lo} - ${hi}`;
    }
    if (item.side === 'dcx2' || item.side === 'x2') {
      if (isWin) { const lo = rInt(0, 2), hi = lo + rInt(0, 2); return `${lo} - ${hi}`; }
      const lo = rInt(0, 1), hi = lo + rInt(1, 2); return `${hi} - ${lo}`;
    }
    if (item.side === 'dc12' || item.side === '12') {
      if (isWin) { const lo = rInt(0, 1), hi = lo + rInt(1, 2); return Math.random() < 0.5 ? `${hi} - ${lo}` : `${lo} - ${hi}`; }
      const g = rInt(0, 2); return `${g} - ${g}`;
    }
  }
  if (item.market === 'dnb') {
    const wantHome = item.side === 'away' ? !isWin : isWin;
    const lo = rInt(0, 1), hi = lo + rInt(1, 2);
    return wantHome ? `${hi} - ${lo}` : `${lo} - ${hi}`;
  }
  const wantHome = item.side === 'away' ? !isWin : isWin;
  const lo = rInt(0, 1), hi = lo + rInt(1, 2);
  return wantHome ? `${hi} - ${lo}` : `${lo} - ${hi}`;
}
function recalcAgentStats(ag, allItems) {
  const mine = allItems.filter(x => (x.agentId || (x.legs ? 'combinadas' : 'valor')) === ag.id);
  let greens = 0, reds = 0, voids = 0, pending = 0, staked = 0, pnl = 0;
  for (const x of mine) {
    if (x.status === 'PENDING') pending++;
    else if (x.status === 'GREEN') { greens++; staked += +x.stake || 0; pnl += +x.pnl || 0; }
    else if (x.status === 'RED') { reds++; staked += +x.stake || 0; pnl += +x.pnl || 0; }
    else if (x.status === 'VOID') voids++;
  }
  const settled = greens + reds;
  ag.bankCurrent = +((ag.bankStart || 100) + pnl).toFixed(2);
  ag.stats = {
    greens, reds, voids, pending,
    staked: +staked.toFixed(2),
    pnl: +pnl.toFixed(2),
    roi: staked > 0 ? +(pnl / staked).toFixed(4) : 0,
    winRate: settled > 0 ? +(greens / settled).toFixed(4) : 0,
  };
}
function learnAgentFromSettlement(ag, settledItems, allItems) {
  recalcAgentStats(ag, allItems);
  const today = new Date().toISOString().slice(0, 10);
  ag.bankHistory = Array.isArray(ag.bankHistory) ? ag.bankHistory : [];
  ag.bankHistory.push({ date: today, bank: ag.bankCurrent, greens: ag.stats.greens, reds: ag.stats.reds });
  if (ag.bankHistory.length > 60) ag.bankHistory = ag.bankHistory.slice(-60);

  const s = (ag.strategy = ag.strategy || {});
  s.weights = s.weights || {};
  let gCnt = 0, rCnt = 0, cyclePnl = 0;
  const lessons = [], changes = [];

  for (const x of settledItems) {
    const isWin = x.status === 'GREEN';
    if (isWin) gCnt++; else rCnt++;
    cyclePnl += +x.pnl || 0;
    const subLegs = Array.isArray(x.legs) ? x.legs : [x];
    for (const sl of subLegs) {
      const sk = agSegKey(sl);
      const oldW = +(s.weights[sk] ?? 1);
      const winLeg = sl.status ? sl.status === 'GREEN' : isWin;
      const newW = +clamp(oldW + (winLeg ? 0.06 : -0.08), 0.45, 1.45).toFixed(2);
      s.weights[sk] = newW;
      lessons.push(`${winLeg ? '🟢 Acerto' : '🔴 Falha'} em ${agSegLabel(sk)} (${sl.home || ''} - ${sl.away || ''}${sl.score ? ` · ${sl.score}` : ''}).`);
      changes.push(`Peso ${agSegLabel(sk)}: ${oldW.toFixed(2)} → ${newW.toFixed(2)} ${newW > oldW ? '↑' : '↓'}`);
    }
  }

  const peak = Math.max(ag.bankStart || 100, ...ag.bankHistory.map(h => +h.bank || 100));
  const dd = peak > 0 ? (peak - ag.bankCurrent) / peak : 0;
  const isCombo = s.mode === 'combos';
  const minSp = isCombo ? 0.035 : 0.045, maxSp = isCombo ? 0.08 : 0.10;
  const rawSt = +(s.stakePct || (isCombo ? 0.055 : 0.07));
  const oldStake = rawSt >= 0.035 ? rawSt : (isCombo ? 0.055 : 0.07);
  if (dd >= 0.10) {
    s.stakePct = +Math.max(minSp, oldStake * 0.85).toFixed(4);
    if (s.stakePct < oldStake) changes.push(`Proteção de drawdown (${(dd * 100).toFixed(1)}%): stake reduzida ${(oldStake * 100).toFixed(1)}% → ${(s.stakePct * 100).toFixed(1)}%.`);
  } else if (ag.stats.roi > 0.04 && ag.bankCurrent >= peak * 0.99 && oldStake < maxSp) {
    s.stakePct = +Math.min(maxSp, oldStake * 1.06).toFixed(4);
    if (s.stakePct > oldStake) changes.push(`Renda positiva (+${(ag.stats.roi * 100).toFixed(1)}% ROI): stake ajustada ${(oldStake * 100).toFixed(1)}% → ${(s.stakePct * 100).toFixed(1)}%.`);
  }

  if (rCnt > gCnt) {
    const oldEdge = +(s.minEdge ?? 0), oldProb = +(s.minProb ?? 0.4);
    s.minEdge = +Math.min(0.04, oldEdge + 0.004).toFixed(4);
    s.minProb = +Math.min(0.72, oldProb + 0.015).toFixed(4);
    changes.push(`Mais seletivo após RED: EV mín. ${(oldEdge * 100).toFixed(1)}% → ${(s.minEdge * 100).toFixed(1)}% · Prob. mín. ${(oldProb * 100).toFixed(1)}% → ${(s.minProb * 100).toFixed(1)}%.`);
  } else if (gCnt > rCnt && ag.stats.roi > 0.02) {
    const oldEdge = +(s.minEdge ?? 0), oldProb = +(s.minProb ?? 0.4);
    s.minEdge = +Math.max(-0.015, oldEdge - 0.002).toFixed(4);
    s.minProb = +Math.max(0.30, oldProb - 0.01).toFixed(4);
    changes.push(`Confiança reforçada após GREEN: EV mín. ${(oldEdge * 100).toFixed(1)}% → ${(s.minEdge * 100).toFixed(1)}% · Prob. mín. ${(oldProb * 100).toFixed(1)}% → ${(s.minProb * 100).toFixed(1)}%.`);
  }

  if (!changes.length) changes.push('Parâmetros globais mantidos.');
  // Atualizar cérebro IA local (gradiente L2 + Brier + afinidade por liga + memória episódica)
  const brain = (ag.brain = ag.brain || { pillarWeights: { form:1, off:1, def:1, home:1, inj:1, h2hRest:1 }, leagueWeights: {}, marketWeights: {}, brierModel: 0, brierMarket: 0, evalCount: 0, ownEvalCount: 0, shadowEvalCount: 0, episodicMemory: [] });
  brain.pillarWeights = brain.pillarWeights || { form:1, off:1, def:1, home:1, inj:1, h2hRest:1 };
  brain.leagueWeights = brain.leagueWeights || {};
  brain.marketWeights = brain.marketWeights || {};
  brain.episodicMemory = Array.isArray(brain.episodicMemory) ? brain.episodicMemory : [];
  for (const x of settledItems) {
    const y = x.status === 'GREEN' ? 1 : 0;
    const pMod = clamp(+(x.pModel || 0.5), 0.03, 0.97);
    const pMkt = clamp(+(x.pBase || (x.odd > 1.01 ? 1 / x.odd : pMod)), 0.03, 0.97);
    const err = y - pMod;
    brain.brierModel = +((brain.brierModel || 0) + (pMod - y) ** 2).toFixed(4);
    brain.brierMarket = +((brain.brierMarket || 0) + (pMkt - y) ** 2).toFixed(4);
    brain.evalCount = (brain.evalCount || 0) + 1;
    brain.ownEvalCount = (brain.ownEvalCount || 0) + 1;
    if (x.scouting?.pillars) {
      for (const [pk] of PILLAR_META) {
        const xk = clamp((+(x.scouting.pillars[pk] || 0)) * 18, -1, 1);
        const wOld = +(brain.pillarWeights[pk] ?? 1);
        brain.pillarWeights[pk] = +clamp(wOld + 0.22 * err * xk - 0.03 * (wOld - 1), 0.45, 1.85).toFixed(3);
      }
    }
    if (x.league) brain.leagueWeights[x.league] = +clamp((brain.leagueWeights[x.league] ?? 1) + 0.08 * err, 0.7, 1.35).toFixed(3);
    if (x.sport && x.market) brain.marketWeights[`${x.sport}|${x.market}`] = +clamp((brain.marketWeights[`${x.sport}|${x.market}`] ?? 1) + 0.08 * err, 0.7, 1.35).toFixed(3);
    if ((x.status === 'RED' && pMod >= 0.55) || (x.status === 'GREEN' && (x.fundScore || 0) >= 60)) {
      brain.episodicMemory.unshift({ date: today, status: x.status, league: x.league || SP[x.sport] || '', market: x.market || '', match: `${x.home || ''} - ${x.away || ''}`.trim(), odd: +(+x.odd || 0).toFixed(2), lesson: `${x.status === 'RED' ? 'Atenção' : 'Padrão validado'} em ${x.league || SP[x.sport] || ''} (${x.label || x.title || ''}) [simulado].` });
    }
  }
  brain.episodicMemory = brain.episodicMemory.slice(0, 10);

  ag.journal = Array.isArray(ag.journal) ? ag.journal : [];
  ag.journal.unshift({
    date: today,
    at: Date.now(),
    simulated: true,
    settled: settledItems.length,
    greens: gCnt,
    reds: rCnt,
    voids: 0,
    pnl: +cyclePnl.toFixed(2),
    bank: ag.bankCurrent,
    lessons: lessons.slice(0, 6),
    changes: changes.slice(0, 6),
  });
  if (ag.journal.length > 30) ag.journal = ag.journal.slice(0, 30);
  return { greens: gCnt, reds: rCnt, pnl: +cyclePnl.toFixed(2), lessons, changes };
}
function runAgentCycleInternal(ag, sim) {
  const allArr = () => [...(sim.tickets || []), ...(sim.picks || [])];
  const isCombo = ag.strategy?.mode === 'combos';
  const targetArr = isCombo ? sim.tickets : sim.picks;
  let pending = targetArr.filter(x => (x.agentId || (x.legs ? 'combinadas' : 'valor')) === ag.id && x.status === 'PENDING');
  if (!pending.length) {
    const fresh = pickDailyBetForAgent(ag, allArr());
    if (!fresh) return null;
    targetArr.unshift(fresh);
    pending = [fresh];
  }
  const toSettle = pending.slice(0, isCombo ? 1 : 3);
  const settledNow = [];
  for (const x of toSettle) {
    if (Array.isArray(x.legs)) {
      let allWin = true;
      for (const sl of x.legs) {
        const liveL = findMatchingLiveLeg(sl);
        const pEff = liveL ? analyzeLegFactors(liveL).pAdj : (sl.pModel || 0.52);
        const w = Math.random() < clamp(pEff, 0.08, 0.92);
        sl.status = w ? 'GREEN' : 'RED';
        sl.score = makeSimulatedScore(sl, w);
        if (!w) allWin = false;
      }
      x.status = allWin ? 'GREEN' : 'RED';
      x.pnl = allWin ? +((+x.stake) * ((+x.odd) - 1)).toFixed(2) : -(+x.stake);
    } else {
      const liveL = findMatchingLiveLeg(x);
      const pEff = liveL ? analyzeLegFactors(liveL).pAdj : (x.pModel || 0.5);
      const w = Math.random() < clamp(pEff, 0.08, 0.92);
      x.status = w ? 'GREEN' : 'RED';
      x.score = makeSimulatedScore(x, w);
      x.pnl = w ? +((+x.stake) * ((+x.odd) - 1)).toFixed(2) : -(+x.stake);
    }
    x.settledAt = Date.now();
    x.simulated = true;
    settledNow.push(x);
  }
  const learned = learnAgentFromSettlement(ag, settledNow, allArr());
  // Gerar automaticamente a próxima aposta usando a estratégia acabada de atualizar
  const nextPick = pickDailyBetForAgent(ag, allArr());
  if (nextPick) {
    (Array.isArray(nextPick.legs) ? sim.tickets : sim.picks).unshift(nextPick);
    recalcAgentStats(ag, allArr());
  }
  return { agent: ag, settled: settledNow, ...learned };
}
function simulateAgentCycle(agentId) {
  const sim = ensureLocalAgentSim();
  const ag = sim.agents.find(a => a.id === agentId);
  if (!ag) return;
  const res = runAgentCycleInternal(ag, sim);
  sim.updatedAt = Date.now();
  saveLocalAgentSim();
  if (res) {
    lastAgentSimReport = {
      agentId: ag.id,
      headline: `${ag.icon} ${ag.name}: ${res.greens}G / ${res.reds}R (${res.pnl >= 0 ? '+' : ''}${res.pnl.toFixed(2)}€) · Banca ${ag.bankCurrent.toFixed(2)}€`,
      items: res.settled,
      lessons: res.lessons,
      changes: res.changes,
      tone: res.greens > 0 && res.reds === 0 ? 'good' : res.reds > 0 && res.greens === 0 ? 'red' : 'mixed',
    };
  }
  activeAgentId = agentId;
  render();
}
function simulateAllAgentsCycle() {
  const sim = ensureLocalAgentSim();
  const results = [];
  for (const ag of sim.agents) {
    const r = runAgentCycleInternal(ag, sim);
    if (r) results.push(r);
  }
  sim.updatedAt = Date.now();
  saveLocalAgentSim();
  const totG = results.reduce((s, r) => s + r.greens, 0);
  const totR = results.reduce((s, r) => s + r.reds, 0);
  const totPnl = +results.reduce((s, r) => s + r.pnl, 0).toFixed(2);
  lastAgentSimReport = {
    agentId: 'ALL',
    headline: `Ciclo simulado dos 5 agentes: ${totG}G / ${totR}R (${totPnl >= 0 ? '+' : ''}${totPnl.toFixed(2)}€ líquido)`,
    summaries: results.map(r => ({
      id: r.agent.id,
      icon: r.agent.icon,
      name: r.agent.name,
      greens: r.greens,
      reds: r.reds,
      pnl: r.pnl,
      bank: r.agent.bankCurrent,
      topChange: r.changes[0] || 'Estratégia mantida.',
    })),
    tone: totPnl > 0 ? 'good' : totPnl < 0 ? 'red' : 'mixed',
  };
  render();
}
function generateNewPickForAgent(agentId) {
  const sim = ensureLocalAgentSim();
  const ag = sim.agents.find(a => a.id === agentId);
  if (!ag) return;
  const fresh = pickDailyBetForAgent(ag, [...sim.tickets, ...sim.picks]);
  if (fresh) {
    (Array.isArray(fresh.legs) ? sim.tickets : sim.picks).unshift(fresh);
    recalcAgentStats(ag, [...sim.tickets, ...sim.picks]);
    sim.updatedAt = Date.now();
    saveLocalAgentSim();
  }
  lastAgentSimReport = null;
  activeAgentId = agentId;
  render();
}
function buildSpotlightQuote(ag, item, isPreview) {
  const s = ag.strategy || {};
  const verb = isPreview ? 'Para hoje escolho' : 'A minha aposta do dia é';
  if (Array.isArray(item.legs)) {
    const legDesc = item.legs.map(l => `${l.label} (${l.home} - ${l.away} @${(+l.odd).toFixed(2)})`).join(' + ');
    return `"${verb} a dupla <b>${clean(legDesc)}</b> com odd combinada <b>@${(+item.odd).toFixed(2)}</b> (prob. conjunta ${pc(item.pModel || 0)}). Avaliei remates/eficiência, defesa, fator casa e boletim médico em cada jogo sem correlação. Stake: <b>${(+item.stake).toFixed(2)}€</b> (${((s.stakePct || 0.01) * 100).toFixed(2)}% da banca)."`;
  }
  const liveL = findMatchingLiveLeg(item);
  const lc = liveL ? evalLegContext(liveL) : null;
  const pUse = lc ? lc.pAdj : (item.pModel || 0.5);
  const evUse = lc ? lc.evAdj : (item.ev ?? (pUse * item.odd - 1));
  const fScore = item.fundScore ?? lc?.fundScore ?? null;
  const reasons = (item.scouting?.reasons?.length ? item.scouting.reasons : lc?.reasons) || [];
  const ctx = matchContext[item.eventId || liveL?.e];
  const bullets = [];
  if (reasons.length) bullets.push(reasons.slice(0, 3).join(' · '));
  else if (ctx) {
    const hf = teamFormStr(ctx.home), af = teamFormStr(ctx.away);
    if (hf && af) bullets.push(`Forma U5 ${ptForm(hf)} vs ${ptForm(af)}`);
  }
  const hImp = ctx?.home?.injuryImpact?.summary, aImp = ctx?.away?.injuryImpact?.summary;
  if (hImp && !/Sem baixas/i.test(hImp)) bullets.push(`Casa: ${hImp}`);
  if (aImp && !/Sem baixas/i.test(aImp)) bullets.push(`Fora: ${aImp}`);
  const stLine = item.side === 'home' && ctx?.home?.starters?.length
    ? ` Último onze/cinco base verificado (${ctx.home.starters.slice(0, 4).join(', ')}...).`
    : item.side === 'away' && ctx?.away?.starters?.length
      ? ` Último onze/cinco base verificado (${ctx.away.starters.slice(0, 4).join(', ')}...).`
      : '';
  const sk = agSegKey(item), w = s.weights?.[sk];
  const wNote = w && Math.abs(w - 1) > 0.005 ? ` Aprendizagem ativa: peso <b>${(+w).toFixed(2)}</b> ${w > 1 ? '↑' : '↓'}.` : '';
  const fundTxt = fScore != null ? ` Fundamento <b>${fScore}/100</b>.` : '';
  const whyTxt = bullets.length ? ` Baseei a decisão nos dados reais (não só na odd): ${clean(bullets.join(' | '))}.${clean(stLine)}` : '';
  return `"${verb} <b>${clean(item.label)}</b> no jogo <b>${clean(item.home)} - ${clean(item.away)}</b> a <b>@${(+item.odd).toFixed(2)}</b>. Prob. ajustada <b>${pc(pUse)}</b> (EV <b>${sgn(evUse)}</b>).${fundTxt} Stake: <b>${(+item.stake).toFixed(2)}€</b>.${whyTxt}${wNote}"`;
}

function teamFormStr(t){
  if(!t)return'';
  if(typeof t.form==='string'&&t.form.trim())return t.form.trim().toUpperCase().slice(-5);
  if(Array.isArray(t.recentGames)&&t.recentGames.length)return t.recentGames.map(g=>String(g?.res||'')[0]||'').join('').toUpperCase().slice(-5);
  if(Array.isArray(t.last5)&&t.last5.length)return t.last5.map(x=>String(x||'').trim()[0]||'').filter(c=>/[WDL]/.test(c)).join('').toUpperCase().slice(-5);
  return'';
}
const ptForm = f => String(f||'').replaceAll('W','V').replaceAll('D','E').replaceAll('L','D');
function formScoreFromTeam(t){
  const f=teamFormStr(t);
  if(!f)return null;
  const arr=[...f].filter(c=>c==='W'||c==='D'||c==='L');
  if(!arr.length)return null;
  return arr.reduce((s,c)=>s+(c==='W'?1:c==='D'?0.45:0),0)/arr.length;
}
function parseWinRateClient(rec){
  if(!rec||typeof rec!=='string')return null;
  const pts=rec.split('-').map(x=>Number(x.trim())).filter(x=>Number.isFinite(x));
  if(pts.length<2)return null;
  const tot=pts.reduce((a,b)=>a+b,0);
  if(tot<2)return null;
  return (pts[0]+(pts.length===3?0.4*pts[1]:0))/tot;
}
function evalLegContext(l, ag = null){
  const ctx=matchContext[l.e], sp=EV[l.e][0];
  const h=ctx?.home||{}, a=ctx?.away||{}, hs=h.stats||{}, as=a.stats||{};
  const dir=(l.side==='home'||l.side==='dc1x')?1:(l.side==='away'||l.side==='dcx2')?-1:0;
  const reasons=[];

  // 1) Forma recente
  let fAdj=0, backedForm=null;
  const hfStr=teamFormStr(h), afStr=teamFormStr(a);
  const fh=formScoreFromTeam(h), fa=formScoreFromTeam(a);
  if(fh!=null && fa!=null && dir){
    fAdj=clamp((fh-fa)*dir*0.04,-0.032,0.032);
    backedForm=dir===1?fh:fa;
    if(Math.abs(fAdj)>=0.008)reasons.push(`Forma U5: ${ptForm(hfStr)} vs ${ptForm(afStr)}`);
  }

  // 2) Ataque & Eficiência (remates à baliza, posse, FG%, 3P%)
  const hF=Number(h.avgF), hA=Number(h.avgA), aF=Number(a.avgF), aA=Number(a.avgA);
  const hasAvgs=Number.isFinite(hF)&&Number.isFinite(hA)&&Number.isFinite(aF)&&Number.isFinite(aA);
  let offAdj=0;
  if(sp==='F'){
    const hSot=Number(hs.sotF), aSot=Number(as.sotF);
    const hSh=Number(hs.shotsF), aSh=Number(as.shotsF);
    const hPoss=Number(hs.poss), aPoss=Number(as.poss);
    if((l.g==='totals'||l.g==='goals_m')&&l.line!=null){
      let sig=0;
      if(hasAvgs)sig+=clamp(((hF+hA+aF+aA)/2-Number(l.line))/2.8,-1,1)*0.025;
      if(Number.isFinite(hSot)&&Number.isFinite(aSot)){sig+=clamp((hSot+aSot-8.5)/5.5,-1,1)*0.020;reasons.push(`Remates baliza/j: ${(hSot+aSot).toFixed(1)}`)}
      offAdj=clamp(sig*(l.side==='over'?1:-1),-0.035,0.035);
    }else if(dir){
      let s=0;
      if(Number.isFinite(hSot)&&Number.isFinite(aSot)){s+=clamp((hSot-aSot)/5.0,-1,1)*0.022;reasons.push(`Remates baliza: ${hSot} vs ${aSot}/j`)}
      else if(Number.isFinite(hSh)&&Number.isFinite(aSh))s+=clamp((hSh-aSh)/10.0,-1,1)*0.015;
      if(Number.isFinite(hPoss)&&Number.isFinite(aPoss))s+=clamp((hPoss-aPoss)/28,-1,1)*0.010;
      if(hasAvgs)s+=clamp((hF-aF)/2.8,-1,1)*0.014;
      offAdj=clamp(s*dir,-0.035,0.035);
    }
  }else if(sp==='B'){
    const hFg=Number(hs.fgPct), aFg=Number(as.fgPct), h3p=Number(hs.fg3Pct), a3p=Number(as.fg3Pct);
    const hPpg=Number(hs.ppg??h.avgF), aPpg=Number(as.ppg??a.avgF);
    const hOpp=Number(hs.oppg??h.avgA), aOpp=Number(as.oppg??a.avgA);
    if(l.g==='totals'&&l.line!=null){
      let sig=0;
      if(Number.isFinite(hPpg)&&Number.isFinite(hOpp)&&Number.isFinite(aPpg)&&Number.isFinite(aOpp))sig+=clamp(((hPpg+hOpp+aPpg+aOpp)/2-Number(l.line))/24,-1,1)*0.026;
      if(Number.isFinite(h3p)&&Number.isFinite(a3p)){sig+=clamp(((h3p+a3p)/2-35.5)/6,-1,1)*0.014;reasons.push(`Triplos 3P%: ${h3p}% vs ${a3p}%`)}
      offAdj=clamp(sig*(l.side==='over'?1:-1),-0.035,0.035);
    }else if(dir){
      let s=0;
      if(Number.isFinite(hFg)&&Number.isFinite(aFg))s+=clamp((hFg-aFg)/9,-1,1)*0.018;
      if(Number.isFinite(h3p)&&Number.isFinite(a3p)){s+=clamp((h3p-a3p)/8,-1,1)*0.016;reasons.push(`FG%/3P%: ${Number.isFinite(hFg)?hFg+'%/':''}${h3p}% vs ${Number.isFinite(aFg)?aFg+'%/':''}${a3p}%`)}
      if(Number.isFinite(hPpg)&&Number.isFinite(aPpg))s+=clamp((hPpg-aPpg)/22,-1,1)*0.012;
      if(l.g==='spreads'&&l.line!=null&&Number.isFinite(hPpg)&&Number.isFinite(hOpp)&&Number.isFinite(aPpg)&&Number.isFinite(aOpp)){
        const mEst=(hPpg-hOpp)-(aPpg-aOpp);
        const eM=(l.side==='home'?mEst:-mEst)+Number(l.line);
        s+=clamp(eM/16,-1,1)*0.024;
        reasons.push(`Spread vs margem est.: ${eM>=0?'+':''}${eM.toFixed(1)} pts`);
      }
      if(Number.isFinite(Number(hs.ast))&&Number.isFinite(Number(as.ast))&&Number.isFinite(Number(hs.tov))&&Number.isFinite(Number(as.tov)))s+=clamp(((Number(hs.ast)-Number(hs.tov))-(Number(as.ast)-Number(as.tov)))/12,-1,1)*0.008;
      offAdj=clamp(s*(l.g==='spreads'?1:dir),-0.038,0.038);
    }
  }

  // 3) Defesa
  let defAdj=0;
  if(dir){
    if(sp==='F'){
      let s=0;
      const hSotA=Number(hs.sotA), aSotA=Number(as.sotA), hCs=Number(hs.csRate), aCs=Number(as.csRate);
      if(hasAvgs)s+=clamp((aA-hA)/2.6,-1,1)*0.018;
      if(Number.isFinite(hSotA)&&Number.isFinite(aSotA))s+=clamp((aSotA-hSotA)/5.0,-1,1)*0.014;
      if(Number.isFinite(hCs)&&Number.isFinite(aCs))s+=clamp((hCs-aCs)/80,-1,1)*0.010;
      defAdj=clamp(s*dir,-0.035,0.035);
      if(Math.abs(defAdj)>=0.008&&hasAvgs)reasons.push(`Defesa (g sofr./j): ${hA} vs ${aA}`);
    }else if(sp==='B'){
      let s=0;
      const hOpp=Number(hs.oppg??h.avgA), aOpp=Number(as.oppg??a.avgA);
      if(Number.isFinite(hOpp)&&Number.isFinite(aOpp)){s+=clamp((aOpp-hOpp)/22,-1,1)*0.022;if(Math.abs(aOpp-hOpp)>=4)reasons.push(`Defesa (pts sofr.): ${hOpp} vs ${aOpp}`)}
      if(Number.isFinite(Number(hs.reb))&&Number.isFinite(Number(as.reb)))s+=clamp((Number(hs.reb)-Number(as.reb))/10,-1,1)*0.010;
      if(Number.isFinite(Number(hs.stl))&&Number.isFinite(Number(as.stl)))s+=clamp(((Number(hs.stl)+(Number(hs.blk)||0))-(Number(as.stl)+(Number(as.blk)||0)))/5,-1,1)*0.008;
      defAdj=clamp(s*dir,-0.035,0.035);
    }
  }

  // 4) Fator Casa / Fora & Classificação
  let homeAdj=0;
  if(dir){
    const hWr=parseWinRateClient(h.splitRec), aWr=parseWinRateClient(a.splitRec);
    if(hWr!=null&&aWr!=null){homeAdj+=clamp((hWr-aWr)*0.035,-0.020,0.020)*dir;if(Math.abs(hWr-aWr)>=0.25)reasons.push(`Casa/Fora: ${h.splitRec} vs ${a.splitRec}`)}
    if(h.rank!=null&&a.rank!=null)homeAdj+=clamp((a.rank-h.rank)/28,-0.012,0.012)*dir;
    homeAdj=clamp(homeAdj,-0.025,0.025);
  }

  // 5) Boletim médico & impacto real das lesões (Estrela vs Rotação vs Suplente)
  const hi=(h.injuries||[]).filter(x=>/out|suspended/i.test(x.status)).length;
  const ai=(a.injuries||[]).filter(x=>/out|suspended/i.test(x.status)).length;
  const hd=(h.injuries||[]).length-hi, ad=(a.injuries||[]).length-ai;
  const hInjScore=Number(h.injuryImpact?.score)||hi*0.8;
  const aInjScore=Number(a.injuryImpact?.score)||ai*0.8;
  let iAdj=0, backedInjScore=0;
  if(dir){
    iAdj=clamp((aInjScore-hInjScore)*0.013*dir,-0.050,0.050);
    backedInjScore=dir===1?hInjScore:aInjScore;
    if(hInjScore+aInjScore>=1.2)reasons.push(`Médico: casa ${hInjScore.toFixed(1)} vs fora ${aInjScore.toFixed(1)} imp.`);
  }else if(l.g==='totals'&&(hInjScore+aInjScore>=3.5)){
    iAdj=l.side==='under'?0.015:-0.015;
    reasons.push(`Baixas críticas reduzem ritmo`);
  }

  // 6) Confronto Direto (H2H) & Descanso / Fadiga (B2B NBA / Congestão Futebol)
  let h2hRestAdj=0;
  if(ctx?.h2h?.total>=2&&dir){
    const h2hDiff=(Number(ctx.h2h.homeWins)-Number(ctx.h2h.awayWins))/Number(ctx.h2h.total);
    h2hRestAdj+=clamp(h2hDiff*0.018,-0.015,0.015)*dir;
    if(Math.abs(h2hDiff)>=0.4)reasons.push(`H2H: ${ctx.h2h.homeWins}V-${ctx.h2h.draws||0}E-${ctx.h2h.awayWins}D`);
  }
  if(sp==='B'){
    if(h.isB2B&&!a.isB2B){
      if(dir)h2hRestAdj+=-0.024*dir;else if(l.g==='totals')h2hRestAdj+=l.side==='under'?0.010:-0.010;
      reasons.push('⚡ Back-to-Back casa (fadiga)');
    }else if(a.isB2B&&!h.isB2B){
      if(dir)h2hRestAdj+=0.024*dir;else if(l.g==='totals')h2hRestAdj+=l.side==='under'?0.010:-0.010;
      reasons.push('⚡ Back-to-Back fora (fadiga)');
    }else if(dir&&h.restDays!=null&&a.restDays!=null&&Math.abs(h.restDays-a.restDays)>=2){
      h2hRestAdj+=clamp((h.restDays-a.restDays)*0.005,-0.012,0.012)*dir;
    }
  }else if(sp==='F'&&dir){
    if(h.isCongested&&(a.restDays??0)>=6){h2hRestAdj+=-0.015*dir;reasons.push(`⚡ Fadiga casa (${h.restDays}d vs ${a.restDays}d)`)}
    else if(a.isCongested&&(h.restDays??0)>=6){h2hRestAdj+=0.015*dir;reasons.push(`⚡ Fadiga fora (${a.restDays}d vs ${h.restDays}d)`)}
  }
  h2hRestAdj=clamp(h2hRestAdj,-0.030,0.030);

  const pw=ag?.brain?.pillarWeights||{form:1,off:1,def:1,home:1,inj:1,h2hRest:1};
  const weightedAdj=fAdj*(+pw.form||1)+offAdj*(+pw.off||1)+defAdj*(+pw.def||1)+homeAdj*(+pw.home||1)+iAdj*(+pw.inj||1)+h2hRestAdj*(+pw.h2hRest||1);
  const mAdj=offAdj+defAdj+homeAdj+h2hRestAdj;
  const dirScale=l.g==='dc'?0.72:l.g==='dnb'?0.88:l.g==='spreads'?0.90:1;
  const adj=clamp(weightedAdj*dirScale,-0.10,0.10);
  const pAdj=clamp(l.p+adj,0.04,0.96);
  const evAdj=pAdj*l.o-1;
  const fundScore=Math.round(clamp(50+clamp(weightedAdj,-0.10,0.10)*420,10,95));
  const formNote=reasons.length?`${reasons.slice(0,3).join(' · ')} · Fund. ${fundScore}/100`:((hfStr||afStr)?`Casa ${ptForm(hfStr)||'—'} vs Fora ${ptForm(afStr)||'—'} · Fund. ${fundScore}/100`:null);
  const injurySummary=dir===1?(h.injuryImpact?.summary||null):dir===-1?(a.injuryImpact?.summary||null):null;
  return{ctx,sp,hfStr,afStr,hasAvgs,hF,hA,aF,aA,fAdj,offAdj,defAdj,homeAdj,h2hRestAdj,mAdj,iAdj,adj,pAdj,evAdj,fundScore,backedForm,backedInjScore,hInjScore,aInjScore,hi,ai,hd,ad,reasons,formNote,scouting:{fundScore,delta:+adj.toFixed(4),reasons:reasons.slice(0,4),injurySummary,pillars:{form:+fAdj.toFixed(4),off:+offAdj.toFixed(4),def:+defAdj.toFixed(4),home:+homeAdj.toFixed(4),inj:+iAdj.toFixed(4),h2hRest:+h2hRestAdj.toFixed(4)}}};
}

function scorePickForAgent(ag, l){
  const s=ag.strategy||{}, wts=s.weights||{};
  const sk=agSegKey({sport:EV[l.e][0],market:l.g,odd:l.o}), w=wts[sk]??1;
  const c=evalLegContext(l, ag);
  const fb=(c.fundScore-50)/500;
  return (c.evAdj*1.1+fb*1.5+c.pAdj*0.14)*w;
}
const oddTier = o => o<1.5?'fav':o<2.15?'mid':'dog';
const bktKeys = m => [`sp:${m.sport}`,`sm:${m.market=='totals'?m.sport+'_totals_'+(m.side||'over'):m.market=='dc'?m.sport+'_dc':m.market=='dnb'?m.sport+'_dnb':m.market=='spreads'?m.sport+'_spreads':m.sport+'_h2h'}`,`od:${oddTier(m.odd)}`];
function calibrate(pBase, meta){
  const p0=clamp(pBase,.03,.97),m=serverSim.model;
  if(!m||!(m.settledCount>=100))return{p:p0,delta:0,confAdj:0};
  const z=Math.log(p0/(1-p0)),sl=clamp(+m.slope||1,.7,1.35),bk=m.buckets||{};
  const[k1,k2,k3]=bktKeys(meta);
  const zCal=sl*z+.25*(bk[k1]?.bias||0)+.5*(bk[k2]?.bias||0)+.25*(bk[k3]?.bias||0);
  const pCal=1/(1+Math.exp(-zCal)),delta=pCal-p0;
  const sm=bk[k2],roi=sm&&sm.staked>0?sm.pnl/sm.staked:0;
  return{p:pCal,delta,confAdj:Math.round(clamp(delta*120+roi*15,-12,12))};
}

// ---------- Demo Data ----------
const DEMO_EV={b1:['B','Lisboa Hawks','Porto Waves'],b2:['B','Madrid Comets','Milano Foxes'],f1:['F','Vale Azul','Serra FC'],f2:['F','Atlântico SC','Real Planície'],t1:['T','R. Almeida','J. Novak-Demo'],t2:['T','M. Costa','L. Ferri']};
const EV={...DEMO_EV},LG={},TM={};
const SP={B:'Basquetebol',F:'Futebol',T:'Ténis'},ICO={B:'🏀',F:'⚽',T:'🎾'};
const BG={b1:{pace:99.5,a:[117,112],b:[113,116],line:228.5},b2:{pace:78,a:[116,108],b:[106,114],line:164.5}};
const PL={p1:{ev:'b1',n:'D. Matos',min:34,rate:.76,dvp:1.05,line:23.5,o:1.87,log:[22,27,31,19,25,28,24,33,21,26,29,23,30,25,18,27,32,24,28,26]},p2:{ev:'b1',n:'T. Reis',min:28,rate:.52,dvp:1.02,line:14.5,o:1.90,log:[12,15,11,18,14,16,9,17,13,15,19,12,14,16,10,18,15,13,17,16]}};
let out=false;
const FB={f1:{xg:[[1.9,.9],[1.1,1.6]],ref:['A. Exemplo',5.8,.25,27,.31],team:4.6,corn:10.4,o:{casa:1.72,o25:1.95,btts:1.90,cards:1.85,corn:1.83}},f2:{xg:[[1.3,1.2],[1.4,1.3]],ref:['B. Modelo',4.1,.12,22,.22],team:4,corn:9.1,o:{casa:2.45,o25:2.05,btts:1.80,cards:1.95,corn:1.90}}};
const TN={t1:{surf:'Terra batida',spw:[.655,.610],elo:[1910,1800],min7:[260,410],hold:[82,73],bp:[64,57],h2h:'2-1',o:[1.55,2.45],gl:21.5,go:1.85},t2:{surf:'Indoor hard',spw:[.640,.648],elo:[1845,1860],min7:[190,215],hold:[79,81],bp:[61,65],h2h:'1-1',o:[2.05,1.75],gl:22.5,go:1.83}};
const PREV={b1:[221,235,230,218,242,227,233,238,225,231,229,240],b2:[158,171,166,160,169,173,155,168,170,162,167,172]};

const manual={};let LEGS=[];
const IN_PLAY_EVS = new Set();
function build(){
  LEGS=[];EVENT_RAW={};EXTRA_LEGS={};ALL_LEGS_BY_ID={};IN_PLAY_EVS.clear();
  for(const k in LG)delete LG[k];for(const k in TM)delete TM[k];for(const k in EV)if(!(k in DEMO_EV))delete EV[k];
  if(live)return buildLive();
  Object.assign(EV,DEMO_EV);
  const add=(id,e,mkt,p0,o0,conf,why,x={})=>{
    const o=manual[id]||o0,sp=EV[e][0],mk=x.g||(mkt.startsWith('Mais')||mkt.startsWith('Menos')?'totals':'h2h'),side=mkt.startsWith('Menos')?'under':mkt.startsWith('Mais')?'over':'home';
    const cal=calibrate(p0,{sport:sp,market:mk,side,odd:o});
    const leg={id,e,g:mk,side,mkt,pBase:p0,p:cal.p,aiDelta:cal.delta,o,conf:clamp(conf+(manual[id]?10:0)+cal.confAdj,35,95),why,refSource:'Demo',...x};
    LEGS.push(leg);ALL_LEGS_BY_ID[id]=leg;
  };
  for(const[e,g]of Object.entries(BG)){const lg=114,miss=out&&e=='b1'?7:0,A=g.pace*(g.a[0]+g.b[1]-lg)/100-miss,B=g.pace*(g.b[0]+g.a[1]-lg)/100,risk=Math.abs(A-B)>11;
    add(e+'t',e,'Mais de '+g.line+' pontos',overN(A+B,17,g.line),1.88,65,`Projeção ${(A+B).toFixed(1)} (pace ${g.pace})`,{log:PREV[e],line:g.line,flag:risk});
    add(e+'w',e,'Vencedor '+EV[e][1],Phi((A-B)/12),e=='b1'?1.60:1.22,62,`Margem prevista ${(A-B).toFixed(1)}${risk?', risco de blowout':''}`,{flag:risk})}
  for(const[id,q]of Object.entries(PL)){if(out&&id=='p1')continue;const on=out&&id=='p2',min=q.min+(on?5:0),mu=min*q.rate*(on?1.1:1)*q.dvp,m=mu-q.log.reduce((s,v)=>s+v,0)/20,sd=Math.sqrt(q.log.reduce((s,v)=>s+(v+m-mu)**2,0)/19)+1;
    add(id,q.ev,q.n+' mais de '+q.line+' pontos',overN(mu,sd,q.line),q.o,on?55:72,`Média proj. ${mu.toFixed(1)}, mediana U20 ${median(q.log)}`,{log:q.log,line:q.line,pl:1})}
  for(const[e,f]of Object.entries(FB)){const[h,a]=f.xg,lh=(h[0]+a[1])/2,la=(a[0]+h[1])/2,d=dixonColes(lh,la),cl=.6*f.ref[1]+.4*f.team,w=`xG previsto ${lh.toFixed(2)} - ${la.toFixed(2)}`;
    add(e+'h',e,'Vitória '+EV[e][1],d.casa,f.o.casa,70,w);add(e+'o',e,'Mais de 2.5 golos',d.o25,f.o.o25,68,w,{line:2.5});add(e+'b',e,'Ambas marcam: sim',d.btts,f.o.btts,66,w);
    add(e+'c',e,'Mais de 4.5 cartões',overP(cl,4.5),f.o.cards,60,`Árbitro ${f.ref[0]}: λ cartões ${cl.toFixed(1)}`,{line:4.5});add(e+'k',e,'Mais de 9.5 cantos',overP(f.corn,9.5),f.o.corn,55,`λ cantos ${f.corn}`,{line:9.5})}
  for(const[e,t]of Object.entries(TN)){const m=match3(...t.spw),tired=t.min7.map(v=>v>360),pa=(m.win+elo(...t.elo))/2,why=`${t.surf}: Markov ${pc(m.win)}, Elo ${pc(elo(...t.elo))}`;
    [0,1].forEach(i=>add(e+i,e,'Vencedor '+EV[e][i+1],i?1-pa:pa,t.o[i],68,why,{flag:tired[i],o2:t.o[1-i]}));
    add(e+'g',e,'Mais de '+t.gl+' jogos',Object.entries(m.games).reduce((s,[g,p])=>s+(g>t.gl?p:0),0),t.go,60,why,{flag:tired.some(Boolean),line:t.gl})}
}

// ---------- Construtor das 5 combinadas ----------
let gen=0,onlyEV=false,noRisk=false,sgm=false;
function subsets(a,k,f=0,c=[],r=[]){if(c.length==k){r.push(c);return r}for(let i=f;i<a.length;i++){const l=a[i];if(c.some(x=>x.e==l.e&&(!sgm||x.mkt==l.mkt||x.g&&x.g==l.g&&x.e==l.e||x.e[0]=='t'&&x.mkt[0]==l.mkt[0])))continue;subsets(a,k,i+1,[...c,l],r)}return r}
const P = c => c.reduce((s,l)=>s*l.p,1), O = c => c.reduce((s,l)=>s*l.o,1);
function five(){
  const base=agentEligibleLegs().filter(l=>!IN_PLAY_EVS.has(l.e)&&(!onlyEV||ev(l.p,l.o)>0)&&(!noRisk||!l.flag)),used=new Set;
  const posAll=[...base].filter(l=>ev(l.p,l.o)>0).sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o));
  const posReal=posAll.filter(l=>l.p>=0.30&&l.o<=4.0&&l.refSource!=='Power De-Vig');
  const posFallback=base.filter(l=>l.p>=0.35&&l.o<=3.6&&ev(l.p,l.o)>=-0.025).sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o));
  const pos=posReal.length>=3?posReal:[...posReal,...posFallback.filter(x=>!posReal.includes(x))].slice(0,15);
  const multiPool=['B','F','T'].flatMap(s=>base.filter(l=>EV[l.e][0]==s&&l.p>.38&&l.o<=3.6).sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o)).slice(0,7));
  const max1Synth=c=>c.filter(l=>!l.derived).length>=Math.max(1,c.length-1);
  const riskCand=base.filter(l=>!l.derived&&l.p>=0.35&&l.o>=1.50&&l.o<=2.85);
  const riskBase=(riskCand.length>=6?riskCand:base.filter(l=>l.p>=0.26&&l.o<=3.2)).sort((a,b)=>(ev(b.p,b.o)+b.p*.15)-(ev(a.p,a.o)+a.p*.15)).slice(0,15);
  return[
    ['Conservadora',base.filter(l=>!l.flag&&l.conf>=58).sort((a,b)=>b.p-a.p).slice(0,10),[2],c=>P(c),c=>P(c)>=0.35&&O(c)<=4.0],
    ['Valor (+EV)',pos.slice(0,15),[2,3],c=>ev(P(c),O(c))*P(c)**.35,c=>P(c)>=0.10&&O(c)<=15.0&&max1Synth(c)],
    ['Basquetebol',base.filter(l=>EV[l.e][0]=='B'&&l.p>=.34).sort((a,b)=>ev(b.p,b.o)+b.p*.4-(ev(a.p,a.o)+a.p*.4)).slice(0,15),[2,3],c=>P(c)*(1+2*ev(P(c),O(c))),c=>P(c)>=0.14&&O(c)<=12.0],
    ['Multi-desporto',multiPool,[3],c=>new Set(c.map(l=>EV[l.e][0])).size*10+ev(P(c),O(c)),c=>P(c)>=0.12&&O(c)<=15.0],
    ['Arriscada',riskBase,[4,3],c=>O(c)*P(c)**.65,c=>P(c)>=0.04&&O(c)<=25.0&&max1Synth(c)]
  ].map(([n,pool,ks,score,ok],i)=>{
    const all=ks.flatMap(k=>subsets(pool,k)).filter(ok).sort((a,b)=>score(b)-score(a)).filter(c=>!used.has(c.map(l=>l.id).sort().join()));
    const c=all.length?all[gen%all.length]:null;if(c)used.add(c.map(l=>l.id).sort().join());return{n,c,i}
  });
}

// ---------- Banca manual ----------
const expandedBankBets = new Set();
let bank={start:100,bets:[]};try{bank=JSON.parse(localStorage.getItem('bq'))||bank}catch(e){}
const save=()=>{try{localStorage.setItem('bq',JSON.stringify(bank))}catch(e){}scheduleCloudPush();};
const cash=()=>bank.bets.reduce((s,b)=>s+(b.r==1?b.s*(b.o-1):b.r==0?-b.s:0),bank.start);
function reg(ids, fromSlip = false){
  const c=ids.split(',').map(i=>findLeg(i)).filter(Boolean);if(!c.length)return;
  const s=+prompt('Stake (€)',String(slipStake||1));if(!(s>0))return;
  const legs=c.map(l=>({
    mkt:l.mkt,
    home:EV[l.e]?.[1]||'',
    away:EV[l.e]?.[2]||'',
    sport:EV[l.e]?.[0]||'',
    league:LG[l.e]||'',
    odd:+l.o.toFixed(2),
    time:TM[l.e]||'',
    market:l.g||'',
    side:l.side||'',
    line:l.line??null,
    eventId:l.e||'',
  }));
  bank.bets.unshift({s,o:+O(c).toFixed(2),r:null,type:c.length>1?'Combinada':'Simples',sport:[...new Set(c.map(l=>SP[EV[l.e][0]]))].join('+'),mkt:c.map(l=>l.mkt).join(' | '),legs,createdAt:Date.now()});
  if(fromSlip){slipSel.clear();slipOpen=false}
  save();render();
}
function stats(a){const d=a.filter(b=>b.r!=null),st=d.reduce((s,b)=>s+b.s,0),pl=d.reduce((s,b)=>s+(b.r?b.s*(b.o-1):-b.s),0);let x=bank.start,top=x,dd=0;d.forEach(b=>{x+=b.r?b.s*(b.o-1):-b.s;top=Math.max(top,x);dd=Math.max(dd,(top-x)/top)});return`L/P ${pl.toFixed(2)}€, ROI ${st?pc(pl/st):'-'}, acerto ${d.length?pc(d.filter(b=>b.r).length/d.length):'-'}, drawdown ${pc(dd)}`}

// ---------- Parser Colar Rápido ----------
const norm = s => String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/,/g,'.').replace(/[^a-z0-9. ]/g,' ').replace(/\s+/g,' ').trim();
function jw(a,b){if(a==b)return 1;const w=Math.max(0,(Math.max(a.length,b.length)>>1)-1),ma=[],mb=[];for(let i=0;i<a.length;i++)for(let j=Math.max(0,i-w);j<Math.min(b.length,i+w+1);j++)if(!mb[j]&&a[i]==b[j]){ma[i]=mb[j]=1;break}const x=[...a].filter((_,i)=>ma[i]),y=[...b].filter((_,i)=>mb[i]),m=x.length;if(!m)return 0;const t=x.filter((c,i)=>c!=y[i]).length/2,j=(m/a.length+m/b.length+(m-t)/m)/3;let p=0;while(p<4&&a[p]&&a[p]==b[p])p++;return j+p*.1*(1-j)}
let msg='';
function parse(text){const L=text.split('\n').map(s=>s.trim()).filter(Boolean),N=L.map(norm);const found=Object.keys(EV).filter(e=>EV[e].slice(1).every(t=>N.some(l=>l.includes(norm(t))||jw(l,norm(t))>.9)));
if(found.length!=1){msg='Não identifiquei um único jogo. Cola o texto de um evento com os dois nomes.';return render()}
let n=0;const nums=s=>(s.match(/\d+(\.\d+)?/g)||[]).join();
L.forEach((l,i)=>{const m=l.match(/^(.*?)\s*(\d{1,2}[.,]\d{2})$/);if(!m)return;const label=norm(m[1]||L[i-1]||'');let best=null,sc=.86;LEGS.filter(x=>x.e==found[0]).forEach(x=>{const k=norm(x.mkt.replace(/^Vencedor |^Vitória /,'').replace('Ambas marcam: sim','ambas marcam sim'));const s=jw(label,k);if(s>sc&&nums(label)==nums(k)){sc=s;best=x}});if(best){manual[best.id]=+m[2].replace(',','.');n++}});
msg=`${EV[found[0]].slice(1).join(' - ')}: ${n} odds atualizadas.`;build();render()}

// ---------- Boletim flutuante (canto inferior esquerdo) ----------
const slipSel = new Set();
let slipOpen = false;
function renderSlip(){
  const c = [...slipSel].map(id=>findLeg(id)).filter(Boolean);
  const wrap = $('slip-wrap');
  if(!c.length){wrap.innerHTML='';slipOpen=false;return}
  const o=O(c),p=P(c),ce=ev(p,o);
  if(!slipOpen){
    wrap.innerHTML=`<button type="button" class="slip-fab" data-slip="toggle">🎟️ Boletim (${c.length}) · @${o.toFixed(2)}</button>`;
    return;
  }
  wrap.innerHTML=`<div class="slip-panel">
    <div class="slip-hd"><span>🎟️ Boletim (${c.length})</span><button type="button" class="icon-btn" data-slip="toggle">✕</button></div>
    <div class="slip-body">${c.map(l=>`<div class="slip-item"><div><b>${clean(l.mkt)}</b><div class="m">${clean(game(l.e))}${IN_PLAY_EVS.has(l.e)?' · <span class="live-pill in" style="font-size:10px;padding:0 6px"><span class="live-dot"></span> Ao vivo</span>':''}${l.derived?' · <span class="ai-chip">Modelo</span>':''}</div></div><div style="display:flex;align-items:center;gap:6px"><span class="odd-chip">@${l.o.toFixed(2)}</span><button type="button" class="icon-btn" data-o="${l.id}">✕</button></div></div>`).join('')}</div>
    <div class="slip-ft">
      <div class="row" style="margin:0"><span class="m">Odd total</span><b>@${o.toFixed(2)}</b></div>
      <div class="row" style="margin:0"><span class="m">Prob. ${pc(p)}</span><span class="badge ${ce>0?'b-ok':ce>=-.05?'b-fair':'b-bad'}">EV ${sgn(ce)}</span></div>
      <div class="stake-row"><span class="m">Stake (€) · Retorno pot. <b id="slipRet">${(slipStake*o).toFixed(2)}€</b></span><input id="slipStake" type="number" min="0.5" step="0.5" value="${slipStake}"></div>
      <button type="button" class="btn-sim" style="width:100%" data-a="simslip">🧪 Simular &amp; Avaliar</button>
      <div style="display:flex;gap:6px"><button type="button" class="btn-pri" style="flex:1" data-r="${c.map(l=>l.id)}" data-fromslip="1">Registar</button><button type="button" id="copySlipBtn" data-a="copyslip" title="Copiar boletim para WhatsApp/Telegram">📋 Copiar</button><button type="button" data-o="">Limpar</button></div>
    </div>
  </div>`;
  const stIn=$('slipStake');
  if(stIn){
    stIn.oninput=()=>{const v=+stIn.value;if(v>0){slipStake=v;const r=$('slipRet');if(r)r.textContent=(v*o).toFixed(2)+'€'}};
    stIn.onchange=()=>{const v=+stIn.value;if(v>0){slipStake=v;renderSlip()}};
  }
}

// ---------- Votos dos 5 Agentes sobre qualquer seleção (com forma recente e lesões) ----------
function agentVotesForLeg(l){
  const sp = EV[l.e][0];
  const c = evalLegContext(l);
  return getActiveAgents().filter(ag => {
    const s = ag.strategy || {};
    if (!(s.sports || ['B','F','T']).includes(sp)) return false;
    if (l.o < (s.minOdd ?? 1.2) || l.o > (s.maxOdd ?? 4)) return false;
    if (c.pAdj < (s.minProb ?? 0.35)) return false;
    if (c.evAdj < (s.minEdge ?? 0)) return false;
    if (c.ctx) {
      if (ag.id === 'conservador' && (c.fundScore < 52 || (c.backedForm != null && c.backedForm < 0.25) || c.backedInjScore >= 3.2)) return false;
      if ((ag.id === 'futebol' || ag.id === 'basket') && (c.fundScore < 48 || c.backedInjScore >= 4.2)) return false;
      if (ag.id === 'combinadas' && (c.fundScore < 50 || c.backedInjScore >= 3.5)) return false;
      if (ag.id === 'valor' && c.fundScore < 42) return false;
    }
    return true;
  });
}

// ---------- Interface Principal ----------
const TABS = ['Jogos','Ao Vivo','Resultados','Combinadas','+EV','Agentes','Banca'];
let tab='Jogos', gSport='', gLeague='', gToday=false, gSteam=false, gEV=false, gCons=false, gInj=false, gQuery='', gByVal=false, evFlt='';
let followMsg = '';
let SHADOW_OPEN_MAP = {};
function rebuildShadowOpenMap() {
  SHADOW_OPEN_MAP = {};
  for (const s of (shadowOdds || [])) {
    if (!s?.eventId || !(Number(s.odd) > 1.01)) continue;
    const k = `${s.eventId}:${s.market}:${s.side}:${s.line ?? ''}`;
    if (!SHADOW_OPEN_MAP[k]) SHADOW_OPEN_MAP[k] = Number(s.odd);
  }
}
function getSteamInfo(l) {
  if (!l || !l.e) return null;
  const k = `${l.e}:${l.g}:${l.side}:${l.line ?? ''}`;
  const openOdd = SHADOW_OPEN_MAP[k];
  if (!(openOdd > 1.05) || !(l.o > 1.01)) return null;
  const dropPct = (openOdd - l.o) / openOdd;
  if (dropPct < 0.05) return null;
  return {
    openOdd,
    dropPct,
    strong: dropPct >= 0.08,
    label: `📉 ${openOdd.toFixed(2)}→${l.o.toFixed(2)} (-${(dropPct * 100).toFixed(0)}%)`,
  };
}
function followAgentBets(agentId) {
  const ag = getActiveAgents().find(a => a.id === agentId);
  if (!ag) return;
  const { picks, tickets } = getActiveSim();
  const mine = [...tickets, ...picks].filter(x => (x.agentId || (x.legs ? 'combinadas' : 'valor')) === agentId && x.status === 'PENDING');
  const toCopy = mine.length ? mine : [pickDailyBetForAgent(ag, [...tickets, ...picks])].filter(Boolean);
  let added = 0;
  for (const x of toCopy) {
    if (bank.bets.some(b => b.refId && b.refId === x.id)) continue;
    const spLbl = x.legs ? [...new Set(x.legs.map(l => SP[l.sport] || l.sport))].join('+') : (SP[x.sport] || x.sport);
    const mktTxt = x.legs ? `${x.title}: ${x.legs.map(l => l.label).join(' | ')}` : `${x.home} - ${x.away}: ${x.label}`;
    const legs = x.legs
      ? x.legs.map(l => ({ mkt: l.label || l.mkt || '', home: l.home || '', away: l.away || '', sport: l.sport || '', league: l.league || '', odd: +(l.odd || l.o || 0), time: l.commenceTime || l.time || '', market: l.market || '', side: l.side || '', line: l.line ?? null, eventId: l.eventId || '' }))
      : [{ mkt: x.label || '', home: x.home || '', away: x.away || '', sport: x.sport || '', league: x.league || '', odd: +(x.odd || 0), time: x.commenceTime || '', market: x.market || '', side: x.side || '', line: x.line ?? null, eventId: x.eventId || '' }];
    bank.bets.unshift({
      s: +(x.stake || 5),
      o: +x.odd,
      r: null,
      type: x.legs ? 'Combinada' : 'Simples',
      sport: spLbl,
      mkt: mktTxt,
      legs,
      createdAt: Date.now(),
      refId: x.id,
      followedAgent: ag.id,
      agentLabel: `${ag.icon} ${ag.name}`,
    });
    added++;
  }
  save();
  followMsg = added ? `✓ Copiada(s) ${added} aposta(s) de ${ag.icon} ${ag.name} para a tua Banca!` : `Todas as apostas pendentes de ${ag.icon} ${ag.name} já estavam na tua Banca.`;
  tab = 'Banca';
  render();
}

// ---------- Resultados ao Vivo (só em direto) & Resultados Passados (+ odds vencedoras) ----------
const ESPN_LIVE_LEAGUES = [
  { path: 'basketball/nba', sport: 'B', league: 'NBA' },
  { path: 'soccer/por.1', sport: 'F', league: 'Primeira Liga' },
  { path: 'soccer/eng.1', sport: 'F', league: 'Premier League' },
  { path: 'soccer/eng.2', sport: 'F', league: 'Championship' },
  { path: 'soccer/esp.1', sport: 'F', league: 'La Liga' },
  { path: 'soccer/ita.1', sport: 'F', league: 'Serie A' },
  { path: 'soccer/ger.1', sport: 'F', league: 'Bundesliga' },
  { path: 'soccer/fra.1', sport: 'F', league: 'Ligue 1' },
  { path: 'soccer/bel.1', sport: 'F', league: 'Jupiler Pro League' },
  { path: 'soccer/ned.1', sport: 'F', league: 'Eredivisie' },
  { path: 'soccer/uefa.champions', sport: 'F', league: 'Champions League' },
  { path: 'soccer/uefa.europa', sport: 'F', league: 'Europa League' },
  { path: 'tennis/atp', sport: 'T', league: 'ATP' },
  { path: 'tennis/wta', sport: 'T', league: 'WTA' },
];
let liveScores = [], liveScoresAt = 0, liveScoresLoading = false;
const liveDetailCache = {};
let activeMatchId = null, activeMatchTab = 'stats';
let lvSport = '', lvQuery = '';
let shadowOdds = [];
const finishedOddsCache = {};
let finishedOddsLoading = false, pendingOddsReload = false;
let resSport = '', resUpsets = false, resWithOdds = false, resQuery = '';

function translateLiveStatus(st, clock, period, sport, dateIso) {
  const state = st?.state || 'pre';
  const raw = String(st?.shortDetail || st?.description || '').trim();
  if (state === 'in') {
    if (/halftime|ht/i.test(raw)) return 'Intervalo';
    if (sport === 'F') return clock ? String(clock) : raw || 'Ao vivo';
    if (sport === 'B') return period ? `Q${period}${clock ? ' · ' + clock : ''}` : (raw || 'Ao vivo');
    if (sport === 'T') return period ? `Set ${period}` : 'Em jogo';
    return raw || 'Ao vivo';
  }
  if (state === 'post') {
    if (/\bot\b|extra|aet|pen/i.test(raw)) return 'Final (Prol.)';
    return 'Final';
  }
  return dateIso ? whenShort(dateIso) : (raw || 'Agendado');
}

function parseEspnEvent(ev, meta) {
  const out = [];
  const comps = [
    ...(ev?.competitions || []),
    ...(ev?.groupings || []).flatMap(g => g?.competitions || []),
  ];
  for (const comp of comps) {
    const cs = comp?.competitors || [];
    if (cs.length !== 2) continue;
    const home = cs.find(c => c.homeAway === 'home') || cs[0];
    const away = cs.find(c => c.homeAway === 'away') || cs[1];
    const nameOf = c => c?.team?.shortDisplayName || c?.team?.displayName || c?.athlete?.displayName || c?.athlete?.fullName || '';
    const lsH = (home?.linescores || []).map(x => x?.value ?? x?.displayValue).filter(x => x !== undefined && x !== null && x !== '');
    const lsA = (away?.linescores || []).map(x => x?.value ?? x?.displayValue).filter(x => x !== undefined && x !== null && x !== '');
    let hSc = home?.score != null && home.score !== '' ? String(home.score) : '';
    let aSc = away?.score != null && away.score !== '' ? String(away.score) : '';
    if (meta.sport === 'T' && (!hSc || !aSc) && lsH.length && lsA.length) {
      let sh = 0, sa = 0;
      const n = Math.min(lsH.length, lsA.length);
      for (let i = 0; i < n; i++) {
        const vh = +lsH[i], va = +lsA[i];
        if (vh > va) sh++; else if (va > vh) sa++;
      }
      hSc = String(sh); aSc = String(sa);
    }
    const st = comp?.status?.type || ev?.status?.type || {};
    const state = st.state || (st.completed ? 'post' : 'pre');
    const dateIso = comp?.date || ev?.date || '';
    const hName = nameOf(home), aName = nameOf(away);
    if (!hName || !aName) continue;
    const hWin = typeof home?.winner === 'boolean' ? home.winner : (state === 'post' && hSc !== '' && aSc !== '' && +hSc > +aSc);
    const aWin = typeof away?.winner === 'boolean' ? away.winner : (state === 'post' && hSc !== '' && aSc !== '' && +aSc > +hSc);
    const hTeamId = String(home?.team?.id || '');
    const aTeamId = String(away?.team?.id || '');
    const quickDetails = (comp?.details || []).map(dt => {
      const tt = String(dt?.type?.text || '');
      const tId = String(dt?.team?.id || '');
      const side = (hTeamId && tId === hTeamId) ? 'home' : ((aTeamId && tId === aTeamId) ? 'away' : '');
      const pl = dt?.athletesInvolved?.[0]?.displayName || dt?.athletesInvolved?.[0]?.shortName || '';
      const clk = String(dt?.clock?.displayValue || '').trim();
      let kind = '';
      if (dt?.scoringPlay || /\bgoal\b|penalty.*scored/i.test(tt)) {
        kind = (dt?.ownGoal || /own goal/i.test(tt)) ? 'og' : ((dt?.penaltyKick || /penalty/i.test(tt)) ? 'pen' : 'goal');
      } else if (/second yellow/i.test(tt) || dt?.redCard || /red card/i.test(tt)) {
        kind = 'red';
      } else if (dt?.yellowCard || /yellow card/i.test(tt)) {
        kind = 'yellow';
      }
      if (!kind) return null;
      return { clock: clk, side, player: pl, kind, text: tt };
    }).filter(Boolean);
    out.push({
      id: `${meta.path}:${comp?.id || ev?.id || hName + '_' + aName}`,
      espnPath: meta.path,
      espnEventId: String(ev?.id || comp?.id || ''),
      sport: meta.sport,
      league: meta.league,
      home: hName,
      away: aName,
      homeTeamId: hTeamId,
      awayTeamId: aTeamId,
      homeLogo: home?.team?.logo || home?.team?.logos?.[0]?.href || '',
      awayLogo: away?.team?.logo || away?.team?.logos?.[0]?.href || '',
      homeScore: hSc,
      awayScore: aSc,
      state,
      statusText: translateLiveStatus(st, comp?.status?.displayClock, comp?.status?.period, meta.sport, dateIso),
      date: dateIso,
      venue: comp?.venue?.fullName || '',
      lsH,
      lsA,
      homeWinner: hWin,
      awayWinner: aWin,
      quickDetails,
    });
  }
  return out;
}

function amToDec(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'string' && /even|ev/i.test(raw)) return 2.0;
  const n = Number(String(raw).replace(/[^\d.+-]/g, ''));
  if (!Number.isFinite(n) || n === 0) return null;
  if (Math.abs(n) < 15 && n > 1) return +n.toFixed(2);
  return n > 0 ? +(1 + n / 100).toFixed(2) : +(1 + 100 / Math.abs(n)).toFixed(2);
}
function parseSpreadNum(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(String(raw).replace(/[^\d.+-]/g, ''));
  return Number.isFinite(n) ? n : null;
}
function parseTotalLine(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(String(raw).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}
function gradeShadowOddsForMatch(m) {
  if (!shadowOdds.length || m.state !== 'post' || m.homeScore === '' || m.awayScore === '') return null;
  const hs = +m.homeScore, as = +m.awayScore;
  if (!Number.isFinite(hs) || !Number.isFinite(as)) return null;
  const isT = m.sport === 'T';
  const matched = shadowOdds.filter(s =>
    (!m.sport || s.sport === m.sport) &&
    ((teamTokensMatch(s.home, m.home, isT) && teamTokensMatch(s.away, m.away, isT)) ||
     (teamTokensMatch(s.home, m.away, isT) && teamTokensMatch(s.away, m.home, isT)))
  );
  if (!matched.length) return null;
  const swapped = matched.length > 0 && teamTokensMatch(matched[0].home, m.away, isT) && !teamTokensMatch(matched[0].home, m.home, isT);
  const winners = [], refs = [];
  let maxWinOdd = 0;
  for (const s of matched) {
    const o = +s.odd;
    if (!(o > 1)) continue;
    const hVal = swapped ? as : hs, aVal = swapped ? hs : as;
    let won = false;
    if (s.market === 'h2h') {
      if (s.side === 'home') refs.push(`1 @${o.toFixed(2)}`);
      else if (s.side === 'draw') refs.push(`X @${o.toFixed(2)}`);
      else if (s.side === 'away') refs.push(`2 @${o.toFixed(2)}`);
      won = (s.side === 'home' && hVal > aVal) || (s.side === 'away' && aVal > hVal) || (s.side === 'draw' && hVal === aVal);
    } else if (s.market === 'totals' && s.line != null) {
      const tot = hVal + aVal, ln = +s.line;
      won = (s.side === 'over' && tot > ln) || (s.side === 'under' && tot < ln);
    } else if (s.market === 'spreads' && s.line != null) {
      const ln = +s.line;
      won = (s.side === 'home' && hVal + ln > aVal) || (s.side === 'away' && aVal + ln > hVal);
    }
    if (won) {
      if (o > maxWinOdd) maxWinOdd = o;
      winners.push({ label: s.label, odd: o, isSurprise: o >= 2.6 });
    }
  }
  if (!winners.length) return null;
  return {
    loaded: true,
    source: 'Mercado EU (Shadow)',
    winners: winners.slice(0, 5),
    refText: refs.length ? `Pré-jogo: ${[...new Set(refs)].join(' · ')}` : '',
    maxWinOdd,
  };
}
function extractWinningOddsFromPickcenter(m, pc) {
  if (!pc || m.homeScore === '' || m.awayScore === '') return { loaded: true, source: '', winners: [], refText: '', maxWinOdd: 0 };
  const hs = +m.homeScore, as = +m.awayScore;
  if (!Number.isFinite(hs) || !Number.isFinite(as)) return { loaded: true, source: '', winners: [], refText: '', maxWinOdd: 0 };
  const hDec = amToDec(pc?.moneyline?.home?.close?.odds ?? pc?.moneyline?.home?.open?.odds ?? pc?.homeTeamOdds?.moneyLine);
  const aDec = amToDec(pc?.moneyline?.away?.close?.odds ?? pc?.moneyline?.away?.open?.odds ?? pc?.awayTeamOdds?.moneyLine);
  const dDec = amToDec(pc?.moneyline?.draw?.close?.odds ?? pc?.moneyline?.draw?.open?.odds ?? pc?.drawOdds?.moneyLine);
  const winners = [];
  const refs = [];
  if (hDec) refs.push(`1 @${hDec.toFixed(2)}`);
  if (dDec) refs.push(`X @${dDec.toFixed(2)}`);
  if (aDec) refs.push(`2 @${aDec.toFixed(2)}`);

  if (hs > as && hDec) winners.push({ label: `Vencedor ${m.home}`, odd: hDec, isSurprise: hDec >= 2.6 });
  else if (as > hs && aDec) winners.push({ label: `Vencedor ${m.away}`, odd: aDec, isSurprise: aDec >= 2.6 });
  else if (hs === as && dDec) winners.push({ label: 'Empate', odd: dDec, isSurprise: dDec >= 2.6 });

  const ouLine = parseTotalLine(pc?.total?.over?.close?.line ?? pc?.total?.over?.open?.line ?? pc?.overUnder);
  const oDec = amToDec(pc?.total?.over?.close?.odds ?? pc?.total?.over?.open?.odds ?? pc?.overOdds);
  const uDec = amToDec(pc?.total?.under?.close?.odds ?? pc?.total?.under?.open?.odds ?? pc?.underOdds);
  const unit = m.sport === 'F' ? 'golos' : (m.sport === 'B' ? 'pontos' : 'jogos');
  if (ouLine != null) {
    const tot = hs + as;
    if (tot > ouLine && oDec) winners.push({ label: `Mais de ${ouLine} ${unit}`, odd: oDec, isSurprise: oDec >= 2.6 });
    else if (tot < ouLine && uDec) winners.push({ label: `Menos de ${ouLine} ${unit}`, odd: uDec, isSurprise: uDec >= 2.6 });
  }

  const hSpLine = parseSpreadNum(pc?.pointSpread?.home?.close?.line ?? pc?.pointSpread?.home?.open?.line ?? pc?.spread);
  const hSpDec = amToDec(pc?.pointSpread?.home?.close?.odds ?? pc?.pointSpread?.home?.open?.odds ?? pc?.homeTeamOdds?.spreadOdds);
  const aSpLine = parseSpreadNum(pc?.pointSpread?.away?.close?.line ?? pc?.pointSpread?.away?.open?.line ?? (hSpLine != null ? -hSpLine : null));
  const aSpDec = amToDec(pc?.pointSpread?.away?.close?.odds ?? pc?.pointSpread?.away?.open?.odds ?? pc?.awayTeamOdds?.spreadOdds);
  const fmtLn = v => (v > 0 ? '+' + v : String(v));
  if (hSpLine != null && hSpDec && hs + hSpLine > as) {
    winners.push({ label: `${m.home} (${fmtLn(hSpLine)})`, odd: hSpDec, isSurprise: hSpDec >= 2.6 });
  } else if (aSpLine != null && aSpDec && as + aSpLine > hs) {
    winners.push({ label: `${m.away} (${fmtLn(aSpLine)})`, odd: aSpDec, isSurprise: aSpDec >= 2.6 });
  }

  const maxWinOdd = winners.reduce((mx, w) => Math.max(mx, w.odd), 0);
  const prov = pc?.provider?.name ? `${pc.provider.name} (ESPN)` : 'ESPN';
  return { loaded: true, source: winners.length ? prov : '', winners, refText: refs.length ? `Pré-jogo: ${refs.join(' · ')}` : '', maxWinOdd };
}

async function fetchOneFinishedOdd(m) {
  const sh = gradeShadowOddsForMatch(m);
  if (sh && sh.winners.length) { finishedOddsCache[m.id] = sh; return; }
  if (!m.espnPath || !m.espnEventId || m.sport === 'T') {
    finishedOddsCache[m.id] = { loaded: true, source: '', winners: [], refText: '', maxWinOdd: 0 };
    return;
  }
  try {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${m.espnPath}/summary?event=${m.espnEventId}`, { cache: 'default' });
    if (!r.ok) { finishedOddsCache[m.id] = { loaded: true, source: '', winners: [], refText: '', maxWinOdd: 0 }; return; }
    const d = await r.json();
    const pc = d?.pickcenter?.[0] || null;
    finishedOddsCache[m.id] = extractWinningOddsFromPickcenter(m, pc);
  } catch (e) {
    finishedOddsCache[m.id] = { loaded: true, source: '', winners: [], refText: '', maxWinOdd: 0 };
  }
}

async function loadFinishedOddsForVisible(limit = 24) {
  if (finishedOddsLoading) { pendingOddsReload = true; return; }
  const targets = liveScores
    .filter(m => m.state === 'post' && (!resSport || m.sport === resSport) && !finishedOddsCache[m.id])
    .slice(0, limit);
  if (!targets.length) return;
  finishedOddsLoading = true;
  if (tab === 'Resultados') render();
  try {
    for (let i = 0; i < targets.length; i += 6) {
      await Promise.allSettled(targets.slice(i, i + 6).map(fetchOneFinishedOdd));
      if (tab === 'Resultados') render();
    }
  } finally {
    finishedOddsLoading = false;
    if (tab === 'Resultados') render();
    if (pendingOddsReload) {
      pendingOddsReload = false;
      loadFinishedOddsForVisible(24);
    }
  }
}

async function loadSingleFinishedOdd(matchId) {
  const m = liveScores.find(x => x.id === matchId);
  if (!m) return;
  await fetchOneFinishedOdd(m);
  if (tab === 'Resultados') render();
}

function dateKeyDaysAgo(n) {
  return new Date(Date.now() - n * 864e5).toISOString().slice(0, 10).replaceAll('-', '');
}

const EUROLEAGUE_LIVE_URL = 'https://feeds.incrowdsports.com/provider/euroleague-feeds/v2/competitions/E/seasons/E2026/games?limit=400';

function parseEuroleagueGames(data) {
  const now = Date.now();
  const minT = now - 7 * 864e5;
  const maxT = now + 3 * 864e5;
  const out = [];
  for (const g of (data?.data || [])) {
    if (!g?.home?.name || !g?.away?.name || !g?.date) continue;
    const t = Date.parse(g.date);
    if (!Number.isFinite(t)) continue;
    const st = String(g.status || '').toLowerCase();
    const isLive = st === 'live';
    const isPost = st === 'result' || Boolean(g.played);
    if (!isLive && (t < minT || t > maxT)) continue;
    const state = isLive ? 'in' : (isPost ? 'post' : 'pre');
    const qKeys = ['q1', 'q2', 'q3', 'q4', 'ot1', 'ot2', 'ot3'];
    const hq = g.home.quarters || {}, aq = g.away.quarters || {};
    const lsH = [], lsA = [];
    for (const k of qKeys) {
      const hv = hq[k], av = aq[k];
      if (hv == null && av == null) continue;
      if (k.startsWith('ot') && (Number(hv) === 0 && Number(av) === 0)) continue;
      if (isLive && Number(hv) === 0 && Number(av) === 0 && lsH.length >= 1) break;
      lsH.push(Number(hv) || 0);
      lsA.push(Number(av) || 0);
    }
    const qNum = Math.min(4, Math.max(1, lsH.length));
    const statusText = isLive
      ? `${lsH.length > 4 ? 'OT' : 'Q' + qNum}${g.minute ? ' · ' + g.minute : ''}`
      : (isPost ? 'Final' : whenShort(g.date));
    const hs = Number(g.home.score) || 0;
    const as = Number(g.away.score) || 0;
    out.push({
      id: `euroleague:${g.id}`,
      espnPath: '',
      espnEventId: '',
      sport: 'B',
      league: 'EuroLeague',
      home: String(g.home.name),
      away: String(g.away.name),
      homeLogo: g.home?.imageUrls?.crest || '',
      awayLogo: g.away?.imageUrls?.crest || '',
      homeScore: state === 'pre' ? '' : String(hs),
      awayScore: state === 'pre' ? '' : String(as),
      state,
      statusText,
      date: g.date,
      venue: g.venue?.name || '',
      lsH: state === 'pre' ? [] : lsH,
      lsA: state === 'pre' ? [] : lsA,
      homeWinner: isPost && hs > as,
      awayWinner: isPost && as > hs,
    });
  }
  return out;
}

async function fetchLiveScores(manualRefresh = false) {
  if (liveScoresLoading) return;
  liveScoresLoading = true;
  if (manualRefresh && (tab === 'Ao Vivo' || tab === 'Resultados')) render();
  try {
    const extraFeeds = [
      { path: 'basketball/nba', sport: 'B', league: 'NBA', days: [1, 2, 3] },
      { path: 'soccer/eng.1', sport: 'F', league: 'Premier League', days: [2, 3] },
      { path: 'soccer/por.1', sport: 'F', league: 'Primeira Liga', days: [2, 3] },
      { path: 'soccer/esp.1', sport: 'F', league: 'La Liga', days: [2, 3] },
    ];
    const tasks = [
      ...ESPN_LIVE_LEAGUES.map(meta => ({ meta, url: `https://site.api.espn.com/apis/site/v2/sports/${meta.path}/scoreboard` })),
      ...extraFeeds.flatMap(f => f.days.map(d => ({
        meta: { path: f.path, sport: f.sport, league: f.league },
        url: `https://site.api.espn.com/apis/site/v2/sports/${f.path}/scoreboard?dates=${dateKeyDaysAgo(d)}`,
      }))),
    ];
    const euPromise = fetch(EUROLEAGUE_LIVE_URL, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => (d ? parseEuroleagueGames(d) : []))
      .catch(() => []);
    const [results, euGames] = await Promise.all([
      Promise.allSettled(
        tasks.map(async ({ meta, url }) => {
          const r = await fetch(url, { cache: 'no-store' });
          if (!r.ok) return [];
          const d = await r.json();
          const lgLogos = d?.leagues?.[0]?.logos || [];
          if (lgLogos.length) {
            const defUrl = lgLogos.find(x => !(x.rel || []).includes('dark'))?.href || lgLogos[0]?.href || '';
            const darkUrl = lgLogos.find(x => (x.rel || []).includes('dark'))?.href || defUrl;
            const k = norm(meta.league || d?.leagues?.[0]?.name || '');
            if (k && (defUrl || darkUrl)) DYNAMIC_LEAGUE_LOGOS[k] = { light: defUrl, dark: darkUrl };
          }
          return (d?.events || []).flatMap(ev => parseEspnEvent(ev, meta));
        })
      ),
      euPromise,
    ]);
    const map = new Map();
    for (const res of results) {
      if (res.status !== 'fulfilled') continue;
      for (const m of res.value) map.set(m.id, m);
    }
    for (const m of euGames) map.set(m.id, m);
    const merged = [...map.values()];

    // Garantir que qualquer jogo de odds.json já iniciado (0–150 min) aparece em Ao Vivo mesmo sem feed de placar
    const now = Date.now();
    for (const g of (live?.events || [])) {
      const t = Date.parse(g.commence_time);
      const ageMin = (now - t) / 60000;
      if (!(ageMin >= 0 && ageMin <= 150)) continue;
      const sp = g.sport_key[0] === 's' ? 'F' : (g.sport_key[0] === 'b' ? 'B' : 'T');
      const isT = sp === 'T';
      const exists = merged.some(m =>
        m.sport === sp &&
        ((teamTokensMatch(m.home, g.home_team, isT) && teamTokensMatch(m.away, g.away_team, isT)) ||
         (teamTokensMatch(m.home, g.away_team, isT) && teamTokensMatch(m.away, g.home_team, isT)))
      );
      if (!exists) {
        merged.push({
          id: `odds_live:${g.id}`,
          espnPath: '',
          espnEventId: '',
          sport: sp,
          league: g.sport_title || SP[sp],
          home: g.home_team,
          away: g.away_team,
          homeScore: '',
          awayScore: '',
          state: 'in',
          statusText: `Em curso (${Math.max(1, Math.round(ageMin))} min)`,
          date: g.commence_time,
          venue: '',
          lsH: [],
          lsA: [],
          homeWinner: false,
          awayWinner: false,
          noScoreFeed: true,
        });
      }
    }

    const order = { in: 0, post: 1, pre: 2 };
    liveScores = merged.sort((a, b) => {
      const oa = order[a.state] ?? 3, ob = order[b.state] ?? 3;
      if (oa !== ob) return oa - ob;
      const ta = Date.parse(a.date || 0) || 0, tb = Date.parse(b.date || 0) || 0;
      return a.state === 'post' ? tb - ta : ta - tb;
    });
    liveScoresAt = Date.now();
    rebuildTeamLogos();
  } catch (e) {
    // manter últimos resultados em memória
  } finally {
    liveScoresLoading = false;
    if (live) build();
    runBankAutoSettle(false);
    updateAiSub();
    if (tab === 'Ao Vivo' || tab === 'Resultados' || tab === 'Jogos' || tab === 'Agentes' || tab === 'Banca') render();
    if (tab === 'Resultados') loadFinishedOddsForVisible(24);
    if ($('dlg')?.open && activeMatchId) {
      const activeM = liveScores.find(x => x.id === activeMatchId);
      if (activeM && activeM.state === 'in') openLiveMatchModal(activeMatchId, true, true);
    }
  }
}

function normMatchName(s) {
  return norm(s)
    .replace(/milano/g, 'milan')
    .replace(/munich/g, 'munchen')
    .replace(/\b(kk|bc|fc|cb|as|sk|bk|saski|pallacanestro|basketball|basket|club|de|the|meridianbet|mozzart|bet|fuzul|aktor|playtika|rapyd|kosner|ea7|emporio|armani|vitoria|gasteiz|belgrade|istanbul|athens|piraeus|kaunas|tel|aviv)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamTokensMatch(a, b, isTennis) {
  const na = isTennis ? norm(a) : normMatchName(a);
  const nb = isTennis ? norm(b) : normMatchName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const A = na.split(' ').filter(w => w.length >= 2);
  const B = nb.split(' ').filter(w => w.length >= 2);
  if (!A.length || !B.length) return false;
  if (isTennis) return A.at(-1) === B.at(-1);
  return A.some(w => w.length >= 4 && B.includes(w)) || B.some(w => w.length >= 4 && A.includes(w));
}

function findLiveScoreForMatch(home, away, sport) {
  if (!liveScores.length || !home || !away) return null;
  const isT = sport === 'T';
  return liveScores.find(m =>
    (m.state === 'in' || m.state === 'post') &&
    (!sport || m.sport === sport) &&
    ((teamTokensMatch(m.home, home, isT) && teamTokensMatch(m.away, away, isT)) ||
     (teamTokensMatch(m.home, away, isT) && teamTokensMatch(m.away, home, isT)))
  ) || null;
}

function renderScoreCard(m, includeWinningOdds = false) {
  const cls = m.state === 'in' ? 'is-live' : (m.state === 'post' ? 'is-post' : '');
  const stBadge = m.state === 'in'
    ? `<span class="badge b-bad"><span class="live-dot"></span> ${clean(m.statusText)}</span>`
    : `<span class="badge b-ok">🏁 ${clean(m.statusText)}</span>`;
  const hCls = m.state === 'post' ? (m.homeWinner ? 'win' : 'lose') : '';
  const aCls = m.state === 'post' ? (m.awayWinner ? 'win' : 'lose') : '';
  const lblSplit = m.sport === 'B' ? 'Q' : (m.sport === 'T' ? 'S' : 'P');
  const splitsHtml = (m.lsH.length && m.lsA.length && m.lsH.length === m.lsA.length)
    ? `<div class="lcard-splits">${m.lsH.map((vh, i) => `<span>${lblSplit}${i + 1}: <b>${clean(vh)}-${clean(m.lsA[i])}</b></span>`).join('')}</div>`
    : '';
  let winOddsHtml = '';
  if (includeWinningOdds) {
    const info = finishedOddsCache[m.id];
    const hs = +m.homeScore, as = +m.awayScore;
    const derivedTags = [];
    if (m.sport === 'F' && Number.isFinite(hs) && Number.isFinite(as)) {
      derivedTags.push(hs > 0 && as > 0 ? 'BTTS Sim' : 'BTTS Não');
      derivedTags.push(hs + as > 2.5 ? '+2.5 golos' : '-2.5 golos');
    }
    if (!info) {
      winOddsHtml = `<div class="win-odds-box"><div class="row" style="margin:0"><span class="m">${finishedOddsLoading ? '⏳ A carregar odds vencedoras...' : 'Odds de fecho por carregar'}</span>${!finishedOddsLoading ? `<button type="button" class="icon-btn" data-loadodd="${clean(m.id)}">🔍 Ver odds</button>` : ''}</div></div>`;
    } else if (info.winners && info.winners.length) {
      winOddsHtml = `<div class="win-odds-box">
        <div class="row" style="margin:0"><span class="m" style="font-weight:700;color:var(--ink2)">🏆 Odds que ganharam</span><span class="m" style="font-size:11px">${clean(info.source)}</span></div>
        <div class="win-odds-list">
          ${info.winners.map(w => `<span class="win-odd-pill ${w.isSurprise ? 'upset' : ''}">${w.isSurprise ? '🔥 ' : '✓ '}${clean(w.label)} <b>@${w.odd.toFixed(2)}</b></span>`).join('')}
          ${derivedTags.map(t => `<span class="win-odd-pill meta">${t}</span>`).join('')}
        </div>
        ${info.refText ? `<div class="pre-odds-ref">${clean(info.refText)}</div>` : ''}
      </div>`;
    } else {
      const winnerTxt = m.homeWinner ? m.home : (m.awayWinner ? m.away : (hs === as ? 'Empate' : '—'));
      winOddsHtml = `<div class="win-odds-box">
        <div class="win-odds-list"><span class="win-odd-pill meta">🏆 ${clean(winnerTxt)}</span>${derivedTags.map(t => `<span class="win-odd-pill meta">${t}</span>`).join('')}</div>
        <div class="pre-odds-ref">Sem odds de fecho publicadas na ESPN para este jogo.</div>
      </div>`;
    }
  }
  const quickPills = (m.sport === 'F' && m.state === 'in' && (m.quickDetails || []).length)
    ? (() => {
        const key = m.quickDetails.filter(d => d.kind === 'goal' || d.kind === 'pen' || d.kind === 'og' || d.kind === 'red').slice(-4);
        if (!key.length) return '';
        return `<div class="lcard-quick">${key.map(d => {
          const ic = d.kind === 'red' ? '🟥' : '⚽';
          const tag = d.kind === 'pen' ? ' (P)' : (d.kind === 'og' ? ' (AG)' : '');
          return `<span>${ic} ${d.clock ? clean(d.clock) + ' ' : ''}${clean(d.player || '')}${tag}</span>`;
        }).join('')}</div>`;
      })()
    : '';
  const footLbl = m.sport === 'F'
    ? '📊 Ver estatísticas, marcadores, cartões & onzes →'
    : (m.sport === 'B' ? '📊 Ver estatísticas & boxscore de jogadores →' : '📊 Ver detalhes do jogo →');
  return `<article class="lcard ${cls} clickable" data-livematch="${clean(m.id)}" role="button" tabindex="0">
    <div class="lcard-top">
      <div class="gcard-meta"><span class="tag ${m.sport}">${ICO[m.sport]} ${SP[m.sport]}</span><span class="lg-tag">${leagueLogoHtml(m.league,'',15)}${clean(m.league)}</span>${m.state === 'post' && m.date ? `<span class="m">${whenShort(m.date)}</span>` : ''}</div>
      ${stBadge}
    </div>
    <div class="lcard-teams">
      <div class="lcard-row ${hCls}"><span class="team-inline">${teamLogoHtml(m.home, m.sport, m.homeLogo, 18)}${clean(m.home)}</span><span class="sc">${m.noScoreFeed || m.homeScore === '' ? '—' : clean(m.homeScore)}</span></div>
      <div class="lcard-row ${aCls}"><span class="team-inline">${teamLogoHtml(m.away, m.sport, m.awayLogo, 18)}${clean(m.away)}</span><span class="sc">${m.noScoreFeed || m.awayScore === '' ? '—' : clean(m.awayScore)}</span></div>
    </div>
    ${splitsHtml}
    ${quickPills}
    ${winOddsHtml}
    ${m.venue ? `<div class="m" style="font-size:11px">🏟️ ${clean(m.venue)}</div>` : ''}
    <div class="lcard-foot">${footLbl}</div>
  </article>`;
}

// ---------- Match Center (Ao Vivo & Resultados) ----------
function mcStatVal(statsArr, name) {
  const f = (statsArr || []).find(s => s.name === name);
  return f ? String(f.displayValue ?? f.value ?? '').trim() : '';
}
function mcStatNum(raw) {
  const m = String(raw || '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
}
function parseMatchSummary(m, sum) {
  const hdrComp = sum?.header?.competitions?.[0];
  let homeScore = m.homeScore, awayScore = m.awayScore, statusText = m.statusText;
  let lsH = m.lsH || [], lsA = m.lsA || [], state = m.state;
  if (hdrComp?.competitors?.length === 2) {
    const hC = hdrComp.competitors.find(c => c.homeAway === 'home') || hdrComp.competitors[0];
    const aC = hdrComp.competitors.find(c => c.homeAway === 'away') || hdrComp.competitors[1];
    if (hC?.score != null && hC.score !== '') homeScore = String(hC.score);
    if (aC?.score != null && aC.score !== '') awayScore = String(aC.score);
    const hl = (hC?.linescores || []).map(x => x?.value ?? x?.displayValue).filter(x => x != null && x !== '');
    const al = (aC?.linescores || []).map(x => x?.value ?? x?.displayValue).filter(x => x != null && x !== '');
    if (hl.length && hl.length === al.length) { lsH = hl; lsA = al; }
    const st = hdrComp.status?.type;
    if (st) {
      state = st.state || state;
      statusText = translateLiveStatus(st, hdrComp.status?.displayClock, hdrComp.status?.period, m.sport, m.date);
    }
  }

  const bt = sum?.boxscore?.teams || [];
  const hTeamBox = bt.find(t => t.homeAway === 'home' || (m.homeTeamId && String(t.team?.id) === m.homeTeamId)) || bt[0] || null;
  const aTeamBox = bt.find(t => t !== hTeamBox && (t.homeAway === 'away' || (m.awayTeamId && String(t.team?.id) === m.awayTeamId))) || bt.find(t => t !== hTeamBox) || null;
  const hS = hTeamBox?.statistics || [];
  const aS = aTeamBox?.statistics || [];
  const stats = [];
  const pushStat = (label, key, opts = {}) => {
    const hv = mcStatVal(hS, key), av = mcStatVal(aS, key);
    if (!hv && !av) return;
    let hDisp = hv || '0', aDisp = av || '0';
    let hNum = mcStatNum(hv), aNum = mcStatNum(av);
    if (opts.suffix) { hDisp += opts.suffix; aDisp += opts.suffix; }
    if (opts.pctKey) {
      const hp = mcStatVal(hS, opts.pctKey), ap = mcStatVal(aS, opts.pctKey);
      if (hp) { hDisp = `${hDisp} (${hp}%)`; hNum = mcStatNum(hp); }
      if (ap) { aDisp = `${aDisp} (${ap}%)`; aNum = mcStatNum(ap); }
    }
    if (opts.totalKey) {
      const ht = mcStatVal(hS, opts.totalKey), at = mcStatVal(aS, opts.totalKey);
      if (ht) {
        const hp = +ht > 0 ? Math.round((hNum / +ht) * 100) : 0;
        hDisp = opts.hidePct ? `${hDisp}/${ht}` : `${hDisp}/${ht} (${hp}%)`;
      }
      if (at) {
        const ap = +at > 0 ? Math.round((aNum / +at) * 100) : 0;
        aDisp = opts.hidePct ? `${aDisp}/${at}` : `${aDisp}/${at} (${ap}%)`;
      }
    }
    if (opts.splitKeys) {
      const [ok, dk] = opts.splitKeys;
      const ho = mcStatVal(hS, ok), hd = mcStatVal(hS, dk);
      const ao = mcStatVal(aS, ok), ad = mcStatVal(aS, dk);
      if (ho !== '' && hd !== '') hDisp = `${hDisp} (${ho}/${hd})`;
      if (ao !== '' && ad !== '') aDisp = `${aDisp} (${ao}/${ad})`;
    }
    stats.push({ label, hDisp, aDisp, hNum: Math.max(0, hNum), aNum: Math.max(0, aNum) });
  };

  const scorers = { home: [], away: [] };
  const cards = { home: [], away: [] };
  const timeline = [];
  const rosters = { home: null, away: null };
  const leaders = { home: [], away: [] };
  const boxPlayers = [];

  if (m.sport === 'F') {
    pushStat('Posse de bola', 'possessionPct', { suffix: '%' });
    pushStat('Remates totais', 'totalShots');
    pushStat('Remates à baliza', 'shotsOnTarget');
    pushStat('Cantos', 'wonCorners');
    pushStat('Faltas', 'foulsCommitted');
    pushStat('Cartões amarelos', 'yellowCards');
    pushStat('Cartões vermelhos', 'redCards');
    pushStat('Foras de jogo', 'offsides');
    pushStat('Defesas (GR)', 'saves');
    pushStat('Passes certos', 'accuratePasses', { totalKey: 'totalPasses' });
    pushStat('Remates bloqueados', 'blockedShots');
    pushStat('Desarmes ganhos', 'effectiveTackles', { totalKey: 'totalTackles', hidePct: true });
    pushStat('Interceções', 'interceptions');
    pushStat('Cortes defensivos', 'effectiveClearance');

    const ke = Array.isArray(sum?.keyEvents) && sum.keyEvents.length ? sum.keyEvents : null;
    if (ke) {
      for (const k of ke) {
        const typeText = String(k?.type?.text || '').trim();
        const rawText = String(k?.text || k?.shortText || '').trim();
        if (/^(kickoff|start delay|end delay|start 2nd half|halftime|end regular time|start extra time|end extra time)$/i.test(typeText)) continue;
        const tId = String(k?.team?.id || '');
        const side = (m.homeTeamId && tId === m.homeTeamId) ? 'home'
          : ((m.awayTeamId && tId === m.awayTeamId) ? 'away'
          : (k?.team?.displayName && teamTokensMatch(k.team.displayName, m.home, false) ? 'home' : 'away'));
        const clk = String(k?.clock?.displayValue || '').trim();
        const parts = (k?.participants || []).map(p => p?.athlete?.displayName || p?.athlete?.shortName).filter(Boolean);
        const pl = parts[0] || '';
        let kind = '', icon = '•', title = '', detail = '';

        if (k?.scoringPlay || /\bgoal\b|penalty.*scored/i.test(typeText)) {
          const isPen = Boolean(k?.penaltyKick || /penalty/i.test(typeText));
          const isOg = Boolean(k?.ownGoal || /own goal/i.test(typeText));
          kind = 'goal'; icon = '⚽';
          const tag = isOg ? ' (AG)' : (isPen ? ' (Pen.)' : '');
          const astM = rawText.match(/Assisted by ([^.(]+)/i);
          const ast = astM ? astM[1].trim() : '';
          title = `${pl || 'Golo'}${tag}`;
          detail = ast ? `Assist.: ${ast}` : (rawText || typeText);
          scorers[side].push({ icon, player: pl || 'Golo', clock: clk, note: tag.trim() });
        } else if (/second yellow/i.test(typeText)) {
          kind = 'red'; icon = '🟨🟥';
          title = `${pl || '2.º Amarelo'} (Expulso)`;
          detail = rawText || typeText;
          cards[side].push({ icon, player: pl || 'Jogador', clock: clk, note: '2.º Amarelo' });
        } else if (k?.redCard || /red card/i.test(typeText)) {
          kind = 'red'; icon = '🟥';
          title = `${pl || 'Cartão Vermelho'}`;
          detail = rawText || typeText;
          cards[side].push({ icon, player: pl || 'Jogador', clock: clk, note: 'Vermelho' });
        } else if (k?.yellowCard || /yellow card/i.test(typeText)) {
          kind = 'yellow'; icon = '🟨';
          title = `${pl || 'Cartão Amarelo'}`;
          detail = rawText || typeText;
          cards[side].push({ icon, player: pl || 'Jogador', clock: clk, note: 'Amarelo' });
        } else if (/penalty.*(missed|saved)/i.test(typeText)) {
          kind = 'miss'; icon = '❌';
          title = `${pl ? pl + ' — ' : ''}Penálti falhado`;
          detail = rawText || typeText;
        } else if (/substitution/i.test(typeText)) {
          kind = 'sub'; icon = '🔄';
          title = parts.length >= 2 ? `Entra: ${parts[0]} · Sai: ${parts[1]}` : (pl || 'Substituição');
          detail = rawText || typeText;
        } else if (/var|disallowed/i.test(typeText)) {
          kind = 'var'; icon = '📺';
          title = typeText || 'VAR';
          detail = rawText;
        } else {
          continue;
        }
        timeline.push({ clock: clk, side, kind, icon, title, detail });
      }
    } else if ((m.quickDetails || []).length) {
      for (const qd of m.quickDetails) {
        const icon = qd.kind === 'yellow' ? '🟨' : (qd.kind === 'red' ? '🟥' : '⚽');
        const note = qd.kind === 'pen' ? '(Pen.)' : (qd.kind === 'og' ? '(AG)' : '');
        const side = qd.side || 'home';
        timeline.push({ clock: qd.clock, side, kind: qd.kind, icon, title: `${qd.player || qd.text}${note ? ' ' + note : ''}`, detail: '' });
        if (qd.kind === 'goal' || qd.kind === 'pen' || qd.kind === 'og') scorers[side].push({ icon, player: qd.player || 'Golo', clock: qd.clock, note });
        else if (qd.kind === 'yellow' || qd.kind === 'red') cards[side].push({ icon, player: qd.player || 'Jogador', clock: qd.clock, note: '' });
      }
    }

    const rList = sum?.rosters || [];
    for (const r of rList) {
      const side = (r.homeAway === 'home' || (m.homeTeamId && String(r.team?.id) === m.homeTeamId)) ? 'home' : 'away';
      const players = (r.roster || []).map(p => {
        const stMap = {};
        for (const s of (p.stats || [])) {
          if (Number(s.value) > 0) stMap[s.name] = Number(s.value);
        }
        return {
          name: p.athlete?.displayName || p.athlete?.shortName || '',
          jersey: p.jersey || '',
          pos: p.position?.abbreviation || '',
          starter: Boolean(p.starter),
          subbedOut: Boolean(p.subbedOut),
          subbedIn: Boolean(p.subbedIn),
          goals: stMap.totalGoals || stMap.goals || 0,
          assists: stMap.goalAssists || 0,
          yellow: stMap.yellowCards || (p.yellowCard ? 1 : 0),
          red: stMap.redCards || (p.redCard ? 1 : 0),
          saves: stMap.saves || 0,
        };
      }).filter(p => p.name);
      rosters[side] = {
        formation: r.formation || '',
        starters: players.filter(p => p.starter),
        bench: players.filter(p => !p.starter),
      };
    }
  } else if (m.sport === 'B') {
    pushStat('Lançamentos (FG)', 'fieldGoalsMade-fieldGoalsAttempted', { pctKey: 'fieldGoalPct' });
    pushStat('Triplos (3PT)', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', { pctKey: 'threePointFieldGoalPct' });
    pushStat('Lances livres (FT)', 'freeThrowsMade-freeThrowsAttempted', { pctKey: 'freeThrowPct' });
    pushStat('Ressaltos (Of/Def)', 'totalRebounds', { splitKeys: ['offensiveRebounds', 'defensiveRebounds'] });
    pushStat('Assistências', 'assists');
    pushStat('Roubos de bola', 'steals');
    pushStat('Desarmes (Blocks)', 'blocks');
    pushStat('Perdas de bola (TO)', mcStatVal(hS, 'turnovers') ? 'turnovers' : 'totalTurnovers');
    pushStat('Pontos área pintada', 'pointsInPaint');
    pushStat('Contra-ataque', 'fastBreakPoints');
    pushStat('Faltas', 'fouls');

    for (const ld of (sum?.leaders || [])) {
      const side = (m.homeTeamId && String(ld.team?.id) === m.homeTeamId) ? 'home'
        : (ld.team?.displayName && teamTokensMatch(ld.team.displayName, m.home, false) ? 'home' : 'away');
      for (const c of (ld.leaders || [])) {
        const top = c.leaders?.[0];
        if (!top) continue;
        const lbl = c.name === 'points' ? 'PTS' : (c.name === 'rebounds' ? 'REB' : (c.name === 'assists' ? 'AST' : c.shortDisplayName || c.name));
        leaders[side].push({ lbl, name: top.athlete?.displayName || '', val: top.displayValue || '' });
      }
    }

    for (const bp of (sum?.boxscore?.players || [])) {
      const grp = bp.statistics?.[0];
      if (!grp?.names?.length || !grp?.athletes?.length) continue;
      const idx = name => grp.names.indexOf(name);
      const iMin = idx('MIN'), iPts = idx('PTS'), iReb = idx('REB'), iAst = idx('AST');
      const iFg = idx('FG'), i3p = idx('3PT'), iPf = idx('PF'), iPm = idx('+/-');
      const rows = grp.athletes.map(a => {
        const s = a.stats || [];
        if (!s.length || a.didNotPlay) return null;
        return {
          name: a.athlete?.displayName || a.athlete?.shortName || '',
          starter: Boolean(a.starter),
          min: iMin >= 0 ? (s[iMin] || '—') : '—',
          pts: iPts >= 0 ? (s[iPts] || '0') : '0',
          reb: iReb >= 0 ? (s[iReb] || '0') : '0',
          ast: iAst >= 0 ? (s[iAst] || '0') : '0',
          fg: iFg >= 0 ? (s[iFg] || '—') : '—',
          tp: i3p >= 0 ? (s[i3p] || '—') : '—',
          pf: iPf >= 0 ? (s[iPf] || '0') : '0',
          pm: iPm >= 0 ? (s[iPm] || '—') : '—',
        };
      }).filter(Boolean).sort((x, y) => (+y.pts || 0) - (+x.pts || 0));
      if (rows.length) {
        const isH = (m.homeTeamId && String(bp.team?.id) === m.homeTeamId) || (bp.team?.displayName && teamTokensMatch(bp.team.displayName, m.home, false));
        boxPlayers.push({ team: bp.team?.displayName || (isH ? m.home : m.away), side: isH ? 'home' : 'away', logo: bp.team?.logo || '', rows });
      }
    }
    boxPlayers.sort((a, b) => (a.side === 'home' ? -1 : 1) - (b.side === 'home' ? -1 : 1));
  }

  return { homeScore, awayScore, statusText, state, lsH, lsA, stats, scorers, cards, timeline, rosters, leaders, boxPlayers };
}

function renderMcTeamBadges(list, emptyTxt) {
  if (!list.length) return `<span class="m" style="font-size:11.5px">${emptyTxt}</span>`;
  return list.map(x => `<div class="mc-ev-chip"><span>${x.icon} <b>${clean(x.player)}</b></span><span class="mc-clk">${clean(x.clock)}${x.note ? ' ' + clean(x.note) : ''}</span></div>`).join('');
}

function renderLiveMatchModal() {
  const dlg = $('dlg');
  if (!dlg || !activeMatchId) return;
  const m = liveScores.find(x => x.id === activeMatchId);
  if (!m) { dlg.close(); return; }
  if (!dlg._mcBound) {
    dlg.addEventListener('close', () => { dlg.classList.remove('match-dlg'); activeMatchId = null; });
    dlg._mcBound = true;
  }
  dlg.classList.add('match-dlg');
  const entry = liveDetailCache[m.id] || {};
  const p = entry.parsed;
  const hs = p?.homeScore ?? m.homeScore, as = p?.awayScore ?? m.awayScore;
  const stTxt = p?.statusText ?? m.statusText;
  const stNow = p?.state ?? m.state;
  const lsH = p?.lsH?.length ? p.lsH : m.lsH;
  const lsA = p?.lsA?.length ? p.lsA : m.lsA;
  const lblSplit = m.sport === 'B' ? 'Q' : (m.sport === 'T' ? 'S' : 'P');
  const stBadge = stNow === 'in'
    ? `<span class="badge b-bad"><span class="live-dot"></span> ${clean(stTxt)}</span>`
    : `<span class="badge b-ok">🏁 ${clean(stTxt)}</span>`;

  const splitsHtml = (lsH.length && lsA.length && lsH.length === lsA.length)
    ? `<div class="lcard-splits" style="justify-content:center;margin-top:6px">${lsH.map((vh, i) => `<span>${lblSplit}${i + 1}: <b>${clean(vh)}-${clean(lsA[i])}</b></span>`).join('')}</div>`
    : '';

  let summaryStrip = '';
  if (p && m.sport === 'F') {
    const hasGoals = p.scorers.home.length || p.scorers.away.length;
    const hasCards = p.cards.home.length || p.cards.away.length;
    if (hasGoals || hasCards) {
      summaryStrip = `<div class="mc-sum-grid">
        <div class="mc-sum-box">
          <div class="mc-sum-hd">⚽ Marcadores</div>
          <div class="mc-sum-cols">
            <div>${renderMcTeamBadges(p.scorers.home, '—')}</div>
            <div style="text-align:right">${renderMcTeamBadges(p.scorers.away, '—')}</div>
          </div>
        </div>
        <div class="mc-sum-box">
          <div class="mc-sum-hd">🟨 / 🟥 Cartões</div>
          <div class="mc-sum-cols">
            <div>${renderMcTeamBadges(p.cards.home, '—')}</div>
            <div style="text-align:right">${renderMcTeamBadges(p.cards.away, '—')}</div>
          </div>
        </div>
      </div>`;
    }
  } else if (p && m.sport === 'B' && (p.leaders.home.length || p.leaders.away.length)) {
    summaryStrip = `<div class="mc-sum-box" style="margin-top:10px">
      <div class="mc-sum-hd">🌟 Líderes em destaque</div>
      <div class="mc-sum-cols">
        <div>${p.leaders.home.map(l => `<div class="mc-ev-chip"><span><b>${clean(l.lbl)}</b> ${clean(l.name)}</span><span class="mc-clk">${clean(l.val)}</span></div>`).join('') || '<span class="m">—</span>'}</div>
        <div style="text-align:right">${p.leaders.away.map(l => `<div class="mc-ev-chip"><span><b>${clean(l.lbl)}</b> ${clean(l.name)}</span><span class="mc-clk">${clean(l.val)}</span></div>`).join('') || '<span class="m">—</span>'}</div>
      </div>
    </div>`;
  }

  let bodyHtml = '';
  if (!m.espnPath || !m.espnEventId) {
    bodyHtml = `<div class="mc-empty">Esta competição (${clean(m.league)}) não disponibiliza estatísticas ao vivo detalhadas via ESPN. Os parciais e o resultado são atualizados automaticamente aqui.</div>`;
  } else if (entry.loading && !p) {
    bodyHtml = `<div class="mc-empty">⏳ A carregar estatísticas, marcadores e cartões da ESPN...</div>`;
  } else if (entry.error && !p) {
    bodyHtml = `<div class="mc-empty">⚠️ Não foi possível obter os detalhes agora (${clean(entry.error)}). Tenta clicar em <b>🔄 Atualizar</b>.</div>`;
  } else if (p) {
    const hasStats = p.stats.length > 0;
    const hasTl = p.timeline.length > 0;
    const hasRosters = Boolean(p.rosters.home?.starters?.length || p.rosters.away?.starters?.length);
    const hasBox = p.boxPlayers.length > 0;
    const tabs = [];
    if (hasStats || (!hasTl && !hasRosters && !hasBox)) tabs.push(['stats', '📊 Estatísticas']);
    if (m.sport === 'F' && hasTl) tabs.push(['timeline', `⏱️ Cronologia (${p.timeline.length})`]);
    if (m.sport === 'F' && hasRosters) tabs.push(['lineups', '👥 Onzes']);
    if (m.sport === 'B' && hasBox) tabs.push(['players', '🏀 Jogadores']);
    if (!tabs.some(([k]) => k === activeMatchTab)) activeMatchTab = tabs[0]?.[0] || 'stats';

    const tabsHtml = tabs.length > 1
      ? `<div class="mc-tabs">${tabs.map(([k, lbl]) => `<button type="button" class="mc-tab ${activeMatchTab === k ? 'on' : ''}" data-livetab="${k}">${lbl}</button>`).join('')}</div>`
      : '';

    let panelHtml = '';
    if (activeMatchTab === 'stats') {
      let pressureHtml = '';
      if (hasStats) {
        const findS = re => p.stats.find(s => re.test(s.label));
        if (m.sport === 'F') {
          const sot = findS(/remates.*baliza/i), sh = findS(/remates totais/i), cor = findS(/cantos/i), pos = findS(/posse/i);
          const hPow = (sot?.hNum || 0) * 4 + (sh?.hNum || 0) * 1.5 + (cor?.hNum || 0) * 2 + (pos?.hNum || 0) * 0.35;
          const aPow = (sot?.aNum || 0) * 4 + (sh?.aNum || 0) * 1.5 + (cor?.aNum || 0) * 2 + (pos?.aNum || 0) * 0.35;
          if (hPow + aPow > 0) {
            const hp = clamp(Math.round(hPow / (hPow + aPow) * 100), 5, 95);
            pressureHtml = `<div class="mc-press-box"><div class="mc-stat-hd"><b class="num">${hp}%</b><span>🔥 Índice de Domínio / Pressão</span><b class="num">${100 - hp}%</b></div><div class="mc-bars"><i class="mc-bh" style="width:${hp}%"></i><i class="mc-ba" style="width:${100 - hp}%"></i></div></div>`;
          }
        } else if (m.sport === 'B') {
          const fg = findS(/\(fg\)/i), tp = findS(/3pt/i), reb = findS(/ressaltos/i), ast = findS(/assist/i), to = findS(/perdas/i);
          const hPow = Math.max(1, (fg?.hNum || 0) + 0.6 * (tp?.hNum || 0) + 0.7 * (reb?.hNum || 0) + 0.8 * (ast?.hNum || 0) - 1.1 * (to?.hNum || 0));
          const aPow = Math.max(1, (fg?.aNum || 0) + 0.6 * (tp?.aNum || 0) + 0.7 * (reb?.aNum || 0) + 0.8 * (ast?.aNum || 0) - 1.1 * (to?.aNum || 0));
          const hp = clamp(Math.round(hPow / (hPow + aPow) * 100), 5, 95);
          pressureHtml = `<div class="mc-press-box"><div class="mc-stat-hd"><b class="num">${hp}%</b><span>🔥 Índice de Eficiência em Campo</span><b class="num">${100 - hp}%</b></div><div class="mc-bars"><i class="mc-bh" style="width:${hp}%"></i><i class="mc-ba" style="width:${100 - hp}%"></i></div></div>`;
        }
      }
      panelHtml = hasStats
        ? `${pressureHtml}<div class="mc-stats">${p.stats.map(s => {
            const tot = s.hNum + s.aNum;
            const hPct = tot === 0 ? 50 : (s.hNum === 0 ? 0 : (s.aNum === 0 ? 100 : Math.max(4, Math.min(96, (s.hNum / tot) * 100))));
            const aPct = tot === 0 ? 50 : (100 - hPct);
            return `<div class="mc-stat">
              <div class="mc-stat-hd"><b class="num">${clean(s.hDisp)}</b><span>${clean(s.label)}</span><b class="num">${clean(s.aDisp)}</b></div>
              <div class="mc-bars"><i class="mc-bh" style="width:${hPct.toFixed(1)}%"></i><i class="mc-ba" style="width:${aPct.toFixed(1)}%"></i></div>
            </div>`;
          }).join('')}</div>`
        : `<div class="mc-empty">Estatísticas detalhadas ainda não disponíveis para este jogo.</div>`;
    } else if (activeMatchTab === 'timeline') {
      panelHtml = `<div class="mc-tl">${p.timeline.map(ev => {
        const tmName = ev.side === 'home' ? m.home : m.away;
        return `<div class="mc-tl-row ${ev.side}">
          <span class="mc-tl-clk">${clean(ev.clock || '—')}</span>
          <span class="mc-tl-ic">${ev.icon}</span>
          <div class="mc-tl-txt">
            <div><b>${clean(ev.title)}</b> <span class="m">· ${clean(tmName)}</span></div>
            ${ev.detail && ev.detail !== ev.title ? `<div class="m" style="font-size:11px">${clean(ev.detail)}</div>` : ''}
          </div>
        </div>`;
      }).join('')}</div>`;
    } else if (activeMatchTab === 'lineups') {
      const renderSide = (sideKey, name, logo) => {
        const r = p.rosters[sideKey];
        if (!r) return `<div class="mc-rbox"><div class="m">Sem onze publicado.</div></div>`;
        const pBadges = pl => {
          const out = [];
          if (pl.goals) out.push(`⚽${pl.goals > 1 ? pl.goals : ''}`);
          if (pl.assists) out.push(`🅰️${pl.assists > 1 ? pl.assists : ''}`);
          if (pl.yellow) out.push('🟨');
          if (pl.red) out.push('🟥');
          if (pl.saves) out.push(`🧤${pl.saves}`);
          if (pl.subbedOut) out.push('🔻');
          if (pl.subbedIn) out.push('🔺');
          return out.length ? `<span class="mc-pbdg">${out.join(' ')}</span>` : '';
        };
        return `<div class="mc-rbox">
          <div class="mc-rbox-hd">${teamLogoHtml(name, 'F', logo, 18)} <b>${clean(name)}</b> ${r.formation ? `<span class="lg-tag">${clean(r.formation)}</span>` : ''}</div>
          ${r.starters.map(pl => `<div class="mc-pl"><span class="mc-num">${clean(pl.jersey)}</span><span class="mc-pname">${clean(pl.name)} <small>${clean(pl.pos)}</small></span>${pBadges(pl)}</div>`).join('')}
          ${r.bench.filter(pl => pl.subbedIn || pl.goals || pl.yellow || pl.red).length ? `<div class="m" style="font-weight:700;margin:8px 0 3px;font-size:11px">Suplentes utilizados</div>${r.bench.filter(pl => pl.subbedIn || pl.goals || pl.yellow || pl.red).map(pl => `<div class="mc-pl sub"><span class="mc-num">${clean(pl.jersey)}</span><span class="mc-pname">${clean(pl.name)} <small>${clean(pl.pos)}</small></span>${pBadges(pl)}</div>`).join('')}` : ''}
        </div>`;
      };
      panelHtml = `<div class="mc-roster-grid">${renderSide('home', m.home, m.homeLogo)}${renderSide('away', m.away, m.awayLogo)}</div>`;
    } else if (activeMatchTab === 'players') {
      panelHtml = p.boxPlayers.map(bp => `<div style="margin-top:10px">
        <div class="mc-rbox-hd" style="margin-bottom:5px">${teamLogoHtml(bp.team, 'B', bp.logo, 18)} <b>${clean(bp.team)}</b></div>
        <div class="mc-box-wrap"><table class="mc-box-tbl">
          <thead><tr><th class="nm">Jogador</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>FG</th><th>3PT</th><th>PF</th><th>+/-</th></tr></thead>
          <tbody>${bp.rows.map(r => `<tr><td class="nm">${clean(r.name)}${r.starter ? ' <small>★</small>' : ''}</td><td>${clean(r.min)}</td><td><b>${clean(r.pts)}</b></td><td>${clean(r.reb)}</td><td>${clean(r.ast)}</td><td>${clean(r.fg)}</td><td>${clean(r.tp)}</td><td>${clean(r.pf)}</td><td>${clean(r.pm)}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>`).join('');
    }
    bodyHtml = tabsHtml + panelHtml;
  }

  const activeBetsHtml = renderLiveMatchActiveBets(m, hs, as, stNow === 'post');
  dlg.innerHTML = `<div class="mc-hd">
    <div class="gcard-meta">${leagueLogoHtml(m.league,'',18)}<b>${clean(m.league)}</b> ${stBadge}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      ${m.espnPath && m.espnEventId ? `<button type="button" class="icon-btn" data-refreshdetail="${clean(m.id)}" ${entry.loading ? 'disabled' : ''} title="Atualizar detalhes">${entry.loading ? '⏳' : '🔄'}</button>` : ''}
      <button type="button" class="ai-btn" data-ask="Analisa o jogo ${clean(m.home)} vs ${clean(m.away)}">✨ IA</button>
      <button type="button" class="icon-btn" data-a="close" title="Fechar">✕</button>
    </div>
  </div>
  <div class="mc-score">
    <div class="mc-team">${teamLogoHtml(m.home, m.sport, m.homeLogo, 34)}<span>${clean(m.home)}</span></div>
    <div class="mc-pts num">${m.noScoreFeed || hs === '' ? '—' : clean(hs)} <span>:</span> ${m.noScoreFeed || as === '' ? '—' : clean(as)}</div>
    <div class="mc-team">${teamLogoHtml(m.away, m.sport, m.awayLogo, 34)}<span>${clean(m.away)}</span></div>
  </div>
  ${splitsHtml}
  ${m.venue ? `<div class="m" style="text-align:center;font-size:11.5px;margin-top:4px">🏟️ ${clean(m.venue)}</div>` : ''}
  ${activeBetsHtml}
  ${summaryStrip}
  ${bodyHtml}
  <div class="act-row" style="justify-content:flex-end;margin-top:12px">
    <button type="button" class="btn-pri" data-a="close">Fechar</button>
  </div>`;
  if (!dlg.open) dlg.showModal();
}

function evaluateLivePickStatus(meta, home, away, hsRaw, asRaw, isPost) {
  const hs = +hsRaw, as = +asRaw;
  if (!Number.isFinite(hs) || !Number.isFinite(as) || hsRaw === '' || asRaw === '') return { tone: 'neu', text: '⏳ Sem placar' };
  const tot = hs + as, ln = meta.line != null ? +meta.line : null;
  if (meta.market === 'totals' && ln != null) {
    if (meta.side === 'over') {
      if (tot > ln) return { tone: 'ok', text: `🟢 ${isPost ? 'Batido' : 'Já batido'} (${tot} > ${ln})` };
      return isPost ? { tone: 'bad', text: `🔴 Falhou (${tot} ≤ ${ln})` } : { tone: 'neu', text: `⏳ ${tot}/${ln}` };
    }
    if (meta.side === 'under') {
      if (tot > ln) return { tone: 'bad', text: `🔴 Rebentou (${tot} > ${ln})` };
      return isPost ? { tone: 'ok', text: `🟢 Batido (${tot} < ${ln})` } : { tone: 'ok', text: `🟢 Abaixo (${tot}/${ln})` };
    }
  }
  if (meta.market === 'dc') {
    const ok = (meta.side === 'dc1x' && hs >= as) || (meta.side === 'dcx2' && as >= hs) || (meta.side === 'dc12' && hs !== as);
    return ok ? { tone: 'ok', text: `🟢 ${isPost ? 'Batido' : 'A bater'} (${hs}-${as})` } : { tone: 'bad', text: `🔴 ${isPost ? 'Falhou' : 'Em risco'} (${hs}-${as})` };
  }
  if (meta.market === 'dnb') {
    if (hs === as) return { tone: 'neu', text: `⚪ Empate anula (${hs}-${as})` };
    const ok = (meta.side === 'home' && hs > as) || (meta.side === 'away' && as > hs);
    return ok ? { tone: 'ok', text: `🟢 ${isPost ? 'Batido' : 'A vencer'} (${hs}-${as})` } : { tone: 'bad', text: `🔴 ${isPost ? 'Falhou' : 'A perder'} (${hs}-${as})` };
  }
  if (meta.market === 'spreads' && ln != null) {
    const diff = meta.side === 'home' ? (hs + ln - as) : (as + ln - hs);
    if (diff > 0) return { tone: 'ok', text: `🟢 ${isPost ? 'Batido' : 'A cobrir'} (${hs}-${as})` };
    if (diff === 0) return { tone: 'neu', text: `⚪ Push (${hs}-${as})` };
    return { tone: 'bad', text: `🔴 ${isPost ? 'Falhou' : 'Atrás'} (${hs}-${as})` };
  }
  if (meta.market === 'h2h') {
    const ok = (meta.side === 'home' && hs > as) || (meta.side === 'away' && as > hs) || (meta.side === 'draw' && hs === as);
    return ok ? { tone: 'ok', text: `🟢 ${isPost ? 'Batido' : 'A bater'} (${hs}-${as})` } : { tone: 'bad', text: `🔴 ${isPost ? 'Falhou' : 'Atrás'} (${hs}-${as})` };
  }
  return { tone: 'neu', text: `${hs}-${as}` };
}

function renderLiveMatchActiveBets(m, hs, as, isPost) {
  const isT = m.sport === 'T';
  const rows = [];
  const sameGame = (h, a) => h && a && (
    (teamTokensMatch(h, m.home, isT) && teamTokensMatch(a, m.away, isT)) ||
    (teamTokensMatch(h, m.away, isT) && teamTokensMatch(a, m.home, isT))
  );
  const swapMeta = (meta, h) => {
    const swapped = teamTokensMatch(h, m.away, isT) && !teamTokensMatch(h, m.home, isT);
    if (!swapped) return meta;
    const s = meta.side === 'home' ? 'away' : meta.side === 'away' ? 'home' : meta.side === 'dc1x' ? 'dcx2' : meta.side === 'dcx2' ? 'dc1x' : meta.side;
    return { ...meta, side: s };
  };
  for (const b of (bank.bets || [])) {
    const legs = Array.isArray(b.legs) && b.legs.length ? b.legs : [{ mkt: b.mkt, odd: b.o, sport: m.sport }];
    for (const lg of legs) {
      if (lg.home && lg.away && !sameGame(lg.home, lg.away)) continue;
      if (!lg.home && !teamTokensMatch(lg.mkt, m.home, isT) && !teamTokensMatch(lg.mkt, m.away, isT)) continue;
      const meta = inferBankLegMeta(lg.mkt, lg.home || m.home, lg.away || m.away);
      if (!meta) continue;
      const st = evaluateLivePickStatus(swapMeta(meta, lg.home || m.home), m.home, m.away, hs, as, isPost);
      rows.push({ who: '👤 Tua Banca', label: lg.mkt, odd: +(lg.odd || b.o || 0), st });
    }
  }
  const agMap = Object.fromEntries(getActiveAgents().map(a => [a.id, a]));
  for (const p of (getActiveSim().picks || [])) {
    if (p.legacy || !sameGame(p.home, p.away)) continue;
    const ag = agMap[p.agentId] || { icon: '🤖', name: 'Agente' };
    const st = evaluateLivePickStatus(swapMeta({ market: p.market, side: p.side, line: p.line }, p.home), m.home, m.away, hs, as, isPost);
    rows.push({ who: `${ag.icon} ${ag.name}`, label: p.label || `${p.market} ${p.side}`, odd: +p.odd || 0, st });
  }
  if (!rows.length) return '';
  return `<div class="mc-bets-box">
    <div class="mc-sum-hd" style="text-align:left">🎟️ Apostas Neste Jogo (${rows.length})</div>
    ${rows.slice(0, 6).map(r => `<div class="mc-bet-row"><span><b>${clean(r.who)}</b> · ${clean(r.label)}${r.odd > 1 ? ` @${r.odd.toFixed(2)}` : ''}</span><span class="mc-bet-st ${r.st.tone}">${clean(r.st.text)}</span></div>`).join('')}
  </div>`;
}

async function openLiveMatchModal(matchId, forceRefresh = false, silent = false) {
  const m = liveScores.find(x => x.id === matchId);
  if (!m) return;
  activeMatchId = matchId;
  const cached = liveDetailCache[matchId];
  const ttl = m.state === 'in' ? 20000 : 12 * 3600 * 1000;
  if (!forceRefresh && cached?.parsed && (Date.now() - cached.at < ttl)) {
    renderLiveMatchModal();
    return;
  }
  if (!m.espnPath || !m.espnEventId) {
    if (!silent) renderLiveMatchModal();
    return;
  }
  liveDetailCache[matchId] = { ...(cached || {}), loading: true, error: '' };
  if (!silent) renderLiveMatchModal();
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/${m.espnPath}/summary?event=${m.espnEventId}`;
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const sum = await r.json();
    liveDetailCache[matchId] = { at: Date.now(), loading: false, error: '', parsed: parseMatchSummary(m, sum) };
  } catch (err) {
    liveDetailCache[matchId] = { ...(cached || {}), at: Date.now(), loading: false, error: err?.message || 'erro de rede' };
  }
  if (activeMatchId === matchId) renderLiveMatchModal();
}

function renderSportTabs(activeSp, attrName, counts) {
  const items = [
    ['', '🌐 Todos', counts.all],
    ['F', '⚽ Futebol', counts.F],
    ['B', '🏀 Basquetebol', counts.B],
    ['T', '🎾 Ténis', counts.T],
  ];
  return `<div class="sport-tabs" role="tablist">${items.map(([k, lbl, cnt]) =>
    `<button type="button" class="sport-tab ${k ? 'sp-' + k : ''} ${activeSp === k ? 'on' : ''}" ${attrName}="${k}">${lbl}<span class="st-cnt">${cnt}</span></button>`
  ).join('')}</div>`;
}

function renderAoVivo() {
  const liveOnly = liveScores.filter(m => m.state === 'in');
  const counts = {
    all: liveOnly.length,
    F: liveOnly.filter(m => m.sport === 'F').length,
    B: liveOnly.filter(m => m.sport === 'B').length,
    T: liveOnly.filter(m => m.sport === 'T').length,
  };
  const updTxt = liveScoresAt ? new Date(liveScoresAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  const q = norm(lvQuery);
  const filtered = liveOnly.filter(m => {
    if (lvSport && m.sport !== lvSport) return false;
    if (lvFav && !isFavMatch(m.home, m.away)) return false;
    if (q && !norm(`${m.home} ${m.away} ${m.league}`).includes(q)) return false;
    return true;
  }).sort((a, b) => (isFavMatch(b.home, b.away) ? 1 : 0) - (isFavMatch(a.home, a.away) ? 1 : 0));
  const nextUp = liveScores.filter(m => m.state === 'pre' && (!lvSport || m.sport === lvSport)).slice(0, 5);
  const spName = lvSport ? ` de ${SP[lvSport]}` : '';

  const body = filtered.length
    ? `<div class="sec-title">🔴 A decorrer agora${spName} (${filtered.length})</div><div class="live-grid">${filtered.map(m => renderScoreCard(m, false)).join('')}</div>`
    : `<div class="card" style="--s:var(--red)">
        <h4 style="margin:0 0 6px;font-size:16px">📡 ${liveScoresLoading ? 'A procurar jogos ao vivo...' : `Nenhum jogo${spName} a decorrer neste momento`}</h4>
        <div class="m">${q ? 'Experimenta limpar a pesquisa.' : 'Esta aba mostra exclusivamente jogos que estão em campo agora. Assim que um jogo começar, aparece aqui automaticamente (refresh a cada 30s).'}</div>
        ${nextUp.length ? `<div style="margin-top:10px"><div class="m" style="font-weight:700;margin-bottom:6px">🕒 Próximos a começar${spName}:</div><div style="display:flex;flex-direction:column;gap:5px">${nextUp.map(m => `<div class="m" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">${ICO[m.sport]} <b>${clean(m.home)} - ${clean(m.away)}</b> <span class="lg-tag">${leagueLogoHtml(m.league,'',14)}${clean(m.league)}</span> · ${clean(m.statusText)}</div>`).join('')}</div></div>` : ''}
        <div class="act-row" style="margin-top:12px">
          <button type="button" class="btn-pri" data-jumpres="${lvSport}">🏁 Ver Resultados de ${lvSport ? SP[lvSport] : 'Todos'}</button>
          <button type="button" data-a="refreshlive">🔄 Verificar novamente</button>
        </div>
      </div>`;

  return `<div class="row" style="margin:0 0 12px">
    <div>
      <h3 style="margin:0;font-size:18px">📡 Jogos ao Vivo Agora</h3>
      <div class="m"><span style="color:var(--red);font-weight:700">${liveOnly.length} a decorrer</span> neste momento · Atualização automática a cada 30s (última: <b>${updTxt}</b>)</div>
    </div>
    <button type="button" class="btn-pri" data-a="refreshlive" ${liveScoresLoading ? 'disabled' : ''}>${liveScoresLoading ? '⏳ A atualizar...' : '🔄 Atualizar agora'}</button>
  </div>
  ${renderSportTabs(lvSport, 'data-lvsp', counts)}
  <div class="toolbar">
    <button type="button" class="chip ${lvFav ? 'on' : ''}" data-a="lvfav">⭐ Favoritos (${liveOnly.filter(m => isFavMatch(m.home, m.away)).length})</button>
    <input class="search" id="lvSearch" type="search" placeholder="Pesquisar equipa ou liga${spName}..." value="${clean(lvQuery)}" style="max-width:100%">
    ${lvQuery?`<button type="button" class="icon-btn" data-clrsearch="lv" title="Limpar pesquisa">✕</button>`:''}
  </div>
  ${body}
  <div class="m" style="margin-top:16px">Apenas placares em tempo real de jogos a decorrer (ESPN · 0 créditos da The Odds API).</div>`;
}

function renderResultados() {
  const posts = liveScores.filter(m => m.state === 'post');
  const counts = {
    all: posts.length,
    F: posts.filter(m => m.sport === 'F').length,
    B: posts.filter(m => m.sport === 'B').length,
    T: posts.filter(m => m.sport === 'T').length,
  };
  const sportPosts = posts.filter(m => !resSport || m.sport === resSport);
  const withOdds = sportPosts.filter(m => (finishedOddsCache[m.id]?.winners?.length || 0) > 0);
  const surprises = withOdds.filter(m => (finishedOddsCache[m.id]?.maxWinOdd || 0) >= 2.6);
  let bestOdd = null;
  for (const m of withOdds) {
    const w = [...(finishedOddsCache[m.id]?.winners || [])].sort((a, b) => b.odd - a.odd)[0];
    if (w && (!bestOdd || w.odd > bestOdd.odd)) bestOdd = { ...w, match: `${m.home} - ${m.away}` };
  }
  const spLabel = resSport ? SP[resSport] : 'Todos';

  const dashHtml = `<div class="dash-grid">
    <div class="dash-card" style="--dc:var(--acc2)">
      <small>🏁 Resultados (${clean(spLabel)})</small>
      <b class="dv num">${sportPosts.length}</b>
      <span class="ds">${resSport ? `${ICO[resSport]} Apenas ${SP[resSport]} (ESPN)` : 'Futebol, Basquetebol & Ténis'}</span>
    </div>
    <button type="button" class="dash-card clickable" style="--dc:var(--g)" data-a="reswithodds">
      <small>💎 Com Odds de Fecho</small>
      <b class="dv num" style="color:var(--g)">${withOdds.length}</b>
      <span class="ds">${resWithOdds ? 'Filtro ativo (ver todos)' : 'Clica para filtrar só com odds'}</span>
    </button>
    <button type="button" class="dash-card clickable" style="--dc:var(--warn)" data-a="resupset">
      <small>🔥 Surpresas (@2.60+)</small>
      <b class="dv num" style="color:var(--warn)">${surprises.length}</b>
      <span class="ds">${resUpsets ? 'Filtro ativo (ver todos)' : 'Odds altas que deram GREEN'}</span>
    </button>
    <div class="dash-card" style="--dc:#a855f7">
      <small>🏆 Maior Odd Vencedora</small>
      <b class="dv num" style="color:var(--g)">${bestOdd ? '@' + bestOdd.odd.toFixed(2) : '—'}</b>
      <span class="ds">${bestOdd ? `${clean(bestOdd.label)} (${clean(bestOdd.match)})` : (finishedOddsLoading ? 'A carregar...' : 'Clica p/ carregar odds')}</span>
    </div>
  </div>`;

  const q = norm(resQuery);
  const filtered = sportPosts.filter(m => {
    if (resFav && !isFavMatch(m.home, m.away)) return false;
    if (resWithOdds && !(finishedOddsCache[m.id]?.winners?.length > 0)) return false;
    if (resUpsets && !((finishedOddsCache[m.id]?.maxWinOdd || 0) >= 2.6)) return false;
    if (q && !norm(`${m.home} ${m.away} ${m.league}`).includes(q)) return false;
    return true;
  }).sort((a, b) => (isFavMatch(b.home, b.away) ? 1 : 0) - (isFavMatch(a.home, a.away) ? 1 : 0));

  const byLeague = {};
  for (const m of filtered) (byLeague[m.league] ||= []).push(m);
  const body = filtered.length
    ? Object.entries(byLeague).map(([lg, list]) => {
        const sp = list[0].sport;
        return `<div class="sec-title">${leagueLogoHtml(lg,'',22)||`<span class="tag ${sp}">${ICO[sp]} ${SP[sp]}</span>`}<span>${clean(lg)} (${list.length})</span></div><div class="live-grid">${list.map(m => renderScoreCard(m, true)).join('')}</div>`;
      }).join('')
    : `<div class="card"><p class="m" style="margin:0">${liveScoresLoading ? 'A carregar resultados...' : `Nenhum resultado de ${clean(spLabel)} corresponde aos filtros atuais.`}</p></div>`;

  const uncachedCount = sportPosts.filter(m => !finishedOddsCache[m.id]).length;
  return `<div class="row" style="margin:0 0 12px">
    <div>
      <h3 style="margin:0;font-size:18px">🏁 Resultados Passados &amp; Odds Vencedoras</h3>
      <div class="m">Placares finais recentes com as <b>odds que ganharam</b> (vencedor, totais e handicaps via fecho ESPN/DraftKings e Shadow · 0 créditos API).</div>
    </div>
    <div style="display:flex;gap:7px;flex-wrap:wrap">
      ${uncachedCount ? `<button type="button" class="btn-pri" data-a="loadmoreodds" ${finishedOddsLoading ? 'disabled' : ''}>${finishedOddsLoading ? '⏳ A carregar odds...' : `🔄 Carregar mais odds (${uncachedCount})`}</button>` : ''}
      <button type="button" data-a="refreshlive" ${liveScoresLoading ? 'disabled' : ''}>🔄 Atualizar</button>
    </div>
  </div>
  ${renderSportTabs(resSport, 'data-ressp', counts)}
  ${dashHtml}
  <div class="toolbar">
    <button type="button" class="chip ${resFav ? 'on' : ''}" data-a="resfav">⭐ Favoritos (${sportPosts.filter(m => isFavMatch(m.home, m.away)).length})</button>
    <button type="button" class="chip cons-on ${resUpsets ? 'on' : ''}" data-a="resupset">🔥 Só Surpresas (${surprises.length})</button>
    <button type="button" class="chip ev-on ${resWithOdds ? 'on' : ''}" data-a="reswithodds">💎 Só com Odds (${withOdds.length})</button>
    <input class="search" id="resSearch" type="search" placeholder="Pesquisar equipa ou liga..." value="${clean(resQuery)}">
    ${resQuery?`<button type="button" class="icon-btn" data-clrsearch="res" title="Limpar pesquisa">✕</button>`:''}
  </div>
  ${body}`;
}

setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  const comboStarted = tab === 'Combinadas' && comboView === 'history' && (combosHistory.days || []).some(d => (d.combos || []).some(c => c.status === 'PENDING' && (c.legs || []).some(l => l.status === 'PENDING' && Date.parse(l.commenceTime || '') <= Date.now())));
  if (tab === 'Ao Vivo' || liveScores.some(m => m.state === 'in') || (tab === 'Agentes' && hasPendingStartedPick()) || comboStarted) fetchLiveScores(false);
}, 30000);
const game = e => EV[e] ? EV[e].slice(1).join(' - ') : e;
const whenShort = iso => iso ? new Date(iso).toLocaleString('pt-PT',{weekday:'short',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : '';
function evBadge(p,o){
  const e=ev(p,o);
  if(p<0.20)return`<span class="badge b-bad">⚠️ Surpresa extrema (${pc(p)})</span>`;
  if(e>0)return`<span class="badge b-ok">💎 +EV ${sgn(e)} · Stake ${(kelly(p,o,.25,.03)*cash()).toFixed(2)}€</span>`;
  if(e>=-.035&&p>=.52)return`<span class="badge b-fair">✅ Favorito justo (${sgn(e)})</span>`;
  if(e>=-.025)return`<span class="badge b-fair">⚖️ Odd justa (${sgn(e)})</span>`;
  return`<span class="badge b-bad">Margem ${sgn(e)}</span>`;
}
const tag = e => `<span class="tag ${EV[e][0]}">${ICO[EV[e][0]]} ${SP[EV[e][0]]}</span>${LG[e]?`<span class="lg-tag">${leagueLogoHtml(LG[e],EVENT_RAW[e]?.sport_key,15)}${clean(LG[e])}</span>`:''}`;
const aiChip = l => Math.abs(l.aiDelta||0)>=.001?`<span class="ai-chip">IA ${sgn(l.aiDelta)}</span>`:'';
const legCard = l => {
  const sm = getSteamInfo(l);
  const stPill = sm ? ` <span class="steam-pill ${sm.strong?'strong':''}">${sm.label}</span>` : '';
  return `<div class="card ${EV[l.e][0]}"><div class="row"><b>${clean(l.mkt)} ${aiChip(l)}${stPill}</b><span class="odd-chip">@${l.o.toFixed(2)}</span></div><div class="m">${tag(l.e)} <b>${clean(game(l.e))}</b> · ${clean(l.why)}</div><div class="row"><span class="m">Prob. <b>${pc(l.p)}</b> · Confiança <b>${l.conf}%</b></span>${evBadge(l.p,l.o)}</div><div class="act-row"><button type="button" data-o="${l.id}">${slipSel.has(l.id)?'✓ No boletim':'+ Boletim'}</button><button type="button" data-x="${l.id}">🔍 Raio-X</button><button type="button" class="btn-ai-mini" data-ask="${clean(game(l.e))}">✨ Perguntar à IA</button></div></div>`;
};

function renderJogos(){
  const groups={};
  for(const l of LEGS)(groups[l.e]||=[]).push(l);
  const allEntries=Object.entries(groups);
  const spCounts={F:0,B:0,T:0};
  allEntries.forEach(([e])=>{const sp=EV[e]?.[0];if(spCounts[sp]!=null)spCounts[sp]++});
  const evLegs=LEGS.filter(l=>ev(l.p,l.o)>0&&l.p>=0.22&&l.o<=5.0);
  const realisticEv=[...evLegs].filter(l=>l.p>=.25&&l.o<=4.5&&l.refSource!=='Power De-Vig').sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o));
  const bestEdgeLeg=realisticEv[0]||[...evLegs].sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o))[0]||null;
  const leaderAg=[...getActiveAgents()].sort((a,b)=>(b.bankCurrent||100)-(a.bankCurrent||100))[0];
  const leaderPl=leaderAg?+((leaderAg.bankCurrent||100)-(leaderAg.bankStart||100)).toFixed(2):0;

  const dashHtml=`<div class="dash-grid">
    <div class="dash-card" style="--dc:var(--acc2)">
      <small>🏟️ Jogos Ativos</small>
      <b class="dv num">${allEntries.length}</b>
      <span class="ds">⚽ ${spCounts.F} · 🏀 ${spCounts.B} · 🎾 ${spCounts.T}</span>
    </div>
    <button type="button" class="dash-card clickable" style="--dc:var(--g)" data-a="gev">
      <small>💎 Oportunidades +EV</small>
      <b class="dv num" style="color:var(--g)">${evLegs.length}</b>
      <span class="ds">${gEV?'Filtro +EV ativo (clica p/ ver todos)':'Clica para filtrar só +EV'}</span>
    </button>
    ${bestEdgeLeg?`<button type="button" class="dash-card clickable" style="--dc:var(--warn)" data-x="${bestEdgeLeg.id}">
      <small>🔥 Melhor Edge Hoje</small>
      <b class="dv num" style="color:var(--g)">${sgn(ev(bestEdgeLeg.p,bestEdgeLeg.o))}</b>
      <span class="ds">${clean(bestEdgeLeg.short||bestEdgeLeg.mkt)} @${bestEdgeLeg.o.toFixed(2)} · ${clean(game(bestEdgeLeg.e))}</span>
    </button>`:`<div class="dash-card" style="--dc:var(--warn)"><small>🔥 Melhor Edge Hoje</small><b class="dv num">—</b><span class="ds">Sem +EV agora</span></div>`}
    ${leaderAg?`<button type="button" class="dash-card clickable" style="--dc:${leaderAg.color||'#a855f7'}" data-jumpag="${leaderAg.id}">
      <small>🏆 Agente Líder</small>
      <b class="dv">${leaderAg.icon} ${(+leaderAg.bankCurrent||100).toFixed(2)}€</b>
      <span class="ds">${clean(leaderAg.name)} (${leaderPl>=0?'+':''}${leaderPl.toFixed(2)}€)</span>
    </button>`:''}
  </div>`;

  // 👑 Aposta Ouro + ⚡ Dobradinha de Ouro (~2×) + 🏆 Combinada de Ouro (2/3/4 jogos)
  const endOfTomorrow = new Date();
  endOfTomorrow.setDate(endOfTomorrow.getDate() + 1);
  endOfTomorrow.setHours(23, 59, 59, 999);
  const goldMaxMs = endOfTomorrow.getTime();
  const goldRawPool = agentEligibleLegs().filter(l => {
    if (IN_PLAY_EVS.has(l.e) || l.p < 0.30 || l.o > 4.0) return false;
    if (TM[l.e]) {
      const tm = Date.parse(TM[l.e]);
      if (!Number.isFinite(tm) || tm > goldMaxMs) return false;
    }
    return true;
  }).map(l => {
    const votes = agentVotesForLeg(l);
    const meritSum = +votes.reduce((s, ag) => s + agentMerit(ag), 0).toFixed(2);
    const c = evalLegContext(l);
    return { l, votes, meritSum, c };
  });
  const goldCands = goldRawPool
    .filter(x => x.votes.length >= 2)
    .sort((a, b) => (b.meritSum - a.meritSum) || ((b.c.fundScore + b.c.evAdj * 300) - (a.c.fundScore + a.c.evAdj * 300)));
  const goldPick = goldCands.find(x => x.votes.length >= 3 && x.c.fundScore >= 58)
    || goldCands.find(x => x.c.fundScore >= 55 && x.c.evAdj >= 0)
    || goldCands[0] || null;

  // Pool único por evento (sem correlação do mesmo jogo) para Dobradinha e Combinada
  const byEvBest = new Map();
  const rankPool = [...goldCands, ...goldRawPool.filter(x => x.votes.length < 2 && x.l.p >= 0.42 && x.l.o >= 1.15 && x.l.o <= 2.90 && (x.votes.length >= 1 || x.c.fundScore >= 56))
    .sort((a, b) => (b.meritSum - a.meritSum) || ((b.c.fundScore + b.c.evAdj * 240) - (a.c.fundScore + a.c.evAdj * 240)))];
  for (const x of rankPool) {
    if (!byEvBest.has(x.l.e)) byEvBest.set(x.l.e, x);
  }
  const goldUniquePool = [...byEvBest.values()].slice(0, 18);

  const summarizeGoldCombo = (items) => {
    const ls = items.map(x => x.l);
    const odd = +O(ls).toFixed(2);
    const prob = items.reduce((pr, x) => pr * clamp(x.c.pAdj || x.l.p, 0.05, 0.98), 1);
    const avgFund = Math.round(items.reduce((s, x) => s + (x.c.fundScore || 50), 0) / items.length);
    const meritAvg = +(items.reduce((s, x) => s + (x.meritSum || 0), 0) / items.length).toFixed(1);
    return { items, ids: ls.map(l => l.id).join(','), odd, prob, evVal: ev(prob, odd), avgFund, meritAvg };
  };

  // ⚡ Dobradinha de Ouro (~2× — alvo odd 1.85–2.35, ideal 2.00)
  let goldDouble = null;
  let bestDScore = -1e9;
  for (let i = 0; i < goldUniquePool.length; i++) {
    for (let j = i + 1; j < goldUniquePool.length; j++) {
      const a = goldUniquePool[i], b = goldUniquePool[j];
      const o = a.l.o * b.l.o;
      if (o < 1.80 || o > 2.40) continue;
      const p = clamp(a.c.pAdj || a.l.p, 0.05, 0.98) * clamp(b.c.pAdj || b.l.p, 0.05, 0.98);
      const bonus = (o >= 1.90 && o <= 2.25) ? 18 : 0;
      const sc = (a.meritSum + b.meritSum) * 14 + ((a.c.fundScore + b.c.fundScore) / 2) * 0.9 + ev(p, o) * 180 + p * 60 - Math.abs(o - 2.00) * 65 + bonus;
      if (sc > bestDScore) { bestDScore = sc; goldDouble = summarizeGoldCombo([a, b]); }
    }
  }
  if (!goldDouble && goldUniquePool.length >= 3) {
    const cap = Math.min(10, goldUniquePool.length);
    for (let i = 0; i < cap; i++) {
      for (let j = i + 1; j < cap; j++) {
        for (let k = j + 1; k < cap; k++) {
          const a = goldUniquePool[i], b = goldUniquePool[j], c = goldUniquePool[k];
          const o = a.l.o * b.l.o * c.l.o;
          if (o < 1.80 || o > 2.40) continue;
          const p = clamp(a.c.pAdj || a.l.p, 0.05, 0.98) * clamp(b.c.pAdj || b.l.p, 0.05, 0.98) * clamp(c.c.pAdj || c.l.p, 0.05, 0.98);
          const sc = (a.meritSum + b.meritSum + c.meritSum) * 10 + ((a.c.fundScore + b.c.fundScore + c.c.fundScore) / 3) * 0.9 + ev(p, o) * 160 - Math.abs(o - 2.00) * 65;
          if (sc > bestDScore) { bestDScore = sc; goldDouble = summarizeGoldCombo([a, b, c]); }
        }
      }
    }
  }
  if (!goldDouble && goldUniquePool.length >= 2) {
    let closePair = null, closeDist = 1e9;
    for (let i = 0; i < Math.min(12, goldUniquePool.length); i++) {
      for (let j = i + 1; j < Math.min(12, goldUniquePool.length); j++) {
        const d = Math.abs(goldUniquePool[i].l.o * goldUniquePool[j].l.o - 2.00);
        if (d < closeDist) { closeDist = d; closePair = [goldUniquePool[i], goldUniquePool[j]]; }
      }
    }
    if (closePair) goldDouble = summarizeGoldCombo(closePair);
  }

  // 🏆 Combinada de Ouro (2 / 3 / 4 jogos distintos)
  const targetN = Math.min(goldComboN, goldUniquePool.length);
  const comboBase = goldUniquePool.filter(x => x.l.o >= 1.16 && x.l.o <= 2.90 && (x.c.pAdj || x.l.p) >= 0.45);
  const cPool = (comboBase.length >= targetN ? comboBase : goldUniquePool).slice(0, 12);
  let goldCombo = null;
  if (targetN >= 2 && cPool.length >= targetN) {
    const doubleKey = goldDouble ? goldDouble.items.map(x => x.l.id).sort().join('|') : '';
    let chosen = cPool.slice(0, targetN);
    if (targetN === 2 && chosen.map(x => x.l.id).sort().join('|') === doubleKey && cPool.length >= 3) {
      chosen = [cPool[0], cPool[2]];
    }
    goldCombo = summarizeGoldCombo(chosen);
  }

  const renderGoldLegRow = (x) => `<div class="gold-leg-row">
    <div style="min-width:0;flex:1">
      <div class="gold-leg-mkt">${clean(x.l.mkt)}${x.votes.length ? ` <span class="m" style="font-size:10.5px">${x.votes.map(v=>v.icon).join('')}</span>` : ''}</div>
      <div class="m" style="font-size:11px;display:flex;align-items:center;gap:4px;flex-wrap:wrap">${teamLogoHtml(EV[x.l.e][1],EV[x.l.e][0],matchContext[x.l.e]?.home?.logo,14)}${clean(EV[x.l.e][1])} - ${teamLogoHtml(EV[x.l.e][2],EV[x.l.e][0],matchContext[x.l.e]?.away?.logo,14)}${clean(EV[x.l.e][2])} <span class="lg-tag" style="font-size:10px;padding:0 5px">${leagueLogoHtml(LG[x.l.e],EVENT_RAW[x.l.e]?.sport_key,12)}${clean(LG[x.l.e]||'')}</span>${TM[x.l.e]?` · 🕒 ${whenShort(TM[x.l.e])}`:''}</div>
    </div>
    <span class="gold-leg-odd num">@${x.l.o.toFixed(2)}</span>
  </div>`;

  const goldSingleCard = goldPick ? `<div class="gold-pick-card">
    <div class="gold-pick-hd">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span style="font-weight:800;font-size:14.5px">👑 ${goldPick.votes.length >= 3 ? 'Aposta Ouro' : 'Destaque Consenso'}</span>
        <span class="badge b-ok">${goldPick.votes.length}/5 agentes (${goldPick.votes.map(v=>v.icon).join(' ')}) · mérito ${goldPick.meritSum.toFixed(1)}</span>
        <span class="fund-pill ${goldPick.c.fundScore>=60?'high':''}">📊 Fund. ${goldPick.c.fundScore}/100</span>
      </div>
      <span class="odd-chip">@${goldPick.l.o.toFixed(2)}</span>
    </div>
    <div class="gold-legs">${renderGoldLegRow(goldPick)}</div>
    <div class="m" style="margin-top:4px">Prob. ajustada <b>${pc(goldPick.c.pAdj)}</b> · EV <b style="color:${goldPick.c.evAdj>=0?'var(--g)':'var(--red)'}">${sgn(goldPick.c.evAdj)}</b>${goldPick.c.reasons?.length?` · 🎯 ${clean(goldPick.c.reasons.slice(0,2).join(' · '))}`:''}</div>
    <div class="act-row gold-acts">
      <button type="button" class="btn-pri" data-o="${goldPick.l.id}">${slipSel.has(goldPick.l.id)?'✓ No boletim':'+ Boletim'}</button>
      <button type="button" data-simleg="${goldPick.l.id}">🧪 10 000×</button>
      <button type="button" class="btn-ai-mini" data-ask="${clean(game(goldPick.l.e))}">✨ IA</button>
    </div>
  </div>` : '';

  const goldDoubleCard = goldDouble ? `<div class="gold-pick-card gold-double">
    <div class="gold-pick-hd">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span style="font-weight:800;font-size:14.5px">⚡ Dobradinha de Ouro</span>
        <span class="badge b-ok">Alvo ~2× · ${goldDouble.items.length} jogos</span>
        <span class="fund-pill ${goldDouble.avgFund>=60?'high':''}">📊 Fund. ${goldDouble.avgFund}/100</span>
      </div>
      <span class="odd-chip">@${goldDouble.odd.toFixed(2)}</span>
    </div>
    <div class="gold-legs">${goldDouble.items.map(renderGoldLegRow).join('')}</div>
    <div class="m" style="margin-top:4px">Prob. conjunta <b>${pc(goldDouble.prob)}</b> · EV <b style="color:${goldDouble.evVal>=0?'var(--g)':'var(--red)'}">${sgn(goldDouble.evVal)}</b> · Hoje / amanhã</div>
    <div class="act-row gold-acts">
      <button type="button" class="btn-pri" data-addcombo="${goldDouble.ids}">+ Boletim</button>
      <button type="button" data-simleg="${goldDouble.ids}">🧪 10 000×</button>
      <button type="button" data-r="${goldDouble.ids}">+ Banca</button>
    </div>
  </div>` : '';

  const goldComboCard = goldCombo ? `<div class="gold-pick-card gold-combo">
    <div class="gold-pick-hd">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span style="font-weight:800;font-size:14.5px">🏆 Combinada de Ouro</span>
        <div class="gold-n-pills">${[2,3,4].map(n => `<button type="button" class="gold-n-btn ${goldComboN===n?'on':''}" data-goldn="${n}" ${goldUniquePool.length<n?'disabled':''}>${n}J</button>`).join('')}</div>
        <span class="fund-pill ${goldCombo.avgFund>=60?'high':''}">📊 Fund. ${goldCombo.avgFund}/100</span>
      </div>
      <span class="odd-chip">@${goldCombo.odd.toFixed(2)}</span>
    </div>
    <div class="gold-legs">${goldCombo.items.map(renderGoldLegRow).join('')}</div>
    <div class="m" style="margin-top:4px">Prob. conjunta <b>${pc(goldCombo.prob)}</b> · EV <b style="color:${goldCombo.evVal>=0?'var(--g)':'var(--red)'}">${sgn(goldCombo.evVal)}</b> · Sem correlação</div>
    <div class="act-row gold-acts">
      <button type="button" class="btn-pri" data-addcombo="${goldCombo.ids}">+ Boletim</button>
      <button type="button" data-simleg="${goldCombo.ids}">🧪 10 000×</button>
      <button type="button" data-r="${goldCombo.ids}">+ Banca</button>
    </div>
  </div>` : '';

  const goldHtml = (goldSingleCard || goldDoubleCard || goldComboCard)
    ? `<div class="gold-trio">${goldSingleCard}${goldDoubleCard}${goldComboCard}</div>`
    : '';

  // Ligas disponíveis para o dropdown (respeitando desporto selecionado)
  const lgCounts = {};
  for (const [e] of allEntries) {
    if (gSport && EV[e][0] !== gSport) continue;
    const lgName = LG[e] || SP[EV[e][0]];
    lgCounts[lgName] = (lgCounts[lgName] || 0) + 1;
  }
  const leagueOpts = Object.entries(lgCounts).sort((a,b) => b[1] - a[1]);

  const q=norm(gQuery);
  const nowMs=Date.now();
  let entries=allEntries.filter(([e,ls])=>{
    if(gSport && EV[e][0]!==gSport)return false;
    if(gFav && !isFavMatch(EV[e][1], EV[e][2]))return false;
    if(gLeague && (LG[e]||SP[EV[e][0]])!==gLeague)return false;
    if(gToday){
      const tm = Date.parse(TM[e]||'');
      if(!(Number.isFinite(tm) && tm - nowMs <= 24 * 36e5))return false;
    }
    if(gSteam && !ls.some(l=>getSteamInfo(l)))return false;
    if(gEV && !ls.some(l=>ev(l.p,l.o)>0&&l.p>=0.22&&l.o<=5.0))return false;
    if(gCons){
      const approved=new Set();
      ls.forEach(l=>agentVotesForLeg(l).forEach(ag=>approved.add(ag.id)));
      if(approved.size<2)return false;
    }
    if(gInj){
      const ctx=matchContext[e];
      if(!((ctx?.home?.injuries?.length||0)+(ctx?.away?.injuries?.length||0)))return false;
    }
    if(q){const hay=norm(game(e)+' '+(LG[e]||''));if(!hay.includes(q))return false}
    return true;
  });
  entries.sort((a,b)=>{
    const fa=isFavMatch(EV[a[0]][1],EV[a[0]][2])?0:1, fb=isFavMatch(EV[b[0]][1],EV[b[0]][2])?0:1;
    if(fa!==fb)return fa-fb;
    if(gByVal){
      const ma=Math.max(...a[1].map(l=>ev(l.p,l.o))),mb=Math.max(...b[1].map(l=>ev(l.p,l.o)));
      return mb-ma;
    }
    const la=IN_PLAY_EVS.has(a[0])?0:1, lb=IN_PLAY_EVS.has(b[0])?0:1;
    if(la!==lb)return la-lb;
    return (Date.parse(TM[a[0]]||0)||0)-(Date.parse(TM[b[0]]||0)||0) || String(LG[a[0]]).localeCompare(String(LG[b[0]]));
  });

  const byLeague={};
  for(const [e,ls] of entries){
    const lg=LG[e]||SP[EV[e][0]];
    (byLeague[lg]||=[]).push([e,ls]);
  }
  const rank = l => l.mkt==='Empate'?1:l.mkt.includes(EV[l.e][1])?0:2;
  const oBtn = (l,lbl) => {
    const isEv = ev(l.p,l.o)>0&&l.p>=0.22&&l.o<=5.0;
    return`<button type="button" class="od-btn ${isEv?'is-ev':''} ${slipSel.has(l.id)?'sel':''}" data-o="${l.id}" title="${clean(l.mkt)} · Prob. ${pc(l.p)} · EV ${sgn(ev(l.p,l.o))}"><span class="lbl">${clean(lbl)}</span><b>${l.o.toFixed(2)}</b></button>`;
  };

  const count = entries.length;
  const steamTotal = allEntries.filter(([,ls])=>ls.some(l=>getSteamInfo(l))).length;
  const favTotal = allEntries.filter(([e])=>isFavMatch(EV[e][1],EV[e][2])).length;
  const toolbar = `${dashHtml}${goldHtml}<div class="toolbar">
    ${[['','Todos'],['F','⚽ Futebol'],['B','🏀 Basquetebol'],['T','🎾 Ténis']].map(([k,t])=>`<button type="button" class="chip ${k?'sp-'+k:''} ${gSport===k?'on':''}" data-gs="${k}">${t}</button>`).join('')}
    <button type="button" class="chip ${gFav?'on':''}" data-a="gfav">⭐ Favoritos${favTotal?` (${favTotal})`:''}</button>
    <button type="button" class="chip ${gToday?'on':''}" data-a="gtoday">📅 Só Hoje (24h)</button>
    <button type="button" class="chip ev-on ${gEV?'on':''}" data-a="gev">💎 Só +EV</button>
    <button type="button" class="chip cons-on ${gCons?'on':''}" data-a="gcons">🔥 Consenso (2+)</button>
    <button type="button" class="chip ${gSteam?'on':''}" data-a="gsteam">📉 Steam${steamTotal?` (${steamTotal})`:''}</button>
    <button type="button" class="chip inj-on ${gInj?'on':''}" data-a="ginj">🚑 Com Lesões</button>
    <button type="button" class="chip ${gByVal?'on':''}" data-a="gval">${gByVal?'💎 Melhor Valor':'🕒 Por Hora'}</button>
    <select id="gCasa" class="search" style="max-width:155px;cursor:pointer" title="Escolher casa de referência das odds">
      <option value="best" ${($('casa')?.value||'best')==='best'?'selected':''}>🏆 Melhor casa</option>
      <option value="betclic_fr" ${$('casa')?.value==='betclic_fr'?'selected':''}>🎯 Betclic</option>
      <option value="pinnacle" ${$('casa')?.value==='pinnacle'?'selected':''}>📊 Pinnacle</option>
      <option value="unibet_fr" ${$('casa')?.value==='unibet_fr'?'selected':''}>🟢 Unibet</option>
    </select>
    ${Object.keys(leagueStandings||{}).length?`<button type="button" class="chip" data-a="standings">🏆 Classificações</button>`:''}
    <select id="gLeague" class="search" style="max-width:210px;cursor:pointer">
      <option value="">🏆 Todas as ligas (${leagueOpts.reduce((s,x)=>s+x[1],0)})</option>
      ${leagueOpts.map(([nm,cn])=>`<option value="${clean(nm)}" ${gLeague===nm?'selected':''}>${clean(nm)} (${cn})</option>`).join('')}
    </select>
    <input class="search" id="gSearch" type="search" placeholder="Pesquisar equipa ou liga..." value="${clean(gQuery)}">
    ${gQuery?`<button type="button" class="icon-btn" data-clrsearch="g" title="Limpar pesquisa">✕</button>`:''}
  </div>
  <div class="m" style="margin-bottom:8px">${count} jogos encontrados · ponto verde = +EV · <b>carrega num jogo</b> para abrir todas as odds, forma, lesões e comparador de casas.</div>`;

  if(!count)return toolbar+`<div class="card"><p class="m" style="margin:0">Nenhum jogo corresponde aos filtros atuais.</p></div>`;

  const body = Object.entries(byLeague).map(([lg,list])=>{
    const sp = EV[list[0][0]][0];
    const cards = list.map(([e,ls])=>{
      const w=ls.filter(l=>/^(Vencedor|Vitória|Empate)/.test(l.mkt)).sort((a,b)=>rank(a)-rank(b));
      const t=ls.filter(l=>/^(Mais|Menos)/.test(l.mkt));
      const approved = new Set();
      ls.forEach(l=>agentVotesForLeg(l).forEach(ag=>approved.add(ag)));
      const voteHtml = approved.size ? `<div class="ag-votes">${[...approved].slice(0,4).map(ag=>`<span class="ag-vote-dot" title="${clean(ag.name)} aprova">${ag.icon}</span>`).join('')}<span class="m" style="font-size:11px">${approved.size} agente${approved.size>1?'s':''}</span></div>` : '';
      const isExp = expandedGames.has(e);
      const extraCount = (EXTRA_LEGS[e]||[]).length;
      const ctx = matchContext[e];
      const injCnt = (ctx?.home?.injuries?.length||0)+(ctx?.away?.injuries?.length||0);
      const b2bPill = (ctx?.home?.isB2B||ctx?.away?.isB2B)
        ? `<span class="b2b-pill" title="Equipa em Back-to-Back (2.º jogo em 2 dias)">⚡ B2B</span>`
        : ((ctx?.home?.isCongested||ctx?.away?.isCongested) ? `<span class="b2b-pill" title="Poucos dias de descanso">⚡ Fadiga</span>` : '');
      const topSteam = ls.map(getSteamInfo).filter(Boolean).sort((a,b)=>b.dropPct-a.dropPct)[0];
      const steamBadge = topSteam ? `<span class="steam-pill ${topSteam.strong?'strong':''}" title="Queda brusca da odd desde a abertura (dinheiro profissional)">${topSteam.label}</span>` : '';
      const liveSc = findLiveScoreForMatch(EV[e][1], EV[e][2], sp);
      const isLiveEv = IN_PLAY_EVS.has(e) || liveSc?.state === 'in';
      const livePillHtml = liveSc && !liveSc.noScoreFeed && liveSc.homeScore !== ''
        ? `<span class="live-pill ${liveSc.state==='in'?'in':'post'}">${liveSc.state==='in'?'<span class="live-dot"></span>':'🏁'} ${clean(liveSc.homeScore)}-${clean(liveSc.awayScore)} · ${clean(liveSc.statusText)}</span>${isLiveEv?'<span class="m" style="font-size:10.5px">pré-jogo</span>':''}`
        : (isLiveEv ? `<span class="live-pill in"><span class="live-dot"></span> Ao vivo · pré-jogo</span>` : '');
      return`<article class="gcard ${sp} ${isExp?'expanded':''}">
        <div class="gcard-top">
          <div class="gcard-meta"><span class="tag ${sp}">${ICO[sp]}</span><span class="m">${TM[e]?whenShort(TM[e]):'Demo'}</span>${livePillHtml}${steamBadge}${b2bPill}${injCnt?`<span class="badge b-bad" style="padding:1px 7px;font-size:10.5px">🚑 ${injCnt}</span>`:''}</div>
          <button type="button" class="btn-ai-mini" data-ask="${clean(game(e))}">✨ IA</button>
        </div>
        <div class="gcard-head-click" data-expand="${e}" title="Carrega para ver todas as odds e contexto">
          <div class="gcard-teams"><span class="team-inline"><button type="button" class="fav-star ${isFavTeam(EV[e][1])?'on':''}" data-favteam="${clean(EV[e][1])}" title="Favorita">★</button>${teamLogoHtml(EV[e][1],sp,ctx?.home?.logo,18)}${clean(EV[e][1])}${renderMiniForm(ctx?.home)}</span><span class="vs">vs</span><span class="team-inline"><button type="button" class="fav-star ${isFavTeam(EV[e][2])?'on':''}" data-favteam="${clean(EV[e][2])}" title="Favorita">★</button>${teamLogoHtml(EV[e][2],sp,ctx?.away?.logo,18)}${clean(EV[e][2])}${renderMiniForm(ctx?.away)}</span></div>
          ${voteHtml}
        </div>
        <div class="od-row">${w.map(l=>oBtn(l, l.mkt==='Empate'?'X':(rank(l)===0?'1':'2'))).join('')}</div>
        ${t.length?`<div class="od-row totals">${t.map(l=>oBtn(l, l.mkt.replace('Mais de ','+').replace('Menos de ','-').replace(' golos','g').replace(' pontos','p').replace(' jogos','j'))).join('')}</div>`:''}
        <button type="button" class="gcard-expand-btn" data-expand="${e}">${isExp?'▴ Esconder odds e contexto':`▾ Mais odds &amp; contexto${extraCount?` (+${extraCount} mercados)`:''}`}</button>
        ${isExp?renderGameExpanded(e, oBtn):''}
      </article>`;
    }).join('');
    const lgKey = EVENT_RAW[list[0][0]]?.sport_key || '';
    return`<div class="sec-title">${leagueLogoHtml(lg,lgKey,22)||`<span class="tag ${sp}">${ICO[sp]} ${SP[sp]}</span>`}<span>${clean(lg)}</span></div><div class="games-grid">${cards}</div>`;
  }).join('');
  return toolbar + body;
}

function renderMiniForm(t){
  const f=teamFormStr(t);
  if(!f)return'';
  return`<span class="mini-form" title="Últimos ${f.length} jogos (mais recente à esquerda)">${[...f].map(c=>`<i class="mf mf-${c}">${c==='W'?'V':c==='D'?'E':'D'}</i>`).join('')}</span>`;
}
function renderFormBadges(formStr){
  if(!formStr)return'<span class="m">Sem registo</span>';
  return`<div class="form-row" title="Mais recente à esquerda">${[...formStr.slice(-5)].map(c=>{
    const cls=c==='W'?'fb-W':c==='D'?'fb-D':'fb-L';
    const pt=c==='W'?'V':c==='D'?'E':'D';
    return`<span class="fb ${cls}" title="${c==='W'?'Vitória':c==='D'?'Empate':'Derrota'}">${pt}</span>`;
  }).join('')}</div>`;
}

function renderGameExpanded(e, oBtn){
  const ctx = matchContext[e];
  const home = EV[e][1], away = EV[e][2];
  const extras = EXTRA_LEGS[e] || [];
  const raw = EVENT_RAW[e];

  // 1) Bloco de Contexto Real (Forma, Últimos 5 jogos, Lesões, Estádio, Árbitro)
  const sp = EV[e][0];
  const teamBox = (label, t, isHome) => {
    if(!t)return`<div class="ctx-box"><h4>${clean(label)}</h4><div class="m">Sem dados detalhados disponíveis para esta competição.</div></div>`;
    const injs = t.injuries || [];
    const st = t.stats || {};
    const imp = t.injuryImpact || { level: injs.length ? 'medio' : 'nenhum', summary: injs.length ? `${injs.length} baixa(s)` : 'Sem baixas reportadas' };
    const fStr = teamFormStr(t);
    const avgTxt = (t.avgF!=null && t.avgA!=null) ? `Média U5: <b>${t.avgF}</b> marcados · <b>${t.avgA}</b> sofridos` : '';
    const recentHtml = (Array.isArray(t.recentGames) && t.recentGames.length)
      ? `<div class="recent-list">${t.recentGames.map(g=>`<div class="recent-row"><span><b style="color:${g.res==='W'?'var(--g)':g.res==='L'?'var(--red)':'var(--mut)'}">${g.res==='W'?'V':g.res==='L'?'D':'E'}</b> <b>${clean(g.score)}</b> <span class="m">${clean(g.ha||'vs')} ${clean(g.opp||'')}</span></span><span class="m">${clean(g.date||'')}</span></div>`).join('')}</div>`
      : (t.last5?.length ? `<div class="m" style="font-size:11.5px">Últimos: ${t.last5.map(clean).join(' · ')}</div>` : '');

    // Métricas profundas de jogo (Futebol: remates à baliza, posse, cantos, CS | Basket: FG%, 3P%, FT%, reb, ast, tov)
    const cells = [];
    if(sp==='F'){
      if(st.sotF!=null)cells.push(['Rem. baliza',`${st.sotF} / ${st.sotA??'—'}`]);
      if(st.shotsF!=null)cells.push(['Remates tot.',`${st.shotsF} / ${st.shotsA??'—'}`]);
      if(st.poss!=null)cells.push(['Posse',`${st.poss}%`]);
      if(st.corners!=null)cells.push(['Cantos/j',`${st.corners}`]);
      if(st.csRate!=null)cells.push(['Clean sheet',`${st.csRate}%`]);
      if(st.bttsRate!=null)cells.push(['Ambas marc.',`${st.bttsRate}%`]);
    }else if(sp==='B'){
      if(st.ppg!=null)cells.push(['PPG / Sofr.',`${st.ppg} / ${st.oppg??'—'}`]);
      if(st.fgPct!=null)cells.push(['FG%',`${st.fgPct}%`]);
      if(st.fg3Pct!=null)cells.push(['3P%',`${st.fg3Pct}%`]);
      if(st.ftPct!=null)cells.push(['FT%',`${st.ftPct}%`]);
      if(st.reb!=null)cells.push(['Ressaltos',`${st.reb}`]);
      if(st.ast!=null)cells.push(['Assist.',`${st.ast}`]);
      if(st.tov!=null)cells.push(['Turnovers',`${st.tov}`]);
      if(st.stl!=null)cells.push(['Roubos',`${st.stl}`]);
    }
    const statsGrid = cells.length ? `<div class="stat-mini-grid">${cells.map(([k,v])=>`<div class="stat-mini"><span>${k}</span><b>${clean(v)}</b></div>`).join('')}</div>` : '';
    const startersHtml = (t.starters?.length || t.leaders?.length)
      ? `<div class="starters-box">${t.leaders?.length?`<div><b>⭐ Líderes:</b> ${t.leaders.map(x=>`${clean(x.name)} (${clean(x.value)})`).join(' · ')}</div>`:''}${t.starters?.length?`<div><b>👥 Último ${sp==='B'?'cinco':'onze'}${t.startersMatch?` <span class="m" style="font-weight:500">(${clean(t.startersMatch)})</span>`:''}:</b> ${t.starters.slice(0,sp==='B'?5:11).map(clean).join(', ')}</div>`:''}</div>`
      : '';
    const impLbl = imp.level==='alto'?'🔴 Impacto Alto':imp.level==='medio'?'🟡 Impacto Mod.':imp.level==='baixo'?'🟢 Baixo impacto':'✅ OK';

    return`<div class="ctx-box">
      <h4 style="display:flex;align-items:center;gap:6px">${teamLogoHtml(label,sp,t.logo,22)}${clean(label)} ${t.rank?`<span class="lg-tag">#${t.rank}</span>`:''}</h4>
      <div class="m">Registo: <b>${clean(t.record||'—')}</b>${t.pts!=null?` · <b>${t.pts} pts</b>`:''}${t.gd?` (${clean(t.gd)})`:''}${t.splitRec?` · ${isHome?'Casa':'Fora'}${t.splitIsU5?' (U5)':''}: <b>${clean(t.splitRec)}</b>`:''}${t.restLabel?` · <span class="${t.isB2B||t.isCongested?'b2b-pill':''}">${clean(t.restLabel)}</span>`:''}</div>
      ${fStr?renderFormBadges(fStr):''}
      ${statsGrid}
      ${recentHtml}
      ${avgTxt?`<div class="m" style="font-size:11.5px;margin-top:4px">${avgTxt}</div>`:''}
      ${startersHtml}
      <div style="margin-top:7px">
        <span class="m" style="font-weight:700">🚑 Boletim médico:</span><span class="inj-impact ${clean(imp.level||'nenhum')}">${impLbl}</span>
        ${imp.summary?`<div class="m" style="font-size:11px;margin:2px 0 4px">${clean(imp.summary)}</div>`:''}
        ${injs.length?injs.map(j=>`<div class="inj-item"><div><span><b>${clean(j.name)}</b>${j.pos?` <span class="m">(${clean(j.pos)})</span>`:''}</span><span class="inj-role">${j.impact==='alto'?'⭐ Crítico':j.impact==='medio'?'Rotação':'Suplente'}${j.statSummary?` · ${clean(j.statSummary)}`:''}${j.detail?` · ${clean(j.detail)}`:''}${j.returnDate?` · Reg.: ${clean(j.returnDate)}`:''}</span></div><span class="badge ${j.impact==='alto'?'b-bad':j.impact==='medio'?'b-fair':'b-pend'}" style="padding:1px 6px;font-size:10px">${clean(j.status)}</span></div>`).join(''):`<div class="m" style="font-size:11.5px;color:var(--g)">Sem baixas relevantes reportadas.</div>`}
      </div>
    </div>`;
  };
  const h2hHtml = ctx?.h2h
    ? `<div style="margin-top:8px;padding-top:7px;border-top:1px dashed var(--line)"><div class="m" style="font-weight:700">⚔️ Confronto Direto (H2H)</div><div class="m"><b>${clean(ctx.h2h.summary)}</b></div>${(ctx.h2h.recent||[]).slice(0,4).map(r=>`<div class="m" style="font-size:11px">${clean(r.date)}: ${clean(r.home)} <b>${clean(r.score)}</b> ${clean(r.away)}</div>`).join('')}</div>`
    : '';
  const evDrifts = LEGS.filter(l=>l.e===e).map(l=>{
    const k=`${l.e}:${l.g}:${l.side}:${l.line??''}`, op=SHADOW_OPEN_MAP[k];
    if(!(op>1.05)||!(l.o>1.01))return null;
    const chg=(l.o-op)/op;
    if(Math.abs(chg)<0.02)return null;
    return { lbl: l.short || l.mkt, op, cur: l.o, chg };
  }).filter(Boolean).slice(0,4);
  const driftHtml = evDrifts.length ? `<div style="margin-top:8px;padding-top:7px;border-top:1px dashed var(--line)"><div class="m" style="font-weight:700">📈 Movimento de odds (desde abertura)</div><div class="drift-row">${evDrifts.map(d=>`<span class="drift-pill ${d.chg<0?'dn':'up'}">${d.chg<0?'📉':'📈'} ${clean(d.lbl)} ${d.op.toFixed(2)}→${d.cur.toFixed(2)} (${d.chg>0?'+':''}${(d.chg*100).toFixed(1)}%)</span>`).join('')}</div></div>` : '';
  const evDivs = getAgentDivergences().filter(x=>x.eventId===e);
  const divGameHtml = evDivs.length ? `<div class="div-banner" style="margin-top:8px;margin-bottom:0"><b>⚡ Divergência entre agentes</b>${evDivs.map(dv=>`<span class="m">${clean(dv.summary)}</span>`).join('')}</div>` : '';
  const infoBox = `<div class="ctx-box">
    <h4>🏟️ Estádio, Arbitragem &amp; H2H</h4>
    <div class="m">Local: <b>${clean(ctx?.venue||'Não divulgado')}</b></div>
    <div class="m" style="margin-top:4px">Árbitro: <b>${clean(ctx?.referee||'Ainda não divulgado')}</b></div>
    <div class="m" style="margin-top:4px">Fonte: ${ctx?`Dados reais ${clean(ctx.source||'ESPN')} (0 créditos API)`:'Indisponível para esta liga'}</div>
    ${h2hHtml}${driftHtml}${divGameHtml}
    <div class="m" style="margin-top:6px"><button type="button" class="btn-ai-mini" data-ask="${clean(game(e))}">✨ Pedir parecer à IA</button></div>
  </div>`;
  const ctxHtml = `<div class="ctx-grid">${teamBox(home, ctx?.home, true)}${teamBox(away, ctx?.away, false)}${infoBox}</div>`;

  // 1.5) Modelo Poisson (Futebol: xG, BTTS, Over 1.5/2.5/3.5 e Top 3 Placares Exatos)
  const poissonBox = sp === 'F' ? renderPoissonBox(e, ctx, LEGS.filter(l => l.e === e)) : '';

  // 2) Categorias de Odds Extras
  const cats = {};
  for(const l of extras){
    const k = l.cat || 'Outros Mercados';
    (cats[k]||=[]).push(l);
  }
  const extraHtml = Object.entries(cats).map(([cat, list])=>`
    <div class="exp-cat">
      <div class="exp-cat-title">${clean(cat)} ${list.every(x=>x.derived)?'<span class="ai-chip">Estimativa calibrada</span>':''}</div>
      <div class="exp-odds-grid">${list.map(l=>oBtn(l, l.short||l.mkt)).join('')}</div>
    </div>
  `).join('');

  // 3) Comparador de Casas de Apostas (mercado h2h)
  let cmpHtml = '';
  if(raw && Array.isArray(raw.bookmakers) && raw.bookmakers.length >= 2){
    const prefOrder = ['betclic_fr','pinnacle','unibet_fr','betsson','onexbet','betfair_ex_eu','marathonbet','winamax_fr','williamhill','coolbet'];
    const h2hBooks = raw.bookmakers
      .map(b=>({k:b.key,t:BKN[b.key]||b.title||b.key,o:b.markets?.find(m=>m.key==='h2h')?.outcomes}))
      .filter(b=>b.o?.length>=2)
      .sort((a,b)=>{
        const ia=prefOrder.indexOf(a.k),ib=prefOrder.indexOf(b.k);
        return (ia===-1?99:ia)-(ib===-1?99:ib);
      })
      .slice(0,8);
    if(h2hBooks.length>=2){
      const cols = h2hBooks[0].o.map(o=>o.name);
      const bestByCol = cols.map(name=>Math.max(...h2hBooks.map(b=>b.o.find(x=>x.name===name)?.price||0)));
      const allBestByCol = cols.map(name=>Math.max(...raw.bookmakers.map(b=>b.markets?.find(m=>m.key==='h2h')?.outcomes?.find(x=>x.name===name)?.price||0)));
      const invSum = allBestByCol.every(x=>x>1) ? allBestByCol.reduce((s,x)=>s+1/x,0) : 9;
      const arbBadge = invSum < 1.0
        ? `<span class="arb-badge ok">⚖️ Arbitragem (+${((1 - invSum) * 100).toFixed(2)}%)</span>`
        : (invSum <= 1.018 ? `<span class="arb-badge near">⚖️ Quase-arbitragem (margem ${((invSum - 1) * 100).toFixed(1)}%)</span>` : '');
      const colLbl = name => name==='Draw'?'X':(name===home?'1':name===away?'2':name.slice(0,8));
      const bc = raw.bookmakers.find(b=>b.key==='betclic_fr')?.markets?.find(m=>m.key==='h2h')?.outcomes;
      const bcStrip = bc?.length ? `<div class="cmp-betclic-strip"><b>🎯 Betclic vs Melhor Casa:</b> ${cols.map((n,ci)=>{
        const bp = bc.find(x=>x.name===n)?.price, best = allBestByCol[ci];
        if(!bp || !best) return '';
        const diff = (bp - best) / best * 100;
        const dc = diff >= -2 ? 'var(--g)' : diff >= -5 ? 'var(--warn)' : 'var(--red)';
        return `<span class="bc-chip">${colLbl(n)}: <b>${bp.toFixed(2)}</b> <small style="color:${dc}">(${best.toFixed(2)} · ${diff>=0?'+':''}${diff.toFixed(1)}%)</small></span>`;
      }).join('')}</div>` : '';
      cmpHtml = `<div class="exp-cat">
        <div class="exp-cat-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">🏦 Comparador de Casas (1X2 / Vencedor) ${arbBadge}</div>
        ${bcStrip}
        <div class="cmp-wrap"><table class="cmp-tbl">
          <thead><tr><th>Casa</th>${cols.map(n=>`<th>${colLbl(n)}</th>`).join('')}</tr></thead>
          <tbody>${h2hBooks.map(b=>`<tr><td>${clean(b.t)}</td>${cols.map((n,ci)=>{const p=b.o.find(x=>x.name===n)?.price;if(!p)return'<td>—</td>';const isBest=Math.abs(p-bestByCol[ci])<.001;return`<td><span class="${isBest?'cmp-best':''}" style="padding:2px 6px">${p.toFixed(2)}</span></td>`}).join('')}</tr>`).join('')}</tbody>
        </table></div>
      </div>`;
    }
  }

  return`<div class="gcard-exp">${ctxHtml}${poissonBox}${extraHtml||'<div class="m">Sem mercados adicionais publicados para este jogo.</div>'}${cmpHtml}</div>`;
}

function computeSoccerPoisson(evId, ctx, evLegs) {
  const h = ctx?.home, a = ctx?.away;
  let lH = 1.42, lA = 1.15;
  if (h?.avgF != null && a?.avgA != null) lH = (Number(h.avgF) + Number(a.avgA)) / 2;
  if (a?.avgF != null && h?.avgA != null) lA = (Number(a.avgF) + Number(h.avgA)) / 2;
  if (h?.stats?.sotF != null && a?.stats?.sotF != null) {
    lH += (Number(h.stats.sotF) - 4.2) * 0.06;
    lA += (Number(a.stats.sotF) - 3.6) * 0.06;
  }
  const hLeg = evLegs.find(l => l.g === 'h2h' && l.side === 'home');
  const aLeg = evLegs.find(l => l.g === 'h2h' && l.side === 'away');
  const totLeg = evLegs.find(l => l.g === 'totals' && l.side === 'over' && l.line != null);
  if (hLeg && aLeg && hLeg.p > 0 && aLeg.p > 0) {
    const mTot = totLeg ? clamp(Number(totLeg.line) + (totLeg.p - 0.5) * 1.4, 1.5, 4.2) : (lH + lA);
    const shareH = clamp((hLeg.p + 0.16) / (hLeg.p + aLeg.p + 0.32), 0.22, 0.78);
    lH = lH * 0.6 + (mTot * shareH) * 0.4;
    lA = lA * 0.6 + (mTot * (1 - shareH)) * 0.4;
  }
  lH = clamp(lH, 0.35, 3.6);
  lA = clamp(lA, 0.35, 3.6);
  const fact = [1, 1, 2, 6, 24, 120, 720];
  const pois = (lam, k) => Math.exp(-lam) * Math.pow(lam, k) / fact[k];
  let sum = 0, btts = 0, o15 = 0, o25 = 0, o35 = 0;
  const scores = [];
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 6; j++) {
      const pr = pois(lH, i) * pois(lA, j);
      sum += pr;
      scores.push({ s: `${i}-${j}`, p: pr });
    }
  }
  scores.forEach(x => { x.p /= sum; });
  for (const x of scores) {
    const [i, j] = x.s.split('-').map(Number);
    if (i > 0 && j > 0) btts += x.p;
    if (i + j > 1.5) o15 += x.p;
    if (i + j > 2.5) o25 += x.p;
    if (i + j > 3.5) o35 += x.p;
  }
  scores.sort((x, y) => y.p - x.p);
  return { xGHome: lH, xGAway: lA, bttsYes: btts, bttsNo: 1 - btts, over15: o15, over25: o25, over35: o35, topScores: scores.slice(0, 3) };
}
function renderPoissonBox(evId, ctx, evLegs) {
  const po = computeSoccerPoisson(evId, ctx, evLegs);
  const fair = p => p > 0.01 ? (1 / p).toFixed(2) : '—';
  return `<div class="poisson-box">
    <div class="row" style="margin:0 0 6px"><b>🎯 Modelo Poisson (Golos &amp; Placar Exato)</b><span class="m">xG estimado: <b>${po.xGHome.toFixed(2)}</b> - <b>${po.xGAway.toFixed(2)}</b></span></div>
    <div class="poisson-grid">
      <div class="p-pill"><span>BTTS Sim</span><b>${pc(po.bttsYes)} <small>@${fair(po.bttsYes)}</small></b></div>
      <div class="p-pill"><span>BTTS Não</span><b>${pc(po.bttsNo)} <small>@${fair(po.bttsNo)}</small></b></div>
      <div class="p-pill"><span>+1.5 golos</span><b>${pc(po.over15)} <small>@${fair(po.over15)}</small></b></div>
      <div class="p-pill"><span>+2.5 golos</span><b>${pc(po.over25)} <small>@${fair(po.over25)}</small></b></div>
      <div class="p-pill"><span>+3.5 golos</span><b>${pc(po.over35)} <small>@${fair(po.over35)}</small></b></div>
    </div>
    <div class="m" style="margin-top:6px">Placares mais prováveis: ${po.topScores.map(t => `<span class="lg-tag"><b>${t.s}</b> ${pc(t.p)}</span>`).join(' ')}</div>
  </div>`;
}

let _liveCombosCache = { key: '', data: [] };
function getLiveSettledCombosDays() {
  const now = Date.now();
  const daysRaw = (Array.isArray(combosHistory?.days) ? combosHistory.days : []).filter(d => {
    const t = Number(d?.createdAt) || Date.parse(d?.date || '');
    return Number.isFinite(t) && now - t <= 7 * 864e5;
  });
  const key = `${liveScoresAt}|${combosHistory?.updatedAt || 0}|${daysRaw.length}`;
  if (_liveCombosCache.key === key) return _liveCombosCache.data;
  if (!daysRaw.length || !liveScores.some(m => m.state === 'post')) {
    _liveCombosCache = { key, data: daysRaw };
    return daysRaw;
  }
  let any = false;
  outer: for (const d of daysRaw) {
    for (const c of (d.combos || [])) {
      if (c.status !== 'PENDING') continue;
      for (const l of (c.legs || [])) {
        if (l.status === 'PENDING' && findFinishedResultForPick(l)) { any = true; break outer; }
      }
    }
  }
  if (!any) {
    _liveCombosCache = { key, data: daysRaw };
    return daysRaw;
  }
  const cloned = JSON.parse(JSON.stringify(daysRaw));
  for (const d of cloned) {
    for (const c of (d.combos || [])) {
      if (c.status !== 'PENDING') continue;
      const legs = c.legs || [];
      for (const l of legs) {
        if (l.status !== 'PENDING') continue;
        const hit = findFinishedResultForPick(l);
        if (!hit) continue;
        const st = gradeOutcomeClient(l, hit.hs, hit.as);
        if (!st) continue;
        l.status = st;
        l.score = hit.label;
        l.liveSettled = true;
      }
      if (legs.some(l => l.status === 'RED')) {
        c.status = 'RED'; c.pnl = -(+c.stake || 10); c.settledAt = now; c.liveSettled = true;
      } else if (legs.length && legs.every(l => l.status === 'GREEN' || l.status === 'VOID')) {
        const eo = legs.reduce((a, l) => a * (l.status === 'GREEN' ? (+l.odd) : 1), 1);
        c.status = eo > 1 ? 'GREEN' : 'VOID';
        c.pnl = c.status === 'GREEN' ? +((+c.stake || 10) * (eo - 1)).toFixed(2) : 0;
        c.settledAt = now; c.liveSettled = true;
      }
    }
  }
  _liveCombosCache = { key, data: cloned };
  return cloned;
}

function renderCombinadas(){
  const histDays = getLiveSettledCombosDays();
  const flatC = histDays.flatMap(d => d.combos || []);
  const hG = flatC.filter(c => c.status === 'GREEN').length;
  const hR = flatC.filter(c => c.status === 'RED').length;
  const hP = flatC.filter(c => c.status === 'PENDING').length;

  const switcher = `<div class="sport-tabs" style="margin-bottom:12px">
    <button type="button" class="sport-tab ${comboView==='today'?'on':''}" data-cview="today">🎯 5 Sugestões de Hoje</button>
    <button type="button" class="sport-tab ${comboView==='history'?'on':''}" data-cview="history">📅 Histórico (Últimos 7 dias)<span class="st-cnt">${hG}G/${hR}R${hP?` · ${hP}⏳`:''}</span></button>
  </div>`;

  if (comboView === 'history') {
    const bestWin = flatC.filter(c => c.status === 'GREEN').sort((a,b) => (+b.odd) - (+a.odd))[0];
    const dash = `<div class="dash-grid">
      <div class="dash-card" style="--dc:var(--acc2)"><small>📅 Dias guardados</small><b class="dv num">${histDays.length} / 7</b><span class="ds">Retenção máx. 1 semana</span></div>
      <div class="dash-card" style="--dc:var(--g)"><small>🟢 Combinadas GREEN</small><b class="dv num" style="color:var(--g)">${hG}</b><span class="ds">Fechadas automaticamente</span></div>
      <div class="dash-card" style="--dc:var(--red)"><small>🔴 Combinadas RED</small><b class="dv num" style="color:var(--red)">${hR}</b><span class="ds">Falhou pelo menos 1 jogo</span></div>
      <div class="dash-card" style="--dc:var(--warn)"><small>${bestWin?'🏆 Maior Odd Acertada':'⏳ Ainda em jogo'}</small><b class="dv num">${bestWin?'@'+(+bestWin.odd).toFixed(2):hP}</b><span class="ds">${bestWin?clean(bestWin.name):'Aguardar final dos jogos'}</span></div>
    </div>`;

    if (!histDays.length) {
      return switcher + dash + `<div class="card"><p class="m" style="margin:0">Ainda não há histórico guardado. A partir de hoje, as 5 combinadas sugeridas são gravadas automaticamente todos os dias (até 7 dias atrás).</p></div>`;
    }

    const body = histDays.map(d => {
      const cs = d.combos || [];
      const dg = cs.filter(c=>c.status==='GREEN').length, dr = cs.filter(c=>c.status==='RED').length, dp = cs.filter(c=>c.status==='PENDING').length;
      const dLabel = d.createdAt ? new Date(d.createdAt).toLocaleDateString('pt-PT',{weekday:'long',day:'2-digit',month:'2-digit'}) : d.date;
      const cards = cs.map((c, ci) => {
        const stB = c.status==='GREEN'?`<span class="badge b-ok">🟢 GREEN</span>`:c.status==='RED'?`<span class="badge b-bad">🔴 RED</span>`:c.status==='VOID'?`<span class="badge b-pend">⚪ Anulada</span>`:`<span class="badge b-pend">⏳ Em jogo</span>`;
        const rtPill = c.liveSettled ? `<span class="badge b-ok" style="padding:1px 6px;font-size:10px">⚡ Tempo real</span>` : '';
        return `<div class="card k${(c.idx||ci+1)-1} res-${c.status}">
          <div class="row" style="margin-top:0"><b>#${c.idx||ci+1} ${clean(c.name)} ${rtPill}</b><span style="display:flex;gap:6px;align-items:center">${stB}<span class="odd-chip">@${(+c.odd).toFixed(2)}</span></span></div>
          <div class="m" style="margin-bottom:6px">Prob. conjunta <b>${pc(c.pModel||0)}</b> · EV ${sgn(c.ev||0)}</div>
          ${(c.legs||[]).map(l => {
            const ic = l.status==='GREEN'?'🟢':l.status==='RED'?'🔴':l.status==='VOID'?'⚪':'⏳';
            return `<div class="leg ${l.sport}"><div><b>${ic} ${clean(l.label)}</b><div class="m" style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${teamLogoHtml(l.home,l.sport,'',18)}${clean(l.home)} - ${teamLogoHtml(l.away,l.sport,'',18)}${clean(l.away)} · ${whenShort(l.commenceTime)}${l.score?` · 🏁 <b>${clean(l.score)}</b>`:''}</div></div><span class="odd-chip">@${(+l.odd).toFixed(2)}</span></div>`;
          }).join('')}
        </div>`;
      }).join('');
      return `<div class="sec-title"><span>📅 ${clean(dLabel)} (${clean(d.date)})</span><span class="lg-tag">${dg}G / ${dr}R${dp?` · ${dp} em jogo`:''}</span></div><div class="combos-grid">${cards}</div>`;
    }).join('');
    return switcher + dash + `<div class="m" style="margin-bottom:10px">As 5 sugestões ficam guardadas automaticamente todos os dias (no máximo até <b>7 dias atrás</b>) e fecham a GREEN/RED em tempo real mal os jogos acabam.</div>` + body;
  }

  const items = five();
  const cards = items.map(({n,c,i})=>{
    if(!c)return`<div class="card k${i}"><b>#${i+1} ${n}</b><p class="m">Sem seleções suficientes com estes filtros.</p></div>`;
    const same=new Set(c.map(l=>l.e)).size<c.length,p=P(c),o=O(c),ce=ev(p,o),conf=Math.round(c.reduce((s,l)=>s+l.conf,0)/c.length-4*(c.length-1));
    const badge=ce>0?`<span class="badge b-ok">💎 EV ${sgn(ce)} · Stake ${(kelly(p,o,.125,i==4?.005:.01)*cash()).toFixed(2)}€</span>`:ce>=-.05?`<span class="badge b-fair">✅ Equilibrada (${sgn(ce)})</span>`:`<span class="badge b-bad">Margem ${sgn(ce)}</span>`;
    return`<div class="card k${i}">
      <div class="row" style="margin-top:0"><b>#${i+1} ${n}</b><span class="odd-chip">@${o.toFixed(2)}</span></div>
      ${c.map(l=>`<div class="leg ${EV[l.e][0]}"><div><a data-x="${l.id}" href="#">${clean(l.mkt)}</a> ${aiChip(l)}<div class="m" style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${tag(l.e)} ${teamLogoHtml(EV[l.e][1],EV[l.e][0],matchContext[l.e]?.home?.logo,18)}<b>${clean(EV[l.e][1])}</b> - ${teamLogoHtml(EV[l.e][2],EV[l.e][0],matchContext[l.e]?.away?.logo,18)}<b>${clean(EV[l.e][2])}</b></div><div class="m">${clean(l.why)}</div></div><span class="odd-chip">@${l.o.toFixed(2)}</span></div>`).join('')}
      ${same?'<span class="badge b-bad">Correlacionada (mesmo jogo)</span>':`<div class="m">Prob. conjunta <b>${pc(p)}</b></div><div class="pb"><i style="width:${Math.min(100,p*100)}%"></i></div><div class="m">Confiança <b>${conf}%</b></div><div class="pb conf"><i style="width:${clamp(conf,0,100)}%"></i></div>${badge}`}
      <div class="act-row"><button type="button" class="btn-pri" data-addcombo="${c.map(l=>l.id)}">+ Boletim</button><button type="button" data-r="${c.map(l=>l.id)}">+ Banca</button></div>
    </div>`;
  }).join('');
  return switcher + `<div class="toolbar"><button type="button" class="btn-pri" data-a="gen">🎲 Gerar novas 5</button><button type="button" class="chip ${onlyEV?'on':''}" data-a="ev">Só +EV</button><button type="button" class="chip ${noRisk?'on':''}" data-a="risk">Excluir risco</button><button type="button" class="chip ${sgm?'on':''}" data-a="sgm">Mesmo jogo</button></div><div class="combos-grid">${cards}</div>`;
}

function renderAgentsCompareChart(list) {
  const dateSet = new Set();
  for (const ag of list) for (const h of (ag.bankHistory || [])) if (h?.date) dateSet.add(h.date);
  const realDates = [...dateSet].sort();
  const labels = realDates.length ? ['Início', ...realDates.slice(-14)] : ['Início', 'Hoje'];
  const series = list.map(ag => {
    const byDate = Object.fromEntries((ag.bankHistory || []).map(h => [h.date, +h.bank || 100]));
    let last = +(ag.bankStart || 100);
    const pts = labels.map((d, idx) => {
      if (idx === 0) return +(ag.bankStart || 100);
      if (byDate[d] != null) last = byDate[d];
      else if (idx === labels.length - 1) last = +(ag.bankCurrent || last);
      return last;
    });
    return { ag, pts };
  });
  const allVals = series.flatMap(s => s.pts).concat([100]);
  const loRaw = Math.min(...allVals), hiRaw = Math.max(...allVals);
  const pad = Math.max(2, (hiRaw - loRaw) * 0.2);
  const minY = Math.floor(loRaw - pad), maxY = Math.ceil(hiRaw + pad);
  const W = 640, H = 195, PL = 44, PR = 14, PT = 14, PB = 26;
  const xOf = i => PL + (labels.length > 1 ? (i / (labels.length - 1)) * (W - PL - PR) : (W - PL - PR) / 2);
  const yOf = v => PT + (maxY > minY ? ((maxY - v) / (maxY - minY)) * (H - PT - PB) : (H - PT - PB) / 2);
  const y100 = yOf(100);
  const grid = [minY, (minY + maxY) / 2, maxY].map(v => `<line x1="${PL}" x2="${W - PR}" y1="${yOf(v).toFixed(1)}" y2="${yOf(v).toFixed(1)}" stroke="var(--line)" stroke-width="1"/><text x="${PL - 6}" y="${(yOf(v) + 4).toFixed(1)}" fill="var(--mut)" font-size="10" text-anchor="end">${v.toFixed(0)}€</text>`).join('');
  const paths = series.map(({ ag, pts }) => {
    const d = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    const lastIdx = pts.length - 1;
    const isDim = activeAgentId !== 'ALL' && activeAgentId !== ag.id;
    return `<g opacity="${isDim ? '0.25' : '1'}"><path d="${d}" fill="none" stroke="${ag.color || '#6366f1'}" stroke-width="${activeAgentId === ag.id ? '3.2' : '2.2'}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${xOf(lastIdx).toFixed(1)}" cy="${yOf(pts[lastIdx]).toFixed(1)}" r="4" fill="${ag.color || '#6366f1'}"><title>${clean(ag.name)}: ${pts[lastIdx].toFixed(2)}€</title></circle></g>`;
  }).join('');
  const xTicks = labels.map((l, i) => (i === 0 || i === labels.length - 1 || i % Math.max(1, Math.floor(labels.length / 5)) === 0)
    ? `<text x="${xOf(i).toFixed(1)}" y="${H - 7}" fill="var(--mut)" font-size="10" text-anchor="${i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}">${clean(l.length > 6 ? l.slice(5) : l)}</text>` : '').join('');
  const legend = series.map(({ ag, pts }) => `<button type="button" class="chart-leg-btn" data-ag="${ag.id}" style="${activeAgentId === ag.id ? `border-color:${ag.color};color:var(--ink)` : ''}"><i style="background:${ag.color || '#6366f1'}"></i>${ag.icon} ${clean(ag.name.replace(/^Especialista |^Estrategista |^Caçador de /, ''))} <b>${pts.at(-1).toFixed(2)}€</b></button>`).join('');
  return `<div class="chart-box">
    <div class="row" style="margin:0 0 8px"><b>📈 Comparativo das 5 Bancas (evolução diária)</b><span class="m">Linha tracejada = 100€ inicial</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Comparativo das bancas dos 5 agentes">
      ${grid}
      <line x1="${PL}" x2="${W - PR}" y1="${y100.toFixed(1)}" y2="${y100.toFixed(1)}" stroke="var(--mut)" stroke-dasharray="4 4" stroke-width="1"/>
      ${paths}
      ${xTicks}
    </svg>
    <div class="chart-legend">${legend}</div>
  </div>`;
}

function getAgentDivergences() {
  const { picks, tickets } = getActiveSim();
  const byEv = new Map();
  const agNames = Object.fromEntries(getActiveAgents().map(a => [a.id, `${a.icon} ${a.name}`]));
  const push = (it, parentAg) => {
    if (!it || it.status !== 'PENDING' || !it.eventId) return;
    if (!['h2h', 'dc', 'dnb', 'spreads'].includes(it.market)) return;
    const dir = (it.side === 'home' || it.side === 'dc1x') ? 'H' : (it.side === 'away' || it.side === 'dcx2') ? 'A' : '';
    if (!dir) return;
    const arr = byEv.get(it.eventId) || [];
    arr.push({ dir, ag: agNames[parentAg] || parentAg, label: it.label, match: `${it.home} - ${it.away}` });
    byEv.set(it.eventId, arr);
  };
  for (const p of picks) push(p, p.agentId || 'valor');
  for (const tk of tickets) if (tk.status === 'PENDING') for (const l of (tk.legs || [])) push(l, tk.agentId || 'combinadas');
  const out = [];
  for (const [eventId, list] of byEv.entries()) {
    const hs = list.filter(x => x.dir === 'H');
    const as = list.filter(x => x.dir === 'A');
    if (hs.length && as.length) {
      out.push({
        eventId,
        match: list[0].match,
        summary: `${list[0].match}: ${hs[0].ag} (${hs[0].label}) vs ${as[0].ag} (${as[0].label})`,
      });
    }
  }
  return out;
}
function renderAgentsBacktestAndCalib(picks, tickets) {
  const allReal = [...picks, ...tickets]
    .filter(x => !x.legacy && (x.status === 'GREEN' || x.status === 'RED'))
    .sort((a, b) => (Date.parse(a.settledAt || a.createdAt || 0) || 0) - (Date.parse(b.settledAt || b.createdAt || 0) || 0));
  if (!allReal.length) return '';
  const targetList = allReal.filter(x => btCfg.target === 'ALL' || (x.agentId || (x.legs ? 'combinadas' : 'valor')) === btCfg.target);
  const startB = Math.max(10, +btCfg.bank || 200);
  let cur = startB, peak = startB, maxDd = 0, staked = 0;
  const pts = [cur];
  for (const x of targetList) {
    const o = +x.odd || 1;
    const st = btCfg.mode === 'flat5' ? 5
      : btCfg.mode === 'pct2' ? Math.max(1, cur * 0.02)
      : Math.max(1, (+x.stake || 5) * (startB / 100));
    const stake = Math.min(cur, st);
    staked += stake;
    if (x.status === 'GREEN') cur += stake * (o - 1);
    else cur -= stake;
    if (cur > peak) peak = cur;
    const dd = peak > 0 ? (peak - cur) / peak : 0;
    if (dd > maxDd) maxDd = dd;
    pts.push(+cur.toFixed(2));
  }
  const pnl = cur - startB;
  const roi = staked > 0 ? pnl / staked : 0;
  const minV = Math.min(...pts, startB) * 0.98, maxV = Math.max(...pts, startB) * 1.02;
  const rng = Math.max(1, maxV - minV);
  const svgW = 460, svgH = 74;
  const poly = pts.map((v, i) => `${(i / Math.max(1, pts.length - 1) * svgW).toFixed(1)},${(svgH - ((v - minV) / rng) * (svgH - 8) - 4).toFixed(1)}`).join(' ');
  const baseY = (svgH - ((startB - minV) / rng) * (svgH - 8) - 4).toFixed(1);

  const buckets = [
    { lbl: '< 45%', min: 0, max: 0.45, n: 0, ps: 0, w: 0 },
    { lbl: '45–60%', min: 0.45, max: 0.60, n: 0, ps: 0, w: 0 },
    { lbl: '60–75%', min: 0.60, max: 0.75, n: 0, ps: 0, w: 0 },
    { lbl: '75%+', min: 0.75, max: 1.01, n: 0, ps: 0, w: 0 },
  ];
  for (const x of allReal) {
    const pv = +(x.pModel ?? x.pBase ?? 0);
    if (!(pv > 0 && pv <= 1)) continue;
    const b = buckets.find(k => pv >= k.min && pv < k.max);
    if (b) { b.n++; b.ps += pv; if (x.status === 'GREEN') b.w++; }
  }
  const agOpts = [['ALL', 'Todos os 5 agentes'], ...getActiveAgents().map(a => [a.id, `${a.icon} ${a.name}`])];

  return `<div class="bt-grid">
    <div class="card" style="margin-top:0">
      <div class="row" style="margin:0 0 6px"><b>🧪 Simulador "E se eu tivesse seguido..."</b><span class="m">${targetList.length} apostas</span></div>
      <div class="calc-row" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:8px">
        <label>Banca (€)<input id="btBank" type="number" min="10" step="10" value="${startB}"></label>
        <label>Seguir<select id="btTarget">${agOpts.map(([id, nm]) => `<option value="${id}" ${btCfg.target === id ? 'selected' : ''}>${clean(nm)}</option>`).join('')}</select></label>
        <label>Stake<select id="btMode">
          <option value="agent" ${btCfg.mode === 'agent' ? 'selected' : ''}>Proporcional</option>
          <option value="pct2" ${btCfg.mode === 'pct2' ? 'selected' : ''}>2% fixa</option>
          <option value="flat5" ${btCfg.mode === 'flat5' ? 'selected' : ''}>5€ fixa</option>
        </select></label>
      </div>
      <div class="row" style="margin:0 0 6px;font-size:12.5px">
        <span>Final: <b class="num" style="color:${pnl >= 0 ? 'var(--g)' : 'var(--red)'}">${cur.toFixed(2)}€ (${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}€)</b></span>
        <span>ROI: <b>${staked ? sgn(roi) : '—'}</b> · DD máx: <b>${(maxDd * 100).toFixed(1)}%</b></span>
      </div>
      <svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;height:74px;display:block;background:var(--bg2);border-radius:8px;border:1px solid var(--line)">
        <line x1="0" y1="${baseY}" x2="${svgW}" y2="${baseY}" stroke="rgba(148,163,184,.4)" stroke-dasharray="4 4"/>
        <polyline fill="none" stroke="${pnl >= 0 ? '#10b981' : '#f43f5e'}" stroke-width="2.5" points="${poly}"/>
      </svg>
    </div>
    <div class="card" style="margin-top:0">
      <div class="row" style="margin:0 0 8px"><b>🎯 Calibração (Previsto vs Real)</b><span class="m">Acerto vs Prob.</span></div>
      ${buckets.filter(b => b.n > 0).map(b => {
        const avgP = b.ps / b.n, wr = b.w / b.n;
        return `<div class="calib-row">
          <div class="row" style="margin:0;font-size:11.5px"><b>${b.lbl}</b><span class="m">${b.n} apostas · Prev.: <b>${pc(avgP)}</b> · Real: <b style="color:${Math.abs(wr - avgP) <= 0.12 ? 'var(--g)' : 'var(--warn)'}">${pc(wr)}</b></span></div>
          <div class="calib-bars"><i style="width:${(avgP * 100).toFixed(1)}%;background:var(--acc2)" title="Previsto"></i><i style="width:${(wr * 100).toFixed(1)}%;background:var(--g)" title="Real"></i></div>
        </div>`;
      }).join('') || '<div class="m">Aguardando mais apostas resolvidas.</div>'}
    </div>
  </div>`;
}
function renderAgentsHeatmap(picks, tickets) {
  const buckets = {};
  const add = (label, status, stake, pnl) => {
    if (status !== 'GREEN' && status !== 'RED') return;
    const g = (buckets[label] ||= { n: 0, w: 0, st: 0, pnl: 0 });
    g.n++; if (status === 'GREEN') g.w++; g.st += (+stake || 0); g.pnl += (+pnl || 0);
  };
  const mktMap = { h2h: '1X2/ML', totals: 'Totais', dc: '1X/X2', dnb: 'DNB', spreads: 'Spreads' };
  for (const p of picks) {
    if (p.legacy) continue;
    add(`${SP[p.sport] || p.sport} · ${mktMap[p.market] || p.market}`, p.status, p.stake, p.pnl);
    if (p.league) add(`🏆 ${p.league}`, p.status, p.stake, p.pnl);
  }
  for (const tk of tickets) {
    if (tk.legacy) continue;
    add('🎟️ Combinadas', tk.status, tk.stake, tk.pnl);
  }
  const entries = Object.entries(buckets).sort((a, b) => b[1].n - a[1].n || b[1].pnl - a[1].pnl);
  if (!entries.length) return '';
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="margin:0 0 4px"><b>🔥 Mapa de Calor — ROI por Liga &amp; Mercado</b><span class="m">${entries.length} segmentos reais</span></div>
    <div class="heat-grid">${entries.map(([k, g]) => {
      const roi = g.st > 0 ? g.pnl / g.st : 0;
      const cls = g.pnl > 0 ? 'pos' : g.pnl < 0 ? 'neg' : '';
      return `<div class="heat-cell ${cls}"><b>${clean(k)}</b><div class="m">${g.w}G / ${g.n - g.w}R · ${pc(g.w / g.n)}</div><div style="font-weight:700;color:${g.pnl > 0 ? 'var(--g)' : g.pnl < 0 ? 'var(--red)' : 'var(--ink2)'}">${sgn(roi)} (${g.pnl >= 0 ? '+' : ''}${g.pnl.toFixed(2)}€)</div></div>`;
    }).join('')}</div>
  </div>`;
}
function renderAgentes(){
  const list = getActiveAgents();
  const sorted = [...list].sort((a,b)=>(b.bankCurrent||100)-(a.bankCurrent||100));
  const { picks, tickets } = getActiveSim();

  // KPIs de Banca Combinada dos 5 Agentes + CLV global
  const totStart = list.reduce((s,a)=>s+(+a.bankStart||100),0);
  const totBank = list.reduce((s,a)=>s+(+a.bankCurrent||100),0);
  const totPnl = +(totBank - totStart).toFixed(2);
  const totG = list.reduce((s,a)=>s+(+(a.stats?.greens)||0),0);
  const totR = list.reduce((s,a)=>s+(+(a.stats?.reds)||0),0);
  const totPend = list.reduce((s,a)=>s+(+(a.stats?.pending)||0),0);
  const totStk = list.reduce((s,a)=>s+(+(a.stats?.staked)||0),0);
  const totRoi = totStk > 0 ? totPnl / totStk : 0;
  const totWr = (totG + totR) > 0 ? totG / (totG + totR) : 0;
  let clvSum = 0, clvCnt = 0, clvBeat = 0;
  for (const ag of list) {
    const c = +(ag.stats?.clvCount) || 0;
    if (c > 0) { clvSum += (+ag.stats.clvAvg || 0) * c; clvCnt += c; clvBeat += (+ag.stats.clvBeatRate || 0) * c; }
  }
  const gClvAvg = clvCnt > 0 ? clvSum / clvCnt : null;
  const gClvBeat = clvCnt > 0 ? clvBeat / clvCnt : null;
  const combDash = `<div class="dash-grid">
    <div class="dash-card" style="--dc:var(--acc2)"><small>💼 Banca Combinada (5 Agentes)</small><b class="dv num" style="color:${totPnl>=0?'var(--g)':'var(--red)'}">${totBank.toFixed(2)}€</b><span class="ds">${totPnl>=0?'+':''}${totPnl.toFixed(2)}€ vs ${totStart.toFixed(0)}€ inicial</span></div>
    <div class="dash-card" style="--dc:var(--g)"><small>🎯 Win Rate Global</small><b class="dv num">${(totG+totR)?pc(totWr):'—'}</b><span class="ds">${totG}G / ${totR}R · ${totPend} em jogo</span></div>
    <div class="dash-card" style="--dc:${totRoi>=0?'var(--g)':'var(--red)'}"><small>📈 ROI Combinado</small><b class="dv num" style="color:${totRoi>=0?'var(--g)':'var(--red)'}">${totStk?sgn(totRoi):'—'}</b><span class="ds">Apostado: ${totStk.toFixed(2)}€</span></div>
    <div class="dash-card" style="--dc:var(--warn)"><small>📊 CLV Médio (Mercado)</small><b class="dv num" style="color:${gClvAvg==null?'var(--ink)':gClvAvg>=0?'var(--g)':'var(--red)'}">${gClvAvg!=null?sgn(gClvAvg):'—'}</b><span class="ds">${clvCnt?`${Math.round(gClvBeat*100)}% acima do fecho (${clvCnt})`:'A aguardar odds de fecho'}</span></div>
  </div>`;
  const chartHtml = renderAgentsCompareChart(list);
  const heatHtml = renderAgentsHeatmap(picks, tickets);
  const btCalibHtml = renderAgentsBacktestAndCalib(picks, tickets);
  const divs = getAgentDivergences();
  const divBanner = divs.length ? `<div class="div-banner"><b>⚡ Divergência entre Agentes (${divs.length})</b>${divs.slice(0,3).map(d=>`<span class="m">• ${clean(d.summary)}</span>`).join('')}</div>` : '';
  const alertsHtml = serverAlerts.length
    ? `<div class="alerts-strip"><div class="row" style="margin:0 0 4px"><b>🔔 Alertas Recentes (Telegram / Feed)</b><span class="m" style="font-size:11px">0 € · ver <code>⚙️ Definições</code> p/ ligar bot Telegram</span></div>${serverAlerts.slice(0,4).map(a=>`<div class="alert-row"><div><b>${clean(a.title)}</b><div class="m" style="font-size:11px">${clean(a.body)}</div></div><span class="lg-tag" style="white-space:nowrap">${clean(a.badge||'Alerta')}</span></div>`).join('')}</div>`
    : '';

  const board = `<div class="agents-grid">${sorted.map(ag=>{
    const st = ag.stats || {};
    const pl = +((ag.bankCurrent||100)-(ag.bankStart||100)).toFixed(2);
    const active = activeAgentId === ag.id;
    const rngTxt = ag.strategy?.mode==='combos' ? '4€–8€' : '5€–10€';
    const lrnCnt = (ag.journal||[]).length;
    const clvTxt = st.clvCount ? ` · <span style="white-space:nowrap">CLV ${sgn(st.clvAvg||0)}</span>` : '';
    return`<button type="button" class="ag-card ${active?'active':''}" style="--ac:${ag.color||'#6366f1'}" data-ag="${ag.id}">
      <div class="ag-head"><span class="ag-name">${ag.icon} ${clean(ag.name)}</span><span class="m" style="color:${pl>=0?'var(--g)':'var(--red)'};font-weight:700">${pl>=0?'+':''}${pl.toFixed(2)}€</span></div>
      <div class="ag-bank num">${(+ag.bankCurrent||100).toFixed(2)}€</div>
      <div class="ag-stats"><span>${st.greens||0}G / ${st.reds||0}R</span><span>${st.pending||0} em jogo</span><span>ROI ${st.staked?sgn(st.roi||0):'—'}</span></div>
      <div class="m" style="font-size:11px">💶 Gestão: <b>${rngTxt}</b>${lrnCnt?` · 🧠 ${lrnCnt}d`:''}${clvTxt}</div>
      <div class="m" style="font-size:11.5px;line-height:1.3">${clean(ag.role)}</div>
    </button>`;
  }).join('')}</div>`;

  const simBanner = localAgentSim
    ? `<div class="sim-banner"><span>🧪 <b>Simulação interativa ativa no teu browser</b> — os agentes atualizaram bancas e pesos com resultados simulados. Os dados reais do GitHub (09:00 / 23:55 UTC) continuam intactos.</span><button type="button" class="icon-btn" data-a="resetagsim">↺ Repor dados oficiais</button></div>`
    : '';

  const selAgent = activeAgentId==='ALL' ? null : list.find(a=>a.id===activeAgentId);
  let spotlightHtml = '';
  let detailHtml = '';
  if(selAgent){
    const allCombined = [...tickets,...picks];
    const myPending = allCombined.filter(x=>(x.agentId||(x.legs?'combinadas':'valor'))===selAgent.id && x.status==='PENDING');
    let spotItem = myPending[0] || null, isPreview = false;
    if(!spotItem){ spotItem = pickDailyBetForAgent(selAgent, allCombined); isPreview = true; }

    let spotPickHtml = '<div class="m">Sem jogos disponíveis agora para gerar aposta deste agente.</div>';
    if(spotItem){
      const matchLegs = Array.isArray(spotItem.legs)
        ? spotItem.legs.map(sl=>findMatchingLiveLeg(sl)).filter(Boolean)
        : [findMatchingLiveLeg(spotItem)].filter(Boolean);
      const legIds = matchLegs.map(l=>l.id);
      const slipBtn = legIds.length===1
        ? `<button type="button" data-o="${legIds[0]}">${slipSel.has(legIds[0])?'✓ No boletim':'+ Boletim'}</button>`
        : (legIds.length>=2 ? `<button type="button" data-addcombo="${legIds.join(',')}">+ Boletim (dupla)</button>` : '');
      const evalBtn = legIds.length ? `<button type="button" data-simleg="${legIds.join(',')}">🧪 Avaliar 10 000×</button>` : '';
      spotPickHtml = `
        <div class="spot-pick">
          <div>
            <b>${Array.isArray(spotItem.legs)?'🎟️ '+clean(spotItem.title):clean(spotItem.label)}</b>
            <div class="m" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">${Array.isArray(spotItem.legs)?spotItem.legs.map(sl=>`${teamLogoHtml(sl.home,sl.sport,'',16)}${clean(sl.home)} - ${teamLogoHtml(sl.away,sl.sport,'',16)}${clean(sl.away)}`).join(' · '):`${teamLogoHtml(spotItem.home,spotItem.sport,'',16)}${clean(spotItem.home)} - ${teamLogoHtml(spotItem.away,spotItem.sport,'',16)}${clean(spotItem.away)} <span class="lg-tag">${leagueLogoHtml(spotItem.league,spotItem.sportKey,14)}${clean(spotItem.league||'')}</span>`}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="badge ${isPreview?'b-fair':'b-pend'}">${isPreview?'Pronta p/ hoje':(spotItem.simulated?'🧪 Pendente':'⏳ Oficial')}</span>
            <span class="odd-chip">@${(+spotItem.odd).toFixed(2)}</span>
          </div>
        </div>
        <div class="spot-quote">${buildSpotlightQuote(selAgent, spotItem, isPreview)}</div>
        <div class="act-row">
          <button type="button" class="btn-sim" data-simag="${selAgent.id}">⚡ Simular Resultado &amp; Aprender</button>
          <button type="button" data-followag="${selAgent.id}">📋 Seguir na Minha Banca</button>
          <button type="button" data-genag="${selAgent.id}">🎲 Nova Aposta do Dia</button>
          ${slipBtn}${evalBtn}
        </div>`;
    }

    let flashHtml = '';
    if(lastAgentSimReport && lastAgentSimReport.agentId === selAgent.id){
      const r = lastAgentSimReport;
      flashHtml = `<div class="sim-flash ${r.tone==='good'?'':r.tone}">
        <div style="font-weight:700;margin-bottom:6px">⚡ Resultado da Simulação — ${clean(r.headline)}</div>
        ${(r.items||[]).map(x=>`<div class="sim-flash-item">
          <span><b>${clean(x.label||x.title)}</b>${x.home?` <span class="m">(${clean(x.home)} - ${clean(x.away)})</span>`:''}${x.score?` · 🏁 <b>${clean(x.score)}</b>`:''}</span>
          <span class="badge ${x.status==='GREEN'?'b-ok':'b-bad'}">${x.status==='GREEN'?'🟢 GREEN +':'🔴 RED '}${(+x.pnl).toFixed(2)}€</span>
        </div>`).join('')}
        ${(r.changes||[]).length?`<div style="margin-top:8px"><b>🧠 O que aprendeu &amp; ajustou:</b>${r.changes.map(c=>`<div class="m" style="color:var(--acc2)">→ ${clean(c)}</div>`).join('')}</div>`:''}
      </div>`;
    }

    spotlightHtml = `<div class="agent-spotlight" style="--ac:${selAgent.color||'var(--acc)'}">
      <div class="row" style="margin-top:0">
        <b>📣 Aposta do Dia — ${selAgent.icon} ${clean(selAgent.name)}</b>
        <span class="odd-chip">Banca ${(+selAgent.bankCurrent||100).toFixed(2)}€</span>
      </div>
      ${spotPickHtml}${flashHtml}
    </div>`;

    const s = selAgent.strategy || {};
    const jList = (selAgent.journal||[]).slice(0, 7);
    const last = jList[0];
    const hist = selAgent.bankHistory || [];
    const maxB = Math.max(101,...hist.map(h=>+h.bank||100)), minB = Math.min(99,...hist.map(h=>+h.bank||100));
    const wts = Object.entries(s.weights||{}).filter(([,v])=>Math.abs(v-1)>.005);
    const lrn = selAgent.learning || {};
    const hf = lrn.highFund, lf = lrn.lowFund;
    const br = selAgent.brain || {};
    const pw = br.pillarWeights || {};
    const brCnt = br.evalCount || 0;
    const brBrier = brCnt > 0 ? (br.brierModel / brCnt) : null;
    const brMkt = brCnt > 0 ? (br.brierMarket / brCnt) : null;
    const brBetter = brBrier != null && brMkt != null && brBrier < brMkt;
    const lwEntries = Object.entries(br.leagueWeights || {}).filter(([,v])=>Math.abs(v-1)>=0.008).sort((a,b)=>b[1]-a[1]).slice(0,8);
    const mwEntries = Object.entries(br.marketWeights || {}).filter(([,v])=>Math.abs(v-1)>=0.008).sort((a,b)=>b[1]-a[1]).slice(0,6);
    const memList = (br.episodicMemory || []).slice(0, 5);
    const brainHtml = `<div class="brain-box">
      <div class="row" style="margin:0 0 4px">
        <b>🧠 Cérebro &amp; Aprendizagem IA (Gradiente L2 + Shadow)</b>
        <span class="badge ${brBetter?'b-ok':'b-fair'}">${brBrier!=null?`Brier ${brBrier.toFixed(3)} vs ${brMkt.toFixed(3)} Merc.`:'A aguardar amostras'}</span>
      </div>
      <div class="m">Treinado em <b>${br.ownEvalCount||0}</b> apostas próprias + <b>${br.shadowEvalCount||0}</b> observadas (shadow) · Mérito no consenso: <b>${agentMerit(selAgent).toFixed(2)}×</b></div>
      <div class="brain-grid">${PILLAR_META.map(([k,lbl])=>{
        const v = +(pw[k] ?? 1);
        const pctW = clamp(((v - 0.45) / (1.85 - 0.45)) * 100, 5, 100);
        const cls = v >= 1.15 ? 'hi' : v <= 0.88 ? 'lo' : '';
        return `<div class="pillar-row"><div class="pillar-hd"><span>${lbl}</span><b>${v.toFixed(2)}×</b></div><div class="pillar-bar"><i class="${cls}" style="width:${pctW.toFixed(0)}%"></i></div></div>`;
      }).join('')}</div>
      ${(lwEntries.length||mwEntries.length)?`<div style="margin-top:8px"><div class="m"><b>Especialização aprendida (ligas &amp; mercados):</b></div><div class="aff-pills">${lwEntries.map(([k,v])=>`<span class="aff-pill ${v>1?'up':'dn'}">${leagueLogoHtml(k,'',14)}${clean(k)} ${v>1?'↑':'↓'} ${(+v).toFixed(2)}</span>`).join('')}${mwEntries.map(([k,v])=>{const [spK,mkK]=k.split('|');return `<span class="aff-pill ${v>1?'up':'dn'}">${ICO[spK]||''} ${clean(mkK)} ${v>1?'↑':'↓'} ${(+v).toFixed(2)}</span>`}).join('')}</div></div>`:''}
      ${memList.length?`<div style="margin-top:8px"><div class="m"><b>Memória episódica (post-mortem):</b></div>${memList.map(m=>`<div class="mem-item ${m.status}">${m.status==='GREEN'?'🟢':'🔴'} <b>${clean(m.match||m.league)}</b> <span class="m">(${clean(m.date)} · @${(+m.odd||0).toFixed(2)})</span> — ${clean(m.lesson)}</div>`).join('')}</div>`:''}
    </div>`;
    const isC = s.mode === 'combos';
    const stakeBaseEur = Math.max(isC?4:5, Math.min(isC?8:10, (+selAgent.bankCurrent||100) * (+s.stakePct || (isC?0.055:0.07))));
    detailHtml = `<div class="card" style="border-left-color:${selAgent.color||'var(--acc)'};margin-bottom:14px">
      <div class="row" style="margin-top:0"><b>📊 Estratégia &amp; Aprendizagem — ${selAgent.icon} ${clean(selAgent.name)}</b><span class="ai-chip">${last?(last.simulated?'Simulação: ':'Revisão: ')+whenShort(last.at):'Revisão automática às 23:55 UTC'}</span></div>
      <div class="m">${clean(selAgent.role)}</div>
      <div class="kpi-grid">
        <div class="kpi"><small>Prob. mínima</small><b>${pc(s.minProb||0)}</b></div>
        <div class="kpi"><small>EV mínimo</small><b>${sgn(s.minEdge||0)}</b></div>
        <div class="kpi"><small>Odds aceites</small><b>${(+s.minOdd||1).toFixed(2)}–${(+s.maxOdd||3).toFixed(2)}</b></div>
        <div class="kpi"><small>Stake dinâmica</small><b>${((s.stakePct||(isC?0.055:0.07))*100).toFixed(1)}%</b><small>~${stakeBaseEur.toFixed(1)}€ (${isC?'4€–8€':'5€–10€'})</small></div>
      </div>
      ${brainHtml}
      ${(hf?.n||lf?.n)?`<div class="m" style="margin:6px 0">🎯 <b>Aprendizagem por Fundamento:</b> Fund. ≥60: <b>${hf.w||0}/${hf.n||0}</b> (${(hf.pnl||0)>=0?'+':''}${(hf.pnl||0).toFixed(2)}€) · Fund. &lt;60: <b>${lf.w||0}/${lf.n||0}</b> (${(lf.pnl||0)>=0?'+':''}${(lf.pnl||0).toFixed(2)}€) · Atualizações: <b>${lrn.totalUpdates||0}</b></div>`:''}
      ${hist.length>1?`<div class="m"><b>Evolução da banca</b></div><div class="spark">${hist.slice(-24).map(h=>`<i style="height:${maxB>minB?15+85*(h.bank-minB)/(maxB-minB):60}%" title="${h.date}: ${(+h.bank).toFixed(2)}€"></i>`).join('')}</div>`:''}
      ${wts.length?`<div class="bkt-grid">${wts.map(([k,v])=>`<div class="bkt"><b>${clean(agSegLabel(k))}</b><div class="m">Peso ${(+v).toFixed(2)} ${v<1?'↓':'↑'}</div></div>`).join('')}</div>`:''}
      ${jList.length?`<div style="margin-top:10px"><b>🧠 Diário de Aprendizagem Diária (últimos ${jList.length} dia${jList.length>1?'s':''})</b>${jList.map(j=>`<div class="adv-box" style="margin-top:6px"><div style="display:flex;justify-content:space-between;gap:6px"><b>${clean(j.date)}${j.simulated?' · 🧪 Simulado':''}</b><span class="m"><b>${j.greens||0}G / ${j.reds||0}R</b> · ${(j.pnl||0)>=0?'+':''}${(+j.pnl||0).toFixed(2)}€ · Banca ${(+j.bank||100).toFixed(2)}€</span></div>${(j.lessons||[]).map(x=>`<div class="m">• ${clean(x)}</div>`).join('')}${(j.changes||[]).map(x=>`<div class="m" style="color:var(--acc2)">→ ${clean(x)}</div>`).join('')}</div>`).join('')}</div>`:''}
    </div>`;
  } else if (lastAgentSimReport && lastAgentSimReport.agentId === 'ALL') {
    const r = lastAgentSimReport;
    spotlightHtml = `<div class="sim-flash ${r.tone==='good'?'':r.tone}" style="margin:0 0 14px">
      <div style="font-weight:700;margin-bottom:6px">⚡ ${clean(r.headline)}</div>
      ${(r.summaries||[]).map(s=>`<div class="sim-flash-item">
        <span><b>${s.icon} ${clean(s.name)}</b> <span class="m">· ${clean(s.topChange)}</span></span>
        <span class="badge ${s.pnl>0?'b-ok':s.pnl<0?'b-bad':'b-fair'}">${s.greens}G/${s.reds}R · ${s.pnl>=0?'+':''}${s.pnl.toFixed(2)}€ → ${s.bank.toFixed(2)}€</span>
      </div>`).join('')}
      <div class="m" style="margin-top:6px">Clica num agente acima para ler o diário completo e a nova Aposta do Dia.</div>
    </div>`;
  } else {
    spotlightHtml = `<div class="card" style="margin:0 0 14px;--s:var(--ai);padding:11px 14px"><div class="m" style="color:var(--ink2)">👆 <b>Clica em qualquer agente acima</b> para ver a sua <b>Aposta do Dia</b> explicada na 1.ª pessoa, simular o resultado e vê-lo aprender em tempo real!</div></div>`;
  }

  const agMap = Object.fromEntries(list.map(a=>[a.id,a]));
  const allItems = [...tickets,...picks].filter(x=>{
    const aid = x.agentId || (x.legacy ? 'legacy' : (x.legs ? 'combinadas' : 'valor'));
    if(activeAgentId!=='ALL' && aid!==activeAgentId)return false;
    if(simFlt!=='ALL' && x.status!==simFlt)return false;
    return true;
  }).sort((a,b)=>(a.status==='PENDING')-(b.status==='PENDING')||(b.settledAt||b.createdAt||0)-(a.settledAt||a.createdAt||0));

  const badge = x => x.status==='GREEN'?`<span class="badge b-ok">🟢 GREEN +${(+x.pnl).toFixed(2)}€</span>`:x.status==='RED'?`<span class="badge b-bad">🔴 RED ${(+x.pnl).toFixed(2)}€</span>`:x.status==='VOID'?`<span class="badge b-pend">⚪ Anulada</span>`:`<span class="badge b-pend">${x.simulated?'🧪':'⏳'} Em jogo</span>`;
  const itemCards = allItems.slice(0,60).map(x=>{
    const aid = x.agentId || (x.legacy?'legacy':(x.legs?'combinadas':'valor'));
    const ag = agMap[aid];
    const agPill = ag?`<span class="lg-tag" style="border:1px solid ${ag.color}44">${ag.icon} ${clean(ag.name)}</span>`:`<span class="lg-tag">Histórico</span>`;
    const simBannerPill = x.simulated?`<span class="ai-chip">Sim.</span>`:(x.liveSettled?`<span class="badge b-ok" style="padding:1px 7px;font-size:10.5px">⚡ Tempo real</span>`:'');
    if(x.legs){
      return`<div class="card res-${x.status}"><div class="row" style="margin-top:0"><b>🎟️ ${clean(x.title)} ${simBannerPill}</b>${badge(x)}</div><div class="m">${agPill} Odd <b>@${(+x.odd).toFixed(2)}</b> · Stake <b>${(+x.stake).toFixed(2)}€</b> · Prob. ${pc(x.pModel||0)}</div>${x.legs.map(l=>`<div class="leg ${l.sport}"><div><b>${clean(l.label)}</b><div class="m">${ICO[l.sport]||''} ${clean(l.home)} - ${clean(l.away)} · ${whenShort(l.commenceTime)}${l.score?` · 🏁 ${clean(l.score)}`:''}${l.liveSettled?` <span class="badge b-ok" style="padding:0 5px;font-size:9.5px">⚡</span>`:''}</div></div><span class="odd-chip">@${(+l.odd).toFixed(2)}</span></div>`).join('')}</div>`;
    }
    const lsPick = x.status==='PENDING' ? findLiveScoreForMatch(x.home, x.away, x.sport) : null;
    const lsPickHtml = lsPick ? `<span class="live-pill ${lsPick.state==='in'?'in':'post'}">${lsPick.state==='in'?'Ao vivo: ':'Final: '}${clean(lsPick.homeScore)}-${clean(lsPick.awayScore)} (${clean(lsPick.statusText)})</span>` : '';
    const fScore = x.fundScore ?? x.scouting?.fundScore ?? null;
    const fundPillHtml = fScore!=null
      ? `<span class="fund-pill ${fScore>=60?'high':fScore<48?'low':''}" title="Avaliação fundamental (Forma, Remates/FG%/3P%, Defesa, Casa/Fora e Impacto Médico)">📊 Fund. ${fScore}/100</span>`
      : '';
    const formPillHtml = (x.formNote || Math.abs(x.ctxDelta||0)>=0.002)
      ? `<span class="form-impact-pill ${(x.ctxDelta||0)>0.002?'pos':(x.ctxDelta||0)<-0.002?'neg':''}" title="${clean(x.formNote||'Análise fundamental aplicada')}">${(x.ctxDelta||0)>=0?'+':''}${((x.ctxDelta||0)*100).toFixed(1)}%</span>`
      : '';
    const scoutLine = (x.scouting?.reasons?.length ? x.scouting.reasons.join(' · ') : x.formNote) || '';
    const stkPill = x.stakeReason ? ` · <span class="lg-tag" title="${clean(x.stakeReason)}">${x.stakeTier==='alta'?'🔥':'💶'} ${clean(x.stakeReason)}</span>` : '';
    const liveMatchOdd = x.status==='PENDING' ? findMatchingLiveLeg(x)?.o : null;
    const clvVal = x.clv != null ? +x.clv : (liveMatchOdd > 1.01 ? (+x.odd / liveMatchOdd - 1) : null);
    const clvClose = x.closeOdd ?? liveMatchOdd;
    const clvPill = clvVal != null && Math.abs(clvVal) >= 0.001
      ? `<span class="clv-pill ${clvVal>=0?'pos':'neg'}" title="Closing Line Value vs odd de fecho">CLV ${sgn(clvVal)}${clvClose?` (@${(+clvClose).toFixed(2)})`:''}</span>`
      : '';
    return`<div class="card ${x.sport} res-${x.status}"><div class="row" style="margin-top:0"><b>${clean(x.label)} ${simBannerPill}</b>${badge(x)}</div><div class="m" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">${agPill} <span class="tag ${x.sport}">${ICO[x.sport]} ${SP[x.sport]}</span> ${teamLogoHtml(x.home,x.sport,'',18)}<b>${clean(x.home)}</b> - ${teamLogoHtml(x.away,x.sport,'',18)}<b>${clean(x.away)}</b> · ${whenShort(x.commenceTime)} ${lsPickHtml} ${fundPillHtml} ${formPillHtml} ${clvPill}</div>${scoutLine?`<div class="m" style="font-size:11.5px">🎯 ${clean(scoutLine)}</div>`:''}<div class="row"><span class="m">Odd <b>@${(+x.odd).toFixed(2)}</b>${x.bookmaker?` (${clean(x.bookmaker)})`:''} · Stake <b>${(+x.stake).toFixed(2)}€</b> · Prob. <b>${pc(x.pModel||0)}</b>${stkPill}</span>${x.score?`<span class="lg-tag">🏁 ${clean(x.score)}</span>`:''}</div></div>`;
  }).join('');

  return`<div class="row" style="margin:0 0 12px">
    <div><h3 style="margin:0;font-size:18px">🤖 Centro Multi-Agente</h3><div class="m">Os prognósticos fecham automaticamente a GREEN/RED assim que o jogo acaba (tempo real a cada 30s + gravação automática a cada 2h no GitHub).</div></div>
    <div style="display:flex;gap:7px;flex-wrap:wrap">
      <button type="button" class="btn-sim" data-a="simallag">⚡ Simular Dia dos 5 &amp; Aprender</button>
      <button type="button" class="chip ${activeAgentId==='ALL'?'on':''}" data-ag="ALL">Ver todos</button>
    </div>
  </div>
  ${simBanner}${combDash}${chartHtml}${divBanner}${heatHtml}${btCalibHtml}${alertsHtml}${board}${spotlightHtml}${detailHtml}
  <div class="toolbar">${[['ALL','Todas'],['PENDING','⏳ Em jogo'],['GREEN','🟢 Green'],['RED','🔴 Red']].map(([k,t])=>`<button type="button" class="chip ${simFlt===k?'on':''}" data-sf="${k}">${t}</button>`).join('')}</div>
  ${itemCards||'<div class="card"><p class="m" style="margin:0">Sem apostas neste filtro ainda.</p></div>'}`;
}

function renderEV(){
  const list = LEGS.filter(l=>!evFlt||EV[l.e][0]===evFlt).sort((a,b)=>{
    const ra=(a.p>=.25&&a.o<=4.5)?1:0, rb=(b.p>=.25&&b.o<=4.5)?1:0;
    if(ra!==rb)return rb-ra;
    return ev(b.p,b.o)-ev(a.p,a.o);
  }).slice(0,60);
  return`<div class="card" style="margin-top:0">
    <details><summary style="cursor:pointer;font-weight:600;color:var(--ink2)">📋 Colar odds manualmente (Betclic)</summary>
      <textarea id="paste" placeholder="Cola o texto de um evento.\nEx:\nVale Azul\nSerra FC\nVale Azul 1,80"></textarea>
      <button type="button" class="btn-pri" data-a="paste">Atualizar odds coladas</button>${msg?`<p class="m">${clean(msg)}</p>`:''}
    </details>
  </div>
  <div class="toolbar" style="margin-top:14px">${['','F','B','T'].map(s=>`<button type="button" class="chip ${s?'sp-'+s:''} ${evFlt===s?'on':''}" data-f="${s}">${s?ICO[s]+' '+SP[s]:'Todos'}</button>`).join('')}</div>
  ${list.map(legCard).join('')||'<p class="m">Sem seleções.</p>'}`;
}

function inferBankLegMeta(l) {
  if (l.market && l.side) return l;
  const nm = norm(l.mkt || '');
  let market = l.market || '', side = l.side || '', line = l.line ?? null;
  if (!market) {
    if (/^empate$/.test(nm)) { market = 'h2h'; side = 'draw'; }
    else if (/hipotese dupla.*ou empate|1x/.test(nm)) { market = 'dc'; side = 'dc1x'; }
    else if (/empate ou|x2/.test(nm)) { market = 'dc'; side = 'dcx2'; }
    else if (/sem empate/.test(nm)) { market = 'dc'; side = 'dc12'; }
    else if (/^dnb /.test(nm)) { market = 'dnb'; side = l.home && nm.includes(norm(l.away)) ? 'away' : 'home'; }
    else if (/^(mais|menos) de ([\d.]+)/.test(nm)) {
      const m = nm.match(/^(mais|menos) de ([\d.]+)/);
      market = 'totals'; side = m[1] === 'mais' ? 'over' : 'under'; line = +m[2];
    } else if (/^vencedor /.test(nm)) {
      market = 'h2h';
      const target = nm.replace(/^vencedor /, '');
      side = l.away && norm(l.away).includes(target) ? 'away' : 'home';
    }
  }
  return { ...l, market, side, line };
}
function gradeBankBetLive(b, resolver) {
  const rawLegs = Array.isArray(b.legs) && b.legs.length
    ? b.legs
    : (String(b.mkt||'').includes(' | ') ? String(b.mkt).replace(/^[^:]+:\s*(?=.*\|)/,'').split(' | ').map(t=>({mkt:t.trim(),home:'',away:'',sport:'',league:'',odd:0,time:''})) : [{ mkt: b.mkt, home: '', away: '', sport: '', league: '', odd: b.o, time: '' }]);
  const legs = rawLegs.map(l => inferBankLegMeta(resolver ? resolver(l) : l));
  let anyRed = false, allDone = true;
  const gradedLegs = legs.map(l => {
    if (!l.home || !l.away || !l.market || !l.side) { allDone = false; return { ...l, liveStatus: null, liveScore: '' }; }
    const ls = findLiveScoreForMatch(l.home, l.away, l.sport);
    if (!ls || ls.noScoreFeed || ls.homeScore === '') { allDone = false; return { ...l, liveStatus: null, liveScore: '' }; }
    const sc = `${ls.homeScore}-${ls.awayScore}`;
    if (ls.state !== 'post') { allDone = false; return { ...l, liveStatus: 'IN', liveScore: sc }; }
    const direct = teamTokensMatch(ls.home, l.home, l.sport === 'T');
    const hs = direct ? +ls.homeScore : +ls.awayScore;
    const as = direct ? +ls.awayScore : +ls.homeScore;
    const st = gradeOutcomeClient({ sport: l.sport, market: l.market, side: l.side, line: l.line, threeWay: l.sport === 'F' && l.market === 'h2h' }, hs, as);
    if (st === 'RED') anyRed = true;
    else if (st !== 'GREEN' && st !== 'VOID') allDone = false;
    return { ...l, liveStatus: st, liveScore: sc };
  });
  const overall = anyRed ? 0 : (allDone && gradedLegs.length ? 1 : null);
  return { legs: gradedLegs, overall };
}
function runBankAutoSettle(force = false) {
  if (!bankAutoSettle && !force) return 0;
  let changed = 0;
  for (const b of bank.bets) {
    if (b.r != null) continue;
    const res = gradeBankBetLive(b);
    if (res.overall === 1 || res.overall === 0) {
      b.r = res.overall;
      changed++;
    }
  }
  if (changed) save();
  return changed;
}
function encodeBankSync() {
  const json = JSON.stringify(bank);
  return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeBankSync(raw) {
  const cleanStr = String(raw || '').trim();
  if (!cleanStr) throw new Error('Código vazio');
  let b64 = cleanStr;
  if (b64.includes('banca=')) {
    const m = b64.match(/banca=([A-Za-z0-9\-_]+)/);
    if (m) b64 = m[1];
  }
  b64 = b64.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const parsed = JSON.parse(decodeURIComponent(escape(atob(b64))));
  if (!Array.isArray(parsed?.bets)) throw new Error('Formato inválido');
  return { start: +parsed.start || 100, bets: parsed.bets };
}
function openSyncModal() {
  const code = encodeBankSync();
  const link = `${location.origin}${location.pathname}?banca=${code}`;
  const pairLink = cloudSyncCode ? `${location.origin}${location.pathname}?sync=${encodeURIComponent(cloudSyncCode)}` : '';
  const lastTxt = cloudSyncLastOk ? new Date(cloudSyncLastOk).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
  const stLine = !cloudSyncCode
    ? '⚪ Desativada — ativa abaixo para sincronizar PC ↔ Telemóvel sozinho (0 €).'
    : (cloudSyncStatus === 'syncing' ? '⏳ A sincronizar com a nuvem...'
      : (cloudSyncStatus === 'err' ? `⚠️ Erro na última tentativa${cloudSyncErrMsg ? ': ' + clean(cloudSyncErrMsg) : ''}`
      : `🟢 <b>Ativa</b>${lastTxt ? ` · última sync: <b>${lastTxt}</b>` : ''}`));
  $('dlg').innerHTML = `<h3 style="margin:0 0 6px">☁️ Sincronização Automática (PC ↔ Telemóvel)</h3>
    <p class="m" style="margin:0 0 10px">Sincroniza sozinho a tua <b>💰 Banca</b>, <b>⭐ Favoritas</b>, <b>🛡️ Gestão de Risco</b>, <b>⚡ Auto-fechar</b> e <b>🏠 Casa</b> via Cloudflare KV gratuito (0 €).</p>
    <div style="padding:10px 12px;border-radius:11px;background:var(--bg2);border:1px solid ${cloudSyncCode?'var(--g-bd)':'var(--line)'};margin-bottom:10px">
      <div class="m" style="margin-bottom:6px">${stLine}</div>
      <label class="m">Código pessoal (mín. 6 caracteres, igual no PC e no Android)
        <input id="cloudSyncIn" type="text" value="${clean(cloudSyncCode)}" placeholder="ex.: prog-XXXX-XXXX" autocomplete="off" style="width:100%;margin-top:4px;font-family:ui-monospace,monospace">
      </label>
      <div class="act-row" style="margin-top:8px">
        <button type="button" data-a="gensynccode">🎲 Gerar código</button>
        <button type="button" class="btn-pri" data-a="savecloudsync">☁️ Ativar &amp; Sincronizar</button>
        ${cloudSyncCode ? `<button type="button" data-a="syncnow">🔄 Sincronizar agora</button><button type="button" data-a="stopcloudsync">🔌 Desligar</button>` : ''}
      </div>
      ${pairLink ? `<div style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)">
        <div class="m"><b>Link de emparelhamento (abre 1 vez no Android):</b></div>
        <textarea class="sync-ta" id="pairOut" readonly style="min-height:54px">${clean(pairLink)}</textarea>
        <div class="act-row" style="margin-top:6px"><button type="button" class="btn-sim" data-a="copypairlink">📋 Copiar link de emparelhamento</button></div>
      </div>` : ''}
    </div>
    <details class="m" style="padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg2)">
      <summary style="cursor:pointer;font-weight:700;color:var(--ink2)">📦 Transferência manual por link (?banca=...)</summary>
      <div style="margin-top:8px">
        <textarea class="sync-ta" id="syncOut" readonly>${clean(link)}</textarea>
        <div class="act-row" style="margin:6px 0 10px"><button type="button" data-a="copysync">📋 Copiar link</button></div>
        <textarea class="sync-ta" id="syncIn" placeholder="Cola aqui o link (?banca=...) ou código..."></textarea>
        <div class="act-row" style="margin-top:6px"><button type="button" data-a="importsync">✓ Importar Banca</button></div>
      </div>
    </details>
    <div class="act-row" style="justify-content:flex-end;margin-top:10px"><button type="button" data-a="close">Fechar</button></div>`;
  if (!$('dlg').open) $('dlg').showModal();
}
function openStandingsModal(selectedKey = '') {
  const keys = Object.keys(leagueStandings || {});
  if (!keys.length) return;
  const activeKey = selectedKey && leagueStandings[selectedKey] ? selectedKey : (keys.find(k => k === 'soccer_epl') || keys[0]);
  const info = leagueStandings[activeKey];
  const isNba = activeKey === 'basketball_nba';
  const rows = info?.rows || [];
  $('dlg').innerHTML = `<div class="row" style="margin:0 0 8px"><h3 style="margin:0">🏆 Classificações</h3><button type="button" data-a="close">Fechar</button></div>
    <select id="stLeagueSel" class="search" style="max-width:100%;cursor:pointer">${keys.map(k => `<option value="${k}" ${k===activeKey?'selected':''}>${clean(leagueStandings[k]?.league || k)}</option>`).join('')}</select>
    <div class="st-tbl-wrap"><table class="st-tbl"><thead><tr><th>#</th><th style="text-align:left">Equipa</th><th>J</th><th>${isNba?'V-D':'V-E-D'}</th>${isNba?'<th>Casa</th><th>Fora</th>':'<th>Golos</th><th>SG</th><th>Pts</th>'}</tr></thead>
    <tbody>${rows.slice(0, 30).map(r => `<tr><td>${r.rank ?? '—'}</td><td class="tm">${teamLogoHtml(r.team, isNba?'B':'F', r.logo, 16)}${clean(r.team)}${r.conf?` <span class="m">(${clean(r.conf)})</span>`:''}</td><td>${r.gp ?? '—'}</td><td>${clean(r.overall || '—')}</td>${isNba?`<td>${clean(r.homeSplit||'—')}</td><td>${clean(r.awaySplit||'—')}</td>`:`<td>${r.gf??'—'}:${r.ga??'—'}</td><td>${clean(r.gd||'—')}</td><td><b>${r.pts??'—'}</b></td>`}</tr>`).join('')}</tbody></table></div>`;
  const sel = $('stLeagueSel');
  if (sel) sel.onchange = () => openStandingsModal(sel.value);
  if (!$('dlg').open) $('dlg').showModal();
}
function renderRiskReadinessCard() {
  const curCash = cash();
  const todayIso = new Date().toISOString().slice(0, 10);
  const todayDone = bank.bets.filter(b => b.r != null && String(b.createdAt || '').slice(0, 10) === todayIso);
  const todayPnl = todayDone.reduce((s, b) => s + (b.r ? b.s * (b.o - 1) : -b.s), 0);
  const slLimit = -(Math.max(10, curCash - todayPnl) * (riskCfg.stopLossPct / 100));
  const hitSl = todayPnl <= slLimit;
  const maxSafeStake = Math.max(0.5, +(curCash * (riskCfg.maxStakePct / 100)).toFixed(2));
  const { picks } = getActiveSim();
  const segs = {};
  for (const p of picks) {
    if (p.legacy || (p.status !== 'GREEN' && p.status !== 'RED')) continue;
    const k = p.league || SP[p.sport] || p.sport;
    const g = (segs[k] ||= { n: 0, st: 0, pnl: 0 });
    g.n++; g.st += (+p.stake || 0); g.pnl += (+p.pnl || 0);
  }
  const segList = Object.entries(segs).map(([k, g]) => ({ k, n: g.n, roi: g.st > 0 ? g.pnl / g.st : 0, ready: g.n >= 20 && g.pnl > 0 })).sort((a, b) => b.n - a.n).slice(0, 4);
  return `<div class="card risk-box" style="margin-top:0;--s:${hitSl ? 'var(--red)' : 'var(--g)'}">
    <div class="row" style="margin:0 0 6px"><b>🛡️ Modo "Pronto para Banca Real"</b><span class="badge ${hitSl ? 'b-bad' : 'b-ok'}">${hitSl ? '🛑 Stop-Loss atingido' : `🟢 Stake máx.: ${maxSafeStake.toFixed(2)}€`}</span></div>
    <div class="calc-row" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:8px">
      <label>Stop-Loss diário (%)<input id="riskSl" type="number" min="1" max="50" step="1" value="${riskCfg.stopLossPct}"></label>
      <label>Stake máx. / aposta (%)<input id="riskMax" type="number" min="0.5" max="10" step="0.5" value="${riskCfg.maxStakePct}"></label>
    </div>
    <div class="m" style="margin-bottom:6px">P&amp;L hoje: <b style="color:${todayPnl >= 0 ? 'var(--g)' : 'var(--red)'}">${todayPnl >= 0 ? '+' : ''}${todayPnl.toFixed(2)}€</b> · Limite diário: <b>${slLimit.toFixed(2)}€</b></div>
    ${segList.length ? `<div class="aff-pills">${segList.map(s => `<span class="aff-pill ${s.ready ? 'up' : ''}">${s.ready ? '✅ Real' : '⏳'} ${clean(s.k)}: ${s.n}/20 · ${sgn(s.roi)}</span>`).join('')}</div>` : '<div class="m">Validação mínima: 20 apostas e ROI positivo por liga antes de apostar real.</div>'}
  </div>`;
}
function renderBanca(){
  const g=k=>[...new Set(bank.bets.map(b=>b[k]))].map(v=>`<div class="m"><b>${clean(v)}</b>: ${stats(bank.bets.filter(b=>b[k]==v))}</div>`).join('');
  const settled=bank.bets.filter(b=>b.r!=null);
  let run=bank.start;const eq=[run];settled.forEach(b=>{run+=b.r?b.s*(b.o-1):-b.s;eq.push(+run.toFixed(2))});
  const maxE=Math.max(bank.start+1,...eq),minE=Math.min(bank.start-1,...eq);
  const sparkHtml=eq.length>1?`<div class="m" style="margin-top:8px"><b>Evolução da banca</b></div><div class="spark">${eq.slice(-24).map((v,i)=>`<i style="height:${maxE>minE?15+85*(v-minE)/(maxE-minE):60}%" title="#${i}: ${v.toFixed(2)}€"></i>`).join('')}</div>`:'';

  const calcs=`<div class="calc-grid">
    <div class="card" style="margin-top:0;--s:var(--g)">
      <div class="row" style="margin-top:0"><b>📐 Calculadora Kelly &amp; +EV</b><span class="lg-tag">Gestão de risco</span></div>
      <div class="calc-row">
        <label>Odd decimal<input id="kc-odd" type="number" step="0.01" min="1.01" value="2.10"></label>
        <label>Prob. estimada (%)<input id="kc-prob" type="number" step="0.5" min="1" max="99" value="52"></label>
        <label>Banca (€)<input id="kc-bank" type="number" step="1" min="1" value="${cash().toFixed(2)}"></label>
        <label>Fração Kelly
          <select id="kc-frac">
            <option value="0.25" selected>¼ Kelly (Conservador)</option>
            <option value="0.5">½ Kelly (Moderado)</option>
            <option value="1">Full Kelly (Agressivo)</option>
          </select>
        </label>
      </div>
      <div class="calc-out" id="kc-out"></div>
    </div>
    <div class="card" style="margin-top:0;--s:var(--acc2)">
      <div class="row" style="margin-top:0"><b>⚖️ Calculadora Surebet / Hedge</b><span class="lg-tag">Arbitragem</span></div>
      <div class="calc-row">
        <label>Odd Lado 1<input id="sb-o1" type="number" step="0.01" min="1.01" value="2.15"></label>
        <label>Odd Lado 2<input id="sb-o2" type="number" step="0.01" min="1.01" value="2.05"></label>
      </div>
      <div class="calc-row" style="grid-template-columns:1fr">
        <label>Investimento total (€)<input id="sb-tot" type="number" step="1" min="1" value="100"></label>
      </div>
      <div class="calc-out" id="sb-out"></div>
    </div>
  </div>`;

  const myDone = bank.bets.filter(b => b.r != null);
  const myStaked = myDone.reduce((s, b) => s + (+b.s || 0), 0);
  const myPnl = myDone.reduce((s, b) => s + (b.r ? b.s * (b.o - 1) : -b.s), 0);
  const myRoi = myStaked > 0 ? myPnl / myStaked : 0;
  const cmpAgentsHtml = `<div class="card" style="margin-top:0;--s:var(--acc2)">
    <div class="row" style="margin-top:0"><b>⚖️ A Minha Banca vs Os 5 Agentes</b><span class="m">Copia as apostas pendentes de qualquer agente com 1 clique</span></div>
    <div class="cmp-bank-row"><span><b>👤 Eu (Banca Pessoal)</b> · ${myDone.filter(b=>b.r===1).length}G/${myDone.filter(b=>b.r===0).length}R · ROI ${myStaked?sgn(myRoi):'—'}</span><b style="color:${myPnl>=0?'var(--g)':'var(--red)'}">${cash().toFixed(2)}€ (${myPnl>=0?'+':''}${myPnl.toFixed(2)}€)</b></div>
    ${[...getActiveAgents()].sort((a,b)=>(+b.bankCurrent||100)-(+a.bankCurrent||100)).map(ag=>{
      const st=ag.stats||{}, pl=(+ag.bankCurrent||100)-(+ag.bankStart||100);
      return`<div class="cmp-bank-row"><span><b>${ag.icon} ${clean(ag.name)}</b> · ${st.greens||0}G/${st.reds||0}R · ROI ${st.staked?sgn(st.roi||0):'—'}</span><div style="display:flex;align-items:center;gap:8px"><b style="color:${pl>=0?'var(--g)':'var(--red)'}">${(+ag.bankCurrent||100).toFixed(2)}€</b><button type="button" class="icon-btn" style="padding:3px 8px;font-size:11.5px" data-followag="${ag.id}">📋 Seguir</button></div></div>`;
    }).join('')}
  </div>`;

  const resolveBankLeg = (l) => {
    if (l.odd > 1 && l.home && l.away) return l;
    const nm = norm(l.mkt);
    if (!nm) return l;
    const liveMatch = Object.values(ALL_LEGS_BY_ID).find(x => norm(x.mkt) === nm)
      || Object.values(ALL_LEGS_BY_ID).find(x => x.mkt && norm(x.mkt).replace(/^hipotese dupla /, '') === nm.replace(/^hipotese dupla /, ''));
    if (liveMatch) {
      return {
        mkt: l.mkt || liveMatch.mkt,
        home: l.home || EV[liveMatch.e]?.[1] || '',
        away: l.away || EV[liveMatch.e]?.[2] || '',
        sport: l.sport || EV[liveMatch.e]?.[0] || '',
        league: l.league || LG[liveMatch.e] || '',
        odd: l.odd > 1 ? l.odd : +liveMatch.o.toFixed(2),
        time: l.time || TM[liveMatch.e] || '',
      };
    }
    const shMatch = (shadowOdds || []).find(x => norm(x.label) === nm);
    if (shMatch) {
      return {
        mkt: l.mkt || shMatch.label,
        home: l.home || shMatch.home || '',
        away: l.away || shMatch.away || '',
        sport: l.sport || shMatch.sport || '',
        league: l.league || shMatch.league || '',
        odd: l.odd > 1 ? l.odd : +(shMatch.odd || 0).toFixed(2),
        time: l.time || shMatch.commenceTime || '',
      };
    }
    return l;
  };
  const autoReadyCnt = bank.bets.filter(b => b.r == null && gradeBankBetLive(b, resolveBankLeg).overall != null).length;
  const riskHtml = renderRiskReadinessCard();
  return`${followMsg?`<div class="follow-banner">${clean(followMsg)}</div>`:''}<div class="card" style="margin-top:0;--s:var(--warn)">
    <div class="row" style="margin-top:0"><b>💰 A Minha Banca</b><span class="odd-chip">${cash().toFixed(2)}€</span></div>
    <div class="m">Banca inicial: <b>${(+bank.start||100).toFixed(2)}€</b> · ${stats(bank.bets)}</div>${g('type')}${g('sport')}${sparkHtml}
    <div class="act-row">
      <button type="button" class="chip ${bankAutoSettle?'on':''}" data-a="toggleautosettle">⚡ Auto-fechar ${bankAutoSettle?'ON':'OFF'}</button>
      ${autoReadyCnt?`<button type="button" class="btn-sim" data-a="settlebank">⚡ Liquidar terminadas (${autoReadyCnt})</button>`:''}
      <button type="button" class="chip ${cloudSyncCode?'on':''}" data-a="syncmodal">${cloudSyncCode?'☁️ Sync Auto ON':'📲 Emparelhar PC ↔ Tele'}</button>
      <button type="button" data-a="editbank">✏️ Banca inicial</button>
      <button type="button" data-a="exp">⬇️ Exportar JSON</button>
      <label style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--line);border-radius:10px;cursor:pointer;font-size:13px;font-weight:600;background:var(--card2)">⬆️ Importar<input type="file" id="imp" accept=".json" style="display:none"></label>
    </div>
  </div>
  ${riskHtml}
  ${cmpAgentsHtml}
  ${calcs}
  ${bank.bets.map((b,i)=>{
    const rawLegs = Array.isArray(b.legs) && b.legs.length
      ? b.legs
      : (String(b.mkt||'').includes(' | ') ? String(b.mkt).replace(/^[^:]+:\s*(?=.*\|)/,'').split(' | ').map(t=>({mkt:t.trim(),home:'',away:'',sport:'',league:'',odd:0,time:''})) : []);
    const isCombo = b.type==='Combinada' || rawLegs.length>1 || String(b.mkt||'').includes(' | ');
    const isExp = isCombo && expandedBankBets.has(i);
    const liveGr = isExp ? gradeBankBetLive(b, resolveBankLeg) : null;
    const legsResolved = isExp ? liveGr.legs : rawLegs;
    const titleTxt = isCombo && rawLegs.length>1 ? `🎟️ Combinada (${rawLegs.length} jogos)` : clean(b.mkt);
    const subLegsHtml = isExp ? `<div style="margin:8px 0 6px;display:flex;flex-direction:column;gap:6px;border-top:1px dashed var(--line);padding-top:8px">${legsResolved.map(l=>{
      const ic = l.liveStatus==='GREEN'?'🟢 ':l.liveStatus==='RED'?'🔴 ':l.liveStatus==='VOID'?'⚪ ':l.liveStatus==='IN'?'📡 ':'⏳ ';
      const scPill = l.liveScore ? ` <span class="live-pill ${l.liveStatus==='IN'?'in':'post'}">${l.liveStatus==='IN'?'<span class="live-dot"></span>':'🏁'} ${clean(l.liveScore)}</span>` : '';
      const teamsRow = l.home && l.away ? `<div class="m" style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">${teamLogoHtml(l.home,l.sport,'',16)}<b>${clean(l.home)}</b> - ${teamLogoHtml(l.away,l.sport,'',16)}<b>${clean(l.away)}</b>${l.league?` <span class="lg-tag">${leagueLogoHtml(l.league,'',13)}${clean(l.league)}</span>`:''}${l.time?` · ${whenShort(l.time)}`:''}${scPill}</div>` : '';
      return `<div class="leg ${l.sport||''}"><div><b>${ic}${clean(l.mkt)}</b>${teamsRow}</div><span class="odd-chip">${l.odd>1?'@'+(+l.odd).toFixed(2):'—'}</span></div>`;
    }).join('')}</div>` : '';
    const headHtml = isCombo
      ? `<div class="row" style="margin-top:0"><b>${titleTxt} <span class="m" style="font-weight:500">${isExp?'▴ Esconder':'▾ Ver jogos'}</span></b><span class="badge ${b.r===1?'b-ok':b.r===0?'b-bad':'b-pend'}">${b.r==null?'Pendente':b.r?'🟢 Ganha':'🔴 Perdida'}</span></div>`
      : `<div class="row" style="margin-top:0"><b>${titleTxt}</b><span class="badge ${b.r===1?'b-ok':b.r===0?'b-bad':'b-pend'}">${b.r==null?'Pendente':b.r?'🟢 Ganha':'🔴 Perdida'}</span></div>`;
    return `<div class="card ${b.r===1?'res-GREEN':b.r===0?'res-RED':'res-PENDING'}"${isCombo?` data-expbet="${i}" style="cursor:pointer" title="Carrega em qualquer parte do bloco para expandir/recolher os jogos"`:''}>${headHtml}<div class="m">${b.agentLabel?`<span class="lg-tag">${clean(b.agentLabel)}</span> `:''}<b>${(+b.s).toFixed(2)}€</b> @<b>${(+b.o).toFixed(2)}</b> total · Retorno pot. <b>${((+b.s)*(+b.o)).toFixed(2)}€</b> · ${clean(b.type)} · ${clean(b.sport)}</div>${subLegsHtml}<div class="act-row"><button type="button" data-w="${i},1">🟢 Ganha</button><button type="button" data-w="${i},0">🔴 Perdida</button>${isCombo?`<button type="button" data-expbet="${i}">${isExp?'▴ Esconder jogos':`▾ Ver ${rawLegs.length} jogos`}</button>`:''}<button type="button" class="icon-btn" data-delbet="${i}" title="Apagar aposta">🗑️</button></div></div>`;
  }).join('')||'<div class="card"><p class="m" style="margin:0">Ainda não registaste apostas pessoais. Usa o boletim flutuante ou clica em <b>📋 Seguir</b> acima.</p></div>'}`;
}

function updateCalculators(){
  const kcOut=$('kc-out');
  if(kcOut){
    const calc=()=>{
      const o=Math.max(1.01,+$('kc-odd').value||1.01);
      const p=clamp((+$('kc-prob').value||0)/100,0.01,0.99);
      const bk=Math.max(1,+$('kc-bank').value||100);
      const f=+$('kc-frac').value||0.25;
      const evV=p*o-1, fair=1/p;
      const kPct=evV>0?Math.min(0.25,((p*o-1)/(o-1))*f):0;
      const stk=bk*kPct, expP=stk*evV;
      kcOut.innerHTML=`<div class="row" style="margin:0"><span>Odd justa: <b>@${fair.toFixed(2)}</b></span><span class="badge ${evV>0?'b-ok':'b-bad'}">${evV>0?'+EV':'Sem valor'} ${sgn(evV)}</span></div>
        <div>Stake recomendada: <b>${stk.toFixed(2)}€</b> <span class="m">(${(kPct*100).toFixed(2)}% da banca)</span></div>
        <div class="m">Lucro médio esperado: <b style="color:${expP>0?'var(--g)':'var(--mut)'}">${expP>=0?'+':''}${expP.toFixed(2)}€</b></div>`;
    };
    ['kc-odd','kc-prob','kc-bank','kc-frac'].forEach(id=>{const el=$(id);if(el){el.oninput=calc;el.onchange=calc}});
    calc();
  }
  const sbOut=$('sb-out');
  if(sbOut){
    const calc=()=>{
      const o1=Math.max(1.01,+$('sb-o1').value||1.01);
      const o2=Math.max(1.01,+$('sb-o2').value||1.01);
      const tot=Math.max(1,+$('sb-tot').value||100);
      const inv=1/o1+1/o2;
      const edge=1/inv-1;
      const s1=tot*(1/o1)/inv, s2=tot-s1;
      const ret=s1*o1, profit=ret-tot;
      const isArb=inv<1;
      sbOut.innerHTML=`<div class="row" style="margin:0"><span class="badge ${isArb?'b-ok':'b-bad'}">${isArb?`🟢 SUREBET +${(edge*100).toFixed(2)}%`:`⚠️ Margem casa ${((inv-1)*100).toFixed(2)}%`}</span><span class="m">Retorno: <b>${ret.toFixed(2)}€</b></span></div>
        <div>Lado 1 (@${o1.toFixed(2)}): <b>${s1.toFixed(2)}€</b> · Lado 2 (@${o2.toFixed(2)}): <b>${s2.toFixed(2)}€</b></div>
        <div class="m">Resultado garantido: <b style="color:${profit>=0?'var(--g)':'var(--red)'}">${profit>=0?'+':''}${profit.toFixed(2)}€</b></div>`;
    };
    ['sb-o1','sb-o2','sb-tot'].forEach(id=>{const el=$(id);if(el){el.oninput=calc;el.onchange=calc}});
    calc();
  }
}

function status(){
  const m=$('mode');
  if(live){
    m.className='status-pill live';
    m.innerHTML=`<span class="dot"></span>Odds reais · ${new Date(live.at).toLocaleTimeString('pt-PT',{hour:'2-digit',minute:'2-digit'})}`;
  }else{
    m.className='status-pill demo';
    m.innerHTML=`<span class="dot"></span>Modo demo`;
  }
  const q=live?.quota||lastQuota;
  if(q&&(q.remaining!=null||q.used!=null)){
    const used=+q.used||0,rem=q.remaining!=null?+q.remaining:Math.max(0,(+q.limit||500)-used),lim=+q.limit||(used+rem)||500,pct=clamp(rem/lim*100,0,100);
    const cls=pct>50?'':pct>20?'warn':'low';
    $('tok').innerHTML=`⚡ <b>${rem}</b>/${lim} <span class="tok-mini ${cls}"><i style="width:${pct.toFixed(1)}%"></i></span>`;
  }
}

function render(){
  status();
  const icons={Jogos:'🏟️','Ao Vivo':'📡',Resultados:'🏁',Combinadas:'🎯','+EV':'💎',Agentes:'🤖',Banca:'💰'};
  const inPlayCnt=liveScores.filter(m=>m.state==='in').length;
  $('nav').innerHTML=TABS.map(t=>`<button type="button" data-t="${t}" class="${t===tab?'on':''}">${icons[t]} ${t}${t==='Ao Vivo'&&inPlayCnt?` <span class="live-dot" style="margin-left:3px"></span><b>${inPlayCnt}</b>`:''}</button>`).join('');
  let h='';
  if(tab==='Jogos')h=renderJogos();
  else if(tab==='Ao Vivo')h=renderAoVivo();
  else if(tab==='Resultados')h=renderResultados();
  else if(tab==='Combinadas')h=renderCombinadas();
  else if(tab==='+EV')h=renderEV();
  else if(tab==='Agentes')h=renderAgentes();
  else if(tab==='Banca')h=renderBanca();
  $('app').innerHTML=h;
  const f=$('imp');
  if(f)f.onchange=async()=>{try{const d=JSON.parse(await f.files[0].text());if(!Array.isArray(d.bets))throw 0;bank={start:+d.start||100,bets:d.bets.map(b=>({s:+b.s,o:+b.o,r:b.r==null?null:+b.r,type:String(b.type),sport:String(b.sport),mkt:String(b.mkt),...(Array.isArray(b.legs)?{legs:b.legs}:{}),...(b.createdAt?{createdAt:b.createdAt}:{})}))};expandedBankBets.clear();save();render()}catch(e){alert('Ficheiro inválido.')}};
  const gc=$('gCasa');
  if(gc)gc.onchange=()=>{if($('casa'))$('casa').value=gc.value;try{localStorage.setItem('bq_casa_v2',gc.value)}catch(e){}for(const x in manual)delete manual[x];scheduleCloudPush();build();render()};
  const glg=$('gLeague');
  if(glg)glg.onchange=()=>{gLeague=glg.value;render()};
  const gs=$('gSearch');
  if(gs)gs.oninput=()=>{gQuery=gs.value;const pos=gs.selectionStart;render();const n=$('gSearch');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(e){}}};
  const lvs=$('lvSearch');
  if(lvs)lvs.oninput=()=>{lvQuery=lvs.value;const pos=lvs.selectionStart;render();const n=$('lvSearch');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(e){}}};
  const ress=$('resSearch');
  if(ress)ress.oninput=()=>{resQuery=ress.value;const pos=ress.selectionStart;render();const n=$('resSearch');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(e){}}};
  const rsl=$('riskSl'),rmx=$('riskMax');
  if(rsl)rsl.onchange=()=>{riskCfg.stopLossPct=clamp(+rsl.value||5,1,50);try{localStorage.setItem('prog_risk_cfg_v1',JSON.stringify(riskCfg))}catch(e){}scheduleCloudPush();render()};
  if(rmx)rmx.onchange=()=>{riskCfg.maxStakePct=clamp(+rmx.value||2,0.5,10);try{localStorage.setItem('prog_risk_cfg_v1',JSON.stringify(riskCfg))}catch(e){}scheduleCloudPush();render()};
  const btb=$('btBank'),btt=$('btTarget'),btm=$('btMode');
  if(btb)btb.onchange=()=>{btCfg.bank=clamp(+btb.value||200,10,100000);render()};
  if(btt)btt.onchange=()=>{btCfg.target=btt.value;render()};
  if(btm)btm.onchange=()=>{btCfg.mode=btm.value;render()};
  if(tab==='Banca')updateCalculators();
  renderSlip();
}

function xray(id){
  const l=findLeg(id);if(!l)return;
  const a=l.log?.slice(-15),mx=a&&Math.max(...a,l.line);
  const votes=agentVotesForLeg(l);
  $('dlg').innerHTML=`<h3 style="margin:0 0 6px">${clean(l.mkt)} ${aiChip(l)}</h3>
    <p class="m" style="margin:0 0 10px">${tag(l.e)} <b>${clean(game(l.e))}</b> · ${clean(l.why)}</p>
    <p class="m">Prob. base: <b>${pc(l.pBase)}</b> → Calibrada: <b>${pc(l.p)}</b> · EV: <b>${sgn(ev(l.p,l.o))}</b></p>
    ${votes.length?`<div class="m" style="margin-bottom:8px">Aprovada por: ${votes.map(v=>`<span class="lg-tag">${v.icon} ${clean(v.name)}</span>`).join(' ')}</div>`:''}
    ${a?`<div class="ch">${a.map(v=>`<b class="${v>l.line?'h':''}" style="height:${v/mx*100}%" title="${v}"></b>`).join('')}<s style="bottom:${l.line/mx*100}%"></s></div><p class="m">Últimos 15: ${a.join(', ')} (linha ${l.line}).</p>`:''}
    <div class="act-row">Odd <input id="odd" type="number" step=".01" min="1.01" value="${l.o}" style="width:92px"><button type="button" class="btn-pri" data-s="${id}">Recalcular</button>${manual[id]?`<button type="button" data-resetodd="${id}">↺ Repor odd</button>`:''}<button type="button" data-a="close">Fechar</button></div>`;
  $('dlg').showModal();
}

// ---------- Eventos Globais ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-t],[data-a],[data-x],[data-r],[data-f],[data-w],[data-s],[data-resetodd],[data-clrsearch],[data-expbet],[data-gs],[data-ag],[data-sf],[data-o],[data-slip],[data-addcombo],[data-ask],[data-expand],[data-remleg],[data-swap],[data-simask],[data-simag],[data-genag],[data-followag],[data-delbet],[data-jumpag],[data-simleg],[data-lvsp],[data-ressp],[data-loadodd],[data-livematch],[data-livetab],[data-refreshdetail],[data-favteam],[data-goldn],[data-jumpres],[data-cview]');
  if(!el)return;
  if(el.tagName==='A')e.preventDefault();
  const d=el.dataset,a=d.a;
  if(d.goldn){goldComboN=clamp(+d.goldn||3,2,4);render();return}
  if(d.favteam){e.stopPropagation();toggleFavTeam(d.favteam);render();return}
  if(d.livetab){activeMatchTab=d.livetab;renderLiveMatchModal();return}
  if(d.refreshdetail){openLiveMatchModal(d.refreshdetail,true);return}
  if(d.livematch){activeMatchTab='stats';openLiveMatchModal(d.livematch,false);return}
  if(d.expbet!=null){const idx=+d.expbet;if(expandedBankBets.has(idx))expandedBankBets.delete(idx);else expandedBankBets.add(idx);render();return}
  if(d.clrsearch){if(d.clrsearch==='g')gQuery='';else if(d.clrsearch==='lv')lvQuery='';else if(d.clrsearch==='res')resQuery='';render();return}
  if(d.resetodd){delete manual[d.resetodd];build();render();xray(d.resetodd);return}
  if(d.followag){followAgentBets(d.followag);return}
  if(d.cview){comboView=d.cview;render();return}
  if(d.jumpres!=null){resSport=d.jumpres;tab='Resultados';render();loadFinishedOddsForVisible(24);return}
  if(d.lvsp!=null){lvSport=d.lvsp;render();return}
  if(d.ressp!=null){resSport=d.ressp;render();loadFinishedOddsForVisible(24);return}
  if(d.loadodd){loadSingleFinishedOdd(d.loadodd);return}
  if(a==='resupset'){resUpsets=!resUpsets;render();return}
  if(a==='reswithodds'){resWithOdds=!resWithOdds;render();return}
  if(a==='loadmoreodds'){loadFinishedOddsForVisible(48);return}
  if(a==='refreshlive'){fetchLiveScores(true);return}
  if(d.simag){simulateAgentCycle(d.simag);return}
  if(d.genag){generateNewPickForAgent(d.genag);return}
  if(d.jumpag){activeAgentId=d.jumpag;tab='Agentes';render();return}
  if(d.delbet!=null){const del=+d.delbet;bank.bets.splice(del,1);const nxt=new Set();for(const k of expandedBankBets){if(k<del)nxt.add(k);else if(k>del)nxt.add(k-1)}expandedBankBets.clear();for(const k of nxt)expandedBankBets.add(k);save();render();return}
  if(d.simleg){const ls=d.simleg.split(',').map(id=>findLeg(id)).filter(Boolean);if(ls.length)openSimulationModal(ls);return}
  if(d.expand){if(expandedGames.has(d.expand))expandedGames.delete(d.expand);else expandedGames.add(d.expand);render();return}
  if(d.remleg){slipSel.delete(d.remleg);render();openSimulationModal();return}
  if(d.swap){const[oldId,newId]=d.swap.split('|');slipSel.delete(oldId);if(findLeg(newId))slipSel.add(newId);render();openSimulationModal();return}
  if(d.simask){$('simDlg').close();openChatWith(d.simask);return}
  if(d.ask){if($('dlg')?.open)$('dlg').close();openChatWith(d.ask);return}
  if(d.slip==='toggle'){slipOpen=!slipOpen;renderSlip();return}
  if(d.o!==undefined){
    const id=d.o;
    if(!id)slipSel.clear();
    else if(slipSel.has(id))slipSel.delete(id);
    else{const l=findLeg(id);if(l){for(const qId of [...slipSel]){const q=findLeg(qId);if(q&&q.e===l.e&&q.g===l.g)slipSel.delete(qId)}slipSel.add(id)}}
    render();return;
  }
  if(d.addcombo){
    d.addcombo.split(',').forEach(id=>{const l=findLeg(id);if(l){for(const qId of [...slipSel]){const q=findLeg(qId);if(q&&q.e===l.e)slipSel.delete(qId)}slipSel.add(id)}});
    slipOpen=true;renderSlip();return;
  }
  if(d.x)return xray(d.x);
  if(d.r)return reg(d.r, d.fromslip==='1');
  if(d.t){tab=d.t;if(tab==='Resultados'){render();loadFinishedOddsForVisible(24);return}}
  if(d.f!=null)evFlt=d.f;
  if(d.gs!=null){gSport=d.gs;gLeague=''}
  if(a==='gtoday'){gToday=!gToday;render();return}
  if(a==='gfav'){gFav=!gFav;render();return}
  if(a==='lvfav'){lvFav=!lvFav;render();return}
  if(a==='resfav'){resFav=!resFav;render();return}
  if(a==='gsteam'){gSteam=!gSteam;render();return}
  if(d.ag)activeAgentId=d.ag;
  if(d.sf)simFlt=d.sf;
  if(d.w){const[i,r]=d.w.split(',');bank.bets[i].r=+r;save()}
  if(d.s){const v=+$('odd').value;if(v>1.01){manual[d.s]=v;build();render();xray(d.s)}return}
  if(a==='close')$('dlg').close();
  if(a==='closesim'){$('simDlg').close();return}
  if(a==='simslip'){const stEl=$('slipStake');if(stEl&&+stEl.value>0)slipStake=+stEl.value;openSimulationModal();return}
  if(a==='simallag'){simulateAllAgentsCycle();return}
  if(a==='resetagsim'){resetLocalAgentSim();return}
  if(a==='gcons'){gCons=!gCons;render();return}
  if(a==='ginj'){gInj=!gInj;render();return}
  if(a==='standings'){openStandingsModal();return}
  if(a==='toggleautosettle'){bankAutoSettle=!bankAutoSettle;try{localStorage.setItem('prog_bank_autosettle',bankAutoSettle?'1':'0')}catch(e){}scheduleCloudPush();if(bankAutoSettle)runBankAutoSettle(true);render();return}
  if(a==='settlebank'){const n=runBankAutoSettle(true);followMsg=n?`✓ ${n} aposta(s) liquidada(s) automaticamente!`:'Nenhuma aposta concluída encontrada agora.';render();return}
  if(a==='syncmodal'){openSyncModal();return}
  if(a==='gensynccode'){
    const abc='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const rnd=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>abc[x%abc.length]).join('');
    const inp=$('cloudSyncIn');
    if(inp)inp.value=`prog-${rnd(4)}-${rnd(4)}`;
    return;
  }
  if(a==='savecloudsync'){
    const raw=String($('cloudSyncIn')?.value||'').trim().toLowerCase();
    if(raw.length<6){alert('O código deve ter pelo menos 6 caracteres.');return}
    cloudSyncCode=raw;
    try{localStorage.setItem('prog_cloud_sync_code_v1',cloudSyncCode)}catch(e){}
    cloudSyncAt=0;
    try{localStorage.setItem('prog_cloud_sync_at_v1','0')}catch(e){}
    openSyncModal();
    pullCloudSync(true,true);
    return;
  }
  if(a==='syncnow'){pullCloudSync(true,true);return}
  if(a==='stopcloudsync'){
    cloudSyncCode='';cloudSyncStatus='';cloudSyncErrMsg='';
    try{localStorage.removeItem('prog_cloud_sync_code_v1')}catch(e){}
    openSyncModal();render();return;
  }
  if(a==='copypairlink'){const txt=$('pairOut')?.value||'';if(txt&&navigator.clipboard?.writeText){navigator.clipboard.writeText(txt).then(()=>{el.textContent='✓ Copiado!'}).catch(()=>prompt('Copia o link de emparelhamento:',txt))}return}
  if(a==='copysync'){const txt=$('syncOut')?.value||'';if(txt&&navigator.clipboard?.writeText){navigator.clipboard.writeText(txt).then(()=>{el.textContent='✓ Copiado!'}).catch(()=>prompt('Copia o link:',txt))}return}
  if(a==='importsync'){try{bank=decodeBankSync($('syncIn')?.value||'');expandedBankBets.clear();save();$('dlg').close();followMsg=`✓ Banca sincronizada (${bank.bets.length} apostas)!`;tab='Banca';render()}catch(err){alert('Código/link inválido: '+err.message)}return}
  if(a==='editbank'){const v=+prompt('Nova banca inicial (€)',String(bank.start||100));if(v>0){bank.start=+v.toFixed(2);save();render()}return}
  if(a==='copyslip'){
    const cs=[...slipSel].map(id=>findLeg(id)).filter(Boolean);
    if(!cs.length)return;
    const o=O(cs),p=P(cs),ce=ev(p,o);
    const txt=`🎟️ Boletim Prognostik\n`+cs.map(l=>`• ${game(l.e)}: ${l.mkt} @${l.o.toFixed(2)}`).join('\n')+`\n📊 Odd total: @${o.toFixed(2)} | Stake: ${slipStake.toFixed(2)}€ | Retorno: ${(slipStake*o).toFixed(2)}€\n💎 EV estimado: ${sgn(ce)} | Prob.: ${pc(p)}`;
    if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(txt).then(()=>{const b=$('copySlipBtn');if(b){b.textContent='✓ Copiado!';setTimeout(()=>{if($('copySlipBtn'))$('copySlipBtn').textContent='📋 Copiar'},1600)}}).catch(()=>prompt('Copia o texto do boletim:',txt));
    }else prompt('Copia o texto do boletim:',txt);
    return;
  }
  if(a==='gen')gen++;if(a==='ev')onlyEV=!onlyEV;if(a==='risk')noRisk=!noRisk;if(a==='sgm')sgm=!sgm;
  if(a==='gev')gEV=!gEV;if(a==='gval')gByVal=!gByVal;
  if(a==='paste')return parse($('paste').value);
  if(a==='exp'){const x=document.createElement('a');x.href=URL.createObjectURL(new Blob([JSON.stringify(bank)],{type:'application/json'}));x.download='banca.json';x.click()}
  build();render();
});

// ---------- Live Odds Loader ----------
const LIGAS=['basketball_nba','basketball_euroleague','soccer_portugal_primeira_liga','soccer_epl','soccer_efl_champ','soccer_spain_la_liga','soccer_germany_bundesliga','soccer_italy_serie_a','soccer_belgium_first_div','soccer_france_ligue_one','soccer_netherlands_eredivisie','soccer_uefa_champs_league','soccer_uefa_europa_league'];
const BKN={betclic_fr:'Betclic',pinnacle:'Pinnacle',unibet_fr:'Unibet',onexbet:'1xBet',betsson:'Betsson',williamhill:'William Hill',winamax_fr:'Winamax',marathonbet:'Marathonbet',betfair_ex_eu:'Betfair Exch',coolbet:'Coolbet',matchbook:'Matchbook',sport888:'888sport'};
function powerDevig(prices){
  const inv=prices.reduce((s,x)=>s+1/x,0);if(inv<=1.0001)return prices.map(x=>1/x/inv);
  let lo=.5,hi=1.5;for(let it=0;it<16;it++){const mid=(lo+hi)/2;if(prices.reduce((a,x)=>a+x**-mid,0)>1)lo=mid;else hi=mid}
  const k=(lo+hi)/2,tot=prices.reduce((a,x)=>a+x**-k,0);return prices.map(x=>x**-k/tot);
}
let live=null,lastQuota=null;
try{
  live=JSON.parse(localStorage.getItem('bq_live'));
  lastQuota=JSON.parse(localStorage.getItem('bq_quota'))||live?.quota||null;
  $('key').value=localStorage.getItem('bq_key')||'';
  $('casa').value=localStorage.getItem('bq_casa_v2')||'best';
}catch(e){}
function syncQuota(q){if(q&&(q.remaining!=null||q.used!=null)){lastQuota=q;try{localStorage.setItem('bq_quota',JSON.stringify(q))}catch(e){}}}

function addExtraLeg(e, leg){
  (EXTRA_LEGS[e]||=[]).push(leg);
  ALL_LEGS_BY_ID[leg.id]=leg;
}

function buildDerivedMarkets(e, sp, g, h2hMain, totMain){
  const pH = h2hMain.find(x=>x.side==='home')?.p;
  const pA = h2hMain.find(x=>x.side==='away')?.p;
  const pD = h2hMain.find(x=>x.side==='draw')?.p || 0;
  if(!(pH>0) || !(pA>0))return;
  const estOdd = p => +Math.max(1.03, (0.945 / clamp(p, 0.02, 0.96))).toFixed(2);
  const baseWhy = `${whenShort(g.commence_time)} · Estimativa calibrada ao mercado real`;

  if(sp==='F' && pD>0){
    // Hipótese Dupla & Empate Anula (DNB) com odds reais replicáveis (dutching a partir do 1X2)
    const hLegM=h2hMain.find(x=>x.side==='home'), dLegM=h2hMain.find(x=>x.side==='draw'), aLegM=h2hMain.find(x=>x.side==='away');
    const oH=hLegM?.o, oD=dLegM?.o, oA=aLegM?.o;
    const baseRef=hLegM?.refSource||'Modelo DC';
    const dnbRef=hLegM?.refSource||'Modelo DNB';
    const hasAll=(oH>1.02&&oD>1.02&&oA>1.02);
    const dutch=(x,y)=>+((1/(1/x+1/y)).toFixed(2));
    const dcs = [
      ['1X', `Hipótese Dupla ${g.home_team} ou Empate`, pH+pD, 'dc1x', hasAll?dutch(oH,oD):estOdd(pH+pD)],
      ['X2', `Hipótese Dupla Empate ou ${g.away_team}`, pD+pA, 'dcx2', hasAll?dutch(oD,oA):estOdd(pD+pA)],
      ['12', `Hipótese Dupla Sem Empate`, pH+pA, 'dc12', hasAll?dutch(oH,oA):estOdd(pH+pA)],
    ];
    for(const[sh,mkt,p,suf,oddCalc] of dcs){
      const id=`${e}_${suf}`,o=manual[id]||oddCalc;
      const cal=calibrate(p,{sport:sp,market:'dc',side:suf,odd:o});
      addExtraLeg(e,{id,e,g:'dc',side:suf,cat:'🛡️ Hipótese Dupla & DNB',short:sh,mkt,pBase:p,p:cal.p,aiDelta:cal.delta,o,conf:clamp(72+cal.confAdj,35,93),derived:true,refSource:baseRef,bestBook:'Mercado EU (1X/X2)',why:baseWhy});
    }
    const dnbH = pH/(pH+pA), dnbA = pA/(pH+pA);
    const oDnbH = manual[`${e}_dnbh`] || ((hasAll && oD>1.05)?+(oH*(1-1/oD)).toFixed(2):estOdd(dnbH));
    const oDnbA = manual[`${e}_dnba`] || ((hasAll && oD>1.05)?+(oA*(1-1/oD)).toFixed(2):estOdd(dnbA));
    const calH = calibrate(dnbH,{sport:sp,market:'dnb',side:'home',odd:oDnbH});
    const calA = calibrate(dnbA,{sport:sp,market:'dnb',side:'away',odd:oDnbA});
    addExtraLeg(e,{id:`${e}_dnbh`,e,g:'dnb',side:'home',cat:'🛡️ Hipótese Dupla & DNB',short:'DNB 1',mkt:`DNB ${g.home_team}`,pBase:dnbH,p:calH.p,aiDelta:calH.delta,o:oDnbH,conf:clamp(70+calH.confAdj,35,93),derived:true,refSource:dnbRef,bestBook:'Mercado EU (DNB)',why:baseWhy});
    addExtraLeg(e,{id:`${e}_dnba`,e,g:'dnb',side:'away',cat:'🛡️ Hipótese Dupla & DNB',short:'DNB 2',mkt:`DNB ${g.away_team}`,pBase:dnbA,p:calA.p,aiDelta:calA.delta,o:oDnbA,conf:clamp(70+calA.confAdj,35,93),derived:true,refSource:dnbRef,bestBook:'Mercado EU (DNB)',why:baseWhy});

    // Calibrar lambdas Dixon-Coles ao pOver2.5 e força relativa pH/pA
    const pO25 = totMain.find(x=>x.side==='over' && Math.abs((x.line||0)-2.5)<.2)?.p || 0.5;
    let totLam = 2.65;
    let lo=1.4,hi=4.2;
    for(let it=0;it<12;it++){const m=(lo+hi)/2;if(overP(m,2.5)<pO25)lo=m;else hi=m}
    totLam = (lo+hi)/2;
    const ratio = clamp(pH/(pH+pA), 0.16, 0.84);
    const lh = totLam * ratio, la = totLam * (1-ratio);
    const dc = dixonColes(lh, la, -0.08);
    const pO15 = overP(totLam, 1.5), pU15 = 1-pO15, pO35 = overP(totLam, 3.5), pU35 = 1-pO35;
    const glMkts = [
      ['bttsY','BTTS Sim','Ambas marcam: Sim',dc.btts],
      ['bttsN','BTTS Não','Ambas marcam: Não',1-dc.btts],
      ['o15','+1.5g','Mais de 1.5 golos',pO15],
      ['u15','-1.5g','Menos de 1.5 golos',pU15],
      ['o35','+3.5g','Mais de 3.5 golos',pO35],
      ['u35','-3.5g','Menos de 3.5 golos',pU35],
    ];
    for(const[suf,sh,mkt,p] of glMkts){
      const id=`${e}_${suf}`,o=manual[id]||estOdd(p);
      addExtraLeg(e,{id,e,g:'goals_m',side:suf,cat:'⚽ Golos & Ambas Marcam',short:sh,mkt,pBase:p,p,aiDelta:0,o,conf:66,derived:true,refSource:'Dixon-Coles',why:`${whenShort(g.commence_time)} · xG implícito ${lh.toFixed(2)}-${la.toFixed(2)}`});
    }
  }else if(sp==='T'){
    // Aproximação de sets 2-0 / 2-1 calibrada à probabilidade do vencedor
    const solveS = target => {let lo=.5,hi=.76;for(let it=0;it<12;it++){const m=(lo+hi)/2;if(match3(m,1-m).win<target)lo=m;else hi=m}return(lo+hi)/2};
    const pa = clamp(pH, 0.08, 0.92), ps = Math.pow(pa, 0.56);
    const p20 = ps*ps, p21 = clamp(pa-p20, 0.02, 0.5), p02 = (1-ps)*(1-ps), p12 = clamp((1-pa)-p02, 0.02, 0.5);
    const sum = p20+p21+p02+p12;
    const tMkts = [
      ['s20',`2-0 ${g.home_team.split(' ').at(-1)}`,`${g.home_team} vence 2-0`,p20/sum],
      ['s21',`2-1 ${g.home_team.split(' ').at(-1)}`,`${g.home_team} vence 2-1`,p21/sum],
      ['s02',`2-0 ${g.away_team.split(' ').at(-1)}`,`${g.away_team} vence 2-0`,p02/sum],
      ['s12',`2-1 ${g.away_team.split(' ').at(-1)}`,`${g.away_team} vence 2-1`,p12/sum],
    ];
    for(const[suf,sh,mkt,p] of tMkts){
      const id=`${e}_${suf}`,o=manual[id]||estOdd(p);
      addExtraLeg(e,{id,e,g:'sets',side:suf,cat:'🎾 Resultado em Sets',short:sh,mkt,pBase:p,p,aiDelta:0,o,conf:58,derived:true,refSource:'Markov',why:baseWhy});
    }
    const mm = match3(solveS(clamp(pa,0.2,0.8)), 1-solveS(clamp(pa,0.2,0.8)));
    const pO215 = Object.entries(mm.games).reduce((a,[gr,pr])=>a+(+gr>21.5?pr:0),0);
    addExtraLeg(e,{id:`${e}_to215`,e,g:'totals_t',side:'over',line:21.5,cat:'🎾 Total de Jogos',short:'+21.5j',mkt:'Mais de 21.5 jogos',pBase:pO215,p:pO215,aiDelta:0,o:manual[`${e}_to215`]||estOdd(pO215),conf:55,derived:true,refSource:'Markov',why:baseWhy});
    addExtraLeg(e,{id:`${e}_tu215`,e,g:'totals_t',side:'under',line:21.5,cat:'🎾 Total de Jogos',short:'-21.5j',mkt:'Menos de 21.5 jogos',pBase:1-pO215,p:1-pO215,aiDelta:0,o:manual[`${e}_tu215`]||estOdd(1-pO215),conf:55,derived:true,refSource:'Markov',why:baseWhy});
  }
}

function buildLive(){
  const casa=$('casa').value,pref=[casa,'betclic_fr','unibet_fr','betsson','onexbet','pinnacle'];
  const now=Date.now();
  for(const g of live.events){
    const sp=g.sport_key[0]=='s'?'F':g.sport_key[0]=='b'?'B':'T',e=String(g.id).replace(/["' ,<>]/g,'');
    const ageMin=(now-Date.parse(g.commence_time))/60000;
    const knownSc=ageMin>0?findLiveScoreForMatch(g.home_team,g.away_team,sp):null;
    // Manter jogos em curso (até 2h45 desde o início, salvo se já estiverem terminados)
    if(ageMin>165 || (ageMin>0 && knownSc?.state==='post'))continue;
    if(ageMin>=0)IN_PLAY_EVS.add(e);
    EV[e]=[sp,g.home_team,g.away_team];
    LG[e]=g.sport_title||SP[sp];
    TM[e]=g.commence_time;
    EVENT_RAW[e]=g;
    let h2hMain=[], totMain=[];
    for(const mk of['h2h','totals','spreads']){
      const books=(g.bookmakers||[]).map(b=>({k:b.key,t:b.title||BKN[b.key]||b.key,o:b.markets?.find(m=>m.key===mk)?.outcomes})).filter(b=>b.o&&b.o.length>=2);
      if(!books.length)continue;
      const sig=o=>o.map(q=>q.name+q.point).sort().join();
      const cnt={};books.forEach(b=>{const s=sig(b.o);cnt[s]=(cnt[s]||0)+1});
      const sortedSigs=Object.entries(cnt).sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
      const mainSig=sortedSigs[0];

      const processLine = (targetSig, isMain) => {
        let lineBooks,mine=null;
        if(casa==='best' || !isMain){
          lineBooks=books.filter(b=>sig(b.o)===targetSig);mine=lineBooks[0];
        }else{
          for(const k of pref){mine=books.find(b=>b.k===k);if(mine)break}
          if(!mine)mine=books[0];lineBooks=books.filter(b=>sig(b.o)===sig(mine.o));
        }
        if(!lineBooks.length)return;
        let ref=lineBooks.filter(b=>b.k==='pinnacle');const pin=ref.length;
        if(!pin)ref=lineBooks;
        const solo=lineBooks.length===1;
        const refProbs=ref.map(b=>({b,probs:powerDevig(b.o.map(x=>x.price))}));
        mine.o.forEach((o,i)=>{
          let cp=o.price,cb=mine.t;
          if(casa==='best'||!isMain)lineBooks.forEach(b=>{const q=b.o.find(x=>x.name===o.name);if(q&&q.price>cp){cp=q.price;cb=b.t}});
          let pSum=0,pCnt=0;
          for(const rp of refProbs){
            const qi=rp.b.o.findIndex(x=>x.name===o.name);
            if(qi!==-1&&rp.probs[qi]>0){pSum+=rp.probs[qi];pCnt++}
          }
          const pBase=pCnt?pSum/pCnt:0;
          if(!(pBase>0))return;
          const pt=o.point!=null?+o.point:null;
          const id=isMain?`${e}${mk[0]}${i}`:`${e}_${mk[0]}_${String(pt??'').replace('.','_')}_${i}`;
          const side=mk==='h2h'?(o.name==='Draw'?'draw':o.name===g.away_team?'away':'home'):mk==='spreads'?(o.name===g.away_team?'away':'home'):(o.name==='Over'?'over':'under');
          const oddVal=manual[id]||cp;
          const cal=calibrate(pBase,{sport:sp,market:mk,side,odd:oddVal});
          let mkt='',short='';
          if(mk==='h2h'){mkt=o.name==='Draw'?'Empate':'Vencedor '+o.name;short=mkt}
          else if(mk==='spreads'){const sg=pt>0?'+'+pt:String(pt);mkt=`${o.name} ${sg}`;short=`${side==='home'?'1':'2'} (${sg})`}
          else{mkt=(o.name==='Over'?'Mais de ':'Menos de ')+pt+(sp==='F'?' golos':sp==='B'?' pontos':' jogos');short=(o.name==='Over'?'+':'-')+pt+(sp==='F'?'g':sp==='B'?'p':'j')}
          const betclicQ=lineBooks.find(b=>b.k==='betclic_fr')?.o.find(x=>x.name===o.name);
          const bkNote=(casa==='best'||!isMain)?`Melhor: ${cb}${betclicQ&&cb!=='Betclic'?` (Betclic @${betclicQ.price.toFixed(2)})`:''}`:`Odd ${mine.t}`;
          const refSource=pin?'Pinnacle':solo?'Power De-Vig':`Consenso (${ref.length} casas)`;
          const baseConf=pin?82:solo?(mine.k==='pinnacle'?75:62):Math.min(76,44+4*ref.length);
          const leg={id,e,g:mk,side,line:pt,mkt,short,pBase,p:cal.p,aiDelta:cal.delta,o:oddVal,conf:clamp(baseConf+(manual[id]?10:0)+cal.confAdj,35,95),refSource,bestBook:cb,why:`${whenShort(g.commence_time)} · ${refSource} · ${bkNote}`};
          if(mk==='spreads'){
            leg.cat='📐 Handicaps / Spreads';
            addExtraLeg(e, leg);
          }else if(isMain){
            LEGS.push(leg);ALL_LEGS_BY_ID[id]=leg;
            if(mk==='h2h')h2hMain.push(leg);else totMain.push(leg);
          }else{
            leg.cat='📊 Outras Linhas de Totais';
            addExtraLeg(e, leg);
          }
        });
      };

      if(mk==='spreads'){
        sortedSigs.slice(0,2).forEach(s=>processLine(s,false));
      }else{
        processLine(mainSig,true);
        if(mk==='totals')sortedSigs.slice(1,4).forEach(s=>processLine(s,false));
      }
    }
    buildDerivedMarkets(e, sp, g, h2hMain, totMain);
  }
}

async function update(){
  const k=$('key').value.trim(),st=$('st');if(!k){st.textContent='Cola a tua chave gratuita de the-odds-api.com.';return}
  $('upd').disabled=true;st.textContent='A procurar jogos...';try{localStorage.setItem('bq_key',k)}catch(e){}
  try{
    let qUsed=null,qRem=null;
    const get=async u=>{const r=await fetch('https://api.the-odds-api.com/v4/sports'+u+(u.includes('?')?'&':'?')+'apiKey='+encodeURIComponent(k));const hu=r.headers.get('x-requests-used'),hr=r.headers.get('x-requests-remaining');if(hu!=null)qUsed=+hu;if(hr!=null)qRem=+hr;if(!r.ok)throw Error(r.status==401?'Chave inválida ou créditos esgotados.':r.status==429?'Demasiados pedidos.':'Erro HTTP '+r.status);return r.json()};
    const act=(await get('')).filter(x=>x.active&&!x.has_outrights).map(x=>x.key),keys=[...LIGAS.filter(x=>act.includes(x)),...act.filter(x=>x.startsWith('tennis_')).slice(0,2)];
    const iso=d=>new Date(Date.now()+d*864e5).toISOString().slice(0,19)+'Z',events=[];let fail=0;
    for(const s of keys){try{events.push(...await get(`/${s}/odds?regions=eu&markets=h2h,totals&oddsFormat=decimal&commenceTimeTo=${iso(s.startsWith('basketball_')?7:14)}`))}catch(e){fail++}}
    if(keys.length&&fail===keys.length)throw Error('Falha ao obter odds.');
    const quota=(qUsed!=null||qRem!=null)?{used:qUsed,remaining:qRem,limit:(qUsed||0)+(qRem||0)||500}:lastQuota;
    syncQuota(quota);live={at:Date.now(),quota,events};for(const x in manual)delete manual[x];
    try{localStorage.setItem('bq_live',JSON.stringify(live))}catch(e){}
    build();render();st.textContent=`${events.length} jogos atualizados (${LEGS.length} odds).`;
  }catch(e){st.textContent=e.message}finally{$('upd').disabled=false}
}

let auto=true;
$('upd').onclick=()=>{auto=false;update()};
$('demo').onclick=()=>{auto=false;live=null;build();render();$('st').textContent='Modo demonstração ativo.'};
$('casa').onchange=()=>{try{localStorage.setItem('bq_casa_v2',$('casa').value)}catch(e){}for(const x in manual)delete manual[x];build();render()};

// ---------- Simulador Monte Carlo & Avaliador Profundo do Boletim ----------
function formPts(f){
  if(!f)return null;
  let pts=0;const arr=[...f.slice(-5)];
  for(const c of arr)pts+=(c==='W'?3:c==='D'?1:0);
  return pts/(arr.length*3);
}
function analyzeLegFactors(l){
  const c = evalLegContext(l);
  const factors=[];

  // 1) Mercado & Valor base
  const evBase=ev(l.p,l.o);
  factors.push({
    name:'📊 Mercado & Valor',
    imp:evBase,
    detail:`Prob. sem margem ${pc(l.p)} vs @${l.o.toFixed(2)} (${l.refSource||'Mercado'}) → EV ${sgn(evBase)}`
  });

  // 2) Forma recente (U5)
  if(c.hfStr && c.afStr){
    factors.push({name:'📈 Forma Recente (U5)',imp:c.fAdj,detail:`Casa ${ptForm(c.hfStr)} vs Fora ${ptForm(c.afStr)}${c.hasAvgs?` · Méd. ${c.hF}-${c.hA} vs ${c.aF}-${c.aA}`:''}`});
  }else{
    factors.push({name:'📈 Forma Recente (U5)',imp:0,detail:c.ctx?'Sem série recente disponível':'Sem dados ESPN/EuroLeague para esta liga'});
  }

  // 3) Ataque & Eficiência (remates à baliza / posse / FG% / 3P%)
  const hs=c.ctx?.home?.stats||{}, as=c.ctx?.away?.stats||{};
  let offDet='Sem estatísticas avançadas disponíveis';
  if(c.sp==='F' && (hs.sotF!=null || as.sotF!=null)){
    offDet=`Rem. baliza: ${hs.sotF??'—'} vs ${as.sotF??'—'}/j · Posse: ${hs.poss??'—'}% vs ${as.poss??'—'}% · Cantos: ${hs.corners??'—'} vs ${as.corners??'—'}`;
  }else if(c.sp==='B' && (hs.fgPct!=null || hs.fg3Pct!=null)){
    offDet=`FG%: ${hs.fgPct??'—'}% vs ${as.fgPct??'—'}% · 3P%: ${hs.fg3Pct??'—'}% vs ${as.fg3Pct??'—'}% · FT%: ${hs.ftPct??'—'}% vs ${as.ftPct??'—'}%`;
  }
  factors.push({name:c.sp==='B'?'🎯 Eficácia Ofensiva (FG%/3P%)':'🎯 Ataque (Rem. baliza & Posse)',imp:c.offAdj,detail:offDet});

  // 4) Defesa
  let defDet='Sem métricas defensivas publicadas';
  if(c.sp==='F' && (c.hasAvgs || hs.sotA!=null)){
    defDet=`Golos sofr./j: ${c.hA??'—'} vs ${c.aA??'—'}${hs.sotA!=null?` · Rem. baliza sofr.: ${hs.sotA} vs ${as.sotA??'—'}`:''}${hs.csRate!=null?` · CS: ${hs.csRate}% vs ${as.csRate??'—'}%`:''}`;
  }else if(c.sp==='B' && (hs.oppg!=null || hs.reb!=null)){
    defDet=`Pts sofr./j: ${hs.oppg??c.hA??'—'} vs ${as.oppg??c.aA??'—'}${hs.reb!=null?` · Reb: ${hs.reb} vs ${as.reb??'—'}`:''}${hs.tov!=null?` · TOV: ${hs.tov} vs ${as.tov??'—'}`:''}`;
  }
  factors.push({name:'🛡️ Defesa',imp:c.defAdj,detail:defDet});

  // 5) Impacto Real das Lesões (Estrela vs Rotação vs Suplente)
  const hImp=c.ctx?.home?.injuryImpact, aImp=c.ctx?.away?.injuryImpact;
  const injDet=(hImp?.summary||aImp?.summary)
    ? `Casa (${(c.hInjScore||0).toFixed(1)}): ${hImp?.summary||'OK'} | Fora (${(c.aInjScore||0).toFixed(1)}): ${aImp?.summary||'OK'}`
    : (c.hi+c.ai+c.hd+c.ad>0?`Casa: ${c.hi} out · Fora: ${c.ai} out`:'Sem baixas relevantes reportadas');
  factors.push({name:'🚑 Boletim Médico (Impacto)',imp:c.iAdj,detail:injDet});

  // 6) Casa / Fora & Estádio
  const hRec=c.ctx?.home?.splitRec||c.ctx?.home?.record;
  const aRec=c.ctx?.away?.splitRec||c.ctx?.away?.record;
  factors.push({name:'🏟️ Fator Casa/Fora & Local',imp:c.homeAdj,detail:`${c.ctx?.venue||'Local n/d'}${hRec||aRec?` · Casa ${hRec||'—'} vs Fora ${aRec||'—'}`:''}${c.ctx?.home?.rank?` · #${c.ctx.home.rank} vs #${c.ctx.away?.rank||'—'}`:''}`});

  // 7) Árbitro
  factors.push({name:'⚖️ Arbitragem',imp:0,detail:c.ctx?.referee?`Árbitro: ${c.ctx.referee}`:'Árbitro ainda não divulgado pela liga'});

  // 7.5) Confronto Direto (H2H) & Descanso / Back-to-Back
  const h2hDet = c.ctx?.h2h?.summary || 'H2H n/d';
  const restDet = (c.ctx?.home?.restLabel || c.ctx?.away?.restLabel) ? `Casa: ${c.ctx.home?.restLabel||'—'} · Fora: ${c.ctx.away?.restLabel||'—'}` : 'Descanso n/d';
  factors.push({name:'⚔️ H2H & 🔋 Descanso/B2B',imp:c.h2hRestAdj||0,detail:`${h2hDet} | ${restDet}`});

  // 8) Consenso dos 5 Agentes (já considerando os 7 pilares)
  const votes=agentVotesForLeg(l);
  factors.push({name:'🤖 Consenso Agentes',imp:votes.length>=2?0.008:votes.length===0?-0.008:0,detail:`Fund. ${c.fundScore}/100 · ${votes.length?`${votes.length}/5 aprovam (${votes.map(v=>v.icon).join(' ')})`:'0/5 agentes aprovam nos filtros atuais'}`});

  return{l,pAdj:c.pAdj,evAdj:c.evAdj,adj:c.adj,fundScore:c.fundScore,factors,votes,hasInjRisk:c.backedInjScore>=3.2};
}

function simulateBetslip(legs, stake){
  const analyses=legs.map(analyzeLegFactors);
  const totalOdd=O(legs);
  const sameGame=new Set(legs.map(l=>l.e)).size<legs.length;
  // Monte Carlo (10 000 iterações) com correlação simples se houver pernas do mesmo jogo
  const N=10000;
  let wins=0;
  const byEvent={};
  for(const a of analyses)(byEvent[a.l.e]||=[]).push(a);
  for(let i=0;i<N;i++){
    let ok=true;
    for(const e in byEvent){
      const arr=byEvent[e];
      if(arr.length===1){
        if(Math.random()>=arr[0].pAdj){ok=false;break}
      }else{
        // Choque latente partilhado para jogos com múltiplas pernas (correlação moderada)
        const z=Math.random();
        for(const a of arr){
          const effP=clamp(a.pAdj+(z-0.5)*0.12,0.03,0.97);
          if(Math.random()>=effP){ok=false;break}
        }
        if(!ok)break;
      }
    }
    if(ok)wins++;
  }
  const winProb=wins/N;
  const fairOdd=winProb>0?1/winProb:999;
  const evSim=winProb*totalOdd-1;
  const expectedPnl=stake*evSim;
  const kellyRec=evSim>0?kelly(winProb,totalOdd,0.25,0.04)*cash():0;

  let risk='Baixo';
  if(winProb<0.15||totalOdd>=7)risk='Muito Alto';
  else if(winProb<0.32||totalOdd>=3.5)risk='Alto';
  else if(winProb<0.55||totalOdd>=2.0)risk='Moderado';

  const anyInjRisk=analyses.some(a=>a.hasInjRisk);
  let verdictCls='bad',verdictTitle='❌ Não vale o risco — recomendo ajustar',verdictSub='';
  if(evSim>=0.015 && winProb>=0.20 && !sameGame && !anyInjRisk){
    verdictCls='good';verdictTitle='✅ Boa aposta — o risco é compensado';
    verdictSub=`Valor matemático positivo (${sgn(evSim)}) em ${N.toLocaleString('pt-PT')} simulações com probabilidade realista de ${pc(winProb)}.`;
  }else if(evSim>=-0.038 && winProb>=0.18 && !sameGame){
    verdictCls='mid';verdictTitle='⚖️ Aposta equilibrada — risco controlado';
    verdictSub=`Praticamente no preço justo (${sgn(evSim)}). Pode fazer sentido com stake moderada${anyInjRisk?' (atenção às baixas reportadas)':''}.`;
  }else{
    verdictCls='bad';verdictTitle='⚠️ Não vale o risco — recomendo ajustar';
    verdictSub=sameGame?'Há seleções do mesmo jogo (risco correlacionado).':winProb<0.18?`Probabilidade simulada muito baixa (${pc(winProb)}) para arriscar ${stake.toFixed(2)}€.`:`A margem da casa está pesada (${sgn(evSim)}). Vê abaixo o que eu mudava.`;
  }

  // Sugestões concretas ("O que eu mudava")
  const suggestions=[];
  if(analyses.length>=2){
    const worst=[...analyses].sort((a,b)=>a.evAdj-b.evAdj)[0];
    const rest=analyses.filter(a=>a.l.id!==worst.l.id);
    const restP=rest.reduce((s,a)=>s*a.pAdj,1), restO=rest.reduce((s,a)=>s*a.l.o,1), restEv=restP*restO-1;
    suggestions.push({
      kind:'remove',
      text:`Remover <b>${clean(worst.l.mkt)}</b> (${clean(game(worst.l.e))}) — é o elo mais fraco (${sgn(worst.evAdj)}). Sem ele a prob. sobe para <b>${pc(restP)}</b> e o EV muda para <b>${sgn(restEv)}</b>.`,
      btn:`✂️ Remover elo fraco`,
      attr:`data-remleg="${worst.l.id}"`
    });
    // Procurar alternativa melhor no mesmo jogo
    const pool=[...LEGS,...(EXTRA_LEGS[worst.l.e]||[])].filter(x=>x.e===worst.l.e&&x.id!==worst.l.id);
    const bestAlt=pool.map(analyzeLegFactors).sort((a,b)=>(b.evAdj+b.pAdj*0.08)-(a.evAdj+a.pAdj*0.08))[0];
    if(bestAlt && (bestAlt.evAdj>worst.evAdj+0.015 || (bestAlt.pAdj>worst.pAdj+0.15 && bestAlt.evAdj>=-0.04))){
      suggestions.push({
        kind:'swap',
        text:`No jogo <b>${clean(game(worst.l.e))}</b>, trocar por <b>${clean(bestAlt.l.mkt)} @${bestAlt.l.o.toFixed(2)}</b> (Prob. ${pc(bestAlt.pAdj)}, EV ${sgn(bestAlt.evAdj)}).`,
        btn:`🔁 Trocar por ${clean(bestAlt.l.short||bestAlt.l.mkt)} @${bestAlt.l.o.toFixed(2)}`,
        attr:`data-swap="${worst.l.id}|${bestAlt.l.id}"`
      });
    }
    if(analyses.length>=3 && evSim<0 && analyses.some(a=>a.evAdj>0)){
      suggestions.push({kind:'info',text:`Em vez de combinada (${analyses.length} jogos @${totalOdd.toFixed(2)}), tens pernas com valor individual: jogar em <b>apostas simples</b> reduz drasticamente a variância.`});
    }
  }else if(analyses.length===1){
    const only=analyses[0];
    const pool=[...LEGS,...(EXTRA_LEGS[only.l.e]||[])].filter(x=>x.e===only.l.e&&x.id!==only.l.id);
    const bestAlt=pool.map(analyzeLegFactors).sort((a,b)=>b.evAdj-a.evAdj)[0];
    if(bestAlt && bestAlt.evAdj>only.evAdj+0.015){
      suggestions.push({
        kind:'swap',
        text:`Neste jogo, há um ângulo com melhor valor: <b>${clean(bestAlt.l.mkt)} @${bestAlt.l.o.toFixed(2)}</b> (EV ${sgn(bestAlt.evAdj)} vs ${sgn(only.evAdj)}).`,
        btn:`🔁 Trocar para ${clean(bestAlt.l.short||bestAlt.l.mkt)} @${bestAlt.l.o.toFixed(2)}`,
        attr:`data-swap="${only.l.id}|${bestAlt.l.id}"`
      });
    }
  }
  if(evSim>0 && stake>kellyRec*1.8 && kellyRec>0.5){
    suggestions.push({kind:'info',text:`Gestão de banca: para o teu saldo (${cash().toFixed(2)}€), a stake recomendada (¼ Kelly) é cerca de <b>${kellyRec.toFixed(2)}€</b> (estás a simular ${stake.toFixed(2)}€).`});
  }else if(evSim<=0){
    suggestions.push({kind:'info',text:`Gestão de banca: com EV negativo/neutro, mantém a stake mínima (0.50€–1.00€) se decidires avançar só por entretenimento.`});
  }

  return{analyses,totalOdd,winProb,fairOdd,evSim,expectedPnl,risk,kellyRec,sameGame,verdictCls,verdictTitle,verdictSub,suggestions};
}

function openSimulationModal(overrideLegs){
  const legs=Array.isArray(overrideLegs)&&overrideLegs.length?overrideLegs:[...slipSel].map(id=>findLeg(id)).filter(Boolean);
  const dlg=$('simDlg');
  if(!legs.length){if(dlg.open)dlg.close();return}
  const r=simulateBetslip(legs, slipStake);
  const legRows=r.analyses.map(a=>`<div class="sim-leg ${EV[a.l.e][0]}">
    <div class="row" style="margin-top:0"><b>${clean(a.l.mkt)}</b><span class="odd-chip">@${a.l.o.toFixed(2)}</span></div>
    <div class="m">${ICO[EV[a.l.e][0]]} <b>${clean(game(a.l.e))}</b> · Base ${pc(a.l.p)} → Ajustada <b>${pc(a.pAdj)}</b> · EV <b>${sgn(a.evAdj)}</b></div>
    <div style="margin-top:6px">${a.factors.map(f=>`<div class="factor-row"><span><b>${f.name}</b> <span class="m">— ${clean(f.detail)}</span></span><span class="${f.imp>0.002?'imp-pos':f.imp<-0.002?'imp-neg':'imp-neu'}">${Math.abs(f.imp)>0.002?sgn(f.imp):'—'}</span></div>`).join('')}</div>
  </div>`).join('');

  const sugHtml=r.suggestions.map(s=>`<div class="sug-card"><div>${s.text}</div>${s.btn?`<div><button type="button" class="btn-pri" ${s.attr}>${s.btn}</button></div>`:''}</div>`).join('');
  const firstName=game(legs[0].e);

  dlg.innerHTML=`<div class="row" style="margin-top:0"><h3 style="margin:0">🧪 Simulação do Boletim (10 000×)</h3><button type="button" class="icon-btn" data-a="closesim">✕</button></div>
    <div class="verdict ${r.verdictCls}">
      <h3>${r.verdictTitle}</h3>
      <div class="m" style="color:var(--ink2)">${r.verdictSub}</div>
    </div>
    <div class="kpi-grid">
      <div class="kpi"><small>Prob. Simulada</small><b>${pc(r.winProb)}</b><small>Odd justa: @${r.fairOdd<100?r.fairOdd.toFixed(2):'—'}</small></div>
      <div class="kpi"><small>Odd do Boletim</small><b>@${r.totalOdd.toFixed(2)}</b><small>Retorno: ${(slipStake*r.totalOdd).toFixed(2)}€</small></div>
      <div class="kpi"><small>EV Ajustado</small><b style="color:${r.evSim>0?'var(--g)':'var(--red)'}">${sgn(r.evSim)}</b><small>Média: ${r.expectedPnl>=0?'+':''}${r.expectedPnl.toFixed(2)}€</small></div>
      <div class="kpi"><small>Nível de Risco</small><b>${r.risk}</b><small>¼ Kelly: ${r.kellyRec.toFixed(2)}€</small></div>
    </div>
    <h4 style="margin:12px 0 4px;font-size:13px">🔧 O que eu mudava</h4>
    ${sugHtml||'<div class="m">Boletim sólido — sem alterações urgentes sugeridas.</div>'}
    <h4 style="margin:14px 0 4px;font-size:13px">📋 Análise Jogo a Jogo (Odds, Forma, Lesões &amp; Árbitro)</h4>
    ${legRows}
    <div class="act-row" style="justify-content:space-between;margin-top:14px">
      <button type="button" class="btn-ai-mini" style="padding:7px 14px;font-size:13px" data-simask="${clean(firstName)}">✨ Continuar no Consultor IA</button>
      <div style="display:flex;gap:8px"><button type="button" class="btn-pri" data-r="${legs.map(l=>l.id)}">Registar na Banca</button><button type="button" data-a="closesim">Fechar</button></div>
    </div>`;
  if(!dlg.open)dlg.showModal();
}

// ---------- Chat Consultor IA (canto inferior direito) ----------
const chatBox=$('ai-chat'),chatFab=$('ai-fab'),chatMsgs=$('ai-msgs'),chatIn=$('ai-in');
const DEFAULT_GEMINI_PROXY_URL = 'https://prognostik-gemini-proxy.nuvio-iptv-worker.workers.dev';
let inviteToken = '';
let geminiProxyUrl = '';
let geminiKey = '';
try{
  const sp = new URLSearchParams(location.search);
  const urlInvite = (sp.get('convite') || '').trim();
  if(urlInvite){
    inviteToken = urlInvite;
    localStorage.setItem('prog_invite_token', inviteToken);
    sp.delete('convite');
    const rest = sp.toString();
    history.replaceState({}, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }else{
    inviteToken = (localStorage.getItem('prog_invite_token') || '').trim();
  }
  if($('inviteCode')) $('inviteCode').value = inviteToken;
  geminiProxyUrl = localStorage.getItem('prog_gemini_proxy') || '';
  if($('gemProxy')) $('gemProxy').value = geminiProxyUrl;
  geminiKey = localStorage.getItem('on_gemini_key') || '';
  if($('gemKey')) $('gemKey').value = geminiKey;
}catch(e){}
const activeGeminiProxy = () => (geminiProxyUrl || DEFAULT_GEMINI_PROXY_URL || '').trim();
const canUseProxy = () => Boolean((geminiProxyUrl || '').trim() || (DEFAULT_GEMINI_PROXY_URL && inviteToken));
if($('inviteCode')) $('inviteCode').onchange = () => {
  inviteToken = $('inviteCode').value.trim();
  try{ if(inviteToken) localStorage.setItem('prog_invite_token', inviteToken); else localStorage.removeItem('prog_invite_token'); }catch(e){}
  updateAiSub();
};
if($('gemProxy')) $('gemProxy').onchange = () => {
  geminiProxyUrl = $('gemProxy').value.trim();
  try{ if(geminiProxyUrl) localStorage.setItem('prog_gemini_proxy', geminiProxyUrl); else localStorage.removeItem('prog_gemini_proxy'); }catch(e){}
  updateAiSub();
};
if($('gemKey')) $('gemKey').onchange = () => {
  geminiKey = $('gemKey').value.trim();
  try{ if(geminiKey) localStorage.setItem('on_gemini_key', geminiKey); else localStorage.removeItem('on_gemini_key'); }catch(e){}
  updateAiSub();
};

const chatState={lastEventId:null,lastSport:'',lastIntent:'',shownKeys:new Set(),history:[]};
const STOPWORDS=new Set(['jogo','jogos','odds','odd','qual','quais','sobre','acha','achas','dica','dicas','vale','pena','apostar','aposta','apostas','melhor','melhores','para','com','contra','hoje','amanha','que','uma','uns','umas','dos','das','nos','nas','por','este','esta','esse','essa','mais','menos','como','onde','quem','quando','tem','tens','podes','pode','quero','ver','dame','diz','fala','mostra','analisa','analise','explica','meu','minha','este','isso','aqui','agora','algum','alguma','tudo','nada','outro','outra','outros','outras','sera','esta','vao','vai','faz','fazer','boletim','bilhete']);

function updateAiSub(){
  const realGames=new Set(LEGS.map(l=>l.e)).size;
  const inPlayCnt=liveScores.filter(m=>m.state==='in').length;
  if(canUseProxy()) $('ai-sub').textContent=`✨ Google IA ativo (convite verificado) · ${realGames} jogos`;
  else if(geminiKey) $('ai-sub').textContent=`✨ Gemini IA (chave pessoal) · ${realGames} jogos`;
  else $('ai-sub').textContent=`Consultor Quant Local · ${realGames} jogos${inPlayCnt?` · ${inPlayCnt} ao vivo`:''} · 🔒 IA Google só por convite`;
}
function addChatMsg(role, html){
  const el=document.createElement('div');
  el.className='msg '+role;
  el.innerHTML=html;
  chatMsgs.appendChild(el);
  chatMsgs.scrollTop=chatMsgs.scrollHeight;
  return el;
}
function activeEventIds(){return [...new Set(LEGS.map(l=>l.e))]}
function allLegsForEvent(e){return [...LEGS.filter(l=>l.e===e),...(EXTRA_LEGS[e]||[])]}

function findMatchedEvents(q){
  const nq=norm(q);
  const rawTokens=nq.split(' ').filter(t=>t.length>=3&&!STOPWORDS.has(t));
  if(!rawTokens.length)return[];
  const ids=activeEventIds();
  return ids.map(e=>{
    const hay=norm(game(e));
    const words=hay.split(' ').filter(Boolean);
    let score=0;
    for(const t of rawTokens){
      if(hay.includes(t))score+=2;
      else{
        let bestW=0;
        for(const w of words){const s=jw(t,w);if(s>bestW)bestW=s}
        if(bestW>=0.87)score+=bestW*1.6;
      }
    }
    return{e,score};
  }).filter(x=>x.score>=1.6).sort((a,b)=>b.score-a.score).slice(0,2);
}

function legAdviceCard(l){
  const eVal=ev(l.p,l.o),votes=agentVotesForLeg(l);
  const verdict=l.p<0.20
    ?`<span class="badge b-bad">⚠️ Surpresa extrema (${pc(l.p)} · risco muito alto)</span>`
    :eVal>0
      ?`<span class="badge b-ok">Apostar simples · EV ${sgn(eVal)} · ${(kelly(l.p,l.o,.25,.03)*cash()).toFixed(2)}€</span>`
      :eVal>=-.035&&l.p>=.52
        ?`<span class="badge b-fair">Boa para dupla segura (${sgn(eVal)})</span>`
        :`<span class="badge b-bad">Evitar (margem ${sgn(eVal)})</span>`;
  return`<div class="adv-box">
    <div style="display:flex;justify-content:space-between;gap:6px"><b>${clean(l.mkt)}</b><span class="odd-chip">@${l.o.toFixed(2)}</span></div>
    <div class="m">${ICO[EV[l.e][0]]} ${clean(game(l.e))} · Prob. <b>${pc(l.p)}</b></div>
    <div>${verdict}</div>
    ${votes.length?`<div class="m" style="font-size:11px">Agentes a favor: ${votes.map(v=>`${v.icon} ${clean(v.name)}`).join(', ')}</div>`:`<div class="m" style="font-size:11px">Nenhum agente aprova nos filtros atuais.</div>`}
    <div class="adv-actions"><button type="button" data-o="${l.id}">${slipSel.has(l.id)?'✓ No boletim':'+ Boletim'}</button><button type="button" data-x="${l.id}">🔍 Raio-X</button></div>
  </div>`;
}

function answerEventSubIntent(e, q, isFollowUp){
  const ctx=matchContext[e], sp=EV[e][0], allLs=allLegsForEvent(e);
  const head=`<div><b>${ICO[sp]} ${clean(game(e))}</b><div class="m">${clean(LG[e]||'')} · ${whenShort(TM[e])}</div></div>`;

  // Sub-intenção: Lesões / baixas / impacto médico
  if(/\b(lesao|lesoes|lesionado|lesionados|baixa|baixas|ausencia|ausencias|medico|out|desfalque|desfalques|onze|titulares|jogadores)\b/.test(q)){
    if(!ctx)return head+`<div class="adv-box"><div class="m">Ainda não tenho boletim médico para este jogo/competição.</div></div>`;
    const fmt=t=>{
      const list=t?.injuries||[];
      const imp=t?.injuryImpact;
      const hdImp=imp?.summary?`<div class="m" style="font-weight:600;margin-bottom:4px">${clean(imp.summary)}</div>`:'';
      const stTxt=t?.starters?.length?`<div class="m" style="margin-top:4px"><b>👥 Último ${sp==='B'?'cinco':'onze'}:</b> ${t.starters.map(clean).join(', ')}</div>`:'';
      if(!list.length)return hdImp+`<div class="m" style="color:var(--g)">Sem baixas relevantes reportadas.</div>`+stTxt;
      return hdImp+list.map(j=>`<div class="inj-item"><div><b>${clean(j.name)}</b> <span class="inj-role">${j.impact==='alto'?'⭐ Crítico':j.impact==='medio'?'Rotação':'Suplente'}${j.statSummary?` · ${clean(j.statSummary)}`:''}${j.detail?` · ${clean(j.detail)}`:''}</span></div><span class="badge ${j.impact==='alto'?'b-bad':'b-pend'}" style="padding:1px 6px;font-size:10px">${clean(j.status)}</span></div>`).join('')+stTxt;
    };
    const hs=ctx.home?.injuryImpact?.score||0, as=ctx.away?.injuryImpact?.score||0;
    const tip=hs>as+1.5?`⚠️ <b>${clean(EV[e][1])}</b> tem maior impacto médico (${hs.toFixed(1)} vs ${as.toFixed(1)}) — cuidado ao apoiar a casa.`:as>hs+1.5?`⚠️ <b>${clean(EV[e][2])}</b> tem maior impacto médico (${as.toFixed(1)} vs ${hs.toFixed(1)}) — favorece <b>${clean(EV[e][1])}</b>.`:`Sem desequilíbrio grave de baixas críticas reportadas.`;
    return head+`<div class="adv-box"><b>🏠 ${clean(EV[e][1])}</b>${fmt(ctx.home)}</div><div class="adv-box"><b>✈️ ${clean(EV[e][2])}</b>${fmt(ctx.away)}</div><div class="m" style="margin-top:6px">${tip}</div>`;
  }

  // Sub-intenção: Forma recente / remates / 3 pontos / defesa / médias
  if(/\b(forma|ultimos|ultimo|passado|passados|registo|media|medias|estatistica|estatisticas|desempenho|remate|remates|baliza|posse|canto|cantos|defesa|defende|ataque|ataca|triplo|triplos|3p|fg|percentagem)\b/.test(q)){
    if(!ctx)return head+`<div class="adv-box"><div class="m">Sem estatísticas profundas disponíveis para esta competição.</div></div>`;
    const box=(name,t,isH)=>{
      const st=t?.stats||{};
      const metrics=sp==='F'
        ? `${st.sotF!=null?`Rem. baliza: <b>${st.sotF}</b> (sofr. ${st.sotA??'—'}) · `:''}${st.poss!=null?`Posse: <b>${st.poss}%</b> · `:''}${st.csRate!=null?`CS: <b>${st.csRate}%</b>`:''}`
        : `${st.fgPct!=null?`FG%: <b>${st.fgPct}%</b> · `:''}${st.fg3Pct!=null?`3P%: <b>${st.fg3Pct}%</b> · `:''}${st.reb!=null?`Reb: <b>${st.reb}</b> · `:''}${st.tov!=null?`TOV: <b>${st.tov}</b>`:''}`;
      return`<div class="adv-box"><b>${isH?'🏠':'✈️'} ${clean(name)}${t?.rank?` (#${t.rank})`:''}</b><div class="m">Registo: <b>${clean(t?.record||'—')}</b>${t?.splitRec?` · ${isH?'Casa':'Fora'}: <b>${clean(t.splitRec)}</b>`:''}</div>${teamFormStr(t)?renderFormBadges(teamFormStr(t)):''}${metrics?`<div class="m" style="margin-top:3px">${metrics}</div>`:''}${t?.last5?.length?`<div class="m">Últimos: ${t.last5.map(clean).join(' · ')}</div>`:''}${t?.avgF!=null?`<div class="m">Média U5: <b>${t.avgF}</b> marcados / <b>${t.avgA}</b> sofridos</div>`:''}</div>`;
    };
    return head+box(EV[e][1],ctx.home,true)+box(EV[e][2],ctx.away,false);
  }

  // Sub-intenção: Confronto Direto (H2H) / Descanso / Back-to-Back
  if(/\b(h2h|confronto|direto|historico|descanso|fadiga|cansado|b2b|back to back)\b/.test(q)){
    if(!ctx)return head+`<div class="adv-box"><div class="m">Sem dados de H2H ou descanso disponíveis para este jogo.</div></div>`;
    const h2hBox=ctx.h2h?`<div class="adv-box"><b>⚔️ Confronto Direto: ${clean(ctx.h2h.summary)}</b>${(ctx.h2h.recent||[]).slice(0,5).map(r=>`<div class="m">${clean(r.date)}: ${clean(r.home)} <b>${clean(r.score)}</b> ${clean(r.away)}</div>`).join('')}</div>`:`<div class="adv-box"><div class="m">Sem confrontos diretos recentes registados.</div></div>`;
    const rBox=`<div class="adv-box"><b>🔋 Descanso / Fadiga</b><div class="m">🏠 ${clean(EV[e][1])}: <b>${clean(ctx.home?.restLabel||'n/d')}</b></div><div class="m">✈️ ${clean(EV[e][2])}: <b>${clean(ctx.away?.restLabel||'n/d')}</b></div></div>`;
    return head+h2hBox+rBox;
  }

  // Sub-intenção: Árbitro / estádio
  if(/\b(arbitro|arbitros|juiz|estadio|local|recinto|pavilhao|arena|onde joga|onde e)\b/.test(q)){
    return head+`<div class="adv-box"><div>🏟️ <b>Local:</b> ${clean(ctx?.venue||'Não divulgado')}</div><div>⚖️ <b>Árbitro:</b> ${clean(ctx?.referee||'Ainda não divulgado pela liga')}</div></div>`;
  }

  // Sub-intenção: Golos / Pontos / Over / Under / BTTS
  if(/\b(golo|golos|ponto|pontos|over|under|btts|ambas|totais|total|linhas)\b/.test(q)){
    const tLs=allLs.filter(l=>l.g==='totals'||l.g==='goals_m'||l.g==='totals_t').sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o));
    if(!tLs.length)return head+`<div class="m" style="margin-top:6px">Não há mercados de totais publicados para este jogo.</div>`;
    return head+`<div class="m" style="margin:4px 0">📊 <b>Mercados de Totais / Golos / Pontos</b> neste jogo:</div>`+tLs.slice(0,4).map(legAdviceCard).join('');
  }

  // Sub-intenção: Handicap / Spread
  if(/\b(handicap|spread|spreads|margem|diferenca)\b/.test(q)){
    const sLs=allLs.filter(l=>l.g==='spreads').sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o));
    if(!sLs.length)return head+`<div class="m" style="margin-top:6px">Ainda não há handicaps/spreads disponíveis para este jogo.</div>`;
    return head+`<div class="m" style="margin:4px 0">📐 <b>Handicaps / Spreads reais</b>:</div>`+sLs.slice(0,4).map(legAdviceCard).join('');
  }

  // Sub-intenção: Seguro / Hipótese Dupla / DNB
  if(/\b(seguro|segura|hipotese|1x|x2|dnb|empate anula)\b/.test(q)){
    const safe=allLs.filter(l=>l.g==='dc'||l.g==='dnb').sort((a,b)=>b.p-a.p);
    const fallback=allLs.filter(l=>l.p>=.55).sort((a,b)=>b.p-a.p);
    const pick=safe.length?safe.slice(0,3):fallback.slice(0,3);
    if(!pick.length)return head+`<div class="m" style="margin-top:6px">Jogo muito equilibrado — sem opções conservadoras claras.</div>`;
    return head+`<div class="m" style="margin:4px 0">🛡️ <b>Opções mais seguras</b> neste jogo:</div>`+pick.map(legAdviceCard).join('');
  }

  // Sub-intenção: Comparador de casas (Betclic, Pinnacle, onde apostar)
  if(/\b(casa|casas|betclic|pinnacle|unibet|betsson|1xbet|betfair|onde apostar|melhor odd)\b/.test(q)){
    const raw=EVENT_RAW[e];
    const books=(raw?.bookmakers||[]).map(b=>({t:BKN[b.key]||b.title||b.key,o:b.markets?.find(m=>m.key==='h2h')?.outcomes})).filter(b=>b.o?.length>=2);
    if(books.length<2)return head+`<div class="m" style="margin-top:6px">Só há 1 casa publicada para este jogo (${clean(books[0]?.t||'—')}).</div>`;
    const names=books[0].o.map(o=>o.name);
    const lines=names.map(nm=>{
      let bestP=0,bestB='';
      for(const b of books){const q0=b.o.find(x=>x.name===nm);if(q0&&q0.price>bestP){bestP=q0.price;bestB=b.t}}
      const bc=books.find(b=>/betclic/i.test(b.t))?.o.find(x=>x.name===nm)?.price;
      const lbl=nm==='Draw'?'Empate':nm;
      return`<div class="adv-box"><div style="display:flex;justify-content:space-between"><b>${clean(lbl)}</b><span class="odd-chip">@${bestP.toFixed(2)}</span></div><div class="m">Melhor casa: <b>${clean(bestB)}</b>${bc&&!/betclic/i.test(bestB)?` · Betclic @${bc.toFixed(2)}`:''}</div></div>`;
    }).join('');
    return head+`<div class="m" style="margin:4px 0">🏦 Comparação entre <b>${books.length} casas</b>:</div>`+lines;
  }

  // Se foi follow-up sem sub-intenção reconhecida, priorizar mercados jogáveis e realistas (sem lotarias <25%)
  const mainLs=LEGS.filter(l=>l.e===e);
  const realSpreads=(EXTRA_LEGS[e]||[]).filter(l=>l.g==='spreads'&&!l.derived);
  const candPool=[...mainLs,...realSpreads];
  const scoreOpt=l=>{const eV=ev(l.p,l.o);return (eV>0?eV*1.8:eV)+l.p*0.14};
  const playable=candPool.filter(l=>l.p>=0.25&&l.o<=4.5).sort((a,b)=>scoreOpt(b)-scoreOpt(a));
  const best=playable[0]||[...mainLs].sort((a,b)=>b.p-a.p)[0]||allLs[0];
  if(!best)return head+`<div class="m">Sem odds ativas para este jogo.</div>`;
  const showList=(playable.length?playable:mainLs).slice(0,3);
  const hi=(ctx?.home?.injuries||[]).length, ai=(ctx?.away?.injuries||[]).length;
  const ctxLine=ctx?`<div class="m" style="margin:4px 0">${ctx.home?.form?`Forma: <b>${ctx.home.form}</b> vs <b>${ctx.away?.form||'—'}</b> · `:''}Baixas: <b>${hi}</b> vs <b>${ai}</b>${ctx.venue?` · ${clean(ctx.venue)}`:''}</div>`:'';
  const a=analyzeLegFactors(best);
  return head+ctxLine+
    `<div class="m" style="margin:4px 0">Melhor ângulo realista: <b>${clean(best.mkt)} @${best.o.toFixed(2)}</b> (Prob. ajustada <b>${pc(a.pAdj)}</b>, EV <b>${sgn(a.evAdj)}</b>).</div>`+
    showList.map(legAdviceCard).join('')+
    `<div class="m" style="margin-top:6px">Podes perguntar: <i>"e as lesões?"</i>, <i>"e forma?"</i>, <i>"e golos/pontos?"</i>, <i>"e handicap?"</i> ou <i>"onde pagar melhor?"</i></div>`;
}

function answerAI(raw){
  const q=norm(raw);
  const realIds=activeEventIds();
  if(!LEGS.length)return`Ainda não tenho jogos carregados. Aguarda um segundo ou abre ⚙️ Definições.`;

  // 1) Saudações e ajuda
  if(/^(ola|oi|boas|bom dia|boa tarde|boa noite|hey|hello|ajuda|help|o que fazes|como funcionas)\b/.test(q)){
    const ex1=realIds[0]?game(realIds[0]).split(' - ')[0]:'Liverpool';
    const ex2=realIds[1]?game(realIds[1]).split(' - ')[0]:'Celtics';
    return`Olá! Respondo com base nas <b>odds reais</b>, <b>contexto ESPN</b> (forma e lesões) e nos <b>5 agentes</b>.<br><br>Experimenta perguntar:<br>• <i>"Quais os jogos de hoje?"</i><br>• <i>"${clean(ex1)}"</i> e depois <i>"e as lesões?"</i><br>• <i>"Avalia o meu boletim"</i><br>• <i>"Dá-me uma dupla de futebol"</i><br>• <i>"O que escolheu o Conservador?"</i>`;
  }

  // 2) Explicação de conceitos
  if(/\b(o que e ev|o que e valor|o que e kelly|criterio de kelly|clv|brier|margem|sem margem)\b/.test(q)){
    if(/kelly/.test(q))return`<b>📐 Critério de Kelly:</b> calcula a percentagem ideal da banca para apostar consoante a tua vantagem (EV) e a odd. Usamos <b>¼ Kelly</b> nas simples (e menos nas combinadas) para crescer com segurança e evitar grandes perdas.`;
    if(/clv/.test(q))return`<b>📈 CLV (Closing Line Value):</b> mede se apanhaste uma odd melhor do que a odd de fecho antes do jogo começar. Bater a linha de fecho de forma consistente é o melhor sinal de lucro no longo prazo.`;
    if(/brier/.test(q))return`<b>🎯 Brier Score:</b> mede o erro médio das probabilidades previstas face ao resultado real (0 = perfeito). Quanto mais baixo, melhor calibrado está o modelo.`;
    return`<b>💎 O que é +EV (Valor Esperado Positivo)?</b><br>Existe <b>+EV</b> quando a probabilidade real de um evento (sem margem, via Pinnacle/consenso) é maior do que a probabilidade implícita na odd que encontraste: <code>EV = (Prob × Odd) - 1</code>. Se der positivo, a odd compensa no longo prazo.`;
  }

  // 3) Avaliar boletim atual
  if(/\b(meu boletim|este boletim|o boletim|avalia|avaliar|simula|simular|meu bilhete|este bilhete|esta combinada|vale a pena|compensa)\b/.test(q) && !findMatchedEvents(q).length){
    const legs=[...slipSel].map(id=>findLeg(id)).filter(Boolean);
    if(!legs.length)return`O teu <b>boletim está vazio</b>. Toca em algumas odds no separador <b>🏟️ Jogos</b> e depois volta a perguntar ou clica em <b>🧪 Simular &amp; Avaliar</b>!`;
    const r=simulateBetslip(legs, slipStake);
    const sug=r.suggestions[0]?`<div class="m" style="margin-top:4px">🔧 ${r.suggestions[0].text}</div>`:'';
    return`<b>${r.verdictTitle}</b><div class="m">${r.verdictSub}</div><div class="adv-box"><div class="m">Odd <b>@${r.totalOdd.toFixed(2)}</b> · Prob. simulada <b>${pc(r.winProb)}</b> · EV <b>${sgn(r.evSim)}</b> · Risco <b>${r.risk}</b></div>${sug}<div class="adv-actions"><button type="button" class="btn-sim" data-a="simslip">🧪 Abrir simulação completa (10 000×)</button></div></div>`;
  }

  // 4) Agente específico ou ranking geral
  const agList=getActiveAgents();
  const simData=getActiveSim();
  const agRegex={
    conservador:/\b(conservador|o conservador)\b/,
    valor:/\b(cacador|cacador de valor|agente valor)\b/,
    futebol:/\b(especialista futebol|especialista de futebol|agente futebol)\b/,
    basket:/\b(especialista basket|especialista de basket|agente basket)\b/,
    combinadas:/\b(estrategista|estrategista combinadas|agente combinadas)\b/,
  };
  const matchedAgent=agList.find(a=>agRegex[a.id]?.test(q));
  if(matchedAgent){
    const st=matchedAgent.stats||{};
    const myItems=[...(simData.tickets||[]),...(simData.picks||[])].filter(x=>(x.agentId||(x.legs?'combinadas':'valor'))===matchedAgent.id);
    const pend=myItems.filter(x=>x.status==='PENDING').slice(0,3);
    const pl=+((matchedAgent.bankCurrent||100)-(matchedAgent.bankStart||100)).toFixed(2);
    return`<b>${matchedAgent.icon} ${clean(matchedAgent.name)}</b><div class="m">${clean(matchedAgent.role)}</div>`+
      `<div class="adv-box"><div class="m">Banca: <b>${(+matchedAgent.bankCurrent||100).toFixed(2)}€</b> (${pl>=0?'+':''}${pl.toFixed(2)}€) · <b>${st.greens||0}G / ${st.reds||0}R</b> · ${st.pending||0} em jogo</div><div class="m">Estratégia: Prob. ≥ ${pc(matchedAgent.strategy?.minProb||0)}, EV ≥ ${sgn(matchedAgent.strategy?.minEdge||0)}, Odds ${(+matchedAgent.strategy?.minOdd||1).toFixed(2)}–${(+matchedAgent.strategy?.maxOdd||3).toFixed(2)}</div></div>`+
      (pend.length?`<div class="m" style="margin-top:6px"><b>Apostas ativas deste agente:</b></div>`+pend.map(x=>`<div class="adv-box"><b>${clean(x.label||x.title)}</b> <span class="odd-chip">@${(+x.odd).toFixed(2)}</span><div class="m">${x.home?clean(x.home+' - '+x.away)+' · ':''}Stake ${(+x.stake).toFixed(2)}€</div></div>`).join(''):`<div class="m" style="margin-top:6px">Este agente ainda não tem apostas ativas hoje.</div>`);
  }
  if(/\b(agente|agentes|ranking|banca|diario|estrategia|green|red|lucro|roi)\b/.test(q)){
    const sorted=[...agList].sort((a,b)=>(b.bankCurrent||100)-(a.bankCurrent||100));
    return`<b>🤖 Ranking atual dos 5 agentes:</b>`+sorted.map((ag,i)=>{
      const st=ag.stats||{};
      const pl=+((ag.bankCurrent||100)-(ag.bankStart||100)).toFixed(2);
      return`<div class="adv-box"><div style="display:flex;justify-content:space-between"><b>${i+1}. ${ag.icon} ${clean(ag.name)}</b><b style="color:${pl>=0?'var(--g)':'var(--red)'}">${(+ag.bankCurrent||100).toFixed(2)}€</b></div><div class="m">${st.greens||0}G / ${st.reds||0}R · ${st.pending||0} em jogo · ROI ${st.staked?sgn(st.roi||0):'—'}</div></div>`;
    }).join('')+`<div class="m" style="margin-top:6px">Pergunta pelo nome de qualquer agente (ex.: <i>"O que escolheu o Especialista Futebol?"</i>).</div>`;
  }

  // 5) Gestão de stake / valor em euros
  const moneyM=raw.match(/(\d+(?:[.,]\d+)?)\s*(?:€|euros?\b|eur\b)/i);
  if(moneyM || /\b(quanto apostar|qual stake|stake ideal|gerir banca)\b/.test(q)){
    const bankVal=moneyM?+moneyM[1].replace(',','.'):cash();
    const target=chatState.lastEventId?LEGS.filter(l=>l.e===chatState.lastEventId).sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o))[0]:null;
    const simp=(bankVal*0.015).toFixed(2), safe=(bankVal*0.02).toFixed(2), comb=(bankVal*0.008).toFixed(2);
    let extra='';
    if(target){const ke=kelly(target.p,target.o,.25,.03)*bankVal;extra=`<div class="m" style="margin-top:4px">No último jogo que viste (<b>${clean(target.mkt)}</b>): ${ke>0?`¼ Kelly sugere <b>${ke.toFixed(2)}€</b>.`:'sem valor +EV — recomenda-se evitar ou mínimo.'}</div>`}
    return`<b>💰 Gestão de Stake para ${bankVal.toFixed(2)}€:</b><div class="adv-box"><div class="m">• Simples de valor (+EV): <b>${simp}€</b> (1.5%)</div><div class="m">• Favorito seguro: <b>${safe}€</b> (2.0%)</div><div class="m">• Combinada (dupla/tripla): <b>${comb}€</b> (0.8%)</div></div>${extra}`;
  }

  // 6) Resultados ao vivo (em direto) / resultados passados (+ odds vencedoras)
  if(/\b(ao vivo|direto|em direto|resultado|resultados|placar|placares|quanto esta|como esta o jogo|quem esta a ganhar|odds que ganharam|odds vencedoras)\b/.test(q)){
    const wantLiveOnly=/\b(ao vivo|direto|em direto|quanto esta|como esta o jogo|quem esta a ganhar)\b/.test(q);
    const tks=q.split(' ').filter(t=>t.length>=4&&!STOPWORDS.has(t)&&!/^(vivo|direto|resultado|resultados|placar|placares|quanto|ganhar|ganharam|vencedoras)$/.test(t));
    const hit=tks.length?liveScores.filter(m=>tks.some(t=>norm(m.home+' '+m.away).includes(t))).slice(0,4):[];
    const list=hit.length?hit:(wantLiveOnly?liveScores.filter(m=>m.state==='in').slice(0,6):liveScores.filter(m=>m.state==='post').slice(0,6));
    if(wantLiveOnly&&!hit.length&&!list.length)return`Não há nenhum jogo a decorrer neste momento. <div class="adv-actions" style="margin-top:6px"><button type="button" data-t="Ao Vivo">📡 Abrir Ao Vivo</button><button type="button" data-t="Resultados">🏁 Ver Resultados Passados</button></div>`;
    if(!list.length)return`Ainda não há placares carregados via ESPN neste momento. <div class="adv-actions" style="margin-top:6px"><button type="button" data-t="Resultados">🏁 Abrir Resultados</button></div>`;
    const isDirect=list.some(m=>m.state==='in');
    return`<b>${isDirect?'📡 Jogos em direto agora':'🏁 Últimos resultados terminados'}:</b>`+
      list.map(m=>{
        const wo=(finishedOddsCache[m.id]?.winners||[]).slice(0,2).map(w=>`${w.label} @${w.odd.toFixed(2)}`).join(' · ');
        return`<div class="adv-box"><div style="display:flex;justify-content:space-between;gap:6px"><b>${ICO[m.sport]} ${clean(m.home)} ${m.homeScore||'—'} - ${m.awayScore||'—'} ${clean(m.away)}</b><span class="m">${clean(m.statusText)}</span></div><div class="m">${clean(m.league)}${wo?` · 🏆 <b>${clean(wo)}</b>`:''}</div></div>`;
      }).join('')+
      `<div class="adv-actions" style="margin-top:6px"><button type="button" data-t="${isDirect?'Ao Vivo':'Resultados'}">${isDirect?'📡 Abrir Ao Vivo':'🏁 Ver Resultados & Odds'}</button></div>`;
  }

  // 7) Jogos de hoje / amanhã / agenda
  if(/\b(hoje|amanha|agenda|proximos|calendario|que jogos|quais jogos|jogos ha)\b/.test(q) && !findMatchedEvents(q).length){
    const wantTomorrow=q.includes('amanha');
    const targetDate=new Date(Date.now()+(wantTomorrow?864e5:0));
    const tStr=targetDate.toISOString().slice(0,10);
    const list=realIds.filter(e=>{
      if(!TM[e])return false;
      const d=new Date(TM[e]);
      if(wantTomorrow)return d.toISOString().slice(0,10)===tStr;
      return d.toISOString().slice(0,10)===tStr || (Date.parse(TM[e])-Date.now())<=18*36e5;
    }).sort((a,b)=>Date.parse(TM[a])-Date.parse(TM[b])).slice(0,6);
    if(!list.length)return`Não encontrei jogos agendados para <b>${wantTomorrow?'amanhã':'hoje'}</b> nas ligas monitorizadas. Os próximos jogos começam em breve no separador <b>🏟️ Jogos</b>.`;
    return`<b>📅 Jogos de ${wantTomorrow?'amanhã':'hoje'} (${list.length} destacados):</b>`+list.map(e=>{
      const best=LEGS.filter(l=>l.e===e).sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o))[0];
      return`<div class="adv-box"><div style="display:flex;justify-content:space-between;gap:6px"><b>${ICO[EV[e][0]]} ${clean(game(e))}</b><span class="m">${whenShort(TM[e])}</span></div><div class="m">${clean(LG[e]||'')} · Melhor odd: <b>${clean(best?.short||best?.mkt||'—')} @${best?.o?.toFixed(2)||'—'}</b></div><div class="adv-actions"><button type="button" data-ask="${clean(game(e))}">✨ Analisar</button></div></div>`;
    }).join('');
  }

  // 7) Jogo/equipa mencionada diretamente OU follow-up sobre o último jogo
  const matched=findMatchedEvents(q);
  if(matched.length){
    chatState.lastEventId=matched[0].e;
    chatState.lastIntent='event';
    return matched.map(({e})=>answerEventSubIntent(e,q,false)).join('<hr style="border:0;border-top:1px solid var(--line);margin:10px 0">');
  }
  const isSubIntent=/\b(lesao|lesoes|lesionado|baixa|baixas|ausencia|forma|ultimos|passado|registo|media|arbitro|juiz|estadio|local|golo|golos|ponto|pontos|over|under|btts|ambas|handicap|spread|margem|1x|x2|dnb|casa|casas|betclic|pinnacle|onde apostar)\b/.test(q);
  if(chatState.lastEventId && EV[chatState.lastEventId] && (isSubIntent || /^e\s/.test(q))){
    return answerEventSubIntent(chatState.lastEventId, q, true);
  }

  // 8) Combinadas / duplas / triplas (com exclusão de já mostrados)
  const wantOther=/\b(outro|outra|outros|outras|mais|diferente|muda|proximo|proxima|nova|novo)\b/.test(q);
  let spFilter='';
  if(/\b(futebol|soccer|liga|epl|premier|la liga|golos)\b/.test(q))spFilter='F';
  else if(/\b(basket|basquetebol|nba|euroleague|pontos)\b/.test(q))spFilter='B';
  else if(/\b(tenis|tennis|atp|wta|united cup)\b/.test(q))spFilter='T';

  const wantCombo=/\b(combinada|dupla|tripla|quadrupla|multipla|bilhete)\b/.test(q)||(wantOther&&chatState.lastIntent==='combo');
  if(wantCombo){
    const sp=spFilter||(wantOther?chatState.lastSport:'');
    chatState.lastIntent='combo';chatState.lastSport=sp;
    const k=q.includes('quadrupla')?4:q.includes('tripla')?3:2;
    const risky=/arriscad|odd alta/.test(q);
    const basePool=LEGS.filter(l=>(!sp||EV[l.e][0]===sp)&&l.refSource!=='Power De-Vig'&&(risky?(l.p>=.28&&l.o>=1.9&&l.o<=4.2):(l.p>=.50&&l.o>=1.18&&l.o<=2.25)));
    let fresh=basePool.filter(l=>!chatState.shownKeys.has(l.id));
    if(fresh.length<k){chatState.shownKeys.clear();fresh=basePool}
    fresh.sort((a,b)=>(b.p*(risky?.35:.7)+ev(b.p,b.o))-(a.p*(risky?.35:.7)+ev(a.p,a.o)));
    const picks=[],used=new Set();
    for(const l of fresh){if(used.has(l.e))continue;used.add(l.e);picks.push(l);chatState.shownKeys.add(l.id);if(picks.length===k)break}
    if(picks.length<2)return`Não encontrei jogos suficientes${sp?` de ${SP[sp]}`:''} para montar essa combinada agora.`;
    const o=O(picks),p=P(picks),ce=ev(p,o);
    return`<b>🎯 ${k===4?'Quádrupla':k===3?'Tripla':'Dupla'} ${risky?'Arriscada':'Equilibrada'}${sp?` de ${SP[sp]}`:''}</b><div class="m">Odd total <b>@${o.toFixed(2)}</b> · Prob. conjunta <b>${pc(p)}</b> · EV ${sgn(ce)}</div>`+picks.map(legAdviceCard).join('')+`<div class="adv-actions" style="margin-top:6px"><button type="button" class="btn-pri" data-addcombo="${picks.map(x=>x.id)}">+ Adicionar ao boletim</button></div>`;
  }

  // 9) Dicas explícitas (+EV / por desporto / "outras")
  const wantTips=/\b(melhor|melhores|dica|dicas|sugere|sugestao|sugestoes|valor|ev|oportunidade|apostar|aposta|futebol|basket|basquetebol|nba|euroleague|tenis|tennis)\b/.test(q)||(wantOther&&chatState.lastIntent==='tips');
  if(wantTips){
    const sp=spFilter||(wantOther?chatState.lastSport:'');
    chatState.lastIntent='tips';chatState.lastSport=sp;
    const basePool=LEGS.filter(l=>(!sp||EV[l.e][0]===sp)&&l.p>=.26&&l.o<=4.5);
    let fresh=basePool.filter(l=>!chatState.shownKeys.has(l.id));
    if(!fresh.length){chatState.shownKeys.clear();fresh=basePool}
    const ranked=fresh.sort((a,b)=>(ev(b.p,b.o)+b.p*.08)-(ev(a.p,a.o)+a.p*.08)).slice(0,3);
    if(!ranked.length)return`Não encontrei oportunidades para ${sp?SP[sp]:'este filtro'} agora.`;
    ranked.forEach(l=>chatState.shownKeys.add(l.id));
    const title=sp?`${wantOther?'Outras ':''}Opções de ${ICO[sp]} ${SP[sp]}`:`${wantOther?'Outras ':'Top 3 '}Oportunidades (+EV / Prob. sólida)`;
    return`<b>💎 ${title}:</b>`+ranked.map(legAdviceCard).join('')+`<div class="m" style="margin-top:6px">Escreve <i>"outras"</i> para ver opções diferentes, ou pergunta por um jogo específico!</div>`;
  }

  // 10) Sem correspondência (não despejar sempre as mesmas 3 cartas!)
  const sample=realIds.slice(0,3).map(e=>`<button type="button" data-ask="${clean(game(e))}">${ICO[EV[e][0]]} ${clean(game(e))}</button>`).join(' ');
  return`Não encontrei <i>"${clean(raw)}"</i> nos jogos ativos neste momento (pode não haver jogo dessa equipa nas próximas jornadas recolhidas).<div class="m" style="margin-top:6px">Jogos disponíveis agora para testar:</div><div class="adv-actions" style="margin-top:4px">${sample}</div><div class="m" style="margin-top:8px">Também podes perguntar <i>"jogos de hoje"</i>, <i>"resultados ao vivo"</i> ou <i>"avalia o meu boletim"</i>.</div>`;
}

function summarizeCtxForAi(ctx){
  if(!ctx)return null;
  const side = t => t ? ({
    registo:t.record, rank:t.rank, split:t.splitRec, forma:t.form,
    ultimosJogos:(t.recentGames||[]).slice(0,5).map(g=>`${g.res} ${g.score} ${g.ha} ${g.opp} (${g.date})`),
    ultimoOnze:t.startersMatch?`${t.startersMatch}: ${(t.starters||[]).join(', ')}`:(t.starters||[]),
    impactoMedico:t.injuryImpact?.summary||null,
    lesoes:(t.injuries||[]).slice(0,6).map(j=>`${j.name} (${j.status}, ${j.impact}${j.statSummary?', '+j.statSummary:''}${j.detail?', '+j.detail:''})`),
    stats:t.stats||null,
    descanso:t.restLabel||null,
  }) : null;
  return { local:ctx.venue, arbitro:ctx.referee, fonte:ctx.source, h2h:ctx.h2h?.summary||null, casa:side(ctx.home), fora:side(ctx.away) };
}

async function askGemini(userText){
  const hits=findMatchedEvents(userText);
  if(hits.length) chatState.lastEventId=hits[0].e;
  const focusIds=hits.length ? hits.slice(0,2).map(h=>h.e) : (chatState.lastEventId && EV[chatState.lastEventId] ? [chatState.lastEventId] : []);
  const focused=focusIds.map(id=>({
    jogo:game(id), liga:LG[id], data:TM[id],
    contexto:summarizeCtxForAi(matchContext[id]),
    odds:allLegsForEvent(id)
      .sort((a,b)=>((b.p>=.22&&b.o<=4.5)?1:0)-((a.p>=.22&&a.o<=4.5)?1:0)||b.p-a.p)
      .slice(0,10).map(l=>({mkt:l.mkt,odd:l.o,prob:+(l.p*100).toFixed(1),ev:+(ev(l.p,l.o)*100).toFixed(1),ref:l.refSource}))
  }));
  const slipLegs=[...slipSel].map(id=>findLeg(id)).filter(Boolean).map(l=>({jogo:game(l.e),mkt:l.mkt,odd:l.o,prob:+(l.p*100).toFixed(1)}));
  const topEv=LEGS.filter(l=>l.p>=.28&&l.o<=4.2).sort((a,b)=>ev(b.p,b.o)-ev(a.p,a.o)).slice(0,6).map(l=>({jogo:game(l.e),liga:LG[l.e],mkt:l.mkt,odd:l.o,prob:+(l.p*100).toFixed(1),ev:+(ev(l.p,l.o)*100).toFixed(1)}));
  const favoritosSeguros=LEGS.filter(l=>l.p>=.60&&l.o<=1.75).sort((a,b)=>b.p-a.p).slice(0,5).map(l=>({jogo:game(l.e),liga:LG[l.e],mkt:l.mkt,odd:l.o,prob:+(l.p*100).toFixed(1),ev:+(ev(l.p,l.o)*100).toFixed(1)}));
  const agSummary=getActiveAgents().map(a=>({nome:a.name,banca:a.bankCurrent,G:a.stats?.greens||0,R:a.stats?.reds||0,emJogo:a.stats?.pending||0}));
  const liveSummary=liveScores.filter(m=>m.state==='in'||m.state==='post').slice(0,10).map(m=>({liga:m.league,jogo:`${m.home} vs ${m.away}`,placar:`${m.homeScore}-${m.awayScore}`,estado:m.statusText}));
  const sys=`És o Consultor IA do site Prognostik. Responde sempre em português europeu, direto, útil e variado (não repitas sempre as mesmas apostas). Usa apenas os dados reais fornecidos em JSON abaixo; menciona SEMPRE as lesões críticas, forma e odds quando existirem em jogosFocados. Se uma equipa/árbitro/dado não estiver presente, diz claramente que não está disponível. REGRA CRÍTICA: Nunca recomendes como 'melhor aposta' ou 'aposta segura' um underdog extremo com probabilidade abaixo de 25% (ex.: odds @8–@30). Explica claramente quem é o favorito real e sugere mercados jogáveis (vencedor, handicap/spread, totais, 1X/X2 ou DNB).\nDados atuais: ${JSON.stringify({jogosFocados:focused,boletimAtual:slipLegs,favoritosSeguros,topValor:topEv,agentes:agSummary,resultadosAoVivo:liveSummary,totalJogos:activeEventIds().length})}`;
  const contents=[...chatState.history.slice(-6).map(m=>({role:m.role==='user'?'user':'model',parts:[{text:m.text}]})),{role:'user',parts:[{text:userText}]}];
  let txt='';
  if(canUseProxy()){
    const hdrs={'Content-Type':'application/json'};
    if(inviteToken)hdrs['X-Prognostik-Invite']=inviteToken;
    const res=await fetch(activeGeminiProxy(),{
      method:'POST',
      headers:hdrs,
      body:JSON.stringify({systemPrompt:sys,contents})
    });
    if(res.status===401)throw new Error('Convite inválido');
    if(!res.ok)throw new Error('Proxy HTTP '+res.status);
    const data=await res.json();
    txt=data?.text||'';
  }else{
    const res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',{
      method:'POST',
      headers:{'Content-Type':'application/json','x-goog-api-key':geminiKey},
      body:JSON.stringify({system_instruction:{parts:[{text:sys}]},contents,generationConfig:{temperature:0.7,maxOutputTokens:550}})
    });
    if(!res.ok)throw new Error('HTTP '+res.status);
    const data=await res.json();
    txt=data?.candidates?.[0]?.content?.parts?.[0]?.text||'';
  }
  if(!txt)throw new Error('Resposta vazia');
  return clean(txt).replace(/\*\*(.*?)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>');
}

async function sendChat(text){
  const q=String(text||'').trim();if(!q)return;
  addChatMsg('user',clean(q));
  chatState.history.push({role:'user',text:q});
  chatIn.value='';
  if(canUseProxy()||geminiKey){
    const waitEl=addChatMsg('bot','<span class="m">A pensar com Google IA...</span>');
    try{
      const reply=await askGemini(q);
      waitEl.innerHTML=reply;
      chatState.history.push({role:'model',text:waitEl.textContent.slice(0,500)});
      chatMsgs.scrollTop=chatMsgs.scrollHeight;
      return;
    }catch(err){
      waitEl.innerHTML=answerAI(q)+`<div class="m" style="margin-top:6px;color:var(--warn)">⚠️ IA cloud indisponível (${clean(err.message)}) — respondi em modo local.</div>`;
      return;
    }
  }
  setTimeout(()=>{
    const html=answerAI(q);
    addChatMsg('bot',html);
    const tmp=document.createElement('div');tmp.innerHTML=html;
    chatState.history.push({role:'model',text:tmp.textContent.slice(0,400)});
  },90);
}
function openChatWith(query){
  chatBox.hidden=false;chatFab.style.display='none';
  if(query)sendChat(query);else chatIn.focus();
}
function resetChat(){
  chatMsgs.innerHTML='';
  chatState.lastEventId=null;chatState.lastSport='';chatState.lastIntent='';chatState.shownKeys.clear();chatState.history=[];
  addChatMsg('bot',`Olá! Sou o <b>Consultor IA</b> do Prognostik. Respondo sobre jogos reais, <b>lesões</b>, <b>forma</b>, <b>handicaps</b>, <b>golos/pontos</b>, <b>boletim</b> e os <b>5 agentes</b>.<br><br>Experimenta: <i>"Quais os jogos de hoje?"</i>, o nome de uma equipa (e depois <i>"e as lesões?"</i>), ou <i>"Avalia o meu boletim"</i>.`);
}
chatFab.onclick=()=>openChatWith('');
$('ai-close').onclick=()=>{chatBox.hidden=true;chatFab.style.display='inline-flex'};
$('ai-clear').onclick=resetChat;
$('ai-form').onsubmit=e=>{e.preventDefault();sendChat(chatIn.value)};
$('ai-quick').addEventListener('click',e=>{const b=e.target.closest('[data-q]');if(b)sendChat(b.dataset.q)});
resetChat();

// ---------- Boot & Auto-fetch ----------
build();render();
fetchLiveScores(false);
Promise.all([
  fetch('./odds.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  fetch('./sim.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  fetch('./agents.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  fetch('./context.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  fetch('./shadow.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  fetch('./combos_history.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  fetch('./alerts.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
]).then(([d,s,ag,ctx,sh,ch,al])=>{
  let chg=false;
  if(al&&Array.isArray(al.alerts)){serverAlerts=al.alerts;chg=true}
  if(ch&&Array.isArray(ch.days)){combosHistory=ch;chg=true}
  if(Array.isArray(sh)){shadowOdds=sh;rebuildShadowOpenMap();chg=true}
  if(ctx&&ctx.matches){matchContext=ctx.matches;if(ctx.standings)leagueStandings=ctx.standings;chg=true}
  if(ag&&Array.isArray(ag.agents)&&ag.agents.length){agentsState=ag;chg=true}
  if(s&&typeof s==='object'){serverSim={...serverSim,...s,model:{...emptyModel(),...(s.model||{})}};chg=true}
  if(d?.quota)syncQuota(d.quota);
  if(auto&&d&&Array.isArray(d.events)&&d.events.length&&(d.at>(live?.events?.length?live.at||0:0)||(d.quota&&!live?.quota))){
    live=d;for(const x in manual)delete manual[x];
    try{localStorage.setItem('bq_live',JSON.stringify(live))}catch(e){}
    chg=true;
  }
  if(chg){
    build();rebuildTeamLogos();runBankAutoSettle(false);render();
    updateAiSub();
  }
});
// ---------- Cloud Sync Automático (Cloudflare KV · 0 €) ----------
let cloudSyncCode = '';
let cloudSyncAt = 0;
let cloudSyncStatus = '';
let cloudSyncErrMsg = '';
let cloudSyncLastOk = 0;
let cloudPushTimer = null;
let cloudPulling = false;
let cloudLastPullTry = 0;
try {
  cloudSyncCode = localStorage.getItem('prog_cloud_sync_code_v1') || '';
  cloudSyncAt = +(localStorage.getItem('prog_cloud_sync_at_v1') || 0);
} catch (e) {}
const syncEndpointUrl = () => `${activeGeminiProxy().replace(/\/+$/, '')}/sync`;
function collectSyncPayload(force = false) {
  return {
    force,
    updatedAt: cloudSyncAt || Date.now(),
    bank,
    favTeams,
    riskCfg,
    bankAutoSettle,
    casa: $('casa')?.value || (function () { try { return localStorage.getItem('bq_casa_v2'); } catch (e) { return 'best'; } })() || 'best',
  };
}
function applyCloudState(st) {
  if (!st || typeof st !== 'object') return;
  if (st.bank && Array.isArray(st.bank.bets)) {
    bank = { start: +st.bank.start || 100, bets: st.bank.bets };
    try { localStorage.setItem('bq', JSON.stringify(bank)); } catch (e) {}
  }
  if (Array.isArray(st.favTeams)) {
    favTeams = st.favTeams;
    try { localStorage.setItem('prog_fav_teams_v1', JSON.stringify(favTeams)); } catch (e) {}
  }
  if (st.riskCfg && +st.riskCfg.stopLossPct > 0 && +st.riskCfg.maxStakePct > 0) {
    riskCfg = { stopLossPct: +st.riskCfg.stopLossPct, maxStakePct: +st.riskCfg.maxStakePct };
    try { localStorage.setItem('prog_risk_cfg_v1', JSON.stringify(riskCfg)); } catch (e) {}
  }
  if (typeof st.bankAutoSettle === 'boolean') {
    bankAutoSettle = st.bankAutoSettle;
    try { localStorage.setItem('prog_bank_autosettle', bankAutoSettle ? '1' : '0'); } catch (e) {}
  }
  const curCasa = $('casa')?.value || 'best';
  const nextCasa = st.casa || 'best';
  let needBuild = false;
  if (nextCasa !== curCasa) {
    if ($('casa')) $('casa').value = nextCasa;
    try { localStorage.setItem('bq_casa_v2', nextCasa); } catch (e) {}
    needBuild = true;
  }
  cloudSyncAt = +st.updatedAt || Date.now();
  try { localStorage.setItem('prog_cloud_sync_at_v1', String(cloudSyncAt)); } catch (e) {}
  if (needBuild && live) build();
  render();
}
function scheduleCloudPush(force = false) {
  cloudSyncAt = Date.now();
  try { localStorage.setItem('prog_cloud_sync_at_v1', String(cloudSyncAt)); } catch (e) {}
  if (!cloudSyncCode || cloudSyncCode.length < 6) return;
  if (cloudPushTimer) clearTimeout(cloudPushTimer);
  cloudPushTimer = setTimeout(async () => {
    cloudPushTimer = null;
    if (!cloudSyncCode) return;
    cloudSyncStatus = 'syncing';
    cloudSyncErrMsg = '';
    try {
      const r = await fetch(syncEndpointUrl(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Prognostik-Sync': cloudSyncCode },
        body: JSON.stringify(collectSyncPayload(force)),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
      if (d.conflict && d.state) applyCloudState(d.state);
      else if (d.state?.updatedAt) {
        cloudSyncAt = +d.state.updatedAt;
        try { localStorage.setItem('prog_cloud_sync_at_v1', String(cloudSyncAt)); } catch (e) {}
      }
      cloudSyncStatus = 'ok';
      cloudSyncLastOk = Date.now();
    } catch (err) {
      cloudSyncStatus = 'err';
      cloudSyncErrMsg = err?.message || 'erro de rede';
    }
    if ($('dlg')?.open && $('cloudSyncIn')) openSyncModal();
  }, 350);
}
async function pullCloudSync(initIfEmpty = false, refreshModal = false) {
  if (!cloudSyncCode || cloudSyncCode.length < 6 || cloudPulling) return;
  cloudPulling = true;
  cloudLastPullTry = Date.now();
  if (refreshModal) { cloudSyncStatus = 'syncing'; cloudSyncErrMsg = ''; if ($('dlg')?.open && $('cloudSyncIn')) openSyncModal(); }
  try {
    const r = await fetch(syncEndpointUrl(), {
      method: 'GET',
      headers: { 'X-Prognostik-Sync': cloudSyncCode },
      cache: 'no-store',
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
    const remAt = +(d.state?.updatedAt || 0);
    if (d.state && remAt > cloudSyncAt) {
      applyCloudState(d.state);
      if (refreshModal) followMsg = `✓ Sincronizado a partir da nuvem (${bank.bets.length} apostas)!`;
    } else if (initIfEmpty && (!d.state || cloudSyncAt > remAt)) {
      cloudSyncStatus = 'ok';
      cloudSyncLastOk = Date.now();
      scheduleCloudPush(false);
    }
    cloudSyncStatus = 'ok';
    cloudSyncLastOk = Date.now();
  } catch (err) {
    cloudSyncStatus = 'err';
    cloudSyncErrMsg = err?.message || 'erro de rede';
  } finally {
    cloudPulling = false;
    if (refreshModal && $('dlg')?.open && $('cloudSyncIn')) openSyncModal();
    if (refreshModal) render();
  }
}

// Emparelhamento automático 1-toque via link ?sync=CODE
try {
  const spS = new URLSearchParams(location.search);
  const sCode = (spS.get('sync') || '').trim().toLowerCase();
  if (sCode && sCode.length >= 6) {
    cloudSyncCode = sCode;
    cloudSyncAt = 0;
    try {
      localStorage.setItem('prog_cloud_sync_code_v1', cloudSyncCode);
      localStorage.setItem('prog_cloud_sync_at_v1', '0');
    } catch (e) {}
    tab = 'Banca';
    followMsg = '✓ Emparelhado! PC e telemóvel sincronizam agora automaticamente.';
    spS.delete('sync');
    const restS = spS.toString();
    history.replaceState({}, '', location.pathname + (restS ? '?' + restS : '') + location.hash);
  }
} catch (e) {}

// Importação automática via link ?banca=... (sincronização PC <-> Telemóvel)
try{
  const spB = new URLSearchParams(location.search);
  const bCode = spB.get('banca');
  if (bCode) {
    const imp = decodeBankSync(bCode);
    if (confirm(`Importar Banca sincronizada (${imp.bets.length} apostas · inicial ${imp.start}€)?`)) {
      bank = imp; save(); tab = 'Banca'; followMsg = `✓ Banca importada (${imp.bets.length} apostas)!`; render();
    }
    spB.delete('banca');
    const restB = spB.toString();
    history.replaceState({}, '', location.pathname + (restB ? '?' + restB : '') + location.hash);
  }
}catch(e){}
if (cloudSyncCode) pullCloudSync(true, false);
setInterval(() => {
  if (document.visibilityState === 'visible' && cloudSyncCode) pullCloudSync(false, false);
}, 25000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && cloudSyncCode && Date.now() - cloudLastPullTry > 5000) pullCloudSync(false, false);
});
window.addEventListener('focus', () => {
  if (cloudSyncCode && Date.now() - cloudLastPullTry > 5000) pullCloudSync(false, false);
});
// Service Worker PWA (instalação mobile + cache inteligente)
if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
// Instalação PWA em 1 toque (Android Chrome / Desktop Edge & Chrome + guia iOS)
let deferredInstallPrompt = null;
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isMobileUa = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
function syncInstallUi() {
  const hdrBtn = $('installBtn');
  const cfgBtn = $('cfgInstallBtn');
  const hint = $('cfgInstallHint');
  if (isStandalone()) {
    if (hdrBtn) hdrBtn.hidden = true;
    if (cfgBtn) { cfgBtn.disabled = true; cfgBtn.textContent = '✓ App já instalada'; }
    if (hint) hint.textContent = 'A correr em modo aplicação.';
  } else if (deferredInstallPrompt) {
    if (hdrBtn) { hdrBtn.hidden = false; hdrBtn.textContent = '📲 Instalar'; }
    if (cfgBtn) { cfgBtn.disabled = false; cfgBtn.textContent = '📲 Instalar App (1 toque)'; }
    if (hint) hint.textContent = 'Pronta para instalar no ecrã principal.';
  } else {
    if (hdrBtn) { hdrBtn.hidden = !isMobileUa(); hdrBtn.textContent = '📲 App'; }
    if (cfgBtn) { cfgBtn.disabled = false; cfgBtn.textContent = '📲 Instalar App no Telemóvel / PC'; }
    if (hint) hint.textContent = 'Funciona em ecrã inteiro no Android, iOS e PC.';
  }
}
function showInstallHelpModal() {
  const d = $('dlg');
  if (!d) return;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  d.innerHTML = `
    <h3 style="margin:0 0 6px">📲 Instalar Prognostik como App</h3>
    <p class="m" style="margin:0 0 12px">Instalação gratuita (0 €), em ecrã inteiro e sempre atualizada automaticamente.</p>
    <div style="display:flex;flex-direction:column;gap:8px;font-size:13px">
      <div style="padding:10px 12px;border-radius:10px;background:var(--bg2);border:1px solid ${isAndroid?'var(--g-bd)':'var(--line)'}">
        <b>🤖 Android (Google Chrome)</b><br>
        1. Abre este site no <b>Chrome</b>.<br>
        2. Toca nos <b>3 pontinhos (⋮)</b> no canto superior direito.<br>
        3. Escolhe <b>"Instalar aplicação"</b> ou <b>"Adicionar ao ecrã principal"</b>.
      </div>
      <div style="padding:10px 12px;border-radius:10px;background:var(--bg2);border:1px solid ${isIos?'var(--g-bd)':'var(--line)'}">
        <b>🍎 iPhone / iPad (Safari)</b><br>
        1. Toca no ícone <b>Partilhar</b> (quadrado com seta).<br>
        2. Desliza para baixo e toca em <b>"Ecrã principal"</b>.<br>
        3. Confirma em <b>"Adicionar"</b>.
      </div>
      <div style="padding:10px 12px;border-radius:10px;background:var(--bg2);border:1px solid ${!isAndroid&&!isIos?'var(--g-bd)':'var(--line)'}">
        <b>💻 PC (Chrome / Edge)</b><br>
        1. Clica no ícone de <b>Instalar</b> na barra de endereço (lado direito).<br>
        2. Confirma em <b>"Instalar"</b>.
      </div>
    </div>
    <p class="m" style="margin:10px 0 0">💡 Para levar a tua banca para o telemóvel: <b>💰 Banca → 📲 Sincronizar (PC ↔ Tele)</b>.</p>
    <div class="act-row" style="justify-content:flex-end;margin-top:12px">
      <button type="button" class="btn-pri" id="instHelpClose">Fechar</button>
    </div>`;
  const cd = $('cfgDlg');
  if (cd?.open) cd.close();
  d.showModal();
  const cl = $('instHelpClose');
  if (cl) cl.onclick = () => d.close();
}
async function triggerPwaInstall() {
  if (deferredInstallPrompt) {
    try {
      await deferredInstallPrompt.prompt();
      const ch = await deferredInstallPrompt.userChoice;
      if (ch?.outcome === 'accepted') {
        deferredInstallPrompt = null;
        syncInstallUi();
      }
      return;
    } catch (e) {}
  }
  showInstallHelpModal();
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  syncInstallUi();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  syncInstallUi();
});
if ($('installBtn')) $('installBtn').onclick = triggerPwaInstall;
if ($('cfgInstallBtn')) $('cfgInstallBtn').onclick = triggerPwaInstall;
syncInstallUi();

// ---------- Ícones 3D Ultra-Realistas (Microsoft Fluent 3D + fallback Apple + cache offline) ----------
const FLUENT_3D_CDN = 'https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/';
const EMOJI_FALLBACK_CDN = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64/';
const FLUENT_3D_MAP = {
  '📲':'Mobile phone with arrow/3D/mobile_phone_with_arrow_3d.png',
  '⚡':'High voltage/3D/high_voltage_3d.png',
  '🌗':'Last quarter moon/3D/last_quarter_moon_3d.png',
  '⚙':'Gear/3D/gear_3d.png',
  '✨':'Sparkles/3D/sparkles_3d.png',
  '🗑':'Wastebasket/3D/wastebasket_3d.png',
  '📡':'Satellite antenna/3D/satellite_antenna_3d.png',
  '💎':'Gem stone/3D/gem_stone_3d.png',
  '⚽':'Soccer ball/3D/soccer_ball_3d.png',
  '🏀':'Basketball/3D/basketball_3d.png',
  '🛡':'Shield/3D/shield_3d.png',
  '🤖':'Robot/3D/robot_3d.png',
  '🏆':'Trophy/3D/trophy_3d.png',
  '🎯':'Bullseye/3D/bullseye_3d.png',
  '🟢':'Green circle/3D/green_circle_3d.png',
  '🔴':'Red circle/3D/red_circle_3d.png',
  '🎾':'Tennis/3D/tennis_3d.png',
  '🎟':'Admission tickets/3D/admission_tickets_3d.png',
  '🧪':'Test tube/3D/test_tube_3d.png',
  '📋':'Clipboard/3D/clipboard_3d.png',
  '📉':'Chart decreasing/3D/chart_decreasing_3d.png',
  '🏁':'Chequered flag/3D/chequered_flag_3d.png',
  '⏳':'Hourglass not done/3D/hourglass_not_done_3d.png',
  '🔍':'Magnifying glass tilted left/3D/magnifying_glass_tilted_left_3d.png',
  '🔥':'Fire/3D/fire_3d.png',
  '🟥':'Red square/3D/red_square_3d.png',
  '📊':'Bar chart/3D/bar_chart_3d.png',
  '🏟':'Stadium/3D/stadium_3d.png',
  '🟨':'Yellow square/3D/yellow_square_3d.png',
  '❌':'Cross mark/3D/cross_mark_3d.png',
  '🔄':'Counterclockwise arrows button/3D/counterclockwise_arrows_button_3d.png',
  '📺':'Television/3D/television_3d.png',
  '🌟':'Glowing star/3D/glowing_star_3d.png',
  '⚠':'Warning/3D/warning_3d.png',
  '⏱':'Stopwatch/3D/stopwatch_3d.png',
  '👥':'Busts in silhouette/3D/busts_in_silhouette_3d.png',
  '🅰':'A button blood type/3D/a_button_blood_type_3d.png',
  '🧤':'Gloves/3D/gloves_3d.png',
  '🔻':'Red triangle pointed down/3D/red_triangle_pointed_down_3d.png',
  '🔺':'Red triangle/3D/red_triangle_3d.png',
  '⚪':'White circle/3D/white_circle_3d.png',
  '👤':'Bust in silhouette/3D/bust_in_silhouette_3d.png',
  '🌐':'Globe with meridians/3D/globe_with_meridians_3d.png',
  '🕒':'Three oclock/3D/three_oclock_3d.png',
  '⭐':'Star/3D/star_3d.png',
  '✅':'Check mark button/3D/check_mark_button_3d.png',
  '⚖':'Balance scale/3D/balance_scale_3d.png',
  '👑':'Crown/3D/crown_3d.png',
  '📅':'Calendar/3D/calendar_3d.png',
  '🚑':'Ambulance/3D/ambulance_3d.png',
  '🟡':'Yellow circle/3D/yellow_circle_3d.png',
  '⚔':'Crossed swords/3D/crossed_swords_3d.png',
  '📈':'Chart increasing/3D/chart_increasing_3d.png',
  '🏦':'Bank/3D/bank_3d.png',
  '🎲':'Game die/3D/game_die_3d.png',
  '💼':'Briefcase/3D/briefcase_3d.png',
  '🔔':'Bell/3D/bell_3d.png',
  '💶':'Euro banknote/3D/euro_banknote_3d.png',
  '🧠':'Brain/3D/brain_3d.png',
  '📣':'Megaphone/3D/megaphone_3d.png',
  '👆':'Backhand index pointing up/Default/3D/backhand_index_pointing_up_3d_default.png',
  '☁':'Cloud/3D/cloud_3d.png',
  '💰':'Money bag/3D/money_bag_3d.png',
  '🏠':'House/3D/house_3d.png',
  '🔌':'Electric plug/3D/electric_plug_3d.png',
  '📦':'Package/3D/package_3d.png',
  '🛑':'Stop sign/3D/stop_sign_3d.png',
  '📐':'Triangular ruler/3D/triangular_ruler_3d.png',
  '✏':'Pencil/3D/pencil_3d.png',
  '⬇':'Down arrow/3D/down_arrow_3d.png',
  '⬆':'Up arrow/3D/up_arrow_3d.png',
  '🔋':'Battery/3D/battery_3d.png',
  '✂':'Scissors/3D/scissors_3d.png',
  '🔁':'Repeat button/3D/repeat_button_3d.png',
  '🔧':'Wrench/3D/wrench_3d.png',
  '🔒':'Locked/3D/locked_3d.png',
  '✈':'Airplane/3D/airplane_3d.png',
  '🍎':'Red apple/3D/red_apple_3d.png',
  '💻':'Laptop/3D/laptop_3d.png',
  '💡':'Light bulb/3D/light_bulb_3d.png',
  '💤':'Zzz/3D/zzz_3d.png',
  '🎉':'Party popper/3D/party_popper_3d.png',
  '🚀':'Rocket/3D/rocket_3d.png',
  '🥇':'1st place medal/3D/1st_place_medal_3d.png',
  '🥈':'2nd place medal/3D/2nd_place_medal_3d.png',
  '🥉':'3rd place medal/3D/3rd_place_medal_3d.png',
  '💬':'Speech balloon/3D/speech_balloon_3d.png',
  '🧾':'Receipt/3D/receipt_3d.png',
  '📸':'Camera with flash/3D/camera_with_flash_3d.png',
  '💪':'Flexed biceps/Default/3D/flexed_biceps_3d_default.png',
  '👍':'Thumbs up/Default/3D/thumbs_up_3d_default.png',
};
const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}\uFE0F?)*/gu;
const EMOJI_SKIP_TAGS = new Set(['SCRIPT','STYLE','TEXTAREA','INPUT','SELECT','OPTION','CODE','PRE','SVG','TITLE']);
const EMOJI_PLAIN_SKIP = /^[↔↕↗↘↖↙©®™]+$/;
function emojiHex(raw) {
  return [...raw].map(c => c.codePointAt(0).toString(16)).join('-');
}
function fluentUrl(raw) {
  const rel = FLUENT_3D_MAP[String(raw || '').replace(/\uFE0F/g, '')];
  return rel ? FLUENT_3D_CDN + rel.split('/').map(encodeURIComponent).join('/') : '';
}
function makeEmojiImg(raw) {
  const img = document.createElement('img');
  img.className = 'emj';
  const fUrl = fluentUrl(raw);
  const hex = emojiHex(raw);
  img.src = fUrl || `${EMOJI_FALLBACK_CDN}${hex}.png`;
  img.alt = raw;
  img.decoding = 'async';
  img.draggable = false;
  img.referrerPolicy = 'no-referrer';
  img.onerror = function () {
    const step = +(this.dataset.emjStep || 0);
    if (fUrl && step === 0) {
      this.dataset.emjStep = '1';
      this.src = `${EMOJI_FALLBACK_CDN}${hex}.png`;
      return;
    }
    if (step <= 1) {
      this.dataset.emjStep = '2';
      const altHex = hex.includes('-fe0f') ? hex.replace(/-fe0f/g, '') : `${hex}-fe0f`;
      if (altHex !== hex) { this.src = `${EMOJI_FALLBACK_CDN}${altHex}.png`; return; }
    }
    this.replaceWith(document.createTextNode(raw));
  };
  return img;
}
function shouldSkipEmojiParent(el) {
  if (!el || el.nodeType !== 1) return true;
  if (EMOJI_SKIP_TAGS.has(el.tagName)) return true;
  if (el.closest('svg,script,style,textarea,select,option,code,pre,.no-emj')) return true;
  return false;
}
function upgradeEmojiTextNode(tn) {
  const val = tn?.nodeValue;
  if (!val || !tn.parentElement || shouldSkipEmojiParent(tn.parentElement)) return;
  EMOJI_RE.lastIndex = 0;
  if (!EMOJI_RE.test(val)) return;
  EMOJI_RE.lastIndex = 0;
  const frag = document.createDocumentFragment();
  let last = 0, any = false, m;
  while ((m = EMOJI_RE.exec(val)) !== null) {
    const ch = m[0];
    if (EMOJI_PLAIN_SKIP.test(ch)) continue;
    if (m.index > last) frag.appendChild(document.createTextNode(val.slice(last, m.index)));
    frag.appendChild(makeEmojiImg(ch));
    last = m.index + ch.length;
    any = true;
  }
  if (!any) return;
  if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
  tn.parentNode?.replaceChild(frag, tn);
}
function upgradeEmojis(root) {
  if (!root) return;
  if (root.nodeType === 3) { upgradeEmojiTextNode(root); return; }
  if (root.nodeType !== 1 || shouldSkipEmojiParent(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const todo = [];
  let n;
  while ((n = walker.nextNode())) todo.push(n);
  for (const tn of todo) upgradeEmojiTextNode(tn);
}
upgradeEmojis(document.body);
if (typeof MutationObserver !== 'undefined') {
  const emjObs = new MutationObserver((muts) => {
    for (const mu of muts) {
      if (mu.type === 'characterData') { upgradeEmojiTextNode(mu.target); continue; }
      for (const node of mu.addedNodes) {
        if (node.nodeType === 1 && node.classList?.contains('emj')) continue;
        upgradeEmojis(node);
      }
    }
  });
  emjObs.observe(document.body, { childList: true, subtree: true, characterData: true });
}
