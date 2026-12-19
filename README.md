# OpenEdu MCP

**Chrome-расширение (Manifest V3) + локальный MCP-сервер (Node.js)** для взаимодействия AI-агентов (Antigravity, Claude Desktop, Cursor и других MCP-клиентов) с курсами и тестами на платформе [openedu.ru](https://openedu.ru).

## Возможности

- **Чтение структуры курса**: название курса, текущий юнит, хлебные крошки, вкладки и список юнитов секции.
- **Извлечение тестов**: тексты заданий, формулы MathJax (автоматически сохраняются в LaTeX), **таблицы** (структурированные `headers`/`rows` + GFM Markdown + флаг `hasInputs`), **изображения** (метаданные, подписи `figcaption`, абсолютные URL и загрузка в base64 через сессию Chrome), типы вопросов, варианты ответов, текущие выбранные/введённые значения, подсказки, пояснения, оставшиеся попытки, дедлайны и баллы.
- **Поддержка Open edX iframe**: работает как на классических страницах `courses.openedu.ru`, так и в современном Learning MFE (`apps.openedu.ru`) за счёт выполнения парсера во всех фреймах (`allFrames: true`).
- **Интерактивное прохождение**: выбор и ввод ответов (`radio`, `checkbox`, `select`, `text`/`numerical`, `textarea`, таблицы соответствий `MatchingTableVueApp`), нажатие кнопок «Проверить» / «Сохранить» / «Сбросить» / «Подсказка» / «Показать ответ» и навигация между юнитами.
- **Без сборки и правки реестра**: расширение загружается напрямую из папки `chrome-extension/`, связь с MCP-сервером идёт через локальный WebSocket (`127.0.0.1:8765`).

## Архитектура

```mermaid
flowchart LR
    Client["MCP-клиент<br/>(Antigravity / Claude Desktop / Cursor)"]
    Server["mcp-server<br/>Node.js (stdio)"]
    Ext["chrome-extension<br/>MV3 Service Worker"]
    Page["Вкладки openedu.ru<br/>(+ Open edX xblock iframes)"]

    Client <-->|"stdio (JSON-RPC)"| Server
    Server <-->|"WebSocket ws://127.0.0.1:8765"| Ext
    Ext <-->|"chrome.scripting (allFrames)"| Page
```

## Быстрый старт

### Требования

- **Node.js** 18+ (рекомендуется 20/22+)
- **Google Chrome** (или другой Chromium-браузер с поддержкой Manifest V3)

### Автоустановка на Windows (`install.bat`)

Запустите [install.bat](install.bat) двойным кликом или из терминала — откроется интерактивное меню с пошаговыми подтверждениями (остановка старых процессов, `npm install`, проверка и очистка старых/дублирующих конфигов, настройка **Antigravity**, **Claude Desktop**, **Claude Code**, **OpenAI Codex CLI**, **OpenCode**, **Cursor**, **Windsurf**, **Gemini CLI** с резервным копированием `.bak`, диагностика и проверка живого подключения расширения):

```bat
install.bat
```

Поддерживаемые флаги (для неинтерактивного запуска):

```bat
install.bat --auto                                   # настроить все обнаруженные клиенты
install.bat --clients antigravity,claude,codex,opencode
install.bat --all --port 8765                        # настроить все клиенты из списка
```

### 1. Ручная установка: клонируйте репозиторий и установите зависимости

```bash
git clone https://github.com/nikjust/openedu-mcp.git
cd openedu-mcp/mcp-server
npm install
```

### 2. Установите расширение в Chrome

1. Откройте `chrome://extensions/`.
2. Включите **Режим разработчика** (Developer mode) в правом верхнем углу.
3. Нажмите **Загрузить распакованное расширение** (Load unpacked) и выберите папку `chrome-extension/`.
4. Закрепите иконку **OpenEdu MCP Bridge** на панели инструментов — при активном соединении с сервером на ней отображается зелёный бейдж `ON`.

### 3. Подключите MCP-сервер в клиенте

#### Antigravity (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "openedu": {
      "command": "node",
      "args": ["/path/to/openedu-mcp/mcp-server/src/index.js"],
      "env": {
        "OPENEDU_MCP_PORT": "8765"
      }
    }
  }
}
```

> На Windows используйте путь с прямыми слешами, например: `"C:/Users/<USER>/openedu-mcp/mcp-server/src/index.js"`.

Аналогичный блок `mcpServers.openedu` подходит для **Claude Desktop** (`claude_desktop_config.json`) и **Cursor** (`.cursor/mcp.json`).

### Переменные окружения

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `OPENEDU_MCP_HOST` | `127.0.0.1` | Хост локального WebSocket-моста |
| `OPENEDU_MCP_PORT` | `8765` | Порт локального WebSocket-моста |
| `OPENEDU_MCP_TOKEN` | *(пусто)* | Опциональный секретный токен (должен совпадать с токеном в настройках popup расширения) |

## Доступные MCP-инструменты

### Чтение и диагностика

| Инструмент | Параметры | Описание |
| --- | --- | --- |
| `get_connection_status` | — | Статус подключения Chrome-расширения, порт и версия расширения. |
| `list_openedu_tabs` | — | Список открытых вкладок `openedu.ru` (`tabId`, `title`, `url`, `active`). |
| `get_course_structure` | `tabId?` | Название курса, текущий юнит, хлебные крошки, вкладки курса и список юнитов. |
| `get_test_problems` | `tabId?`, `includeRawText?` | Полная выгрузка всех тестовых блоков, вопросов, формул, таблиц (структура + Markdown), метаданных изображений (URL, alt, подписи), вариантов, ответов, подсказок и баллов. |
| `get_problem_images` | `tabId?`, `problemId?`, `maxImages?` | Загружает изображения из заданий через авторизованную сессию Chrome (с fallback через Service Worker при CORS) и возвращает их как MCP `image` content + метаданные. |
| `get_test_status` | `tabId?` | Краткая сводка по тесту: кол-во заданий/вопросов, статусы, баллы, попытки, дедлайн. |

### Взаимодействие с тестами

| Инструмент | Параметры | Описание |
| --- | --- | --- |
| `set_test_answers` | `tabId?`, `problemId?`, `answers[]` | Заполняет ответы в задании без отправки на проверку. Поддерживает выбор по тексту/значению (`value`) или по 1-based индексу (`optionIndex` / `optionIndices`). |
| `submit_test_problem` | `tabId?`, `problemId?`, `action?`, `waitForResultMs?` | Нажимает кнопку действия: `check` (Проверить/Отправить), `save` (Сохранить), `reset` (Сбросить), `hint` (Подсказка), `show_answer` (Показать ответ). После клика возвращает обновлённый статус и баллы (`updatedProblem`). |
| `navigate_course_unit` | `tabId?`, `direction?`, `unitIndex?` | Переходит к следующему/предыдущему юниту (`"next"` / `"previous"`) или к конкретному юниту по 0-based `unitIndex`. |

#### Пример вызова `set_test_answers`

```json
{
  "problemId": "block-v1:UNI+COURSE+type@problem+block@p1",
  "answers": [
    { "questionIndex": 1, "value": "O(n^2)" },
    { "questionIndex": 2, "value": ["Список", "Очередь"] },
    { "questionIndex": 3, "value": 42 }
  ]
}
```

#### Пример вызова `set_test_answers` (таблица соответствий `matching_table`)

```json
{
  "problemId": "block-v1:UNI+COURSE+type@problem+block@mt1",
  "answers": [
    {
      "questionIndex": 1,
      "matches": {
        "1 уровень": ["санинструктор", "отдельный медицинский батальон"],
        "2 уровень": ["лечебные учреждения ЦВО", "лечебные учреждения ЮВО"]
      }
    }
  ]
}
```

### Поддерживаемые типы вопросов

- `single_choice` (`input[type="radio"]`)
- `multiple_choice` (`input[type="checkbox"]`)
- `dropdown` (`<select>`)
- `text_input` (`input[type="text"]`)
- `numerical_input` (`.numerical-input`, `.formula-input`, `input[type="number"]`)
- `open_response` (`<textarea>`)
- `matching_table` (`MatchingTableVueApp` / `table.matching-table` — чтение ячеек/вариантов и перетаскивание карточек)
- `drag_and_drop` (чтение текста и структуры блока)

## Безопасность и приватность

- WebSocket-мост по умолчанию слушает **только `127.0.0.1`** и недоступен из внешней сети.
- Права расширения (`host_permissions`) ограничены исключительно доменами `https://openedu.ru/*` и `https://*.openedu.ru/*`.
- Данные вкладок не отправляются на сторонние серверы — обмен происходит только локально между Chrome и вашим MCP-клиентом.
- При необходимости можно включить авторизацию по общему токену (`OPENEDU_MCP_TOKEN`).

