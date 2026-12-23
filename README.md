# Odds Noir

Protótipo estático de análise e simulação de apostas desportivas (basquetebol, futebol e ténis), construído num único ficheiro HTML sem processo de build.

## Funcionalidades principais

- **Carregamento automático de odds reais:** ao abrir a página, o `index.html` carrega `./odds.json` e `./sim.json` (`cache: 'no-store'`) automaticamente em qualquer dispositivo (PC ou telemóvel), sem expor chaves de API.
- **Contador de Tokens:** o cabeçalho mostra em tempo real os créditos disponíveis e usados na The Odds API (`x-requests-used` / `x-requests-remaining`).
- **Simulação automática (GREEN / RED) e aprendizagem IA (`sim.json`):**
  - Em cada execução, o script `scripts/fetch_odds.mjs` regista apostas simples e combinadas simuladas nos 3 desportos.
  - Nos dias seguintes, consulta os resultados finais reais dos jogos concluídos, classifica cada aposta como **🟢 GREEN** ou **🔴 RED** (com o placar final) e atualiza a banca simulada.
  - Um motor de calibração estatística online (regressão logística no espaço log-odds + shrinkage Bayesiano por desporto, mercado e faixa de odd, monitorizado por **Brier Score**) aprende com os acertos e erros passados para ajustar automaticamente as probabilidades e a confiança das previsões seguintes.
- **Ciclo diário do agente (`scripts/agent.mjs`, `agent.json`):**
  - **09:00 UTC:** recolhe odds e o agente escolhe as apostas simuladas do dia (até 3 por desporto + 1 dupla), usando a sua estratégia atual.
  - **23:55 UTC:** verifica os resultados finais, marca cada aposta como GREEN/RED, atualiza a banca simulada e o agente escreve o diário com lições e ajustes (pesos por segmento, EV/probabilidade mínimos e stake).
- **Modo demonstração e fallback manual:** o botão **Ver demo** e o painel **Definições e odds ao vivo** mantêm-se disponíveis como fallback.

## Configuração do secret `ODDS_API_KEY`

A chave da The Odds API nunca é incluída no código nem exposta aos visitantes:

1. Cria uma chave gratuita em [the-odds-api.com](https://the-odds-api.com).
2. No repositório GitHub, abre **Settings → Secrets and variables → Actions**.
3. Clica em **New repository secret**, define o nome `ODDS_API_KEY` e guarda o valor da chave.

## Aviso

- **Protótipo experimental:** caso `odds.json` ainda não exista ou o utilizador escolha **Ver demo**, a aplicação apresenta dados fictícios apenas para demonstração. Mesmo em modo **Odds reais**, confirma sempre as odds diretamente na casa antes de qualquer decisão.
- **Sem garantia de resultados:** este projeto — incluindo o simulador e a calibração estatística — tem caráter exclusivamente experimental e informativo. Não constitui aconselhamento financeiro nem oferece qualquer garantia de resultados ou lucro.
