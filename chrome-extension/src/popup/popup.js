const statusBadge = document.getElementById('statusBadge');
const statusMessage = document.getElementById('statusMessage');
const wsUrlInput = document.getElementById('wsUrl');
const tokenInput = document.getElementById('token');
const autoConnectInput = document.getElementById('autoConnect');
const settingsForm = document.getElementById('settingsForm');
const reconnectBtn = document.getElementById('reconnectBtn');
const previewBtn = document.getElementById('previewBtn');
const previewCard = document.getElementById('previewCard');
const previewOutput = document.getElementById('previewOutput');

function renderStatus(res) {
  if (!res) return;

  if (res.connected) {
    statusBadge.textContent = 'Подключено';
    statusBadge.className = 'badge badge-on';
    statusMessage.className = 'muted';
    statusMessage.textContent = `Соединение с ${res.settings.wsUrl} активно.`;
  } else {
    statusBadge.textContent = 'Отключено';
    statusBadge.className = 'badge badge-off';
    statusMessage.className = res.lastError ? 'muted error' : 'muted';
    statusMessage.textContent =
      res.lastError || `Ожидание локального MCP-сервера (${res.settings.wsUrl}).`;
  }

  wsUrlInput.value = res.settings.wsUrl || 'ws://127.0.0.1:8765';
  tokenInput.value = res.settings.token || '';
  autoConnectInput.checked = res.settings.autoConnect !== false;
}

function refreshStatus() {
  chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
    if (chrome.runtime.lastError) {
      statusMessage.textContent = chrome.runtime.lastError.message;
      return;
    }
    renderStatus(res);
  });
}

settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  chrome.runtime.sendMessage(
    {
      type: 'save_settings',
      wsUrl: wsUrlInput.value.trim(),
      token: tokenInput.value.trim(),
      autoConnect: autoConnectInput.checked,
    },
    () => {
      setTimeout(refreshStatus, 400);
    }
  );
});

reconnectBtn.addEventListener('click', () => {
  statusMessage.textContent = 'Подключение...';
  chrome.runtime.sendMessage({ type: 'reconnect' }, () => {
    setTimeout(refreshStatus, 500);
  });
});

previewBtn.addEventListener('click', () => {
  previewCard.classList.remove('hidden');
  previewOutput.textContent = 'Чтение вкладки openedu.ru...';
  chrome.runtime.sendMessage({ type: 'preview_active_tab' }, (res) => {
    if (chrome.runtime.lastError) {
      previewOutput.textContent = `Ошибка: ${chrome.runtime.lastError.message}`;
      return;
    }
    if (!res || !res.ok) {
      previewOutput.textContent = `Ошибка: ${res?.error || 'Неизвестная ошибка'}`;
      return;
    }
    previewOutput.textContent = JSON.stringify(res.data, null, 2);
  });
});

refreshStatus();
