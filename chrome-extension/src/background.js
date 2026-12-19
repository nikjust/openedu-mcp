const DEFAULT_SETTINGS = {
  wsUrl: 'ws://127.0.0.1:8765',
  token: '',
  autoConnect: true,
};

const OPENEDU_URL_PATTERNS = ['https://openedu.ru/*', 'https://*.openedu.ru/*'];
const HEARTBEAT_MS = 20_000;
const RECONNECT_ALARM = 'openedu-mcp-reconnect';

let ws = null;
let heartbeatTimer = null;
let lastError = null;
let lastConnectedAt = null;
let isConnecting = false;

/**
 * Load extension settings from chrome.storage.local.
 */
async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return {
    wsUrl: stored.wsUrl || DEFAULT_SETTINGS.wsUrl,
    token: stored.token || '',
    autoConnect: stored.autoConnect !== false,
  };
}

/**
 * Update extension toolbar badge.
 * @param {boolean} connected
 */
function updateBadge(connected) {
  chrome.action.setBadgeText({ text: connected ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({ color: connected ? '#16a34a' : '#64748b' });
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      } catch {
        // ignore, close handler will clean up
      }
    }
  }, HEARTBEAT_MS);
}

/**
 * Connect to the local Node.js MCP WebSocket bridge.
 */
async function connectWebSocket(force = false) {
  const settings = await getSettings();
  if (!settings.autoConnect && !force) {
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    if (!force) return;
    try {
      ws.close(1000, 'Reconnecting');
    } catch {
      // ignore
    }
    ws = null;
  }

  if (isConnecting && !force) return;
  isConnecting = true;

  let targetUrl = settings.wsUrl.trim();
  try {
    const parsed = new URL(targetUrl);
    if (settings.token) {
      parsed.searchParams.set('token', settings.token);
    }
    targetUrl = parsed.toString();
  } catch {
    lastError = `Некорректный WebSocket URL: ${settings.wsUrl}`;
    isConnecting = false;
    updateBadge(false);
    return;
  }

  try {
    const socket = new WebSocket(targetUrl);
    ws = socket;

    socket.addEventListener('open', () => {
      isConnecting = false;
      lastError = null;
      lastConnectedAt = new Date().toISOString();
      updateBadge(true);
      startHeartbeat();

      const version = chrome.runtime.getManifest().version;
      socket.send(JSON.stringify({ type: 'hello', version }));
    });

    socket.addEventListener('message', async (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      if (msg.type === 'pong' || msg.type === 'welcome') {
        return;
      }

      if (msg.type === 'request' && typeof msg.id === 'string') {
        try {
          const data = await handleRpc(msg.action, msg.params || {});
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'response', id: msg.id, ok: true, data }));
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'response', id: msg.id, ok: false, error: message }));
          }
        }
      }
    });

    socket.addEventListener('close', (event) => {
      isConnecting = false;
      stopHeartbeat();
      if (ws === socket) {
        ws = null;
      }
      updateBadge(false);
      if (event.code !== 1000) {
        lastError = `Соединение закрыто (код ${event.code}). Убедитесь, что MCP-сервер запущен.`;
      }
    });

    socket.addEventListener('error', () => {
      isConnecting = false;
      lastError = `Не удалось подключиться к ${settings.wsUrl}. Проверьте, запущен ли MCP-сервер.`;
      updateBadge(false);
    });
  } catch (err) {
    isConnecting = false;
    lastError = err instanceof Error ? err.message : String(err);
    updateBadge(false);
  }
}

/**
 * Check if URL belongs to openedu.ru.
 * @param {string | undefined} url
 */
function isOpenEduUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'openedu.ru' || parsed.hostname.endsWith('.openedu.ru');
  } catch {
    return false;
  }
}

/**
 * List all Chrome tabs on openedu.ru.
 */
async function listOpenEduTabs() {
  const tabs = await chrome.tabs.query({ url: OPENEDU_URL_PATTERNS });
  return {
    count: tabs.length,
    tabs: tabs.map((t) => ({
      tabId: t.id,
      windowId: t.windowId,
      title: t.title || '',
      url: t.url || '',
      active: Boolean(t.active),
    })),
  };
}

/**
 * Resolve target openedu.ru tab by optional tabId.
 * @param {number | undefined} tabId
 */
async function resolveOpenEduTab(tabId) {
  if (typeof tabId === 'number') {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !isOpenEduUrl(tab.url)) {
      throw new Error(`Вкладка ${tabId} не является страницей openedu.ru`);
    }
    return tab;
  }

  const tabs = await chrome.tabs.query({ url: OPENEDU_URL_PATTERNS });
  if (tabs.length === 0) {
    throw new Error('Не найдено ни одной открытой вкладки openedu.ru');
  }

  const activeTab = tabs.find((t) => t.active);
  return activeTab || tabs[0];
}

/**
 * Inject extractor.js into all permitted frames of a tab and invoke a method.
 * @param {number} tabId
 * @param {'extractCourseStructure' | 'extractTestProblems'} method
 * @param {object} [options]
 */
