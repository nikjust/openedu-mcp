#!/usr/bin/env node
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectExistingInstallations } from './install-clients.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mcpDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(mcpDir, '..');
const indexPath = path.join(mcpDir, 'src', 'index.js');
const extDir = path.join(repoDir, 'chrome-extension');

const args = process.argv.slice(2);
const waitExt = args.includes('--wait-ext');

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return null;
}

const HOST = process.env.OPENEDU_MCP_HOST || '127.0.0.1';
const PORT = Number.parseInt(
  getArgValue('--port') || process.env.OPENEDU_MCP_PORT || '8765',
  10
);
const TOKEN = getArgValue('--token') ?? process.env.OPENEDU_MCP_TOKEN ?? '';

const counters = { ok: 0, warn: 0, fail: 0 };

function logOk(title, detail) {
  counters.ok += 1;
  console.log(`[OK]   ${title}${detail ? ` — ${detail}` : ''}`);
}

function logWarn(title, detail, hint) {
  counters.warn += 1;
  console.log(`[WARN] ${title}${detail ? ` — ${detail}` : ''}`);
  if (hint) console.log(`       → ${hint}`);
}

function logFail(title, detail, hint) {
  counters.fail += 1;
  console.log(`[FAIL] ${title}${detail ? ` — ${detail}` : ''}`);
  if (hint) console.log(`       → ${hint}`);
}

function toPosixPath(p) {
  return p.replace(/\\/g, '/');
}

function checkPortFree(host, port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (err) => {
      resolve({ free: false, code: err.code || err.message });
    });
    srv.once('listening', () => {
      srv.close(() => resolve({ free: true }));
    });
    srv.listen(port, host);
  });
}

function runMcpSmokeTest() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [indexPath], {
      cwd: mcpDir,
      env: { ...process.env, OPENEDU_MCP_HOST: HOST, OPENEDU_MCP_PORT: '0', OPENEDU_MCP_TOKEN: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolve({ ...result, stderr: stderrBuf.trim() });
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: 'Таймаут ожидания ответа от MCP-сервера (6 с)' });
    }, 6000);

    child.on('error', (err) => {
      finish({ ok: false, error: `Не удалось запустить node: ${err.message}` });
    });

    child.on('exit', (code, signal) => {
      if (!settled) {
        finish({
          ok: false,
          error: `Сервер завершился преждевременно (code=${code}, signal=${signal})`,
        });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
    });

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n').filter((l) => l.trim().startsWith('{'));
      if (lines.length < 2) return;

      try {
        const initResp = JSON.parse(lines[0]);
        const toolsResp = JSON.parse(lines[1]);
        const tools = toolsResp?.result?.tools;
        if (!Array.isArray(tools)) {
          finish({ ok: false, error: 'Ответ tools/list не содержит массив tools' });
          return;
        }
        finish({
          ok: true,
          serverInfo: initResp?.result?.serverInfo || null,
          toolNames: tools.map((t) => t.name),
        });
      } catch (err) {
        finish({ ok: false, error: `Ошибка разбора JSON-RPC ответа: ${err.message}` });
      }
    });

    setTimeout(() => {
      if (settled) return;
      const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'openedu-mcp-diagnose', version: '1.0.0' },
        },
      });
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    }, 300);
  });
}

