#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  getSupportedClients,
  installForClient,
  inspectExistingInstallations,
  removeOpenEduFromLegacyFile,
  toPosixPath,
} from './install-clients.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mcpDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(mcpDir, '..');
const extDir = path.join(repoDir, 'chrome-extension');
const indexPath = path.join(mcpDir, 'src', 'index.js');
const diagnoseScript = path.join(__dirname, 'diagnose.js');

const IS_WIN = os.platform() === 'win32';

/**
 * Ask a yes/no confirmation question.
 * @param {readline.Interface} rl
 * @param {string} question
 * @param {boolean} [defaultYes=true]
 */
async function confirm(rl, question, defaultYes = true) {
  const hint = defaultYes ? '[Y/n]' : '[y/N]';
  const raw = (await rl.question(`${question} ${hint}: `)).trim().toLowerCase();
  if (!raw) return defaultYes;
  if (['y', 'yes', 'д', 'да'].includes(raw)) return true;
  if (['n', 'no', 'н', 'нет'].includes(raw)) return false;
  return defaultYes;
}

/**
 * Run a child process inheriting stdio and return exit code.
 */
function runCommand(cmd, args, cwd = repoDir) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: ['ignore', 'inherit', 'inherit'],
      shell: IS_WIN && (cmd === 'npm' || cmd.endsWith('.cmd')),
    });
    child.on('error', (err) => {
      console.error(`[FAIL] Не удалось запустить ${cmd}: ${err.message}`);
      resolve(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/**
 * Find running node processes whose command line references openedu-mcp.
 * @returns {Array<{ pid: number, commandLine: string }>}
 */
function findRunningOpenEduProcesses() {
  const myPid = process.pid;
  if (IS_WIN) {
    const psCmd =
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" -ErrorAction SilentlyContinue | " +
      "Where-Object { $_.CommandLine -match 'openedu[_-]?mcp' } | " +
      'ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }';
    const res = spawnSync('powershell', ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8',
    });
    if (res.status !== 0 || !res.stdout) return [];
    return res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const sep = line.indexOf('|');
        const pid = Number.parseInt(line.slice(0, sep), 10);
        const commandLine = line.slice(sep + 1);
        return { pid, commandLine };
      })
      .filter((p) => Number.isFinite(p.pid) && p.pid !== myPid && !/installer\.js/i.test(p.commandLine));
  }

  const res = spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout) return [];
  return res.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /node/i.test(line) && /openedu[_-]?mcp/i.test(line))
    .map((line) => {
      const m = line.match(/^(\d+)\s+(.*)$/);
      return m ? { pid: Number.parseInt(m[1], 10), commandLine: m[2] } : null;
    })
    .filter((p) => p && p.pid !== myPid && !/installer\.js/i.test(p.commandLine));
}

function stopProcesses(procs) {
  let stopped = 0;
  for (const p of procs) {
    try {
      process.kill(p.pid, 'SIGTERM');
      stopped += 1;
    } catch {
      if (IS_WIN) {
        const res = spawnSync('taskkill', ['/PID', String(p.pid), '/F'], { stdio: 'ignore' });
        if (res.status === 0) stopped += 1;
      }
    }
  }
  return stopped;
}

function openExtensionFolder() {
  if (IS_WIN) {
    spawn('explorer', [extDir], { detached: true, stdio: 'ignore' }).unref();
  } else if (os.platform() === 'darwin') {
    spawn('open', [extDir], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [extDir], { detached: true, stdio: 'ignore' }).unref();
  }
  console.log(`[OK]   Открыта папка: ${extDir}`);
}

function printChromeInstructions() {
  console.log('');
  console.log('--------------------------------------------------------');
  console.log('  Загрузка расширения в Google Chrome:');
  console.log('    1. Откройте chrome://extensions/');
  console.log('    2. Включите «Режим разработчика» (Developer mode)');
  console.log('    3. Нажмите «Загрузить распакованное расширение»');
  console.log(`    4. Выберите папку: ${extDir}`);
  console.log('    5. Перезапустите ваш MCP-клиент (Antigravity / Claude / Codex / OpenCode)');
  console.log('--------------------------------------------------------');
}

