# Proxy Gemini sem Chave (Cloudflare Worker)

Este Worker permite que qualquer visitante do **Prognostik** use o **Consultor Gemini IA** sem precisar de colar nenhuma chave no browser e sem expor a tua `GEMINI_API_KEY` no repositório público.

## Como ativar em 3 passos (plano gratuito Cloudflare)

### Opção A — Pelo painel web (mais rápido)
1. Acede a [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Create Worker** (`prognostik-gemini-proxy`).
2. Cola o conteúdo de [`gemini-proxy.js`](./gemini-proxy.js) no editor e clica em **Deploy**.
3. Em **Settings → Variables and Secrets**, adiciona um **Secret** com o nome `GEMINI_API_KEY` e a tua chave gratuita de [aistudio.google.com/apikey](https://aistudio.google.com/apikey).

### Opção B — Via linha de comandos (Wrangler)
```bash
cd worker
npx wrangler login
npx wrangler secret put GEMINI_API_KEY
npx wrangler deploy
```

## Ligar ao site
Depois de publicado, copia o URL do Worker (ex.: `https://prognostik-gemini-proxy.<o-teu-subdominio>.workers.dev`):
- Para testar só no teu browser: cola o URL em **⚙️ Definições → Proxy Gemini** no Prognostik.
- Para ativar para todos os visitantes: define `DEFAULT_GEMINI_PROXY_URL` em `index.html` com esse URL e faz push para `main`.

## Proteções incluídas
- Apenas aceita pedidos vindos de `https://luisxmoura.github.io` (e `localhost` / `127.0.0.1` para testes).
- Limite de 20 pedidos por minuto por IP e tamanho máximo de 24 KB por pedido.
- Chave armazenada apenas como secret encriptado no Cloudflare (nunca enviada ao browser).