async function runExtractor(tabId, method, options = {}) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['src/extractor.js'],
  });

  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (fnName, opts) => {
      const api = globalThis.__openEduMcpExtractor;
      if (!api || typeof api[fnName] !== 'function') {
        return null;
      }
      return api[fnName](document, opts);
    },
    args: [method, options],
  });

  return results
    .map((r) => r.result)
    .filter((r) => r !== null && r !== undefined);
}

/**
 * Compute test status summary in the service worker from frame problem results.
 * @param {Array<{ problems: any[] }>} frameResults
 */
function summarizeFrames(frameResults) {
  const allProblems = [];
  for (const frame of frameResults) {
    if (frame && Array.isArray(frame.problems)) {
      allProblems.push(...frame.problems);
    }
  }

  let totalQuestions = 0;
  let answeredQuestions = 0;
  const statusCounts = {
    correct: 0,
    incorrect: 0,
    partially_correct: 0,
    unanswered: 0,
    unknown: 0,
  };

  const problemSummaries = allProblems.map((p) => {
    const st = p.overallStatus || 'unknown';
    if (st in statusCounts) statusCounts[st] += 1;
    else statusCounts.unknown += 1;

    const qList = Array.isArray(p.questions) ? p.questions : [];
    totalQuestions += qList.length;

    let pAnswered = 0;
    for (const q of qList) {
      const ans = q.currentAnswer;
      const hasAnswer = Array.isArray(ans)
        ? ans.some((v) => v !== null && v !== '')
        : ans !== null && ans !== undefined && ans !== '';
      if (hasAnswer) {
        answeredQuestions += 1;
        pAnswered += 1;
      }
    }

    return {
      problemId: p.problemId,
      title: p.title,
      progress: p.progress,
      attempts: p.attempts,
      dueDate: p.dueDate,
      overallStatus: st,
      questionCount: qList.length,
      answeredQuestionCount: pAnswered,
    };
  });

  return {
    totalProblems: allProblems.length,
    totalQuestions,
    answeredQuestions,
    unansweredQuestions: Math.max(0, totalQuestions - answeredQuestions),
    problemStatusCounts: statusCounts,
    problems: problemSummaries,
  };
}

/**
 * Merge course structure results from top frame and inner iframes.
 */
function mergeCourseStructure(tab, frameResults) {
  const top = frameResults.find((f) => f.isTopFrame) || frameResults[0] || {};
  const fallbackUnit = frameResults.find((f) => f.currentUnit)?.currentUnit || null;
  const fallbackCourse = frameResults.find((f) => f.courseTitle)?.courseTitle || null;
  const units = frameResults.find((f) => Array.isArray(f.units) && f.units.length > 0)?.units || [];
  const breadcrumbs =
    frameResults.find((f) => Array.isArray(f.breadcrumbs) && f.breadcrumbs.length > 0)?.breadcrumbs || [];
  const courseTabs =
    frameResults.find((f) => Array.isArray(f.courseTabs) && f.courseTabs.length > 0)?.courseTabs || [];

  return {
    tab: {
      tabId: tab.id,
      title: tab.title || '',
      url: tab.url || '',
    },
    courseTitle: top.courseTitle || fallbackCourse,
    currentUnit: top.currentUnit || fallbackUnit,
    breadcrumbs,
    units,
    courseTabs,
  };
}

/**
 * Dispatch an RPC action from the local MCP server.
 * @param {string} action
 * @param {Record<string, any>} params
 */
