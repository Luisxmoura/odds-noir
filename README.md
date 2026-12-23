# Prognostik

Plataforma estática de análise, simulação multi-agente e aconselhamento de apostas desportivas (futebol, basquetebol e ténis), construída num único ficheiro HTML sem processo de build e instalável como app (PWA).

## Funcionalidades principais

- **Interface moderna, Dashboard Executivo e PWA ("Obsidian Glass"):** modo escuro e claro, painel resumo com KPIs clicáveis (Jogos Ativos, `+EV`, Melhor Edge Hoje e Agente Líder), filtros rápidos (`🔥 Consenso 2+`, `🚑 Com Lesões`), pesquisa instantânea, boletim flutuante com botão **📋 Copiar** (WhatsApp/Telegram) e suporte para instalação no telemóvel (`manifest.webmanifest` + `icon.svg`).
- **Carregamento automático de odds reais:** ao abrir o site, o `index.html` carrega `./odds.json`, `./sim.json`, `./agents.json` e `./context.json` (`cache: 'no-store'`) em qualquer dispositivo (PC ou telemóvel), sem expor chaves de API.
- **Contador de Tokens:** o cabeçalho apresenta em tempo real os créditos disponíveis e consumidos da The Odds API (`x-requests-used` / `x-requests-remaining`).
- **Sistema Multi-Agente com Aposta do Dia & Simulação Interativa (`scripts/agents.mjs`, `agents.json`):** 5 agentes autónomos com bancas simuladas próprias (`100€` cada), estratégias distintas e aprendizagem contínua:
  1. **🛡️ O Conservador** — alta probabilidade e baixa variância.
  2. **💎 Caçador de Valor** — apenas valor matemático (`+EV`) contra a referência da Pinnacle / consenso.
  3. **⚽ Especialista Futebol** — foco exclusivo em ligas europeias de futebol.
  4. **🏀 Especialista Basket** — foco exclusivo em NBA e EuroLeague.
  5. **🎯 Estrategista Combinadas** — duplas e triplas diárias sem correlação.
  - Ao clicar em qualquer agente, surge a sua **📣 Aposta do Dia** explicada na 1.ª pessoa com botões para adicionar ao boletim, avaliar 10 000× ou **⚡ Simular Resultado & Aprender** em tempo real (armazenado localmente com opção **↺ Repor dados oficiais** para não alterar os dados do GitHub Actions).
  - **Forma recente real (0 créditos API):** todos os agentes importam os últimos 5 resultados, médias de golos/pontos e lesões das equipas via **ESPN** (Futebol e NBA) e **feed oficial EuroLeague**, ajustando probabilidades/EV e bloqueando más séries no *Conservador*.
- **Ferramentas Quant na Banca:** banca pessoal editável com gráfico de evolução, botão de apagar apostas, **Calculadora Kelly & +EV** e **Calculadora Surebet / Arbitragem & Hedge**.
- **Ciclo diário automático (GitHub Actions):**
  - **09:00 UTC:** recolhe odds, fecha resultados pendentes, atualiza as bancas dos agentes e escolhe as novas apostas do dia.
  - **23:55 UTC (`--settle`):** verifica placares finais via ESPN (sem gastar créditos da The Odds API), marca cada aposta como **GREEN** ou **RED**, atualiza as bancas e gera o diário de lições e ajustes de cada agente.
- **Jogos ao Vivo (`📡 Ao Vivo`) e Resultados Passados (`🏁 Resultados`):**
  - **`📡 Ao Vivo`:** mostra exclusivamente os jogos **a decorrer naquele momento** (atualização automática a cada 30s via ESPN, **0 créditos API**), com etiquetas ao vivo também nos cartões de jogos e apostas dos agentes.
  - **`🏁 Resultados`:** reúne os resultados passados recentes (futebol europeu, NBA de hoje/ontem e ténis) e destaca as **odds vencedoras** (vencedor 1X2/ML, totais Over/Under e handicaps/spreads a partir do fecho ESPN/DraftKings e `shadow.json`), com KPIs de surpresas (`@2.60+`) e filtros rápidos.
- **Consultor de Chat IA (canto inferior direito):** responde a perguntas sobre jogos, equipas, resultados ao vivo, ligas, lesões, forma, handicaps, dicas `+EV`, combinadas seguras, avaliação do boletim e ranking dos agentes com base nos dados reais carregados. Suporta **Gemini sem chave** através do proxy seguro [`worker/gemini-proxy.js`](./worker/README.md) (Cloudflare Worker gratuito) ou chave pessoal opcional (BYOK) nas definições.

## Configuração do secret `ODDS_API_KEY`

A chave da The Odds API nunca é incluída no código nem exposta aos visitantes:

1. Cria uma chave gratuita em [the-odds-api.com](https://the-odds-api.com).
2. No repositório GitHub, abre **Settings → Secrets and variables → Actions**.
3. Clica em **New repository secret**, define o nome `ODDS_API_KEY` e guarda o valor da chave.

## Testes locais

```bash
node --test scripts/test.mjs
```

## Aviso

- **Protótipo experimental:** caso `odds.json` ainda não exista ou escolhas **Ver demo**, a aplicação apresenta dados fictícios apenas para demonstração. Mesmo em modo **Odds reais**, confirma sempre as odds diretamente na casa antes de qualquer decisão.
- **Sem garantia de resultados:** este projeto — incluindo o simulador multi-agente e o consultor IA — tem caráter exclusivamente experimental e informativo. Não constitui aconselhamento financeiro nem oferece qualquer garantia de resultados ou lucro.
