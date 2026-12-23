import { writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API_BASE = 'https://api.the-odds-api.com/v4/sports';
const LIGAS = [
  'basketball_nba',
  'basketball_euroleague',
  'soccer_portugal_primeira_liga',
  'soccer_epl',
  'soccer_spain_la_liga',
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

function captureQuotaHeaders(headers) {
  const used = headers.get('x-requests-used');
  const remaining = headers.get('x-requests-remaining');
  if (used !== null) requestsUsed = used;
  if (remaining !== null) requestsRemaining = remaining;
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

async function main() {
  console.log('A consultar desportos ativos na The Odds API...');
  const sports = await apiGet('');
  if (!Array.isArray(sports)) {
    throw new Error('Resposta inválida ao listar desportos ativos.');
  }

  const activeKeys = sports
    .filter((s) => s && s.active && !s.has_outrights && typeof s.key === 'string')
    .map((s) => s.key);

  const selectedKeys = [
    ...LIGAS.filter((k) => activeKeys.includes(k)),
    ...activeKeys.filter((k) => k.startsWith('tennis_')).slice(0, 2),
  ];

  console.log(
    `Competições selecionadas (${selectedKeys.length}): ${selectedKeys.join(', ') || 'nenhuma'}`
  );

  const commenceTimeTo =
    new Date(Date.now() + 72 * 3600 * 1000).toISOString().slice(0, 19) + 'Z';

  const events = [];
  let failed = 0;

  for (const sportKey of selectedKeys) {
    try {
      const data = await apiGet(`/${encodeURIComponent(sportKey)}/odds`, {
        regions: 'eu',
        markets: 'h2h,totals',
        oddsFormat: 'decimal',
        commenceTimeTo,
      });
      if (!Array.isArray(data)) {
        throw new Error('Formato de resposta inesperado');
      }
      events.push(...data);
      console.log(`[OK] ${sportKey}: ${data.length} jogos`);
    } catch (err) {
      failed += 1;
      console.warn(`[FALHA] ${sportKey}: ${redact(err.message || err)}`);
    }
  }

  if (selectedKeys.length > 0 && failed === selectedKeys.length) {
    throw new Error(
      `Todas as ${selectedKeys.length} competições falharam. O ficheiro odds.json anterior foi preservado.`
    );
  }

  const payload = {
    at: Date.now(),
    events,
  };

  const outPath = fileURLToPath(new URL('../odds.json', import.meta.url));
  const tmpPath = `${outPath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, outPath);

  console.log(
    `Total recolhido: ${events.length} jogos (${selectedKeys.length - failed}/${selectedKeys.length} competições com sucesso).`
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