async function handleRpc(action, params) {
  switch (action) {
    case 'list_openedu_tabs':
      return await listOpenEduTabs();

    case 'get_course_structure': {
      const tab = await resolveOpenEduTab(params.tabId);
      const frames = await runExtractor(tab.id, 'extractCourseStructure');
      return mergeCourseStructure(tab, frames);
    }

    case 'get_test_problems': {
      const tab = await resolveOpenEduTab(params.tabId);
      const frames = await runExtractor(tab.id, 'extractTestProblems', {
        includeRawText: params.includeRawText !== false,
      });
      const problems = [];
      for (const frame of frames) {
        if (Array.isArray(frame.problems)) {
          for (const p of frame.problems) {
            problems.push({
              ...p,
              frameUrl: frame.frameUrl,
            });
          }
        }
      }
      return {
        tab: {
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
        },
        framesScanned: frames.length,
        totalProblems: problems.length,
        problems,
      };
    }

    case 'get_test_status': {
      const tab = await resolveOpenEduTab(params.tabId);
      const [structureFrames, problemFrames] = await Promise.all([
        runExtractor(tab.id, 'extractCourseStructure'),
        runExtractor(tab.id, 'extractTestProblems', { includeRawText: false }),
      ]);
      const structure = mergeCourseStructure(tab, structureFrames);
      const summary = summarizeFrames(problemFrames);
      return {
        tab: structure.tab,
        courseTitle: structure.courseTitle,
        currentUnit: structure.currentUnit,
        ...summary,
      };
    }

    case 'set_test_answers': {
      const tab = await resolveOpenEduTab(params.tabId);
      const frames = await runExtractor(tab.id, 'setTestAnswers', {
        problemId: params.problemId,
        answers: params.answers || [],
      });
      const hit = frames.find((f) => f && f.found);
      if (!hit) {
        throw new Error(
          params.problemId
            ? `Задание "${params.problemId}" не найдено на странице`
            : 'На открытой странице не найдено ни одного тестового задания'
        );
      }
      return {
        tab: {
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
        },
        ...hit,
      };
    }

    case 'submit_test_problem': {
      const tab = await resolveOpenEduTab(params.tabId);
      const actionType = params.action || 'check';
      const frames = await runExtractor(tab.id, 'submitTestProblem', {
        problemId: params.problemId,
        action: actionType,
      });
      const hit = frames.find((f) => f && f.found);
      if (!hit) {
        throw new Error(
          params.problemId
            ? `Задание "${params.problemId}" не найдено на странице`
            : 'На открытой странице не найдено ни одного тестового задания'
        );
      }

      let updatedProblem = null;
      const waitMs =
        typeof params.waitForResultMs === 'number'
          ? Math.max(0, Math.min(params.waitForResultMs, 10_000))
          : 2000;

      if (hit.clicked && waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        const afterFrames = await runExtractor(tab.id, 'extractTestProblems', {
          includeRawText: false,
        });
        for (const frame of afterFrames) {
          const match = (frame.problems || []).find((p) => p.problemId === hit.problemId);
          if (match) {
            updatedProblem = match;
            break;
          }
        }
      }

      return {
        tab: {
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
        },
        ...hit,
        updatedProblem,
      };
    }

    case 'navigate_course_unit': {
      const tab = await resolveOpenEduTab(params.tabId);
      const frames = await runExtractor(tab.id, 'navigateCourseUnit', {
        direction: params.direction,
        unitIndex: params.unitIndex,
      });
      const hit = frames.find((f) => f && f.found);
      if (!hit) {
        throw new Error('Элементы навигации между юнитами не найдены на странице');
      }
      return {
        tab: {
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
        },
        ...hit,
      };
    }

    case 'get_problem_images': {
      const tab = await resolveOpenEduTab(params.tabId);
      const maxImages =
        typeof params.maxImages === 'number' ? Math.max(1, Math.min(params.maxImages, 12)) : 6;
      const frames = await runExtractor(tab.id, 'getProblemImages', {
        problemId: params.problemId,
        maxImages,
      });

      const images = [];
      const seenSrc = new Set();
      for (const frame of frames) {
        if (!frame || !Array.isArray(frame.images)) continue;
        for (const img of frame.images) {
          if (seenSrc.has(img.src)) continue;
          seenSrc.add(img.src);
          images.push({ ...img, frameUrl: frame.frameUrl });
          if (images.length >= maxImages) break;
        }
        if (images.length >= maxImages) break;
      }

      // Fallback: if page-context fetch failed (e.g. CORS), retry from the MV3 service worker
      for (const img of images) {
        if (img.data || !img.src || !/^https?:\/\//i.test(img.src)) continue;
        try {
          const resp = await fetch(img.src, { credentials: 'include' });
          if (!resp.ok) continue;
          const contentType = (resp.headers.get('content-type') || 'image/png').split(';')[0].trim();
          const buf = await resp.arrayBuffer();
          if (buf.byteLength > 5 * 1024 * 1024) continue;
          const bytes = new Uint8Array(buf);
          let binary = '';
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
          }
          img.mimeType = contentType.startsWith('image/') ? contentType : 'image/png';
          img.data = btoa(binary);
          img.byteLength = buf.byteLength;
          delete img.error;
        } catch {
          // keep original error from page context
        }
      }

      return {
        tab: {
          tabId: tab.id,
          title: tab.title || '',
          url: tab.url || '',
        },
        totalImages: images.length,
        images,
      };
    }

    default:
      throw new Error(`Неизвестное действие: ${action}`);
  }
}

// Periodic reconnect alarm (keeps connection resilient across MCP server restarts)
chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) {
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      connectWebSocket(false);
    }
  }
});

chrome.runtime.onInstalled.addListener(() => {
  connectWebSocket(false);
});

chrome.runtime.onStartup.addListener(() => {
  connectWebSocket(false);
});

// Popup IPC handler
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg.type === 'get_status') {
      const settings = await getSettings();
      sendResponse({
        connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
        lastError,
        lastConnectedAt,
        settings,
      });
      return;
    }

    if (msg.type === 'save_settings') {
      await chrome.storage.local.set({
        wsUrl: msg.wsUrl || DEFAULT_SETTINGS.wsUrl,
        token: msg.token || '',
        autoConnect: msg.autoConnect !== false,
      });
      await connectWebSocket(true);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'reconnect') {
      await connectWebSocket(true);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'preview_active_tab') {
      try {
        const data = await handleRpc('get_test_status', {});
        sendResponse({ ok: true, data });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    sendResponse({ ok: false, error: 'Unknown message type' });
  })();
  return true;
});

// Attempt initial connection when service worker wakes up
connectWebSocket(false);
