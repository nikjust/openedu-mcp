import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { ExtensionBridge } from '../src/ws-bridge.js';

function waitForOpen(ws) {
  return new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
}

test('ExtensionBridge handles handshake, ping/pong, and RPC round-trip', async () => {
  const bridge = new ExtensionBridge({ host: '127.0.0.1', port: 0, defaultTimeoutMs: 2000 });
  const { port } = await bridge.start();

  try {
    // Disconnected call should reject clearly
    await assert.rejects(() => bridge.call('list_openedu_tabs'), /not connected/i);

    const client = new WebSocket(`ws://127.0.0.1:${port}`);
    await waitForOpen(client);

    const received = [];
    client.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      received.push(msg);

      if (msg.type === 'request' && msg.action === 'list_openedu_tabs') {
        client.send(
          JSON.stringify({
            type: 'response',
            id: msg.id,
            ok: true,
            data: { count: 1, tabs: [{ tabId: 42, title: 'Тест 1', url: 'https://courses.openedu.ru/test' }] },
          })
        );
      } else if (msg.type === 'request' && msg.action === 'fail_me') {
        client.send(
          JSON.stringify({
            type: 'response',
            id: msg.id,
            ok: false,
            error: 'Simulated extension error',
          })
        );
      }
    });

    client.send(JSON.stringify({ type: 'hello', version: '1.0.0' }));
    client.send(JSON.stringify({ type: 'ping' }));

    // Give handshake messages a tick to process
    await new Promise((r) => setTimeout(r, 50));

    const status = bridge.getStatus();
    assert.equal(status.connected, true);
    assert.equal(status.extensionVersion, '1.0.0');
    assert.ok(received.some((m) => m.type === 'welcome'));
    assert.ok(received.some((m) => m.type === 'pong'));

    const tabs = await bridge.call('list_openedu_tabs');
    assert.equal(tabs.count, 1);
    assert.equal(tabs.tabs[0].tabId, 42);

    await assert.rejects(() => bridge.call('fail_me'), /Simulated extension error/);

    client.close();
  } finally {
    await bridge.close();
  }
});

test('ExtensionBridge enforces optional token authentication', async () => {
  const bridge = new ExtensionBridge({ host: '127.0.0.1', port: 0, token: 'secret-token' });
  const { port } = await bridge.start();

  try {
    const badClient = new WebSocket(`ws://127.0.0.1:${port}?token=wrong`);
    const closeCode = await new Promise((resolve) => {
      badClient.once('close', (code) => resolve(code));
    });
    assert.equal(closeCode, 4001);

    const goodClient = new WebSocket(`ws://127.0.0.1:${port}?token=secret-token`);
    await waitForOpen(goodClient);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(bridge.getStatus().connected, true);
    goodClient.close();
  } finally {
    await bridge.close();
  }
});
