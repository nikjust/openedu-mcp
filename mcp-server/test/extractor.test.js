import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extractorCode = fs.readFileSync(
  path.resolve(__dirname, '../../chrome-extension/src/extractor.js'),
  'utf8'
);

function createExtractorEnv(html, url = 'https://courses.openedu.ru/courses/course-v1:TEST+CS101+2026/courseware/w1/u1/') {
  const dom = new JSDOM(html, { url, runScripts: 'dangerously' });
  dom.window.eval(extractorCode);
  return {
    dom,
    extractor: dom.window.__openEduMcpExtractor,
  };
}

test('extractCourseStructure parses Open edX course title, breadcrumbs, and sequence units', () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <head><title>Тест 1 | OpenEdu</title></head>
      <body>
        <header><span class="course-name">Алгоритмы и структуры данных</span></header>
        <nav aria-label="Breadcrumb">
          <ol class="breadcrumbs">
            <li>Курс</li>
            <li>Неделя 1</li>
            <li>Контрольный тест</li>
          </ol>
        </nav>
        <ol id="sequence-list">
          <li><button class="seq_video complete" data-page-title="Лекция 1">Лекция 1</button></li>
          <li><button class="seq_problem active" aria-selected="true" data-page-title="Тест по неделе 1">Тест по неделе 1</button></li>
        </ol>
        <h2 class="unit-title">Тест по неделе 1</h2>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const structure = extractor.extractCourseStructure(dom.window.document);

  assert.equal(structure.courseTitle, 'Алгоритмы и структуры данных');
  assert.equal(structure.currentUnit, 'Тест по неделе 1');
  assert.deepEqual([...structure.breadcrumbs], ['Курс', 'Неделя 1', 'Контрольный тест']);
  assert.equal(structure.units.length, 2);
  assert.equal(structure.units[0].completed, true);
  assert.equal(structure.units[1].active, true);
  assert.equal(structure.units[1].title, 'Тест по неделе 1');
});

test('extractTestProblems parses radio, checkbox, dropdown, numeric input, MathJax, hints, and status', () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <body>
        <div class="xblock-student_view-problem" data-usage-id="block-v1:TEST+CS101+type@problem+block@p1">
          <h3 class="hd problem-header">Задача 1. Сложность алгоритмов</h3>
          <div class="problem-progress">1/2 балла (оценивается)</div>
          <div class="problem">
            <div>
              <p>Оцените асимптотику функции <script type="math/tex">f(n) = n^2 + 3n</script><span class="MathJax_Preview">f(n)</span>.</p>

              <div class="wrapper-problem-response">
                <fieldset>
                  <legend class="response-fieldset-legend">Выберите верный класс сложности:</legend>
                  <div class="field">
                    <label class="choicegroup_correct">
                      <input type="radio" name="q1" value="a" checked /> O(n^2)
                    </label>
                  </div>
                  <div class="field">
                    <label>
                      <input type="radio" name="q1" value="b" /> O(n log n)
                    </label>
                  </div>
                </fieldset>
                <span class="status correct">Верно</span>
              </div>

              <div class="wrapper-problem-response">
                <fieldset>
                  <legend class="response-fieldset-legend">Отметьте все линейные структуры данных:</legend>
                  <div class="field">
                    <label><input type="checkbox" name="q2" value="list" checked /> Список</label>
                  </div>
                  <div class="field">
                    <label><input type="checkbox" name="q2" value="queue" checked /> Очередь</label>
                  </div>
                  <div class="field">
                    <label><input type="checkbox" name="q2" value="tree" /> Дерево</label>
                  </div>
                </fieldset>
                <span class="status incorrect">Неверно</span>
              </div>

              <div class="wrapper-problem-response numerical-input">
                <label for="num1">Введите значение log2(16):</label>
                <input id="num1" type="text" value="4" />
              </div>

              <div class="wrapper-problem-response">
                <label for="dd1">Выберите структуру LIFO:</label>
                <select id="dd1">
                  <option value="">Выберите вариант</option>
                  <option value="stack" selected>Стек</option>
                  <option value="heap">Куча</option>
                </select>
              </div>
            </div>
            <div class="submission-feedback">Использовано попыток: 1 из 3</div>
            <div class="problem-hint">Подсказка: старший член полинома определяет асимптотику.</div>
          </div>
        </div>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const extracted = extractor.extractTestProblems(dom.window.document);

  assert.equal(extracted.problems.length, 1);
  const p = extracted.problems[0];
  assert.equal(p.problemId, 'block-v1:TEST+CS101+type@problem+block@p1');
  assert.equal(p.title, 'Задача 1. Сложность алгоритмов');
  assert.equal(p.progress, '1/2 балла (оценивается)');
  assert.equal(p.attempts, 'Использовано попыток: 1 из 3');
  assert.equal(p.overallStatus, 'partially_correct');
  assert.match(p.introText, /\$f\(n\) = n\^2 \+ 3n\$/);
  assert.deepEqual([...p.hints], ['Подсказка: старший член полинома определяет асимптотику.']);

  assert.equal(p.questions.length, 4);

  // Q1: single_choice
  assert.equal(p.questions[0].type, 'single_choice');
  assert.equal(p.questions[0].currentAnswer, 'O(n^2)');
  assert.equal(p.questions[0].status, 'correct');
  assert.equal(p.questions[0].options[0].correctness, 'correct');

  // Q2: multiple_choice
  assert.equal(p.questions[1].type, 'multiple_choice');
  assert.deepEqual([...p.questions[1].currentAnswer], ['Список', 'Очередь']);
  assert.equal(p.questions[1].status, 'incorrect');

  // Q3: numerical_input
  assert.equal(p.questions[2].type, 'numerical_input');
  assert.equal(p.questions[2].currentAnswer, '4');

  // Q4: dropdown
  assert.equal(p.questions[3].type, 'dropdown');
  assert.equal(p.questions[3].currentAnswer, 'Стек');

  const summary = extractor.summarizeTestStatus([extracted]);
  assert.equal(summary.totalProblems, 1);
  assert.equal(summary.totalQuestions, 4);
  assert.equal(summary.answeredQuestions, 4);
  assert.equal(summary.unansweredQuestions, 0);
  assert.equal(summary.problemStatusCounts.partially_correct, 1);
});