async function stepCheckProcesses(rl, autoYes = false) {
  console.log('\n--- Проверка запущенных процессов openedu-mcp ---');
  const procs = findRunningOpenEduProcesses();
  if (procs.length === 0) {
    console.log('[OK]   Старых запущенных процессов openedu-mcp не найдено.');
    return;
  }

  for (const p of procs) {
    console.log(`[WARN] Найден процесс node (PID=${p.pid}): ${p.commandLine}`);
  }
  const doStop = autoYes
    ? true
    : await confirm(rl, 'Остановить найденные процессы openedu-mcp?', true);
  if (doStop) {
    const count = stopProcesses(procs);
    console.log(`[OK]   Остановлено процессов: ${count}/${procs.length}`);
  } else {
    console.log('[INFO] Пропущено.');
  }
}

async function stepInstallDeps(rl, autoYes = false) {
  console.log('\n--- Зависимости mcp-server (npm install) ---');
  const hasNodeModules = fs.existsSync(path.join(mcpDir, 'node_modules', '@modelcontextprotocol', 'sdk'));
  if (hasNodeModules) {
    console.log('[OK]   Папка mcp-server/node_modules уже существует.');
  } else {
    console.log('[WARN] Зависимости ещё не установлены.');
  }

  const shouldInstall = autoYes
    ? !hasNodeModules
    : await confirm(
        rl,
        hasNodeModules
          ? 'Переустановить/обновить зависимости (npm install)?'
          : 'Установить зависимости сейчас (npm install)?',
        !hasNodeModules
      );

  if (!shouldInstall) {
    console.log('[INFO] Установка зависимостей пропущена.');
    return true;
  }

  const code = await runCommand('npm', ['install', '--no-audit', '--no-fund'], mcpDir);
  if (code !== 0) {
    console.log('[FAIL] Ошибка при выполнении npm install.');
    return false;
  }
  console.log('[OK]   Зависимости установлены.');
  return true;
}

async function stepAuditAndCleanLegacy(rl, autoYes = false) {
  console.log('\n--- Проверка старых и конфликтующих установок ---');
  const findings = inspectExistingInstallations({ indexPath });
  if (findings.length === 0) {
    console.log('[OK]   Старых или дублирующих конфигов не обнаружено.');
    return;
  }

  for (const f of findings) {
    const tag = f.severity === 'fail' ? '[FAIL]' : '[WARN]';
    console.log(`  ${tag} ${f.clientName}: ${f.reason}`);
    console.log(`         файл: ${f.configPath}`);
  }

  const legacyFileFindings = findings.filter((f) => f.kind === 'legacy_file');
  if (legacyFileFindings.length > 0) {
    const doClean = autoYes
      ? true
      : await confirm(
          rl,
          'Удалить старые записи OpenEdu из устаревших конфиг-файлов (с сохранением .bak)?',
          true
        );

    if (doClean) {
      const uniqueFiles = new Map();
      for (const f of legacyFileFindings) {
        uniqueFiles.set(f.configPath, f.format);
      }
      for (const [cfgPath, fmt] of uniqueFiles.entries()) {
        try {
          const res = removeOpenEduFromLegacyFile(cfgPath, fmt);
          if (res.removedKeys.length > 0) {
            console.log(
              `[OK]   Очищен ${cfgPath} (удалены: ${res.removedKeys.join(', ')}; бэкап: ${path.basename(res.backupPath)})`
            );
          }
        } catch (err) {
          console.log(`[WARN] Не удалось очистить ${cfgPath}: ${err.message}`);
        }
      }
    }
  }

  const inPlaceIssues = findings.filter((f) => f.kind !== 'legacy_file');
  if (inPlaceIssues.length > 0) {
    console.log('[INFO] Дубликаты ключей и старые пути в активных конфигах будут исправлены на шаге настройки клиентов.');
  }
}

