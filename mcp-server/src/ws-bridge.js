import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

/**
 * Local WebSocket bridge between the Node.js MCP server (stdio)
 * and the Chrome MV3 extension.
 */
export class ExtensionBridge {
  /**
   * @param {object} [options]
   * @param {string} [options.host='127.0.0.1']
   * @param {number} [options.port=8765]
   * @param {string} [options.token='']
   * @param {number} [options.defaultTimeoutMs=15000]
   */
  constructor(options = {}) {
    this.host = options.host ?? '127.0.0.1';
    this.port = options.port ?? 8765;
    this.token = options.token ?? '';
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15000;

    /** @type {WebSocketServer | null} */
    this.wss = null;
    /** @type {WebSocket | null} */
    this.client = null;
    /** @type {string | null} */
    this.extensionVersion = null;
    /** @type {string | null} */
    this.connectedAt = null;
    /** @type {Map<string, { resolve: Function, reject: Function, timer: NodeJS.Timeout }>} */
    this.pending = new Map();
  }

  /**
   * Start listening on localhost for the Chrome extension.
   * @returns {Promise<{ host: string, port: number }>}
   */
  start() {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: this.host, port: this.port });
      this.wss = wss;

      const onStartupError = (err) => {
        reject(err);
      };

      wss.once('error', onStartupError);
      wss.once('listening', () => {
        wss.off('error', onStartupError);
        const addr = wss.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : this.port;
        this.port = actualPort;
        console.error(`[openedu-mcp] WebSocket bridge listening on ws://${this.host}:${actualPort}`);
        resolve({ host: this.host, port: actualPort });
      });

      wss.on('connection', (ws, req) => {
        if (this.token) {
          const url = new URL(req.url || '/', `ws://${this.host}:${this.port}`);
          const provided = url.searchParams.get('token') || '';
          if (provided !== this.token) {
            console.error('[openedu-mcp] Rejected extension connection: invalid token');
            ws.close(4001, 'Unauthorized');
            return;
          }
        }

        if (this.client && this.client !== ws && this.client.readyState === WebSocket.OPEN) {
          console.error('[openedu-mcp] Replacing previous Chrome extension connection');
          this.client.close(4000, 'Replaced by new connection');
        }

        this.client = ws;
        this.connectedAt = new Date().toISOString();
        this.extensionVersion = null;
        console.error('[openedu-mcp] Chrome extension connected');

        ws.on('message', (raw) => {
          this.#handleMessage(ws, raw.toString());
        });

        ws.on('close', () => {
          if (this.client === ws) {
            this.client = null;
            this.connectedAt = null;
            this.extensionVersion = null;
            console.error('[openedu-mcp] Chrome extension disconnected');
            this.#rejectAllPending(new Error('Chrome extension disconnected while processing request'));
          }
        });

        ws.on('error', (err) => {
          console.error('[openedu-mcp] WebSocket client error:', err.message);
        });
      });
    });
  }

  /**
   * @param {WebSocket} ws
   * @param {string} text
   */
  #handleMessage(ws, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      console.error('[openedu-mcp] Received invalid JSON from extension');
      return;
    }

    if (msg.type === 'ping') {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
      return;
    }

    if (msg.type === 'hello') {
      this.extensionVersion = typeof msg.version === 'string' ? msg.version : 'unknown';
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'welcome', serverVersion: '1.0.0' }));
      }
      return;
    }

    if (msg.type === 'response' && typeof msg.id === 'string') {
      const entry = this.pending.get(msg.id);
      if (!entry) return;

      clearTimeout(entry.timer);
      this.pending.delete(msg.id);

      if (msg.ok) {
        entry.resolve(msg.data);
      } else {
        entry.reject(new Error(msg.error || 'Unknown error from Chrome extension'));
      }
    }
  }

  /**
   * @param {Error} error
   */
  #rejectAllPending(error) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }

  /**
   * Send an RPC command to the connected Chrome extension.
   * @param {string} action
   * @param {Record<string, unknown>} [params]
   * @param {number} [timeoutMs]
   * @returns {Promise<any>}
   */
  call(action, params = {}, timeoutMs = this.defaultTimeoutMs) {
    if (!this.client || this.client.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        new Error(
          `Chrome extension is not connected to ws://${this.host}:${this.port}. ` +
            'Make sure the OpenEdu MCP Chrome extension is installed, enabled, and connected.'
        )
      );
    }

    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for Chrome extension response to "${action}" (${timeoutMs}ms)`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      try {
        this.client.send(JSON.stringify({ type: 'request', id, action, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  /**
   * Return bridge connection status.
   */
  getStatus() {
    const connected = Boolean(this.client && this.client.readyState === WebSocket.OPEN);
    return {
      connected,
      host: this.host,
      port: this.port,
      wsUrl: `ws://${this.host}:${this.port}`,
      extensionVersion: connected ? this.extensionVersion : null,
      connectedAt: connected ? this.connectedAt : null,
    };
  }

  /**
   * Close server and active connections.
   * @returns {Promise<void>}
   */
  async close() {
    this.#rejectAllPending(new Error('Bridge is shutting down'));
    if (this.client) {
      try {
        this.client.close(1000, 'Server shutting down');
      } catch {
        // ignore
      }
      this.client = null;
    }
    if (this.wss) {
      await new Promise((resolve) => {
        this.wss.close(() => resolve());
      });
      this.wss = null;
    }
  }
}