test('setTestAnswers fills radio, checkbox, numeric input, dropdown, textarea and fires change events', async () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <body>
        <div class="xblock-student_view-problem" data-usage-id="block-v1:TEST+CS101+type@problem+block@solve1">
          <h3 class="hd problem-header">Задача 2</h3>
          <div class="problem">
            <div>
              <div class="wrapper-problem-response">
                <fieldset>
                  <label><input type="radio" name="r1" value="v1" /> Вариант А</label>
                  <label><input type="radio" name="r1" value="v2" /> Вариант Б</label>
                </fieldset>
              </div>
              <div class="wrapper-problem-response">
                <fieldset>
                  <label><input type="checkbox" name="c1" value="x" checked /> Один</label>
                  <label><input type="checkbox" name="c1" value="y" /> Два</label>
                  <label><input type="checkbox" name="c1" value="z" /> Три</label>
                </fieldset>
              </div>
              <div class="wrapper-problem-response numerical-input">
                <input id="n1" type="text" value="" />
              </div>
              <div class="wrapper-problem-response">
                <select id="s1">
                  <option value="">Выберите...</option>
                  <option value="opt1">Альфа</option>
                  <option value="opt2">Бета</option>
                </select>
              </div>
              <div class="wrapper-problem-response">
                <textarea id="t1"></textarea>
              </div>
            </div>
            <div class="action">
              <button class="submit btn-brand" type="button" disabled>Отправить</button>
              <button class="save" type="button">Сохранить</button>
              <button class="reset" type="button" disabled>Сбросить</button>
            </div>
          </div>
        </div>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const doc = dom.window.document;

  let changeEvents = 0;
  let checkboxClickEvents = 0;
  const submitBtn = doc.querySelector('button.submit');
  doc.addEventListener('change', () => {
    changeEvents += 1;
  });
  doc.addEventListener('click', (e) => {
    if (e.target && e.target.type === 'checkbox') {
      checkboxClickEvents += 1;
      submitBtn.disabled = false;
    }
  });

  const res = await extractor.setTestAnswers(doc, {
    problemId: 'block-v1:TEST+CS101+type@problem+block@solve1',
    answers: [
      { questionIndex: 1, value: 'Вариант Б' },
      { questionIndex: 2, value: ['Два', 'Три'] },
      { questionIndex: 3, value: 42 },
      { questionIndex: 4, value: 'Бета' },
      { questionIndex: 5, value: 'Развёрнутый ответ' },
    ],
  });

  assert.equal(res.found, true);
  assert.equal(res.results.length, 5);
  assert.ok(res.results.every((r) => r.applied === true));
  assert.ok(changeEvents >= 5);
  assert.ok(checkboxClickEvents >= 1, 'checkboxes should receive native click events so Open edX enables Submit');
  assert.equal(submitBtn.disabled, false);

  // Verify extracted state reflects new answers
  const after = extractor.extractTestProblems(doc, { includeRawText: false });
  const qs = after.problems[0].questions;
  assert.equal(qs[0].currentAnswer, 'Вариант Б');
  assert.deepEqual([...qs[1].currentAnswer], ['Два', 'Три']);
  assert.equal(qs[2].currentAnswer, '42');
  assert.equal(qs[3].currentAnswer, 'Бета');
  assert.equal(qs[4].currentAnswer, 'Развёрнутый ответ');

  // Test submitTestProblem
  let submitClicked = false;
  doc.querySelector('button.submit').addEventListener('click', () => {
    submitClicked = true;
  });

  const submitRes = extractor.submitTestProblem(doc, {
    problemId: 'block-v1:TEST+CS101+type@problem+block@solve1',
    action: 'check',
  });
  assert.equal(submitRes.clicked, true);
  assert.equal(submitRes.buttonText, 'Отправить');
  assert.equal(submitClicked, true);

  // Disabled button should not click
  const resetRes = extractor.submitTestProblem(doc, {
    problemId: 'block-v1:TEST+CS101+type@problem+block@solve1',
    action: 'reset',
  });
  assert.equal(resetRes.clicked, false);
  assert.equal(resetRes.disabled, true);
});

