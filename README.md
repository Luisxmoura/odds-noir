# Odds Noir

Plataforma estática de análise, simulação multi-agente e aconselhamento de apostas desportivas (futebol, basquetebol e ténis), construída num único ficheiro HTML sem processo de build.

## Funcionalidades principais

- **Interface moderna e responsiva ("Obsidian Glass"):** modo escuro e claro com alternância manual, grelha de jogos limpa com filtros por desporto, pesquisa instantânea, indicador visual de `+EV`, e boletim flutuante discreto no canto inferior esquerdo.
- **Carregamento automático de odds reais:** ao abrir o site, o `index.html` carrega `./odds.json`, `./sim.json` e `./agents.json` (`cache: 'no-store'`) em qualquer dispositivo (PC ou telemóvel), sem expor chaves de API.
- **Contador de Tokens:** o cabeçalho apresenta em tempo real os créditos disponíveis e consumidos da The Odds API (`x-requests-used` / `x-requests-remaining`).
- **Sistema Multi-Agente (`scripts/agents.mjs`, `agents.json`):** 5 agentes autónomos com bancas simuladas próprias (`100€` cada), estratégias distintas e aprendizagem diária:
  1. **🛡️ O Conservador** — alta probabilidade e baixa variância.
  2. **💎 Caçador de Valor** — apenas valor matemático (`+EV`) contra a referência da Pinnacle / consenso.
  3. **⚽ Especialista Futebol** — foco exclusivo em ligas europeias de futebol.
  4. **🏀 Especialista Basket** — foco exclusivo em NBA e EuroLeague.
  5. **🎯 Estrategista Combinadas** — duplas e triplas diárias sem correlação.
- **Ciclo diário automático (GitHub Actions):**
  - **09:00 UTC:** recolhe odds, fecha resultados pendentes, atualiza as bancas dos agentes e escolhe as novas apostas do dia.
  - **23:55 UTC (`--settle`):** verifica placares finais via ESPN (sem gastar créditos da The Odds API), marca cada aposta como **GREEN** ou **RED**, atualiza as bancas e gera o diário de lições e ajustes de cada agente.
- **Consultor de Chat IA (canto inferior direito):** responde a perguntas sobre jogos, equipas, ligas, dicas `+EV`, combinadas seguras e ranking dos agentes com base nos dados reais carregados e nos votos dos 5 agentes.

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
