# Proxy IA sem Chave (Cloudflare Worker)

Este Worker permite que qualquer visitante do **Prognostik** use o **Consultor IA** sem colar nenhuma chave no browser e sem expor segredos no repositório público.

## Motores suportados automaticamente
1. **Sem chave externa (padrão imediato):** usa **Cloudflare Workers AI** (`env.AI`) com **Google Gemma 4 26B A4B** (`@cf/google/gemma-4-26b-a4b-it`) e fallback para **Llama 3.1 8B Fast** (`@cf/meta/llama-3.1-8b-instruct-fast`), incluídos no plano gratuito Cloudflare.
2. **Opcional — Gemini 2.5 Flash:** se adicionares o secret `GEMINI_API_KEY` ao Worker, ele passa automaticamente a usar a API oficial do Gemini 2.5 Flash.

## Deploy via linha de comandos (Wrangler)
```bash
cd worker
npx wrangler login
npx wrangler deploy
# Proteger a IA só para quem tem o link de convite (?convite=...):
npx wrangler secret put INVITE_TOKEN
# Opcional, para usar Gemini 2.5 Flash em vez de Gemma 4:
npx wrangler secret put GEMINI_API_KEY
```

## Proteções incluídas
- **Código de convite secreto (`INVITE_TOKEN`):** quando definido, só quem abre o site com `?convite=<CODIGO>` consegue fazer pedidos à IA na cloud (comparação constant-time no Worker). Quem abre o link normal usa apenas o Consultor Local offline (**0 Neurons gastos**).
- Apenas aceita pedidos vindos de `https://luisxmoura.github.io` (e `localhost` / `127.0.0.1` para testes).
- Limite de 20 pedidos por minuto por IP e tamanho máximo de 24 KB por pedido.
- Observabilidade (logs e traces) ativada em `wrangler.toml`.
- Nenhuma chave é enviada ao browser.
