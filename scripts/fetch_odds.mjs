import { writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API_BASE = 'https://api.the-odds-api.com/v4/sports';
const KAMBI_TENNIS_URL =
  'https://eu-offering-api.kambicdn.com/offering/v2018/ubse/listView/tennis.json?lang=en_GB&market=ZZ';

const BASKETBALL_LEAGUES = ['basketball_nba', 'basketball_euroleague'];
const PRIMARY_SOCCER_LEAGUES = [
  'soccer_portugal_primeira_liga',
  'soccer_epl',
  'soccer_spain_la_liga',
];
const FALLBACK_SOCCER_LEAGUES = [
  'soccer_italy_serie_a',
  'soccer_germany_bundesliga',
  'soccer_france_ligue_one',
  'soccer_uefa_champs_league',
];

const apiKey = (process.env.ODDS_API_KEY || '').trim();
if (!apiKey) {
  console.error('Erro: A variável de ambiente ODDS_API_KEY não está definida.');
  process.exit(1);
}

const redact = (value) =>
  String(value ?? '')
    .replaceAll(apiKey, '[REDACTED]')
    .replace(/apiKey=[^&\s]+/gi, 'apiKey=[REDACTED]');

let requestsUsed = null;
let requestsRemaining = null;
let requestsLast = null;

function captureQuotaHeaders(headers) {
  const used = headers.get('x-requests-used');
  const remaining = headers.get('x-requests-remaining');
  const last = headers.get('x-requests-last');
  if (used !== null) requestsUsed = used;
  if (remaining !== null) requestsRemaining = remaining;
  if (last !== null) requestsLast = last;
}

async function apiGet(pathname, params = {}) {
  const search = new URLSearchParams({ ...params, apiKey });
  const url = `${API_BASE}${pathname}?${search.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  captureQuotaHeaders(res.headers);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${res.statusText || 'erro da API'})`);
  }
  return res.json();
}

function isoWindow(days) {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString().slice(0, 19) + 'Z';
}

