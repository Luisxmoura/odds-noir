// Configurador automático do Bot do Telegram do Prognostik (1 comando, 0 €).
// Nunca imprime nem grava tokens ou secrets no repositório!
//
// Uso:
//   node scripts/setup_telegram.mjs

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const WORKER_WEBHOOK_URL = 'https://prognostik-gemini-proxy.nuvio-iptv-worker.workers.dev/telegram';
const REPO = 'Luisxmoura/prognostik';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_DIR = resolve(ROOT, 'worker');

function pipeSecret(cmd, args, value, cwd = ROOT) {
  const res = spawnSync(cmd, args, {
    cwd,
    input: `${value}\n`,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return res.status === 0;
}

async function tg(token, method, body = null) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram ${method} falhou (HTTP ${res.status}): ${data.description || 'erro'}`);
  }
  return data.result;
}

async function main() {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    console.log('\n🤖 Configurador do Bot Telegram — Prognostik (0 €)\n');
    console.log('1) Abre @BotFather no Telegram -> /newbot -> copia o Token.');
    console.log('2) Abre o teu novo bot e carrega em Start (/start).\n');

    const token = (await rl.question('Cola aqui o TELEGRAM_BOT_TOKEN: ')).trim();
    if (!token || !token.includes(':')) {
      console.error('Erro: Token inválido.');
      process.exit(1);
    }

    const me = await tg(token, 'getMe');
    console.log(`\n✓ Bot verificado: @${me.username} (${me.first_name})`);

    let chatId = '';
    try {
      const updates = await tg(token, 'getUpdates');
      const lastChat = [...(updates || [])].reverse().find((u) => u?.message?.chat?.id)?.message?.chat;
      if (lastChat?.id) {
        const use = (await rl.question(`Detetado o teu chat "${lastChat.first_name || lastChat.username || lastChat.id}" (Id ${lastChat.id}). Usar este? [S/n]: `)).trim().toLowerCase();
        if (use === '' || use === 's' || use === 'sim' || use === 'y') {
          chatId = String(lastChat.id);
        }
      }
    } catch {}

    if (!chatId) {
      chatId = (await rl.question('Cola aqui o teu TELEGRAM_CHAT_ID (obtido em @userinfobot): ')).trim();
    }
    if (!chatId || !/^-?\d+$/.test(chatId)) {
      console.error('Erro: TELEGRAM_CHAT_ID inválido (deve ser numérico).');
      process.exit(1);
    }

    const webhookSecret = randomBytes(24).toString('hex');

    console.log('\nA registar comandos e webhook no Cloudflare Worker...');
    await tg(token, 'setMyCommands', {
      commands: [
        { command: 'hoje', description: 'Jogos das próximas 24h e picks dos agentes' },
        { command: 'agentes', description: 'Banca combinada, ranking, ROI e CLV' },
        { command: 'combinadas', description: 'As 5 combinadas guardadas mais recentes' },
        { command: 'aovivo', description: 'Jogos a decorrer agora' },
        { command: 'alertas', description: 'Últimos alertas e baixas críticas' },
        { command: 'ajuda', description: 'Mostrar ajuda e comandos' },
      ],
    });
    await tg(token, 'setWebhook', {
      url: WORKER_WEBHOOK_URL,
      secret_token: webhookSecret,
      allowed_updates: ['message'],
    });
    console.log('✓ Webhook e menu de comandos registados!');

    console.log('\nA guardar secrets no GitHub Actions (por stdin, sem expor no histórico)...');
    const ghBin = process.platform === 'win32' ? '"C:\\Program Files\\GitHub CLI\\gh.exe"' : 'gh';
    const gh1 = pipeSecret(ghBin, ['secret', 'set', 'TELEGRAM_BOT_TOKEN', '--repo', REPO], token);
    const gh2 = pipeSecret(ghBin, ['secret', 'set', 'TELEGRAM_CHAT_ID', '--repo', REPO], chatId);
    console.log(gh1 && gh2 ? '✓ Secrets guardados no GitHub Actions!' : '⚠️ Não foi possível gravar no GitHub via gh CLI — adiciona TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID manualmente nos Secrets do repo.');

    console.log('\nA guardar secrets no Cloudflare Worker...');
    const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const cf1 = pipeSecret(npxBin, ['--yes', 'wrangler', 'secret', 'put', 'TELEGRAM_BOT_TOKEN'], token, WORKER_DIR);
    const cf2 = pipeSecret(npxBin, ['--yes', 'wrangler', 'secret', 'put', 'TELEGRAM_CHAT_ID'], chatId, WORKER_DIR);
    const cf3 = pipeSecret(npxBin, ['--yes', 'wrangler', 'secret', 'put', 'TELEGRAM_WEBHOOK_SECRET'], webhookSecret, WORKER_DIR);
    console.log(cf1 && cf2 && cf3 ? '✓ Secrets guardados no Cloudflare Worker!' : '⚠️ Não foi possível gravar no Cloudflare Worker — confirma que estás autenticado no Wrangler.');

    await tg(token, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text: '✅ <b>Prognostik Bot ligado com sucesso!</b>\n\nVais receber alertas automáticos (convicção alta, baixas críticas e fechos GREEN/RED) e já podes enviar:\n/hoje · /agentes · /combinadas · /aovivo · /alertas\nou qualquer pergunta sobre um jogo!',
    });
    console.log('\n🎉 Tudo configurado! Mensagem de teste enviada para o teu Telegram.\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('Erro na configuração:', err?.message || err);
  process.exit(1);
});