test('navigateCourseUnit clicks next/previous and unitIndex controls', () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <body>
        <ol id="sequence-list">
          <li><button data-page-title="Юнит 1">1</button></li>
          <li><button data-page-title="Юнит 2">2</button></li>
        </ol>
        <button class="sequence-nav-button button-previous" disabled>Назад</button>
        <button class="sequence-nav-button button-next">Далее</button>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const doc = dom.window.document;

  const clicked = [];
  doc.querySelector('.button-next').addEventListener('click', () => clicked.push('next'));
  doc.querySelectorAll('#sequence-list button')[1].addEventListener('click', () => clicked.push('unit-1'));

  const nextRes = extractor.navigateCourseUnit(doc, { direction: 'next' });
  assert.equal(nextRes.navigated, true);

  const prevRes = extractor.navigateCourseUnit(doc, { direction: 'previous' });
  assert.equal(prevRes.navigated, false);
  assert.equal(prevRes.disabled, true);

  const unitRes = extractor.navigateCourseUnit(doc, { unitIndex: 1 });
  assert.equal(unitRes.navigated, true);
  assert.equal(unitRes.buttonText, 'Юнит 2');

  assert.deepEqual(clicked, ['next', 'unit-1']);
});

test('extractTestProblems and setTestAnswers support MatchingTableVueApp', async () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <body>
        <div class="xblock-student_view-problem" data-usage-id="block-v1:TEST+MT+type@problem+block@mt1">
          <h3 class="hd problem-header">.</h3>
          <div class="problem-progress">0.0/4.0 points (graded)</div>
          <div class="problem">
            <div>
              <div class="adv-app" data-type="MatchingTableVueApp">
                <div>
                  <div><p>Распределите элементы по уровням.</p></div>
                  <table class="matching-table">
                    <tr>
                      <td class="conf-text conf-header"><div class="answer"><p>Уровень</p></div></td>
                      <td class="conf-text conf-header"><div class="answer"><p>Элементы</p></div></td>
                    </tr>
                    <tr>
                      <td class="conf-text conf-header"><div class="answer"><p>1 уровень</p></div></td>
                      <td id="cell_1" capacity="" data-problem-type="answers" class="conf-answers-place conf-inputable input-place" tabindex="0"></td>
                    </tr>
                    <tr>
                      <td class="conf-text conf-header"><div class="answer"><p>2 уровень</p></div></td>
                      <td id="cell_2" capacity="" data-problem-type="answers" class="conf-answers-place conf-inputable input-place" tabindex="0"></td>
                    </tr>
                  </table>
                  <div>
                    <div data-problem-type="answers" class="answers" tabindex="0">
                      <div id="ans_a" data-problem-type="answer" class="answer" tabindex="0"><p>Элемент А</p></div>
                      <div id="ans_b" data-problem-type="answer" class="answer" tabindex="0"><p>Элемент Б</p></div>
                      <div id="ans_c" data-problem-type="answer" class="answer" tabindex="0"><p>Элемент В</p></div>
                    </div>
                  </div>
                </div>
              </div>
              <div style="display: none">
                <div class="wrapper-problem-response">
                  <div class="capa_inputtype textline">
                    <input type="text" name="input_mt1_2_1" value="" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const doc = dom.window.document;

  // Simulate MatchingTableVueApp drag handler (mousedown on card -> mouseup on dropzone)
  let draggingCard = null;
  const syncInput = () => {
    const payload = { answer: {} };
    for (const td of doc.querySelectorAll('td.conf-answers-place')) {
      payload.answer[td.id] = Array.from(td.querySelectorAll('[data-problem-type="answer"]')).map((el) => el.id);
    }
    doc.querySelector('input[name="input_mt1_2_1"]').value = JSON.stringify(payload);
  };
  doc.addEventListener('mousedown', (e) => {
    const card = e.target.closest('[data-problem-type="answer"]');
    if (card) draggingCard = card;
  });
  doc.addEventListener('mouseup', (e) => {
    const zone = e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-problem-type="answers"]') : null;
    if (draggingCard && zone) {
      zone.appendChild(draggingCard);
      syncInput();
    }
    draggingCard = null;
  });

  // 1. Test extraction before solving
  const before = extractor.extractTestProblems(doc, { includeRawText: false });
  assert.equal(before.problems.length, 1);
  const q = before.problems[0].questions[0];
  assert.equal(q.type, 'matching_table');
  assert.equal(q.prompt, 'Распределите элементы по уровням.');
  assert.deepEqual([...q.tableHeaders], ['Уровень', 'Элементы']);
  assert.equal(q.cells.length, 2);
  assert.equal(q.cells[0].rowLabel, '1 уровень');
  assert.equal(q.options.length, 3);
  assert.equal(q.currentAnswer, null);

  // 2. Test solving with multiple answers per cell
  const solveRes = await extractor.setTestAnswers(doc, {
    problemId: 'block-v1:TEST+MT+type@problem+block@mt1',
    answers: [
      {
        questionIndex: 1,
        matches: {
          '1 уровень': ['Элемент А', 'Элемент Б'],
          '2 уровень': 'ans_c',
        },
      },
    ],
  });

  assert.equal(solveRes.found, true);
  assert.equal(solveRes.results[0].applied, true);
  assert.deepEqual(JSON.parse(solveRes.results[0].hiddenInputValue), {
    answer: {
      cell_1: ['ans_a', 'ans_b'],
      cell_2: ['ans_c'],
    },
  });

  // 3. Verify re-extraction reflects placed cards
  const after = extractor.extractTestProblems(doc, { includeRawText: false });
  const qAfter = after.problems[0].questions[0];
  assert.deepEqual([...qAfter.currentAnswer['1 уровень']], ['Элемент А', 'Элемент Б']);
  assert.deepEqual([...qAfter.currentAnswer['2 уровень']], ['Элемент В']);
});