async function waitForExtension(host, port, token) {
  const { ExtensionBridge } = await import('../src/ws-bridge.js');
  const bridge = new ExtensionBridge({ host, port, token, defaultTimeoutMs: 5000 });
  await bridge.start();

  console.log('');
  console.log(`Ожидание подключения Chrome-расширения к ws://${host}:${port} (до 15 сек)...`);
  console.log('Подсказка: откройте popup расширения и нажмите «Переподключить».');

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (bridge.getStatus().connected) {
      await new Promise((r) => setTimeout(r, 250));
      const status = bridge.getStatus();
      logOk(
        'Chrome-расширение подключилось',
        `версия=${status.extensionVersion || 'неизвестна'}`
      );
      try {
        const tabs = await bridge.call('list_openedu_tabs');
        logOk('RPC list_openedu_tabs', `найдено вкладок openedu.ru: ${tabs.count}`);
        for (const t of tabs.tabs || []) {
          console.log(`       • [${t.tabId}] ${t.title} (${t.active ? 'активна' : 'фон'})`);
        }
      } catch (err) {
        logWarn('RPC list_openedu_tabs не ответил', err.message);
      }
      await bridge.close();
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  logFail(
    'Chrome-расширение не подключилось за 15 сек',
    `ws://${host}:${port}`,
    'Проверьте chrome://extensions/ (включено ли расширение), WebSocket URL и токен в popup расширения.'
  );
  await bridge.close();
}

function checkMcpConfig() {
  const configPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  if (!fs.existsSync(configPath)) {
    logWarn(
      'Конфиг Antigravity не найден',
      configPath,
      'Если используется Antigravity, создайте этот файл с блоком mcpServers.openedu (пример ниже).'
    );
    return;
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    logFail(
      'Ошибка JSON в конфиге Antigravity',
      `${configPath}: ${err.message}`,
      'Исправьте синтаксис JSON (лишние запятые, кавычки).'
    );
    return;
  }

  const serverCfg = raw?.mcpServers?.openedu;
  if (!serverCfg) {
    logWarn(
      'В mcp_config.json нет сервера "openedu"',
      configPath,
      'Добавьте секцию mcpServers.openedu (пример ниже).'
    );
    return;
  }

  const argPath = Array.isArray(serverCfg.args) ? serverCfg.args[0] : null;
  if (!argPath) {
    logFail(
      'В mcp_config.json не указан путь в args[0]',
      configPath,
      `Укажите: "${toPosixPath(indexPath)}"`
    );
    return;
  }

  if (!fs.existsSync(argPath)) {
    logFail(
      'Путь в mcp_config.json не существует',
      argPath,
      `Замените на: "${toPosixPath(indexPath)}"`
    );
    return;
  }

  const resolvedArg = path.resolve(argPath);
  if (resolvedArg.toLowerCase() !== path.resolve(indexPath).toLowerCase()) {
    logWarn(
      'mcp_config.json указывает на другую копию проекта',
      argPath,
      `Текущая копия: "${toPosixPath(indexPath)}"`
    );
  } else {
    logOk('Конфиг Antigravity', `${configPath} → OK`);
  }

  const cfgPort = serverCfg?.env?.OPENEDU_MCP_PORT;
  if (cfgPort && Number.parseInt(cfgPort, 10) !== PORT) {
    logWarn(
      'Порт в конфиге отличается от проверяемого',
      `конфиг=${cfgPort}, проверка=${PORT}`,
      'Убедитесь, что в popup расширения указан тот же порт.'
    );
  }
}

async function main() {
  console.log('=== OpenEdu MCP: диагностика ===');
  console.log(`ОС:      ${os.platform()} ${os.release()} (${os.arch()})`);
  console.log(`Node.js: ${process.version} (${process.execPath})`);
  console.log(`Проект:  ${repoDir}`);
  console.log(`Мост:    ws://${HOST}:${PORT}${TOKEN ? ' (с токеном)' : ''}`);
  console.log('');

  // 1. Node.js version
  const major = Number.parseInt(process.versions.node.split('.')[0], 10);
  if (major >= 18) {
    logOk('Версия Node.js', process.version);
  } else {
    logFail(
      'Слишком старая версия Node.js',
      process.version,
      'Установите Node.js 18+ (рекомендуется 20 или 22 LTS).'
    );
  }

  // 2. Dependencies in node_modules
  const requiredDeps = ['@modelcontextprotocol/sdk', 'ws', 'zod'];
  const missingDeps = requiredDeps.filter(
    (dep) => !fs.existsSync(path.join(mcpDir, 'node_modules', dep))
  );
  if (missingDeps.length === 0) {
    logOk('Зависимости npm', requiredDeps.join(', '));
  } else {
    logFail(
      'Не установлены зависимости',
      missingDeps.join(', '),
      `Выполните: cd "${mcpDir}" && npm install`
    );
  }

  // 3. Server & Chrome extension files
  const serverFiles = ['src/index.js', 'src/tools.js', 'src/ws-bridge.js'];
  const missingServer = serverFiles.filter((f) => !fs.existsSync(path.join(mcpDir, f)));
  if (missingServer.length === 0) {
    logOk('Файлы mcp-server', `${serverFiles.length}/${serverFiles.length}`);
  } else {
    logFail('Отсутствуют файлы mcp-server', missingServer.join(', '));
  }

  const extFiles = [
    'manifest.json',
    'src/background.js',
    'src/extractor.js',
    'src/popup/popup.html',
    'src/popup/popup.js',
    'src/popup/popup.css',
    'icons/icon16.png',
    'icons/icon48.png',
    'icons/icon128.png',
  ];
  const missingExt = extFiles.filter((f) => !fs.existsSync(path.join(extDir, f)));
  if (missingExt.length === 0) {
    logOk('Файлы chrome-extension', `${extFiles.length}/${extFiles.length}`);
  } else {
    logFail('Отсутствуют файлы chrome-extension', missingExt.join(', '));
  }

  // 4. Validate manifest.json and extension JS syntax
  const manifestPath = path.join(extDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      logOk(
        'manifest.json валиден',
        `MV${manifest.manifest_version}, v${manifest.version}`
      );
    } catch (err) {
      logFail('manifest.json повреждён', err.message);
    }
  }

  const jsToCheck = ['src/background.js', 'src/extractor.js', 'src/popup/popup.js'];
  let syntaxErrors = 0;
  for (const rel of jsToCheck) {
    const full = path.join(extDir, rel);
    if (!fs.existsSync(full)) continue;
    try {
      new vm.Script(fs.readFileSync(full, 'utf8'), { filename: rel });
    } catch (err) {
      syntaxErrors += 1;
      logFail(`Синтаксическая ошибка в ${rel}`, err.message);
    }
  }
  if (syntaxErrors === 0) {
    logOk('Синтаксис JS расширения', 'ошибок нет');
  }

  // 5. Port availability
  const portCheck = await checkPortFree(HOST, PORT);
  if (portCheck.free) {
    logOk(`Порт ${HOST}:${PORT}`, 'свободен (сервер готов к запуску)');
  } else if (portCheck.code === 'EADDRINUSE') {
    logWarn(
      `Порт ${HOST}:${PORT} уже занят`,
      'EADDRINUSE',
      'Либо openedu-mcp уже запущен в клиенте (это нормально), либо его держит старый процесс node. Для проверки на Windows: Get-NetTCPConnection -LocalPort ' +
        PORT +
        ' | Select-Object OwningProcess'
    );
  } else {
    logFail(`Ошибка проверки порта ${HOST}:${PORT}`, portCheck.code);
  }

  // 6. Antigravity config + legacy/duplicate installations across all clients
  checkMcpConfig();

  const legacyFindings = inspectExistingInstallations({ indexPath });
  if (legacyFindings.length === 0) {
    logOk('Проверка старых/дублирующих установок', 'конфликтов не найдено');
  } else {
    for (const f of legacyFindings) {
      const msg = `${f.clientName} (${f.configPath})`;
      const hint = `${f.reason}. Запустите install.bat (или npm run install-clients -- --clean-legacy) для автоисправления.`;
      if (f.severity === 'fail') {
        logFail('Старая/битая установка', msg, hint);
      } else {
        logWarn('Старая/альтернативная установка', msg, hint);
      }
    }
  }

  // 7. MCP stdio smoke test (only if deps exist)
  if (missingDeps.length === 0 && missingServer.length === 0) {
    const smoke = await runMcpSmokeTest();
    if (smoke.ok) {
      logOk(
        'MCP stdio handshake + tools/list',
        `${smoke.toolNames.length} инструментов: ${smoke.toolNames.join(', ')}`
      );
    } else {
      logFail(
        'MCP stdio smoke-тест не прошёл',
        smoke.error,
        smoke.stderr ? `stderr:\n${smoke.stderr}` : undefined
      );
    }
  } else {
    logWarn('MCP stdio smoke-тест пропущен', 'сначала исправьте ошибки выше');
  }

  // 8. Optional live WebSocket extension check
  if (waitExt) {
    if (!portCheck.free) {
      logWarn(
        'Проверка --wait-ext пропущена',
        `порт ${PORT} занят — закройте MCP-клиент или укажите свободный --port`
      );
    } else if (missingDeps.length === 0) {
      await waitForExtension(HOST, PORT, TOKEN);
    }
  }

  console.log('');
  console.log(`=== Итог: OK=${counters.ok}, WARN=${counters.warn}, FAIL=${counters.fail} ===`);
  console.log('');
  console.log('Готовый фрагмент для mcp_config.json:');
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          openedu: {
            command: 'node',
            args: [toPosixPath(indexPath)],
            env: {
              OPENEDU_MCP_PORT: String(PORT),
            },
          },
        },
      },
      null,
      2
    )
  );

  process.exitCode = counters.fail > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('[FAIL] Непредвиденная ошибка диагностики:', err);
  process.exit(1);
});
