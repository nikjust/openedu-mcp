import { z } from 'zod';

/**
 * Format tool result payload as MCP text content.
 * @param {unknown} payload
 */
function jsonResult(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

/**
 * Format tool error result for MCP.
 * @param {unknown} err
 */
function errorResult(err) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: `Error: ${message}`,
      },
    ],
  };
}

/**
 * Register all read-only OpenEdu MCP tools on the given McpServer instance.
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server
 * @param {import('./ws-bridge.js').ExtensionBridge} bridge
 */
export function registerOpenEduTools(server, bridge) {
  server.tool(
    'get_connection_status',
    'Проверить статус подключения Chrome-расширения OpenEdu MCP к локальному серверу.',
    {},
    async () => {
      return jsonResult(bridge.getStatus());
    }
  );

  server.tool(
    'list_openedu_tabs',
    'Получить список всех открытых вкладок Chrome с сайтом openedu.ru (tabId, title, url, active).',
    {},
    async () => {
      try {
        const data = await bridge.call('list_openedu_tabs');
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'get_course_structure',
    'Получить структуру открытой страницы курса на openedu.ru: название курса, раздел, подраздел, текущий юнит, хлебные крошки и список доступных юнитов/вкладок.',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
    },
    async ({ tabId }) => {
      try {
        const data = await bridge.call('get_course_structure', { tabId });
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'get_test_problems',
    'Извлечь все тестовые задания и вопросы с открытой страницы openedu.ru (включая вложенные Open edX iframe): тексты вопросов, формулы, таблицы (структура + Markdown), метаданные изображений (URL, alt, подписи), типы заданий, варианты ответов, выбранные/введённые ответы, подсказки, пояснения и статус проверки/баллы.',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
      includeRawText: z
        .boolean()
        .optional()
        .default(true)
        .describe('Включать ли полный очищенный текст каждого блока задания (полезно для нестандартных XBlock).'),
    },
    async ({ tabId, includeRawText }) => {
      try {
        const data = await bridge.call('get_test_problems', {
          tabId,
          includeRawText,
        });
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'get_test_status',
    'Получить краткую сводку по тесту на открытой странице openedu.ru: количество заданий и вопросов, статусы (отвечено/верно/неверно), набранные баллы, оставшиеся попытки и дедлайн (если отображается).',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
    },
    async ({ tabId }) => {
      try {
        const data = await bridge.call('get_test_status', { tabId });
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'set_test_answers',
    'Выбрать или ввести ответы в тестовом задании на openedu.ru (radio, checkbox, dropdown, text/numerical input, textarea, matching_table — таблицы соответствий MatchingTableVueApp) без отправки на проверку.',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
      problemId: z
        .string()
        .optional()
        .describe('ID задания (problemId из get_test_problems). Если не указан, выбирается первое задание на странице.'),
      answers: z
        .array(
          z.object({
            questionIndex: z
              .number()
              .int()
              .positive()
              .describe('Порядковый номер вопроса внутри задания (1-based, как в get_test_problems).'),
            value: z
              .union([
                z.string(),
                z.number(),
                z.array(z.union([z.string(), z.number()])),
                z.record(z.string(), z.union([z.string(), z.array(z.string())])),
              ])
              .optional()
              .describe(
                'Значение ответа: текст или value варианта (radio/dropdown), массив значений (checkbox/нескольких полей), строка или число (text/numerical/textarea), либо объект-словарь { "rowLabel или cellId": "Ответ" | ["Ответ 1", "Ответ 2"] } (или JSON-строка) для matching_table.'
              ),
            matches: z
              .record(z.string(), z.union([z.string(), z.array(z.string())]))
              .optional()
              .describe(
                'Альтернатива value для matching_table: словарь { "rowLabel или cellId": "Ответ" | ["Ответ 1", "Ответ 2"] }.'
              ),
            optionIndex: z
              .number()
              .int()
              .positive()
              .optional()
              .describe('Альтернатива value: 1-based номер варианта ответа для single_choice или dropdown.'),
            optionIndices: z
              .array(z.number().int().positive())
              .optional()
              .describe('Альтернатива value: массив 1-based номеров вариантов для multiple_choice.'),
          })
        )
        .min(1)
        .describe('Список ответов для заполнения.'),
    },
    async ({ tabId, problemId, answers }) => {
      try {
        const data = await bridge.call('set_test_answers', {
          tabId,
          problemId,
          answers,
        });
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'submit_test_problem',
    'Нажать кнопку действия в тестовом задании на openedu.ru: "check" (Проверить/Отправить), "save" (Сохранить), "reset" (Сбросить), "hint" (Подсказка) или "show_answer" (Показать ответ). После нажатия возвращает обновлённый статус и баллы задания.',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
      problemId: z
        .string()
        .optional()
        .describe('ID задания (problemId из get_test_problems). Если не указан, выбирается первое задание на странице.'),
      action: z
        .enum(['check', 'save', 'reset', 'hint', 'show_answer'])
        .optional()
        .default('check')
        .describe('Действие: check (Проверить), save (Сохранить), reset (Сбросить), hint (Подсказка), show_answer (Показать ответ).'),
      waitForResultMs: z
        .number()
        .int()
        .min(0)
        .max(10000)
        .optional()
        .default(2000)
        .describe('Сколько миллисекунд подождать после клика перед повторным чтением статуса/баллов задания (по умолчанию 2000 мс).'),
    },
    async ({ tabId, problemId, action, waitForResultMs }) => {
      try {
        const data = await bridge.call(
          'submit_test_problem',
          { tabId, problemId, action, waitForResultMs },
          Math.max(15000, waitForResultMs + 10000)
        );
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'navigate_course_unit',
    'Перейти к следующему/предыдущему юниту или к конкретному юниту по индексу на странице курса openedu.ru.',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
      direction: z
        .enum(['next', 'previous'])
        .optional()
        .describe('Направление перехода: "next" (Далее) или "previous" (Назад).'),
      unitIndex: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('0-based индекс юнита из списка units в get_course_structure (имеет приоритет над direction).'),
    },
    async ({ tabId, direction, unitIndex }) => {
      if (direction === undefined && unitIndex === undefined) {
        return errorResult('Необходимо указать direction ("next" | "previous") или unitIndex.');
      }
      try {
        const data = await bridge.call('navigate_course_unit', {
          tabId,
          direction,
          unitIndex,
        });
        return jsonResult(data);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'get_problem_images',
    'Загрузить изображения из тестовых заданий на открытой странице openedu.ru (с учётом авторизованной сессии Chrome) и вернуть их вместе с метаданными в формате MCP image content для визуального анализа.',
    {
      tabId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID вкладки Chrome из list_openedu_tabs. Если не указан, используется активная вкладка openedu.ru.'),
      problemId: z
        .string()
        .optional()
        .describe('ID задания (problemId из get_test_problems). Если не указан, собираются изображения со всех заданий на странице.'),
      maxImages: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .default(6)
        .describe('Максимальное количество изображений для загрузки за один вызов (1–12, по умолчанию 6).'),
    },
    async ({ tabId, problemId, maxImages }) => {
      try {
        const result = await bridge.call(
          'get_problem_images',
          { tabId, problemId, maxImages },
          30000
        );

        const images = Array.isArray(result.images) ? result.images : [];
        const metadata = images.map(({ data, ...rest }) => ({
          ...rest,
          loaded: Boolean(data),
        }));

        const content = [
          {
            type: 'text',
            text: JSON.stringify(
              {
                tab: result.tab,
                totalImages: metadata.length,
                images: metadata,
              },
              null,
              2
            ),
          },
        ];

        for (const img of images) {
          if (img.data && img.mimeType) {
            content.push({
              type: 'image',
              data: img.data,
              mimeType: img.mimeType,
            });
          }
        }

        return { content };
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}