test('extractTestProblems extracts images, figures, tables, and option images', () => {
  const html = `
    <!DOCTYPE html>
    <html>
      <body>
        <div class="xblock-student_view-problem" data-usage-id="block-v1:TEST+IMG+type@problem+block@imgtbl1">
          <h3 class="hd problem-header">Задача с рисунком и таблицей</h3>
          <div class="problem">
            <div>
              <p>Рассмотрите схему и таблицу ниже.</p>
              <figure>
                <img src="/asset-v1:TEST+IMG+type@asset+block@scheme.png" alt="Схема цепи" width="640" height="400" />
                <figcaption>Рис. 1. Электрическая цепь</figcaption>
              </figure>
              <table>
                <caption>Таблица параметров</caption>
                <thead>
                  <tr><th>Параметр</th><th>Значение</th></tr>
                </thead>
                <tbody>
                  <tr><td>U</td><td>12 В</td></tr>
                  <tr><td>R</td><td>4 Ом</td></tr>
                </tbody>
              </table>

              <div class="wrapper-problem-response">
                <fieldset>
                  <legend class="response-fieldset-legend">Какой график соответствует закону Ома?</legend>
                  <div class="field">
                    <label>
                      <input type="radio" name="g1" value="a" />
                      <img src="/asset-v1:TEST+IMG+type@asset+block@graph_a.png" alt="График А" />
                    </label>
                  </div>
                  <div class="field">
                    <label>
                      <input type="radio" name="g1" value="b" />
                      <img src="https://cdn.example.com/graph_b.png" alt="График Б" />
                    </label>
                  </div>
                </fieldset>
              </div>

              <div class="wrapper-problem-response">
                <table>
                  <thead>
                    <tr><th>Утверждение</th><th>Ответ</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Ток равен 3 А</td>
                      <td>
                        <select id="t_sel_1">
                          <option value="yes">Да</option>
                          <option value="no">Нет</option>
                        </select>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const doc = dom.window.document;
  const extracted = extractor.extractTestProblems(doc, { includeRawText: true });

  assert.equal(extracted.problems.length, 1);
  const p = extracted.problems[0];

  // Intro text preserves image marker and formatted table rows
  assert.match(p.introText, /\[Изображение: Схема цепи\]/);
  assert.match(p.introText, /Рис\. 1\. Электрическая цепь/);
  assert.match(p.introText, /U \| 12 В/);
  assert.match(p.introText, /R \| 4 Ом/);

  // Problem-level images (absolute URLs resolved)
  assert.equal(p.images.length, 3);
  assert.equal(
    p.images[0].src,
    'https://courses.openedu.ru/asset-v1:TEST+IMG+type@asset+block@scheme.png'
  );
  assert.equal(p.images[0].alt, 'Схема цепи');
  assert.equal(p.images[0].caption, 'Рис. 1. Электрическая цепь');
  assert.equal(p.images[0].width, 640);
  assert.equal(p.images[0].height, 400);
  assert.equal(p.images[2].src, 'https://cdn.example.com/graph_b.png');

  // Problem-level tables (both data table and input table)
  assert.equal(p.tables.length, 2);
  assert.equal(p.tables[0].caption, 'Таблица параметров');
  assert.deepEqual([...p.tables[0].headers], ['Параметр', 'Значение']);
  assert.equal(p.tables[0].hasInputs, false);
  assert.match(p.tables[0].markdown, /\| Параметр \| Значение \|/);
  assert.match(p.tables[0].markdown, /\| --- \| --- \|/);
  assert.match(p.tables[0].markdown, /\| U \| 12 В \|/);

  assert.equal(p.tables[1].hasInputs, true);

  // Question 1 options carry their images
  assert.equal(p.questions[0].type, 'single_choice');
  assert.equal(p.questions[0].options[0].images.length, 1);
  assert.equal(p.questions[0].options[0].images[0].alt, 'График А');
  assert.equal(p.questions[0].options[1].images[0].alt, 'График Б');

  // Question 2 carries the table
  assert.equal(p.questions[1].type, 'dropdown');
  assert.equal(p.questions[1].tables.length, 1);
  assert.equal(p.questions[1].tables[0].hasInputs, true);
});

test('getProblemImages returns base64 data for data URLs and fetched images', async () => {
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const html = `
    <!DOCTYPE html>
    <html>
      <body>
        <div class="xblock-student_view-problem" data-usage-id="block-v1:TEST+IMG+type@problem+block@p_img">
          <div class="problem">
            <div>
              <img src="data:image/png;base64,${pngBase64}" alt="Встроенная картинка" />
              <img src="/asset-v1:TEST+IMG+type@asset+block@fetched.png" alt="Загружаемая картинка" />
            </div>
          </div>
        </div>
      </body>
    </html>
  `;

  const { dom, extractor } = createExtractorEnv(html);
  const pngBytes = Buffer.from(pngBase64, 'base64');
  dom.window.fetch = async (url) => {
    assert.equal(url, 'https://courses.openedu.ru/asset-v1:TEST+IMG+type@asset+block@fetched.png');
    return {
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'image/png' : null) },
      arrayBuffer: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength),
    };
  };

  const result = await extractor.getProblemImages(dom.window.document, {
    problemId: 'block-v1:TEST+IMG+type@problem+block@p_img',
  });

  assert.equal(result.found, true);
  assert.equal(result.images.length, 2);
  assert.equal(result.images[0].alt, 'Встроенная картинка');
  assert.equal(result.images[0].mimeType, 'image/png');
  assert.equal(result.images[0].data, pngBase64);

  assert.equal(result.images[1].alt, 'Загружаемая картинка');
  assert.equal(result.images[1].mimeType, 'image/png');
  assert.equal(result.images[1].data, pngBase64);
  assert.equal(result.images[1].byteLength, pngBytes.byteLength);
});
