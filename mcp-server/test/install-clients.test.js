import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getSupportedClients,
  installForClient,
  upsertCodexToml,
  inspectExistingInstallations,
  removeOpenEduFromLegacyFile,
} from '../scripts/install-clients.js';

function makeTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openedu-mcp-install-test-'));
  const homeDir = path.join(root, 'home');
  const appDataDir = path.join(root, 'appdata');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(appDataDir, { recursive: true });
  return { root, homeDir, appDataDir };
}

test('installForClient merges into standard mcpServers JSON and creates backup', () => {
  const { root, homeDir, appDataDir } = makeTempEnv();
  try {
    const clients = getSupportedClients({ homeDir, appDataDir });
    const claude = clients.find((c) => c.id === 'claude-desktop');
    assert.ok(claude);

    fs.mkdirSync(path.dirname(claude.configPath), { recursive: true });
    fs.writeFileSync(
      claude.configPath,
      JSON.stringify({
        mcpServers: {
          other: { command: 'npx', args: ['-y', 'other-server'] },
        },
      }),
      'utf8'
    );

    const res = installForClient(claude, {
      indexPath: 'C:\\Work\\openedu-mcp\\mcp-server\\src\\index.js',
      port: 8765,
    });

    assert.ok(res.backupPath && fs.existsSync(res.backupPath));
    const parsed = JSON.parse(fs.readFileSync(claude.configPath, 'utf8'));
    assert.deepEqual(parsed.mcpServers.other, { command: 'npx', args: ['-y', 'other-server'] });
    assert.deepEqual(parsed.mcpServers.openedu, {
      command: 'node',
      args: ['C:/Work/openedu-mcp/mcp-server/src/index.js'],
      env: { OPENEDU_MCP_PORT: '8765' },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('installForClient writes OpenCode local MCP format', () => {
  const { root, homeDir, appDataDir } = makeTempEnv();
  try {
    const clients = getSupportedClients({ homeDir, appDataDir });
    const opencode = clients.find((c) => c.id === 'opencode');
    assert.ok(opencode);

    installForClient(opencode, {
      indexPath: 'C:\\Work\\openedu-mcp\\mcp-server\\src\\index.js',
      port: 9001,
      token: 'tok123',
    });

    const parsed = JSON.parse(fs.readFileSync(opencode.configPath, 'utf8'));
    assert.equal(parsed.$schema, 'https://opencode.ai/config.json');
    assert.deepEqual(parsed.mcp.openedu, {
      type: 'local',
      command: ['node', 'C:/Work/openedu-mcp/mcp-server/src/index.js'],
      enabled: true,
      environment: {
        OPENEDU_MCP_PORT: '9001',
        OPENEDU_MCP_TOKEN: 'tok123',
      },
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('upsertCodexToml appends and updates [mcp_servers.openedu] without disturbing other sections', () => {
  const initial = [
    'model = "gpt-5-codex"',
    '',
    '[mcp_servers.existing]',
    'command = "npx"',
    'args = ["-y", "foo"]',
    '',
  ].join('\n');

  const added = upsertCodexToml(initial, 'C:\\openedu-mcp\\mcp-server\\src\\index.js', 8765);
  assert.match(added, /\[mcp_servers\.existing\]/);
  assert.match(added, /\[mcp_servers\.openedu\]/);
  assert.match(added, /args = \["C:\/openedu-mcp\/mcp-server\/src\/index\.js"\]/);
  assert.match(added, /OPENEDU_MCP_PORT = "8765"/);

  const updated = upsertCodexToml(added, 'D:\\new\\src\\index.js', 9999, 'sec');
  assert.equal((updated.match(/\[mcp_servers\.openedu\]/g) || []).length, 1);
  assert.match(updated, /\[mcp_servers\.existing\]/);
  assert.match(updated, /args = \["D:\/new\/src\/index\.js"\]/);
  assert.match(updated, /OPENEDU_MCP_PORT = "9999", OPENEDU_MCP_TOKEN = "sec"/);

  // Legacy duplicate section [mcp_servers.openedu-mcp] should be removed on upsert
  const withLegacy = `${updated}\n[mcp_servers.openedu-mcp]\ncommand = "node"\nargs = ["C:/old/index.js"]\n`;
  const deduped = upsertCodexToml(withLegacy, 'D:\\new\\src\\index.js', 8765);
  assert.equal((deduped.match(/openedu-mcp/g) || []).length, 0);
  assert.equal((deduped.match(/\[mcp_servers\.openedu\]/g) || []).length, 1);
});

test('inspectExistingInstallations detects legacy Antigravity file, duplicate keys, stale paths, and old OpenCode nesting', () => {
  const { root, homeDir, appDataDir } = makeTempEnv();
  try {
    const currentIndex = path.join(root, 'current', 'mcp-server', 'src', 'index.js');
    fs.mkdirSync(path.dirname(currentIndex), { recursive: true });
    fs.writeFileSync(currentIndex, '// current', 'utf8');

    // 1. Legacy Antigravity config (~/.gemini/antigravity/mcp_config.json)
    const legacyAgyPath = path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json');
    fs.mkdirSync(path.dirname(legacyAgyPath), { recursive: true });
    fs.writeFileSync(
      legacyAgyPath,
      JSON.stringify({
        mcpServers: {
          keepme: { command: 'npx', args: ['-y', 'keep'] },
          openedu: { command: 'node', args: ['C:/deleted/old/index.js'] },
        },
      }),
      'utf8'
    );

    // 2. Duplicate / legacy key name + dead path in Claude Desktop
    const clients = getSupportedClients({ homeDir, appDataDir });
    const claude = clients.find((c) => c.id === 'claude-desktop');
    fs.mkdirSync(path.dirname(claude.configPath), { recursive: true });
    fs.writeFileSync(
      claude.configPath,
      JSON.stringify({
        mcpServers: {
          'openedu-mcp': { command: 'node', args: ['C:/old/openedu-mcp/mcp-server/src/index.js'] },
          openedu: { command: 'node', args: [currentIndex] },
        },
      }),
      'utf8'
    );

    // 3. Legacy OpenCode mcp.servers nesting
    const opencode = clients.find((c) => c.id === 'opencode');
    fs.mkdirSync(path.dirname(opencode.configPath), { recursive: true });
    fs.writeFileSync(
      opencode.configPath,
      JSON.stringify({
        mcp: {
          servers: {
            openedu: { type: 'local', command: ['node', currentIndex] },
          },
        },
      }),
      'utf8'
    );

    const findings = inspectExistingInstallations({
      homeDir,
      appDataDir,
      indexPath: currentIndex,
    });

    assert.ok(findings.some((f) => f.kind === 'legacy_file' && f.clientId === 'antigravity-legacy'));
    assert.ok(findings.some((f) => f.kind === 'legacy_key' && f.serverKey === 'openedu-mcp'));
    assert.ok(findings.some((f) => f.kind === 'duplicate_entries' && f.clientId === 'claude-desktop'));
    assert.ok(findings.some((f) => f.kind === 'stale_path' && f.serverKey === 'openedu-mcp'));
    assert.ok(findings.some((f) => f.kind === 'legacy_schema' && f.clientId === 'opencode'));

    // Cleaning legacy Antigravity file removes openedu but keeps other servers
    const cleanRes = removeOpenEduFromLegacyFile(legacyAgyPath, 'mcpServers');
    assert.deepEqual(cleanRes.removedKeys, ['mcpServers.openedu']);
    assert.ok(fs.existsSync(cleanRes.backupPath));
    const afterLegacy = JSON.parse(fs.readFileSync(legacyAgyPath, 'utf8'));
    assert.equal(afterLegacy.mcpServers.openedu, undefined);
    assert.ok(afterLegacy.mcpServers.keepme);

    // Installing into Claude Desktop removes duplicate "openedu-mcp" key
    const claudeRes = installForClient(claude, { indexPath: currentIndex, port: 8765 });
    assert.deepEqual(claudeRes.removedLegacyKeys, ['openedu-mcp']);
    const afterClaude = JSON.parse(fs.readFileSync(claude.configPath, 'utf8'));
    assert.equal(afterClaude.mcpServers['openedu-mcp'], undefined);
    assert.ok(afterClaude.mcpServers.openedu);

    // Installing into OpenCode migrates mcp.servers.openedu -> mcp.openedu
    const ocRes = installForClient(opencode, { indexPath: currentIndex, port: 8765 });
    assert.deepEqual(ocRes.removedLegacyKeys, ['mcp.servers.openedu']);
    const afterOc = JSON.parse(fs.readFileSync(opencode.configPath, 'utf8'));
    assert.equal(afterOc.mcp.servers, undefined);
    assert.ok(afterOc.mcp.openedu);

    // After cleanup + install, no findings remain
    const remaining = inspectExistingInstallations({
      homeDir,
      appDataDir,
      indexPath: currentIndex,
    });
    assert.equal(remaining.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
