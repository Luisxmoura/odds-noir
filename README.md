# Odds Noir

Protótipo estático de análise de apostas desportivas (basquetebol, futebol e ténis), construído num único ficheiro HTML sem processo de build.

## Funcionamento automático com odds reais

- **Carregamento automático no site:** ao abrir a página, o `index.html` faz `fetch('./odds.json', { cache: 'no-store' })`. Se `odds.json` existir, contiver eventos e for mais recente do que os dados guardados em `localStorage` (`bq_live`), o site entra automaticamente em modo **Odds reais**.
- **Contador de Tokens:** o cabeçalho exibe em tempo real os créditos disponíveis e consumidos da The Odds API (`x-requests-used` e `x-requests-remaining`), gravados em `odds.json` sem nunca expor a chave.
- **Modo demonstração e fallback manual:** o botão **Ver demo** (com dados fictícios) e o painel **Definições e odds ao vivo** mantêm-se disponíveis a qualquer momento como fallback.
- **Recolha diária via GitHub Actions:** o workflow `.github/workflows/update-odds.yml` executa `node scripts/fetch_odds.mjs` (Node.js 20+, sem dependências externas) uma vez por dia às **09:00 UTC** (dimensionado para caber nos 500 créditos mensais gratuitos da [The Odds API](https://the-odds-api.com)) e também permite execução manual (`workflow_dispatch`).
- **Competições recolhidas:**
  - **Basquetebol:** NBA e EuroLeague (próximos 7 dias).
  - **Futebol:** Primeira Liga, Premier League e La Liga (próximos 14 dias, com ligas europeias de reforço caso necessário).
  - **Ténis:** até 2 torneios ATP/WTA ativos na The Odds API (próximos 14 dias) e recolha complementar de jogos reais europeus (United Cup, exibições ATP/WTA, ITF) quando o circuito principal está em pausa sazonal na The Odds API.

## Configuração do secret `ODDS_API_KEY`

A chave da The Odds API nunca é incluída no código nem exposta aos visitantes:

1. Cria uma chave gratuita em [the-odds-api.com](https://the-odds-api.com).
2. No repositório GitHub, abre **Settings → Secrets and variables → Actions**.
3. Clica em **New repository secret**, define o nome `ODDS_API_KEY` e guarda o valor da chave.

## Aviso

- **Protótipo experimental:** caso `odds.json` ainda não exista ou o utilizador escolha **Ver demo**, a aplicação apresenta jogos, estatísticas e odds fictícios apenas para demonstração. Mesmo em modo **Odds reais**, confirma sempre as odds diretamente na casa antes de qualquer decisão.
- **Sem garantia de resultados:** este projeto é um protótipo com caráter exclusivamente experimental e informativo. Não constitui aconselhamento financeiro nem oferece qualquer garantia de resultados ou lucro.
