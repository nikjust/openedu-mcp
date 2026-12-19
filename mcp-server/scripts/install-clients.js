#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mcpDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(mcpDir, '..');
const defaultIndexPath = path.join(mcpDir, 'src', 'index.js');

export function toPosixPath(p) {
  return p.replace(/\\/g, '/');
}

/**
 * Strip single-line // comments and trailing commas for basic JSONC compatibility.
 * @param {string} raw
 */
function parseJsonLenient(raw) {
  const cleaned = raw
    .replace(/^\uFEFF/, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(cleaned);
}

/**
 * Build the list of supported MCP clients and their Windows/cross-platform config paths.
 * @param {{ homeDir?: string, appDataDir?: string }} [envPaths]
 */
export function getSupportedClients(envPaths = {}) {
  const home = envPaths.homeDir || os.homedir();
  const appData =
    envPaths.appDataDir ||
    process.env.APPDATA ||
    path.join(home, 'AppData', 'Roaming');

  return [
    {
      id: 'antigravity',
      name: 'Antigravity',
      format: 'mcpServers',
      configPath: path.join(home, '.gemini', 'config', 'mcp_config.json'),
      detectPath: path.join(home, '.gemini'),
    },
    {
      id: 'claude-desktop',
      name: 'Claude Desktop',
      format: 'mcpServers',
      configPath: path.join(appData, 'Claude', 'claude_desktop_config.json'),
      detectPath: path.join(appData, 'Claude'),
    },
    {
      id: 'claude-code',
      name: 'Claude Code (CLI)',
      format: 'mcpServers',
      configPath: path.join(home, '.claude.json'),
      detectPath: path.join(home, '.claude.json'),
    },
    {
      id: 'codex',
      name: 'OpenAI Codex CLI',
      format: 'codex-toml',
      configPath: path.join(home, '.codex', 'config.toml'),
      detectPath: path.join(home, '.codex'),
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      format: 'opencode-json',
      configPath: path.join(home, '.config', 'opencode', 'opencode.json'),
      detectPath: path.join(home, '.config', 'opencode'),
    },
    {
      id: 'cursor',
      name: 'Cursor',
      format: 'mcpServers',
      configPath: path.join(home, '.cursor', 'mcp.json'),
      detectPath: path.join(home, '.cursor'),
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      format: 'mcpServers',
      configPath: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      detectPath: path.join(home, '.codeium', 'windsurf'),
    },
    {
      id: 'gemini-cli',
      name: 'Gemini CLI',
      format: 'mcpServers',
      configPath: path.join(home, '.gemini', 'settings.json'),
      detectPath: path.join(home, '.gemini', 'settings.json'),
    },
  ];
}

/**
 * Backup a file before modifying it.
 * @param {string} filePath
 */
function backupIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const backupPath = `${filePath}.bak`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

/**
 * Build standard mcpServers entry for JSON clients.
 */
function buildStandardEntry(indexPath, port, token) {
  const env = { OPENEDU_MCP_PORT: String(port) };
  if (token) env.OPENEDU_MCP_TOKEN = token;
  return {
    command: 'node',
    args: [toPosixPath(indexPath)],
    env,
  };
}

/**
 * Build OpenCode mcp.openedu entry.
 */
function buildOpenCodeEntry(indexPath, port, token) {
  const environment = { OPENEDU_MCP_PORT: String(port) };
  if (token) environment.OPENEDU_MCP_TOKEN = token;
  return {
    type: 'local',
    command: ['node', toPosixPath(indexPath)],
    enabled: true,
    environment,
  };
}

/**
 * Escape a string for TOML double-quoted literal.
 * @param {string} str
 */
function tomlQuote(str) {
  return JSON.stringify(String(str));
}

/**
 * Check if a server key or config entry belongs to OpenEdu MCP (including legacy names/paths).
 * @param {string} key
 * @param {any} entry
 */
export function isOpenEduServerEntry(key, entry) {
  if (/^openedu([_-]?mcp)?$/i.test(String(key || '').trim())) {
    return true;
  }
  if (!entry || typeof entry !== 'object') return false;
  const haystacks = [];
  if (typeof entry.command === 'string') haystacks.push(entry.command);
  if (Array.isArray(entry.command)) haystacks.push(...entry.command.map(String));
  if (Array.isArray(entry.args)) haystacks.push(...entry.args.map(String));
  if (typeof entry.url === 'string') haystacks.push(entry.url);
  if (typeof entry.serverUrl === 'string') haystacks.push(entry.serverUrl);
  return haystacks.some((s) => /openedu[_-]?mcp/i.test(s));
}

/**
 * Extract the target script path from a client's MCP server entry (if stdio node).
 * @param {any} entry
 * @param {string} format
 * @returns {string | null}
 */
function extractEntryTargetPath(entry, format) {
  if (!entry || typeof entry !== 'object') return null;
  if (format === 'opencode-json' && Array.isArray(entry.command)) {
    return entry.command.find((part) => typeof part === 'string' && /index\.js$/i.test(part)) || entry.command[1] || null;
  }
  if (Array.isArray(entry.args) && entry.args.length > 0) {
    return entry.args.find((part) => typeof part === 'string' && /\.m?js$/i.test(part)) || String(entry.args[0]);
  }
  return null;
}

/**
 * Legacy / alternate config file locations that may hold old OpenEdu MCP entries.
 * @param {{ homeDir?: string, appDataDir?: string }} [envPaths]
 */
export function getLegacyConfigLocations(envPaths = {}) {
  const home = envPaths.homeDir || os.homedir();
  const appData =
    envPaths.appDataDir ||
    process.env.APPDATA ||
    path.join(home, 'AppData', 'Roaming');

  return [
    {
      id: 'antigravity-legacy',
      name: 'Antigravity (старый путь ~/.gemini/antigravity)',
      format: 'mcpServers',
      configPath: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'),
      replacedBy: path.join(home, '.gemini', 'config', 'mcp_config.json'),
    },
    {
      id: 'opencode-appdata-legacy',
      name: 'OpenCode (альтернативный путь %APPDATA%)',
      format: 'opencode-json',
      configPath: path.join(appData, 'opencode', 'opencode.json'),
      replacedBy: path.join(home, '.config', 'opencode', 'opencode.json'),
    },
    {
      id: 'opencode-jsonc-legacy',
      name: 'OpenCode (opencode.jsonc)',
      format: 'opencode-json',
      configPath: path.join(home, '.config', 'opencode', 'opencode.jsonc'),
      replacedBy: path.join(home, '.config', 'opencode', 'opencode.json'),
    },
    {
      id: 'claude-home-legacy',
      name: 'Claude Desktop (альтернативный путь ~/.claude)',
      format: 'mcpServers',
      configPath: path.join(home, '.claude', 'claude_desktop_config.json'),
      replacedBy: path.join(appData, 'Claude', 'claude_desktop_config.json'),
    },
  ];
}

/**
 * Extract [mcp_servers.<key>] sections matching OpenEdu from Codex TOML text.
 * @param {string} tomlText
 */
function findCodexOpenEduSections(tomlText) {
  const normalized = (tomlText || '').replace(/\r\n/g, '\n');
  const sections = [];
  const headerRe = /^\[mcp_servers\.("[^"]+"|'[^']+'|[A-Za-z0-9_-]+)\][^\n]*$/gm;
  const matches = Array.from(normalized.matchAll(headerRe));

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const rawKey = m[1].replace(/^["']|["']$/g, '');
    const start = m.index;
    const end = i + 1 < matches.length ? matches[i + 1].index : normalized.length;
    const body = normalized.slice(start, end);
    const argsMatch = body.match(/^\s*args\s*=\s*\[([^\]]*)\]/m);
    const pathMatch = argsMatch ? argsMatch[1].match(/["']([^"']+\.m?js)["']/i) : null;
    const targetPath = pathMatch ? pathMatch[1] : null;
    const isMatch =
      /^openedu([_-]?mcp)?$/i.test(rawKey) ||
      /openedu[_-]?mcp/i.test(body);

    if (isMatch) {
      sections.push({
        key: rawKey,
        targetPath,
        hasPort: /OPENEDU_MCP_PORT/.test(body),
      });
    }
  }
  return sections;
}

/**
 * Inspect all supported and legacy client config files for old, broken, or duplicate OpenEdu installations.
 * @param {{ homeDir?: string, appDataDir?: string, indexPath?: string }} [options]
 */
export function inspectExistingInstallations(options = {}) {
  const expectedIndex = path.resolve(options.indexPath || defaultIndexPath);
  const findings = [];

  const checkJsonFile = (descriptor, isLegacyFile) => {
    if (!fs.existsSync(descriptor.configPath)) return;
    let data;
    try {
      const raw = fs.readFileSync(descriptor.configPath, 'utf8').trim();
      if (!raw) return;
      data = parseJsonLenient(raw);
    } catch (err) {
      findings.push({
        kind: 'parse_error',
        severity: 'warn',
        clientId: descriptor.id,
        clientName: descriptor.name,
        configPath: descriptor.configPath,
        serverKey: null,
        targetPath: null,
        reason: `Не удалось разобрать JSON (${err.message})`,
        canAutoClean: false,
      });
      return;
    }

    const containers = [];
    if (descriptor.format === 'opencode-json') {
      if (data?.mcp && typeof data.mcp === 'object') {
        if (data.mcp.servers && typeof data.mcp.servers === 'object') {
          containers.push({ map: data.mcp.servers, containerPath: 'mcp.servers', legacyNesting: true });
        }
        containers.push({ map: data.mcp, containerPath: 'mcp', legacyNesting: false });
      }
    } else if (data?.mcpServers && typeof data.mcpServers === 'object') {
      containers.push({ map: data.mcpServers, containerPath: 'mcpServers', legacyNesting: false });
    }

    const foundKeysInFile = [];
    for (const { map, containerPath, legacyNesting } of containers) {
      for (const [key, entry] of Object.entries(map)) {
        if (key === 'servers' && containerPath === 'mcp') continue;
        if (!isOpenEduServerEntry(key, entry)) continue;
        foundKeysInFile.push({ key, entry, containerPath, legacyNesting });
      }
    }

    for (const { key, entry, containerPath, legacyNesting } of foundKeysInFile) {
      const targetPath = extractEntryTargetPath(entry, descriptor.format);

      if (isLegacyFile) {
        findings.push({
          kind: 'legacy_file',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: descriptor.format,
          serverKey: key,
          containerPath,
          targetPath,
          reason: `OpenEdu найден в устаревшем/альтернативном конфиге (новый путь: ${descriptor.replacedBy})`,
          canAutoClean: true,
        });
        continue;
      }

      if (key !== 'openedu') {
        findings.push({
          kind: 'legacy_key',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: descriptor.format,
          serverKey: key,
          containerPath,
          targetPath,
          reason: `Устаревшее/нестандартное имя сервера "${key}" (может конфликтовать с "openedu" за порт 8765)`,
          canAutoClean: true,
        });
      }

      if (legacyNesting) {
        findings.push({
          kind: 'legacy_schema',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: descriptor.format,
          serverKey: key,
          containerPath,
          targetPath,
          reason: 'Используется устаревшая вложенность "mcp.servers" вместо "mcp.openedu"',
          canAutoClean: true,
        });
      }

      if (entry && (entry.url || entry.serverUrl) && !targetPath) {
        findings.push({
          kind: 'legacy_schema',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: descriptor.format,
          serverKey: key,
          containerPath,
          targetPath: entry.url || entry.serverUrl,
          reason: 'Сервер настроен по старой схеме через URL/SSE вместо локального stdio (node)',
          canAutoClean: true,
        });
      } else if (!targetPath || !fs.existsSync(targetPath)) {
        findings.push({
          kind: 'stale_path',
          severity: 'fail',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: descriptor.format,
          serverKey: key,
          containerPath,
          targetPath,
          reason: `Указывает на несуществующий файл: ${targetPath || '(пусто)'}`,
          canAutoClean: true,
        });
      } else if (path.resolve(targetPath).toLowerCase() !== expectedIndex.toLowerCase()) {
        findings.push({
          kind: 'stale_path',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: descriptor.format,
          serverKey: key,
          containerPath,
          targetPath,
          reason: `Указывает на старую/другую копию проекта: ${targetPath}`,
          canAutoClean: true,
        });
      }
    }

    if (foundKeysInFile.length > 1) {
      findings.push({
        kind: 'duplicate_entries',
        severity: 'fail',
        clientId: descriptor.id,
        clientName: descriptor.name,
        configPath: descriptor.configPath,
        format: descriptor.format,
        serverKey: foundKeysInFile.map((x) => x.key).join(', '),
        targetPath: null,
        reason: `Найдено несколько записей OpenEdu в одном конфиге (${foundKeysInFile.map((x) => x.key).join(', ')}) — они будут конфликтовать за порт 8765`,
        canAutoClean: true,
      });
    }
  };

  const checkCodexFile = (descriptor) => {
    if (!fs.existsSync(descriptor.configPath)) return;
    const text = fs.readFileSync(descriptor.configPath, 'utf8');
    const sections = findCodexOpenEduSections(text);
    for (const sec of sections) {
      if (sec.key !== 'openedu') {
        findings.push({
          kind: 'legacy_key',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: 'codex-toml',
          serverKey: sec.key,
          targetPath: sec.targetPath,
          reason: `Устаревшее имя секции [mcp_servers.${sec.key}] (может конфликтовать с [mcp_servers.openedu])`,
          canAutoClean: true,
        });
      }
      if (!sec.targetPath || !fs.existsSync(sec.targetPath)) {
        findings.push({
          kind: 'stale_path',
          severity: 'fail',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: 'codex-toml',
          serverKey: sec.key,
          targetPath: sec.targetPath,
          reason: `Секция [mcp_servers.${sec.key}] указывает на несуществующий путь: ${sec.targetPath || '(пусто)'}`,
          canAutoClean: true,
        });
      } else if (path.resolve(sec.targetPath).toLowerCase() !== expectedIndex.toLowerCase()) {
        findings.push({
          kind: 'stale_path',
          severity: 'warn',
          clientId: descriptor.id,
          clientName: descriptor.name,
          configPath: descriptor.configPath,
          format: 'codex-toml',
          serverKey: sec.key,
          targetPath: sec.targetPath,
          reason: `Секция [mcp_servers.${sec.key}] указывает на старую/другую копию проекта: ${sec.targetPath}`,
          canAutoClean: true,
        });
      }
    }
    if (sections.length > 1) {
      findings.push({
        kind: 'duplicate_entries',
        severity: 'fail',
        clientId: descriptor.id,
        clientName: descriptor.name,
        configPath: descriptor.configPath,
        format: 'codex-toml',
        serverKey: sections.map((s) => s.key).join(', '),
        targetPath: null,
        reason: `Несколько секций OpenEdu в config.toml (${sections.map((s) => s.key).join(', ')}) — конфликт за порт 8765`,
        canAutoClean: true,
      });
    }
  };

  for (const client of getSupportedClients(options)) {
    if (client.format === 'codex-toml') {
      checkCodexFile(client);
    } else {
      checkJsonFile(client, false);
    }
  }

  for (const legacy of getLegacyConfigLocations(options)) {
    checkJsonFile(legacy, true);
  }

  return findings;
}

/**
 * Remove legacy OpenEdu entries from an obsolete/alternate config file (with .bak backup).
 * @param {string} configPath
 * @param {'mcpServers' | 'opencode-json'} format
 */
export function removeOpenEduFromLegacyFile(configPath, format = 'mcpServers') {
  if (!fs.existsSync(configPath)) return { removedKeys: [], backupPath: null };
  const raw = fs.readFileSync(configPath, 'utf8').trim();
  if (!raw) return { removedKeys: [], backupPath: null };

  const data = parseJsonLenient(raw);
  const removedKeys = [];

  if (format === 'opencode-json') {
    if (data?.mcp && typeof data.mcp === 'object') {
      for (const key of Object.keys(data.mcp)) {
        if (key === 'servers') continue;
        if (isOpenEduServerEntry(key, data.mcp[key])) {
          delete data.mcp[key];
          removedKeys.push(`mcp.${key}`);
        }
      }
      if (data.mcp.servers && typeof data.mcp.servers === 'object') {
        for (const key of Object.keys(data.mcp.servers)) {
          if (isOpenEduServerEntry(key, data.mcp.servers[key])) {
            delete data.mcp.servers[key];
            removedKeys.push(`mcp.servers.${key}`);
          }
        }
      }
    }
  } else if (data?.mcpServers && typeof data.mcpServers === 'object') {
    for (const key of Object.keys(data.mcpServers)) {
      if (isOpenEduServerEntry(key, data.mcpServers[key])) {
        delete data.mcpServers[key];
        removedKeys.push(`mcpServers.${key}`);
      }
    }
  }

  if (removedKeys.length === 0) return { removedKeys: [], backupPath: null };
  const backupPath = backupIfExists(configPath);
  fs.writeFileSync(configPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return { removedKeys, backupPath };
}

/**
 * Upsert [mcp_servers.openedu] block inside a Codex config.toml string
 * and remove any legacy duplicate OpenEdu sections (e.g. [mcp_servers.openedu-mcp]).
 * @param {string} existingToml
 * @param {string} indexPath
 * @param {number|string} port
 * @param {string} [token]
 */
export function upsertCodexToml(existingToml, indexPath, port, token = '') {
  const envPairs = [`OPENEDU_MCP_PORT = ${tomlQuote(String(port))}`];
  if (token) {
    envPairs.push(`OPENEDU_MCP_TOKEN = ${tomlQuote(token)}`);
  }

  const block = [
    '[mcp_servers.openedu]',
    'command = "node"',
    `args = [${tomlQuote(toPosixPath(indexPath))}]`,
    `env = { ${envPairs.join(', ')} }`,
  ].join('\n');

  let normalized = (existingToml || '').replace(/\r\n/g, '\n');

  // Remove legacy duplicate sections like [mcp_servers.openedu-mcp] or [mcp_servers."openedu_mcp"]
  const legacySectionRe =
    /^\[mcp_servers\.["']?openedu[_-]mcp["']?\][^\n]*\n(?:(?!\[)[^\n]*\n?)*/gim;
  normalized = normalized.replace(legacySectionRe, '');

  const sectionRegex = /^\[mcp_servers\.["']?openedu["']?\][^\n]*\n(?:(?!\[)[^\n]*\n?)*/m;

  if (sectionRegex.test(normalized)) {
    const replaced = normalized.replace(sectionRegex, `${block}\n`).replace(/\n{3,}/g, '\n\n');
    return replaced.endsWith('\n') ? replaced : `${replaced}\n`;
  }

  const trimmed = normalized.replace(/\n{3,}/g, '\n\n').trimEnd();
  if (!trimmed) {
    return `${block}\n`;
  }
  return `${trimmed}\n\n${block}\n`;
}

/**
 * Install/update openedu MCP entry for a specific client descriptor.
 * Automatically removes legacy duplicate OpenEdu keys in the same file to prevent port conflicts.
 * @param {{ id: string, name: string, format: string, configPath: string }} client
 * @param {{ indexPath?: string, port?: number|string, token?: string }} [options]
 */
export function installForClient(client, options = {}) {
  const indexPath = options.indexPath || defaultIndexPath;
  const port = options.port ?? 8765;
  const token = options.token || '';

  fs.mkdirSync(path.dirname(client.configPath), { recursive: true });
  const backupPath = backupIfExists(client.configPath);
  const removedLegacyKeys = [];

  if (client.format === 'codex-toml') {
    const existing = fs.existsSync(client.configPath)
      ? fs.readFileSync(client.configPath, 'utf8')
      : '';
    for (const sec of findCodexOpenEduSections(existing)) {
      if (sec.key !== 'openedu') removedLegacyKeys.push(sec.key);
    }
    const next = upsertCodexToml(existing, indexPath, port, token);
    fs.writeFileSync(client.configPath, next, 'utf8');
    return { client, backupPath, configPath: client.configPath, removedLegacyKeys };
  }

  let data = {};
  if (fs.existsSync(client.configPath)) {
    const raw = fs.readFileSync(client.configPath, 'utf8').trim();
    if (raw) {
      data = parseJsonLenient(raw);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(`Файл ${client.configPath} не является JSON-объектом`);
      }
    }
  }

  if (client.format === 'opencode-json') {
    if (!data.$schema) {
      data.$schema = 'https://opencode.ai/config.json';
    }
    if (!data.mcp || typeof data.mcp !== 'object' || Array.isArray(data.mcp)) {
      data.mcp = {};
    }
    // Clean any legacy duplicate keys in mcp and legacy mcp.servers
    for (const key of Object.keys(data.mcp)) {
      if (key === 'servers' || key === 'openedu') continue;
      if (isOpenEduServerEntry(key, data.mcp[key])) {
        delete data.mcp[key];
        removedLegacyKeys.push(`mcp.${key}`);
      }
    }
    if (data.mcp.servers && typeof data.mcp.servers === 'object' && !Array.isArray(data.mcp.servers)) {
      for (const key of Object.keys(data.mcp.servers)) {
        if (isOpenEduServerEntry(key, data.mcp.servers[key])) {
          delete data.mcp.servers[key];
          removedLegacyKeys.push(`mcp.servers.${key}`);
        }
      }
      if (Object.keys(data.mcp.servers).length === 0) {
        delete data.mcp.servers;
      }
    }
    data.mcp.openedu = buildOpenCodeEntry(indexPath, port, token);
  } else {
    if (!data.mcpServers || typeof data.mcpServers !== 'object' || Array.isArray(data.mcpServers)) {
      data.mcpServers = {};
    }
    for (const key of Object.keys(data.mcpServers)) {
      if (key === 'openedu') continue;
      if (isOpenEduServerEntry(key, data.mcpServers[key])) {
        delete data.mcpServers[key];
        removedLegacyKeys.push(key);
      }
    }
    data.mcpServers.openedu = buildStandardEntry(indexPath, port, token);
  }

  fs.writeFileSync(client.configPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return { client, backupPath, configPath: client.configPath, removedLegacyKeys };
}

function parseCliArgs(argv) {
  const result = {
    clients: null,
    auto: argv.includes('--auto'),
    all: argv.includes('--all'),
    cleanLegacy: argv.includes('--clean-legacy'),
    port: Number.parseInt(process.env.OPENEDU_MCP_PORT || '8765', 10),
    token: process.env.OPENEDU_MCP_TOKEN || '',
  };

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--clients' && argv[i + 1]) {
      result.clients = argv[i + 1]
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      i += 1;
    } else if (argv[i] === '--port' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed > 0) result.port = parsed;
      i += 1;
    } else if (argv[i] === '--token' && argv[i + 1]) {
      result.token = argv[i + 1];
      i += 1;
    }
  }
  return result;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const clients = getSupportedClients().map((c) => ({
    ...c,
    detected: fs.existsSync(c.configPath) || fs.existsSync(c.detectPath),
  }));

  // Audit existing/legacy installations before configuring clients
  const legacyFindings = inspectExistingInstallations({ indexPath: defaultIndexPath });
  if (legacyFindings.length > 0) {
    console.log('');
    console.log('Обнаружены старые или конфликтующие установки OpenEdu MCP:');
    for (const f of legacyFindings) {
      const tag = f.severity === 'fail' ? '[LEGACY/FAIL]' : '[LEGACY/WARN]';
      console.log(`  ${tag} ${f.clientName}: ${f.reason}`);
      console.log(`                файл: ${f.configPath}`);
    }
  }

  const legacyFileFindings = legacyFindings.filter((f) => f.kind === 'legacy_file');
  const isNonInteractive = opts.auto || opts.all || Boolean(opts.clients && opts.clients.length > 0);

  if (legacyFileFindings.length > 0) {
    let shouldClean = opts.cleanLegacy || opts.auto;
    if (!shouldClean && !isNonInteractive) {
      const rlLegacy = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const ans = (
          await rlLegacy.question(
            '\nУдалить старые записи OpenEdu из устаревших конфиг-файлов (с сохранением .bak)? [Y/n]: '
          )
        )
          .trim()
          .toLowerCase();
        shouldClean = ans === '' || ans === 'y' || ans === 'д' || ans === 'yes';
      } finally {
        rlLegacy.close();
      }
    }

    if (shouldClean) {
      const uniqueLegacyFiles = new Map();
      for (const f of legacyFileFindings) {
        uniqueLegacyFiles.set(f.configPath, f.format);
      }
      for (const [cfgPath, fmt] of uniqueLegacyFiles.entries()) {
        try {
          const cleaned = removeOpenEduFromLegacyFile(cfgPath, fmt);
          if (cleaned.removedKeys.length > 0) {
            console.log(
              `[OK]   Очищен устаревший конфиг ${cfgPath} (удалены: ${cleaned.removedKeys.join(', ')}; бэкап: ${path.basename(cleaned.backupPath)})`
            );
          }
        } catch (err) {
          console.error(
            `[WARN] Не удалось очистить ${cfgPath}: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }
  }

  let selected = [];

  if (opts.all) {
    selected = clients;
  } else if (opts.auto) {
    selected = clients.filter((c) => c.detected);
    if (selected.length === 0) {
      console.log('[WARN] Не обнаружено ни одного установленного MCP-клиента автоматически.');
    }
  } else if (opts.clients && opts.clients.length > 0) {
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

    const wantedIds = new Set();
    for (const token of opts.clients) {
      const mapped = aliasMap[token];
      if (mapped) {
        for (const id of mapped) wantedIds.add(id);
      } else {
        console.log(`[WARN] Неизвестный клиент: "${token}" (пропущен)`);
      }
    }
    selected = clients.filter((c) => wantedIds.has(c.id));
  } else {
    console.log('');
    console.log('Доступные MCP-клиенты:');
    clients.forEach((c, idx) => {
      const mark = c.detected ? '[найден]' : '        ';
      console.log(`  ${idx + 1}. ${mark} ${c.name} (${c.configPath})`);
    });
    console.log('');
    console.log('Введите номера через запятую (например: 1,2,4,5),');
    console.log('  Enter / auto — настроить все найденные клиенты,');
    console.log('  all          — настроить все клиенты из списка,');
    console.log('  0            — пропустить настройку клиентов.');

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question('\nВыбор [auto]: ')).trim().toLowerCase();
      if (answer === '0') {
        selected = [];
      } else if (answer === '' || answer === 'auto') {
        selected = clients.filter((c) => c.detected);
        if (selected.length === 0) {
          console.log('[WARN] Ни один клиент не обнаружен автоматически. Выберите номера вручную при повторном запуске.');
        }
      } else if (answer === 'all') {
        selected = clients;
      } else {
        const nums = answer
          .split(/[\s,;]+/)
          .map((s) => Number.parseInt(s, 10))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= clients.length);
        const unique = Array.from(new Set(nums));
        selected = unique.map((n) => clients[n - 1]);
      }
    } finally {
      rl.close();
    }
  }

  if (selected.length === 0) {
    console.log('Настройка MCP-клиентов пропущена.');
    return;
  }

  console.log('');
  let failed = 0;
  for (const client of selected) {
    try {
      const res = installForClient(client, {
        indexPath: defaultIndexPath,
        port: opts.port,
        token: opts.token,
      });
      const bakNote = res.backupPath ? ` (бэкап: ${path.basename(res.backupPath)})` : '';
      const cleanedNote =
        res.removedLegacyKeys && res.removedLegacyKeys.length > 0
          ? ` [удалены старые дубликаты: ${res.removedLegacyKeys.join(', ')}]`
          : '';
      console.log(`[OK]   ${client.name} -> ${res.configPath}${bakNote}${cleanedNote}`);
    } catch (err) {
      failed += 1;
      console.error(`[FAIL] ${client.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (failed > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error('[FAIL] Ошибка установщика:', err);
    process.exit(1);
  });
}