async function stepConfigureClients(rl, options = {}) {
  console.log('\n--- Настройка MCP-клиентов ---');
  const clients = getSupportedClients().map((c) => ({
    ...c,
    detected: fs.existsSync(c.configPath) || fs.existsSync(c.detectPath),
  }));

  let port = options.port ?? 8765;
  let token = options.token ?? '';
  let selected = [];

  if (options.auto) {
    selected = clients.filter((c) => c.detected);
  } else if (options.all) {
    selected = clients;
  } else if (options.clientIds && options.clientIds.length > 0) {
    selected = clients.filter((c) => options.clientIds.includes(c.id));
  } else {
    console.log('Доступные клиенты:');
    clients.forEach((c, idx) => {
      const mark = c.detected ? '[найден]' : '        ';
      console.log(`  ${idx + 1}. ${mark} ${c.name}`);
      console.log(`              ${c.configPath}`);
    });
    console.log('');
    console.log('Введите номера через запятую (например: 1,2,4,5),');
    console.log('  Enter / auto — выбрать все найденные клиенты,');
    console.log('  all          — выбрать все клиенты из списка,');
    console.log('  0            — пропустить.');

    const answer = (await rl.question('\nВыбор клиентов [auto]: ')).trim().toLowerCase();
    if (answer === '0') {
      console.log('[INFO] Настройка клиентов пропущена.');
      return;
    } else if (answer === '' || answer === 'auto') {
      selected = clients.filter((c) => c.detected);
    } else if (answer === 'all') {
      selected = clients;
    } else {
      const nums = answer
        .split(/[\s,;]+/)
        .map((s) => Number.parseInt(s, 10))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= clients.length);
      selected = Array.from(new Set(nums)).map((n) => clients[n - 1]);
    }

    if (selected.length === 0) {
      console.log('[WARN] Ни один клиент не выбран (или не найден автоматически).');
      return;
    }

    const portInput = (await rl.question(`Порт WebSocket-моста [${port}]: `)).trim();
    if (portInput) {
      const parsedPort = Number.parseInt(portInput, 10);
      if (Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
        port = parsedPort;
      } else {
        console.log(`[WARN] Некорректный порт "${portInput}", используется ${port}.`);
      }
    }

    const tokenInput = (await rl.question('Секретный токен OPENEDU_MCP_TOKEN (Enter — без токена): ')).trim();
    if (tokenInput) token = tokenInput;

    console.log('');
    console.log('Будут обновлены конфиги (с автоматическим бэкапом .bak):');
    for (const c of selected) {
      console.log(`  • ${c.name} -> ${c.configPath}`);
    }
    console.log(`  • Путь сервера: ${toPosixPath(indexPath)}`);
    console.log(`  • Порт: ${port}${token ? ' (с токеном)' : ''}`);

    const ok = await confirm(rl, '\nПрименить эти изменения?', true);
    if (!ok) {
      console.log('[INFO] Изменения отменены.');
      return;
    }
  }

  if (selected.length === 0) {
    console.log('[WARN] Не найдено клиентов для настройки.');
    return;
  }

  console.log('');
  for (const client of selected) {
    try {
      const res = installForClient(client, { indexPath, port, token });
      const bakNote = res.backupPath ? ` (бэкап: ${path.basename(res.backupPath)})` : '';
      const dedupeNote =
        res.removedLegacyKeys && res.removedLegacyKeys.length > 0
          ? ` [удалены дубликаты: ${res.removedLegacyKeys.join(', ')}]`
          : '';
      console.log(`[OK]   ${client.name} -> ${res.configPath}${bakNote}${dedupeNote}`);
    } catch (err) {
      console.log(`[FAIL] ${client.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

async function stepDiagnose(rl, { waitExt = false, askConfirm = false } = {}) {
  if (askConfirm) {
    const ok = await confirm(rl, '\nЗапустить диагностику сейчас?', true);
    if (!ok) {
      console.log('[INFO] Диагностика пропущена.');
      return;
    }
  }
  console.log('');
  const diagArgs = waitExt ? [diagnoseScript, '--wait-ext'] : [diagnoseScript];
  await runCommand(process.execPath, diagArgs, mcpDir);
}

async function runFullGuidedInstall(rl) {
  await stepCheckProcesses(rl, false);
  const depsOk = await stepInstallDeps(rl, false);
  if (!depsOk) {
    const cont = await confirm(rl, 'Продолжить настройку клиентов несмотря на ошибку npm install?', false);
    if (!cont) return;
  }
  await stepAuditAndCleanLegacy(rl, false);
  await stepConfigureClients(rl);
  await stepDiagnose(rl, { askConfirm: true });
  printChromeInstructions();

  const openDir = await confirm(rl, 'Открыть папку chrome-extension в Проводнике?', false);
  if (openDir) {
    openExtensionFolder();
  }
}

async function runQuickAutoInstall(rl, cliOpts = {}) {
  await stepCheckProcesses(rl, true);
  await stepInstallDeps(rl, true);
  await stepAuditAndCleanLegacy(rl, true);
  await stepConfigureClients(rl, {
    auto: cliOpts.auto ?? true,
    all: cliOpts.all ?? false,
    clientIds: cliOpts.clientIds ?? null,
    port: cliOpts.port ?? 8765,
    token: cliOpts.token ?? '',
  });
  await stepDiagnose(rl, { askConfirm: false });
  printChromeInstructions();
}

function parseCliFlags(argv) {
  const aliasMap = {
    claude: ['claude-desktop', 'claude-code'],
    'claude-desktop': ['claude-desktop'],
    'claude-code': ['claude-code'],
    antigravity: ['antigravity'],
    agy: ['antigravity'],
    codex: ['codex'],
    opencode: ['opencode'],
    cursor: ['cursor'],
    windsurf: ['windsurf'],
    gemini: ['gemini-cli'],
    'gemini-cli': ['gemini-cli'],
  };

  const opts = {
    nonInteractive: false,
    auto: argv.includes('--auto'),
    all: argv.includes('--all'),
    clientIds: null,
    port: Number.parseInt(process.env.OPENEDU_MCP_PORT || '8765', 10),
    token: process.env.OPENEDU_MCP_TOKEN || '',
  };

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--clients' && argv[i + 1]) {
      const ids = new Set();
      for (const part of argv[i + 1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
        const mapped = aliasMap[part];
        if (mapped) mapped.forEach((id) => ids.add(id));
      }
      opts.clientIds = Array.from(ids);
      i += 1;
    } else if (argv[i] === '--port' && argv[i + 1]) {
      const p = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(p) && p > 0) opts.port = p;
      i += 1;
    } else if (argv[i] === '--token' && argv[i + 1]) {
      opts.token = argv[i + 1];
      i += 1;
    }
  }

  opts.nonInteractive = opts.auto || opts.all || Boolean(opts.clientIds && opts.clientIds.length > 0);
  return opts;
}

async function main() {
  const major = Number.parseInt(process.versions.node.split('.')[0], 10);
  console.log('========================================================');
  console.log('  OpenEdu MCP — Мастер установки и диагностики');
  console.log(`  Node.js ${process.version} | ${repoDir}`);
  console.log('========================================================');

  if (major < 18) {
    console.log(`[FAIL] Требуется Node.js 18+, сейчас установлен ${process.version}.`);
    console.log('       Скачайте LTS с https://nodejs.org/');
    process.exitCode = 1;
    return;
  }

  const cliOpts = parseCliFlags(process.argv.slice(2));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    if (cliOpts.nonInteractive) {
      await runQuickAutoInstall(rl, {
        ...cliOpts,
        auto: cliOpts.auto && !cliOpts.all && !cliOpts.clientIds,
      });
      return;
    }

    while (true) {
      console.log('');
      console.log('Выберите действие:');
      console.log('  1. Полная установка (пошагово с подтверждениями)');
      console.log('  2. Быстрая автоустановка (все найденные клиенты)');
      console.log('  3. Настроить / обновить MCP-клиенты');
      console.log('  4. Проверить и очистить старые/дублирующие установки');
      console.log('  5. Запустить диагностику (diagnose)');
      console.log('  6. Проверить живое подключение Chrome-расширения (--wait-ext)');
      console.log('  7. Открыть папку chrome-extension в Проводнике');
      console.log('  0. Выход');

      let choice;
      try {
        choice = (await rl.question('\nПункт меню [1]: ')).trim();
      } catch (err) {
        if (err && (err.code === 'ERR_USE_AFTER_CLOSE' || err.code === 'ABORT_ERR')) {
          break;
        }
        throw err;
      }
      const action = choice === '' ? '1' : choice;

      if (action === '0' || action.toLowerCase() === 'q' || action.toLowerCase() === 'exit') {
        console.log('Выход.');
        break;
      }

      if (action === '1') {
        await runFullGuidedInstall(rl);
      } else if (action === '2') {
        const ok = await confirm(
          rl,
          'Запустить быструю автоустановку для всех найденных клиентов (с остановкой старых процессов и очисткой устаревших конфигов)?',
          true
        );
        if (ok) await runQuickAutoInstall(rl, { auto: true });
      } else if (action === '3') {
        await stepConfigureClients(rl);
      } else if (action === '4') {
        await stepCheckProcesses(rl, false);
        await stepAuditAndCleanLegacy(rl, false);
      } else if (action === '5') {
        await stepDiagnose(rl, { waitExt: false });
      } else if (action === '6') {
        await stepDiagnose(rl, { waitExt: true });
      } else if (action === '7') {
        openExtensionFolder();
        printChromeInstructions();
      } else {
        console.log(`[WARN] Неизвестный пункт: "${action}"`);
      }
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('[FAIL] Ошибка мастера установки:', err);
  process.exit(1);
});