## Структура проекта

```text
openedu-mcp/
├── chrome-extension/          # Chrome-расширение (Manifest V3, без сборки)
│   ├── manifest.json
│   ├── icons/                 # Иконки расширения (16, 48, 128 px)
│   └── src/
│       ├── background.js      # Service Worker: WebSocket-клиент, heartbeat, RPC
│       ├── extractor.js       # Парсер и контроллер DOM Open edX / openedu.ru
│       └── popup/             # Popup-интерфейс статуса, настроек и проверки вкладки
├── mcp-server/                # Локальный Node.js MCP-сервер (ESM)
│   ├── package.json
│   ├── src/
│   │   ├── index.js           # Точка входа MCP-сервера (stdio)
│   │   ├── ws-bridge.js       # Локальный WebSocket-мост
│   │   └── tools.js           # Регистрация MCP-инструментов (Zod-схемы)
│   └── test/
│       ├── ws-bridge.test.js  # Тесты WebSocket-моста и авторизации
│       └── extractor.test.js  # Тесты парсинга, заполнения, отправки и навигации
└── .github/workflows/ci.yml   # GitHub Actions CI
```

## Разработка и тестирование

Запуск автотестов (`node:test` + `jsdom`):

```bash
cd mcp-server
npm test
```

Также в popup-окне расширения в Chrome есть кнопка **«Проверить вкладку»** — она сразу показывает JSON-сводку по открытой странице теста на `openedu.ru`.

## Решение проблем

Запустите встроенный скрипт диагностики — он проверит версию Node.js, установленные зависимости, целостность и синтаксис расширения, занятость порта `8765`, конфиг Antigravity и выполнит smoke-тест MCP `stdio` (`tools/list`), а также выведет готовый JSON-фрагмент для `mcp_config.json`:

```bash
cd mcp-server
npm run diagnose
```

Чтобы дополнительно проверить реальное подключение Chrome-расширения (при остановленном MCP-клиенте):

```bash
npm run diagnose -- --wait-ext
```

- **На иконке расширения нет бейджа `ON`**: убедитесь, что MCP-клиент запустил `mcp-server`, проверьте адрес `ws://127.0.0.1:8765` в popup расширения и нажмите **«Переподключить»**.
- **Ошибка `EADDRINUSE` на порту `8765`**: порт занят другим процессом `node` — завершите старый процесс или укажите другой порт через `OPENEDU_MCP_PORT` и в настройках расширения.
- **После обновления кода в Antigravity не видны новые инструменты**: перезапустите сервер в **Customizations → Installed → MCP Servers → `⋮` → Restart** (или перезапустите Antigravity) и откройте новый чат; в Chrome нажмите ↻ у расширения на `chrome://extensions/`.

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