async function fetchKambiTennisFallback() {
  try {
    const res = await fetch(KAMBI_TENNIS_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const rawEvents = Array.isArray(data?.events) ? data.events : [];
    const minStart = Date.now() + 20 * 60 * 1000;

    const tierScore = (pathNames) => {
      const joined = pathNames.join(' ').toLowerCase();
      if (/atp|wta|grand slam|united cup|davis cup|billie jean/.test(joined)) return 0;
      if (/exhibition|six kings|challenger/.test(joined)) return 1;
      if (/itf/.test(joined)) return 2;
      return 3;
    };

    const parsed = [];
    for (const item of rawEvents) {
      const ev = item?.event;
      if (!ev || !ev.homeName || !ev.awayName || !ev.start) continue;
      const startMs = Date.parse(ev.start);
      if (!Number.isFinite(startMs) || startMs < minStart) continue;

      const pathNames = Array.isArray(ev.path)
        ? ev.path.map((p) => p?.name).filter(Boolean)
        : [];
      if (pathNames.some((n) => /tournament bets/i.test(n))) continue;

      const offers = Array.isArray(item.betOffers) ? item.betOffers : [];
      const matchOffer = offers.find(
        (b) =>
          Array.isArray(b?.outcomes) &&
          b.outcomes.length === 2 &&
          (b.betOfferType?.name === 'Match' || /match/i.test(b.criterion?.label || ''))
      );
      if (!matchOffer) continue;

      const outHome =
        matchOffer.outcomes.find((o) => o.type === 'OT_ONE') || matchOffer.outcomes[0];
      const outAway =
        matchOffer.outcomes.find((o) => o.type === 'OT_TWO') || matchOffer.outcomes[1];
      const priceHome = Number(outHome?.odds) / 1000;
      const priceAway = Number(outAway?.odds) / 1000;
      if (!(priceHome > 1.01) || !(priceAway > 1.01)) continue;

      const tourTitle = pathNames.slice(1).join(' · ') || ev.group || 'Ténis';

      parsed.push({
        tier: tierScore(pathNames),
        startMs,
        event: {
          id: `kambi_${ev.id}`,
          sport_key: 'tennis_live',
          sport_title: tourTitle,
          commence_time: ev.start,
          home_team: String(ev.homeName),
          away_team: String(ev.awayName),
          bookmakers: [
            {
              key: 'unibet_fr',
              title: 'Unibet',
              markets: [
                {
                  key: 'h2h',
                  outcomes: [
                    { name: String(ev.homeName), price: +priceHome.toFixed(2) },
                    { name: String(ev.awayName), price: +priceAway.toFixed(2) },
                  ],
                },
              ],
            },
          ],
        },
      });
    }

    parsed.sort((a, b) => a.tier - b.tier || a.startMs - b.startMs);
    return parsed.slice(0, 24).map((x) => x.event);
  } catch (err) {
    console.warn(`[AVISO] Fallback público de ténis indisponível: ${redact(err.message || err)}`);
    return [];
  }
}

async function main() {
  console.log('A consultar desportos ativos na The Odds API...');
  const sports = await apiGet('');
  if (!Array.isArray(sports)) {
    throw new Error('Resposta inválida ao listar desportos ativos.');
  }

  const activeKeys = sports
    .filter((s) => s && s.active && !s.has_outrights && typeof s.key === 'string')
    .map((s) => s.key);

  const bballKeys = BASKETBALL_LEAGUES.filter((k) => activeKeys.includes(k));
  const soccerKeys = PRIMARY_SOCCER_LEAGUES.filter((k) => activeKeys.includes(k));
  const tennisKeys = activeKeys.filter((k) => k.startsWith('tennis_')).slice(0, 2);

  const selectedKeys = [...bballKeys, ...soccerKeys, ...tennisKeys];
  console.log(
    `Competições principais selecionadas (${selectedKeys.length}): ${selectedKeys.join(', ') || 'nenhuma'}`
  );

  const events = [];
  let attempted = 0;
  let failed = 0;
  let soccerCount = 0;
  let tennisCount = 0;

  async function pullLeague(sportKey, days) {
    attempted += 1;
    try {
      const data = await apiGet(`/${encodeURIComponent(sportKey)}/odds`, {
        regions: 'eu',
        markets: 'h2h,totals',
        oddsFormat: 'decimal',
        commenceTimeTo: isoWindow(days),
      });
      if (!Array.isArray(data)) {
        throw new Error('Formato de resposta inesperado');
      }
      events.push(...data);
      if (sportKey.startsWith('soccer_')) soccerCount += data.length;
      if (sportKey.startsWith('tennis_')) tennisCount += data.length;
      console.log(`[OK] ${sportKey} (${days}d): ${data.length} jogos`);
    } catch (err) {
      failed += 1;
      console.warn(`[FALHA] ${sportKey}: ${redact(err.message || err)}`);
    }
  }

  for (const key of bballKeys) {
    await pullLeague(key, 7);
  }
  for (const key of soccerKeys) {
    await pullLeague(key, 14);
  }
  if (soccerCount < 10) {
    for (const extraKey of FALLBACK_SOCCER_LEAGUES.filter((k) => activeKeys.includes(k))) {
      if (soccerCount >= 15) break;
      await pullLeague(extraKey, 14);
    }
  }
  for (const key of tennisKeys) {
    await pullLeague(key, 14);
  }

  if (attempted > 0 && failed === attempted) {
    throw new Error(
      `Todas as ${attempted} competições falharam. O ficheiro odds.json anterior foi preservado.`
    );
  }

  if (tennisCount === 0) {
    console.log(
      'Sem torneios ATP/WTA ativos na The Odds API neste momento; a obter jogos reais de ténis via feed europeu complementar...'
    );
    const fallbackTennis = await fetchKambiTennisFallback();
    if (fallbackTennis.length > 0) {
      events.push(...fallbackTennis);
      tennisCount += fallbackTennis.length;
      console.log(`[OK] tennis_live (Unibet EU): ${fallbackTennis.length} jogos`);
    }
  }

  const usedNum = requestsUsed !== null ? Number(requestsUsed) : null;
  const remNum = requestsRemaining !== null ? Number(requestsRemaining) : null;
  const lastNum = requestsLast !== null ? Number(requestsLast) : null;

  const payload = {
    at: Date.now(),
    quota: {
      used: Number.isFinite(usedNum) ? usedNum : null,
      remaining: Number.isFinite(remNum) ? remNum : null,
      limit:
        Number.isFinite(usedNum) && Number.isFinite(remNum) ? usedNum + remNum : 500,
      lastCost: Number.isFinite(lastNum) ? lastNum : null,
    },
    events,
  };

  const outPath = fileURLToPath(new URL('../odds.json', import.meta.url));
  const tmpPath = `${outPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, outPath);

  console.log(
    `Total recolhido: ${events.length} jogos (Futebol: ${soccerCount}, Ténis: ${tennisCount}, Basquetebol: ${events.length - soccerCount - tennisCount}).`
  );
  console.log(
    `Headers The Odds API — x-requests-used: ${requestsUsed ?? 'n/d'} | x-requests-remaining: ${requestsRemaining ?? 'n/d'}`
  );
}

main().catch((err) => {
  console.error(`Erro ao atualizar odds: ${redact(err.message || err)}`);
  if (requestsUsed !== null || requestsRemaining !== null) {
    console.error(
      `Headers The Odds API — x-requests-used: ${requestsUsed ?? 'n/d'} | x-requests-remaining: ${requestsRemaining ?? 'n/d'}`
    );
  }
  process.exit(1);
});
