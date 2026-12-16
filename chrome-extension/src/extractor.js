(function (globalScope) {
  'use strict';

  /**
   * Normalize whitespace in extracted text while preserving paragraph breaks.
   * @param {string} str
   * @returns {string}
   */
  function normalizeText(str) {
    if (!str) return '';
    return str
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Extract readable text from an element without mutating the live DOM.
   * Preserves MathJax LaTeX expressions and removes duplicate assistive nodes.
   * @param {Element | null | undefined} el
   * @returns {string}
   */
  function extractCleanText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);

    // Replace MathJax TeX scripts with inline/display LaTeX markers
    const texScripts = clone.querySelectorAll('script[type^="math/tex"]');
    for (const script of texScripts) {
      const type = (script.getAttribute('type') || '').toLowerCase();
      const tex = (script.textContent || '').trim();
      const textNode = clone.ownerDocument.createTextNode(
        type.includes('mode=display') ? ` $$${tex}$$ ` : ` $${tex}$ `
      );
      script.replaceWith(textNode);
    }

    // Remove visual MathJax SVG/HTML duplicates if TeX scripts were present,
    // and strip hidden assistive/screen-reader duplicates and scripts/styles.
    const toRemove = clone.querySelectorAll(
      'style, noscript, script, mjx-assistive-mml, .MathJax_Preview, .MathJax_CHTML, .MathJax_SVG, .sr, .sr-only, .visually-hidden'
    );
    for (const node of toRemove) {
      node.remove();
    }

    return normalizeText(clone.textContent || '');
  }

  /**
   * Detect correctness status from an element's classes and status indicators.
   * @param {Element | null | undefined} el
   * @returns {'correct' | 'incorrect' | 'partially_correct' | 'unanswered' | 'unknown'}
   */
  function detectStatus(el) {
    if (!el) return 'unknown';
    const classStr = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    const statusEl = el.querySelector('.status, .indicator-container .status, [class*="status"]');
    const statusClasses = statusEl && typeof statusEl.className === 'string'
      ? statusEl.className.toLowerCase()
      : '';
    const statusText = statusEl ? normalizeText(statusEl.textContent || '').toLowerCase() : '';
    const combined = `${classStr} ${statusClasses} ${statusText}`;

    if (/(?:^|[\s_-])partially[_-]?correct(?:$|[\s_-])|частично/.test(combined)) return 'partially_correct';
    if (/(?:^|[\s_-])incorrect(?:$|[\s_-])|неверно|неправильно/.test(combined)) return 'incorrect';
    if (/(?:^|[\s_-])correct(?:$|[\s_-])|верно|правильно/.test(combined)) return 'correct';
    if (/(?:^|[\s_-])unanswered(?:$|[\s_-])|не отвечено|нет ответа/.test(combined)) return 'unanswered';
    return 'unknown';
  }

  /**
   * Find top-level elements matching any of the selectors without nested duplicates.
   * @param {Document | Element} root
   * @param {string[]} selectors
   * @returns {Element[]}
   */
  function queryTopLevelUnique(root, selectors) {
    const matched = [];
    const seen = new Set();
    for (const selector of selectors) {
      const nodes = root.querySelectorAll(selector);
      for (const node of nodes) {
        if (!seen.has(node)) {
          seen.add(node);
          matched.push(node);
        }
      }
    }
    return matched.filter((el) => !matched.some((other) => other !== el && other.contains(el)));
  }

  /**
   * Extract course structure, breadcrumbs, and sequence units from the document.
   * @param {Document} [doc]
   */
  function extractCourseStructure(doc = globalScope.document) {
    const firstText = (selectors) => {
      for (const sel of selectors) {
        const el = doc.querySelector(sel);
        if (el) {
          const txt = extractCleanText(el);
          if (txt) return txt;
        }
      }
      return null;
    };

    const courseTitle = firstText([
      '.course-name',
      '.course-title',
      '[data-testid="course-title"]',
      'header .course-header',
      '.navbar-brand .course-name',
      '.course-outline-title',
    ]);

    const currentUnit = firstText([
      '.unit-title',
      'h1.unit-title',
      'h2.unit-title',
      '[data-testid="unit-title"]',
      '#seq_content > h2',
      '.vert-mod > h2',
    ]);

    const breadcrumbs = [];
    const crumbNodes = doc.querySelectorAll(
      '.breadcrumbs li, nav[aria-label*="breadcrumb" i] li, .course-breadcrumb a, .course-breadcrumb span'
    );
    for (const node of crumbNodes) {
      const txt = extractCleanText(node);
      if (txt && !breadcrumbs.includes(txt)) {
        breadcrumbs.push(txt);
      }
    }

    const units = [];
    const unitSelectors = [
      '#sequence-list button',
      '#sequence-list a',
      '.sequence-navigation button',
      '.sequence-nav button',
      '[role="tablist"] [role="tab"]',
    ];
    let unitNodes = [];
    for (const sel of unitSelectors) {
      const found = Array.from(doc.querySelectorAll(sel));
      if (found.length > 0) {
        unitNodes = found;
        break;
      }
    }

    unitNodes.forEach((node, index) => {
      const title =
        normalizeText(
          node.getAttribute('data-page-title') ||
            node.getAttribute('title') ||
            node.getAttribute('aria-label') ||
            extractCleanText(node)
        ) || `Unit ${index + 1}`;
      const cls = (node.className || '').toString().toLowerCase();
      const active =
        cls.includes('active') ||
        node.getAttribute('aria-selected') === 'true' ||
        node.getAttribute('aria-current') === 'page';
      const completed =
        cls.includes('complete') ||
        Boolean(node.querySelector('.complete-checkmark, .fa-check, [class*="complete"]'));
      units.push({ index, title, active, completed });
    });

    const courseTabs = [];
    const tabNodes = doc.querySelectorAll('.course-tabs a, nav.course-tabs a, .course-tabs-navigation a');
    for (const tab of tabNodes) {
      const title = extractCleanText(tab);
      if (!title) continue;
      const cls = (tab.className || '').toString().toLowerCase();
      courseTabs.push({
        title,
        href: tab.getAttribute('href') || null,
        active: cls.includes('active') || tab.getAttribute('aria-current') === 'page',
      });
    }

    return {
      url: doc.location ? doc.location.href : '',
      isTopFrame: (() => {
        try {
          return globalScope.self === globalScope.top;
        } catch {
          return false;
        }
      })(),
      pageTitle: normalizeText(doc.title || ''),
      courseTitle,
      currentUnit,
      breadcrumbs,
      units,
      courseTabs,
    };
  }

  /**
   * Parse a single Open edX question / response wrapper.
   * @param {Element} wrapper
   * @param {number} index
   */
  function parseQuestionWrapper(wrapper, index) {
    const radios = Array.from(wrapper.querySelectorAll('input[type="radio"]'));
    const checkboxes = Array.from(wrapper.querySelectorAll('input[type="checkbox"]'));
    const select = wrapper.querySelector('select');
    const textarea = wrapper.querySelector('textarea');
    const textInputs = Array.from(
      wrapper.querySelectorAll(
        'input[type="text"], input[type="number"], input:not([type])'
      )
    );
    const isDragDrop = Boolean(
      wrapper.matches('[class*="drag-and-drop"]') ||
        wrapper.querySelector('[class*="drag-and-drop"], .drag-container')
    );

    let type = 'unknown';
    if (radios.length > 0) type = 'single_choice';
    else if (checkboxes.length > 0) type = 'multiple_choice';
    else if (select) type = 'dropdown';
    else if (textarea) type = 'open_response';
    else if (textInputs.length > 0) {
      const isNumeric =
        wrapper.classList.contains('numerical-input') ||
        wrapper.classList.contains('formula-input') ||
        Boolean(wrapper.querySelector('.numerical-input, .formula-input, input[type="number"]'));
      type = isNumeric ? 'numerical_input' : 'text_input';
    } else if (isDragDrop) {
      type = 'drag_and_drop';
    }

    // Extract prompt from legend, group label, or preceding paragraphs inside wrapper
    let prompt = '';
    const promptEl =
      wrapper.querySelector('legend.response-fieldset-legend') ||
      wrapper.querySelector('fieldset > legend') ||
      wrapper.querySelector('label.problem-group-label') ||
      wrapper.querySelector('.question-description') ||
      wrapper.querySelector('label[for]');

    if (promptEl && !promptEl.querySelector('input[type="radio"], input[type="checkbox"]')) {
      prompt = extractCleanText(promptEl);
    }

    if (!prompt) {
      const paragraphs = Array.from(wrapper.querySelectorAll(':scope > p, :scope > div > p'));
      if (paragraphs.length > 0) {
        prompt = normalizeText(paragraphs.map((p) => extractCleanText(p)).filter(Boolean).join('\n'));
      }
    }

    const options = [];
    let currentAnswer = null;

    if (type === 'single_choice' || type === 'multiple_choice') {
      const inputs = type === 'single_choice' ? radios : checkboxes;
      const selectedValues = [];

      for (const input of inputs) {
        const id = input.getAttribute('id');
        let labelEl = input.closest('label');
        if (!labelEl && id) {
          labelEl = wrapper.querySelector(`label[for="${CSS.escape ? CSS.escape(id) : id}"]`);
        }
        const fieldContainer = input.closest('.field, .choicegroup-option, label') || labelEl;
        const labelText = labelEl ? extractCleanText(labelEl) : input.value || '';
        const optStatus = detectStatus(fieldContainer);

        const opt = {
          value: input.value,
          label: labelText,
          selected: Boolean(input.checked),
        };
        if (optStatus !== 'unknown') {
          opt.correctness = optStatus;
        }
        options.push(opt);

        if (input.checked) {
          selectedValues.push(labelText || input.value);
        }
      }

      if (type === 'single_choice') {
        currentAnswer = selectedValues[0] ?? null;
      } else {
        currentAnswer = selectedValues;
      }
    } else if (type === 'dropdown' && select) {
      for (const optionEl of Array.from(select.options)) {
        const val = optionEl.value;
        const label = normalizeText(optionEl.textContent || '');
        if (!val && !optionEl.selected && /выберите|select/i.test(label)) {
          continue;
        }
        options.push({
          value: val,
          label,
          selected: Boolean(optionEl.selected),
        });
        if (optionEl.selected && val) {
          currentAnswer = label || val;
        }
      }
    } else if (type === 'open_response' && textarea) {
      currentAnswer = textarea.value ? textarea.value : null;
    } else if ((type === 'text_input' || type === 'numerical_input') && textInputs.length > 0) {
      if (textInputs.length === 1) {
        currentAnswer = textInputs[0].value ? textInputs[0].value : null;
      } else {
        currentAnswer = textInputs.map((inp) => inp.value || '');
      }
    }

    const feedbackNodes = wrapper.querySelectorAll('.message, .feedback, .response-feedback');
    const feedback = normalizeText(
      Array.from(feedbackNodes)
        .map((n) => extractCleanText(n))
        .filter(Boolean)
        .join('\n')
    );

    return {
      index,
      type,
      prompt: prompt || null,
      options: options.length > 0 ? options : undefined,
      currentAnswer,
      status: detectStatus(wrapper),
      feedback: feedback || null,
    };
  }

  /**
   * Find top-level problem containers in the document.
   * @param {Document} doc
   * @returns {Element[]}
   */
  function findProblemContainers(doc) {
    return queryTopLevelUnique(doc, [
      '.xblock-student_view-problem',
      '.problems-wrapper',
      'div.problem[data-content-id]',
      'div.problem',
      '.xblock-drag-and-drop-v2',
    ]);
  }

  /**
   * Compute canonical problemId for a problem container.
   * @param {Element} container
   * @param {number} idx
   */
  function getProblemId(container, idx) {
    const innerProblem = container.querySelector('.problem') || container;
    return (
      container.getAttribute('data-usage-id') ||
      container.getAttribute('data-block-id') ||
      innerProblem.getAttribute('data-problem-id') ||
      container.getAttribute('id') ||
      innerProblem.getAttribute('id') ||
      `problem-${idx + 1}`
    );
  }

  /**
   * Find individual question response wrappers inside a problem block.
   * @param {Element} innerProblem
   * @returns {Element[]}
   */
  function getResponseWrappers(innerProblem) {
    let responseWrappers = queryTopLevelUnique(innerProblem, [
      '.wrapper-problem-response',
      '.inputtype',
    ]);
    if (responseWrappers.length === 0) {
      responseWrappers = Array.from(innerProblem.querySelectorAll('fieldset'));
    }
    return responseWrappers;
  }

  /**
   * Extract all test problem blocks from the document.
   * @param {Document} [doc]
   * @param {{ includeRawText?: boolean }} [options]
   */
  function extractTestProblems(doc = globalScope.document, options = {}) {
    const includeRawText = options.includeRawText !== false;

    const problemContainers = findProblemContainers(doc);

    const problems = problemContainers.map((container, idx) => {
      const innerProblem = container.querySelector('.problem') || container;
      const problemId = getProblemId(container, idx);

      const titleEl =
        container.querySelector('.problem-header') ||
        container.querySelector('h3.hd') ||
        container.querySelector('h2.hd') ||
        container.querySelector('h3');
      const title = titleEl ? extractCleanText(titleEl) : `Задание ${idx + 1}`;

      const progressEl = container.querySelector('.problem-progress, .problem-score');
      const progress = progressEl ? extractCleanText(progressEl) : null;

      const attemptsEl = container.querySelector('.submission-feedback, .attempts');
      const attempts = attemptsEl ? extractCleanText(attemptsEl) : null;

      const dueDateEl = container.querySelector('.problem-due-date, .due-date');
      const dueDate = dueDateEl ? extractCleanText(dueDateEl) : null;

      // Extract introductory text paragraphs before response wrappers
      const introParts = [];
      const problemBody = innerProblem.querySelector(':scope > div') || innerProblem;
      for (const child of Array.from(problemBody.children)) {
        if (
          child.matches(
            '.wrapper-problem-response, .action, .notification, .problem-hint, .detailed-solution, .solution-span'
          )
        ) {
          continue;
        }
        if (child.matches('p, ul, ol, pre, blockquote, .problem-statement')) {
          const txt = extractCleanText(child);
          if (txt) introParts.push(txt);
        }
      }
      const introText = introParts.length > 0 ? introParts.join('\n') : null;

      // Find individual response wrappers
      const responseWrappers = getResponseWrappers(innerProblem);

      const questions = responseWrappers.map((w, qIdx) => parseQuestionWrapper(w, qIdx + 1));

      // If there's a single question with no own prompt, use introText as its prompt
      if (questions.length === 1 && !questions[0].prompt && introText) {
        questions[0].prompt = introText;
      }

      // Extract visible hints / solutions / explanations
      const hintNodes = container.querySelectorAll(
        '.problem-hint, .hint-text, .notification-hint, .detailed-solution, .solution-span'
      );
      const hints = [];
      for (const hNode of hintNodes) {
        const txt = extractCleanText(hNode);
        if (txt && !hints.includes(txt)) {
          hints.push(txt);
        }
      }

      // Compute overall problem status: aggregate question statuses first when present
      let overallStatus = 'unknown';
      if (questions.length > 0) {
        const statuses = questions.map((q) => q.status).filter((s) => s !== 'unknown');
        if (statuses.length > 0) {
          if (statuses.every((s) => s === 'correct')) overallStatus = 'correct';
          else if (statuses.some((s) => s === 'incorrect') && statuses.some((s) => s === 'correct')) {
            overallStatus = 'partially_correct';
          } else if (statuses.some((s) => s === 'partially_correct')) {
            overallStatus = 'partially_correct';
          } else if (statuses.some((s) => s === 'incorrect')) {
            overallStatus = 'incorrect';
          } else if (statuses.every((s) => s === 'unanswered')) {
            overallStatus = 'unanswered';
          }
        }
      }
      if (overallStatus === 'unknown') {
        overallStatus = detectStatus(innerProblem);
      }

      const result = {
        problemId,
        title,
        progress,
        attempts,
        dueDate,
        overallStatus,
        introText,
        questions,
        hints,
      };

      if (includeRawText) {
        result.rawText = extractCleanText(innerProblem);
      }

      return result;
    });

    return {
      frameUrl: doc.location ? doc.location.href : '',
      isTopFrame: (() => {
        try {
          return globalScope.self === globalScope.top;
        } catch {
          return false;
        }
      })(),
      problems,
    };
  }

  /**
   * Compute a lightweight test summary from extracted problem results.
   * @param {Array<{ problems: any[] }>} frameResults
   */
  function summarizeTestStatus(frameResults) {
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
   * Dispatch standard DOM input/change events so Open edX / Backbone / React detect updates.
   * @param {Element} el
   */
  function dispatchInputEvents(el) {
    const win = el.ownerDocument?.defaultView || globalScope;
    const Ev = win.Event || Event;
    el.dispatchEvent(new Ev('input', { bubbles: true }));
    el.dispatchEvent(new Ev('change', { bubbles: true }));
  }

  /**
   * Set value on input/textarea using the native property setter.
   * @param {HTMLInputElement | HTMLTextAreaElement} el
   * @param {string} value
   */
  function setNativeValue(el, value) {
    const win = el.ownerDocument?.defaultView || globalScope;
    const proto =
      el.tagName === 'TEXTAREA'
        ? win.HTMLTextAreaElement?.prototype
        : win.HTMLInputElement?.prototype;
    const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
    dispatchInputEvents(el);
    const Ev = win.Event || Event;
    el.dispatchEvent(new Ev('blur', { bubbles: true }));
  }

  /**
   * Resolve option label text for a radio/checkbox input.
   * @param {Element} wrapper
   * @param {HTMLInputElement} input
   */
  function getChoiceLabel(wrapper, input) {
    const id = input.getAttribute('id');
    let labelEl = input.closest('label');
    if (!labelEl && id) {
      labelEl = wrapper.querySelector(`label[for="${CSS.escape ? CSS.escape(id) : id}"]`);
    }
    return labelEl ? extractCleanText(labelEl) : input.value || '';
  }

  /**
   * Check whether a candidate string matches an option's value or label.
   * @param {string} target
   * @param {string} optValue
   * @param {string} optLabel
   */
  function matchesOption(target, optValue, optLabel) {
    const normTarget = normalizeText(String(target)).toLowerCase();
    return (
      String(optValue) === String(target) ||
      normalizeText(String(optValue)).toLowerCase() === normTarget ||
      normalizeText(String(optLabel)).toLowerCase() === normTarget
    );
  }

  /**
   * Find a specific problem container by problemId (or first container if problemId is omitted).
   * @param {Document} doc
   * @param {string | undefined} problemId
   */
  function resolveProblemContainer(doc, problemId) {
    const containers = findProblemContainers(doc);
    if (containers.length === 0) return null;

    if (!problemId) {
      return {
        container: containers[0],
        problemId: getProblemId(containers[0], 0),
      };
    }

    for (let i = 0; i < containers.length; i++) {
      const id = getProblemId(containers[i], i);
      if (id === problemId) {
        return { container: containers[i], problemId: id };
      }
    }
    return null;
  }

  /**
   * Fill/select answers in a test problem without submitting.
   * @param {Document} [doc]
   * @param {{ problemId?: string, answers: Array<{ questionIndex: number, value?: any, optionIndex?: number, optionIndices?: number[] }> }} [options]
   */
  function setTestAnswers(doc = globalScope.document, options = {}) {
    const frameUrl = doc.location ? doc.location.href : '';
    const resolved = resolveProblemContainer(doc, options.problemId);
    if (!resolved) {
      return { found: false, frameUrl };
    }

    const { container, problemId } = resolved;
    const innerProblem = container.querySelector('.problem') || container;
    const wrappers = getResponseWrappers(innerProblem);
    const answers = Array.isArray(options.answers) ? options.answers : [];
    const results = [];

    for (const item of answers) {
      const qIndex = Number(item.questionIndex);
      if (!Number.isInteger(qIndex) || qIndex < 1 || qIndex > wrappers.length) {
        results.push({
          questionIndex: item.questionIndex,
          applied: false,
          error: `Вопрос #${item.questionIndex} не найден (доступно вопросов: ${wrappers.length})`,
        });
        continue;
      }

      const wrapper = wrappers[qIndex - 1];
      const radios = Array.from(wrapper.querySelectorAll('input[type="radio"]'));
      const checkboxes = Array.from(wrapper.querySelectorAll('input[type="checkbox"]'));
      const select = wrapper.querySelector('select');
      const textarea = wrapper.querySelector('textarea');
      const textInputs = Array.from(
        wrapper.querySelectorAll('input[type="text"], input[type="number"], input:not([type])')
      );

      if (radios.length > 0) {
        let targetRadio = null;
        if (Number.isInteger(item.optionIndex) && item.optionIndex >= 1 && item.optionIndex <= radios.length) {
          targetRadio = radios[item.optionIndex - 1];
        } else if (item.value !== undefined && item.value !== null) {
          targetRadio = radios.find((r) => matchesOption(item.value, r.value, getChoiceLabel(wrapper, r)));
        }

        if (!targetRadio) {
          results.push({
            questionIndex: qIndex,
            type: 'single_choice',
            applied: false,
            error: `Вариант ответа "${item.value ?? item.optionIndex}" не найден`,
          });
          continue;
        }

        targetRadio.checked = true;
        targetRadio.click();
        dispatchInputEvents(targetRadio);
        results.push({
          questionIndex: qIndex,
          type: 'single_choice',
          applied: true,
          selectedValue: getChoiceLabel(wrapper, targetRadio) || targetRadio.value,
        });
      } else if (checkboxes.length > 0) {
        const selectedLabels = [];
        const indicesSet = Array.isArray(item.optionIndices)
          ? new Set(item.optionIndices.map((n) => Number(n)))
          : null;
        const valuesList = Array.isArray(item.value)
          ? item.value
          : item.value !== undefined && item.value !== null
            ? [item.value]
            : [];

        checkboxes.forEach((cb, idx) => {
          const label = getChoiceLabel(wrapper, cb);
          const shouldCheck = indicesSet
            ? indicesSet.has(idx + 1)
            : valuesList.some((v) => matchesOption(v, cb.value, label));

          if (cb.checked !== shouldCheck) {
            cb.checked = shouldCheck;
            dispatchInputEvents(cb);
          }
          if (shouldCheck) {
            selectedLabels.push(label || cb.value);
          }
        });

        results.push({
          questionIndex: qIndex,
          type: 'multiple_choice',
          applied: true,
          selectedValue: selectedLabels,
        });
      } else if (select) {
        const opts = Array.from(select.options);
        let targetOpt = null;
        if (Number.isInteger(item.optionIndex) && item.optionIndex >= 1 && item.optionIndex <= opts.length) {
          targetOpt = opts[item.optionIndex - 1];
        } else if (item.value !== undefined && item.value !== null) {
          targetOpt = opts.find((o) => matchesOption(item.value, o.value, o.textContent || ''));
        }

        if (!targetOpt) {
          results.push({
            questionIndex: qIndex,
            type: 'dropdown',
            applied: false,
            error: `Опция списка "${item.value ?? item.optionIndex}" не найдена`,
          });
          continue;
        }

        select.value = targetOpt.value;
        targetOpt.selected = true;
        dispatchInputEvents(select);
        results.push({
          questionIndex: qIndex,
          type: 'dropdown',
          applied: true,
          selectedValue: normalizeText(targetOpt.textContent || '') || targetOpt.value,
        });
      } else if (textarea) {
        const strVal = item.value !== undefined && item.value !== null ? String(item.value) : '';
        setNativeValue(textarea, strVal);
        results.push({
          questionIndex: qIndex,
          type: 'open_response',
          applied: true,
          selectedValue: strVal,
        });
      } else if (textInputs.length > 0) {
        if (Array.isArray(item.value)) {
          const appliedVals = [];
          textInputs.forEach((inp, idx) => {
            const v = item.value[idx] !== undefined && item.value[idx] !== null ? String(item.value[idx]) : '';
            setNativeValue(inp, v);
            appliedVals.push(v);
          });
          results.push({
            questionIndex: qIndex,
            type: 'text_input',
            applied: true,
            selectedValue: appliedVals,
          });
        } else {
          const strVal = item.value !== undefined && item.value !== null ? String(item.value) : '';
          setNativeValue(textInputs[0], strVal);
          results.push({
            questionIndex: qIndex,
            type: 'text_input',
            applied: true,
            selectedValue: strVal,
          });
        }
      } else {
        results.push({
          questionIndex: qIndex,
          type: 'unknown',
          applied: false,
          error: 'Неподдерживаемый или интерактивный тип поля (например, drag-and-drop)',
        });
      }
    }

    return {
      found: true,
      problemId,
      frameUrl,
      results,
    };
  }

  /**
   * Click an action button (check/save/reset/hint/show_answer) inside a problem block.
   * @param {Document} [doc]
   * @param {{ problemId?: string, action?: 'check' | 'save' | 'reset' | 'hint' | 'show_answer' }} [options]
   */
  function submitTestProblem(doc = globalScope.document, options = {}) {
    const frameUrl = doc.location ? doc.location.href : '';
    const resolved = resolveProblemContainer(doc, options.problemId);
    if (!resolved) {
      return { found: false, frameUrl };
    }

    const { container, problemId } = resolved;
    const action = options.action || 'check';

    const actionConfig = {
      check: {
        selectors: [
          'button.submit.btn-brand',
          'button[data-should-enable-submit-button]',
          'button.submit',
          'button.check',
        ],
        textRegex: /проверить|отправить|submit|check/i,
      },
      save: {
        selectors: ['button.save'],
        textRegex: /сохранить|save/i,
      },
      reset: {
        selectors: ['button.reset'],
        textRegex: /сбросить|reset/i,
      },
      hint: {
        selectors: ['button.hint-button', '.problem-hint button'],
        textRegex: /подсказк|hint/i,
      },
      show_answer: {
        selectors: ['button.show'],
        textRegex: /показать ответ|show answer/i,
      },
    };

    const cfg = actionConfig[action];
    if (!cfg) {
      return {
        found: true,
        problemId,
        frameUrl,
        action,
        clicked: false,
        error: `Неизвестное действие: ${action}`,
      };
    }

    let btn = null;
    for (const sel of cfg.selectors) {
      const candidate = container.querySelector(sel);
      if (candidate) {
        btn = candidate;
        break;
      }
    }

    if (!btn) {
      const allButtons = Array.from(container.querySelectorAll('button, input[type="button"], input[type="submit"]'));
      btn = allButtons.find((b) => cfg.textRegex.test(extractCleanText(b) || b.value || '')) || null;
    }

    if (!btn) {
      return {
        found: true,
        problemId,
        frameUrl,
        action,
        clicked: false,
        error: `Кнопка для действия "${action}" не найдена в блоке ${problemId}`,
      };
    }

    const buttonText = extractCleanText(btn) || btn.value || action;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
      return {
        found: true,
        problemId,
        frameUrl,
        action,
        clicked: false,
        disabled: true,
        buttonText,
        error: `Кнопка "${buttonText}" сейчас отключена (disabled)`,
      };
    }

    btn.click();
    return {
      found: true,
      problemId,
      frameUrl,
      action,
      clicked: true,
      buttonText,
    };
  }

  /**
   * Navigate to another unit in the Open edX sequence.
   * @param {Document} [doc]
   * @param {{ direction?: 'next' | 'previous', unitIndex?: number }} [options]
   */
  function navigateCourseUnit(doc = globalScope.document, options = {}) {
    const frameUrl = doc.location ? doc.location.href : '';

    if (typeof options.unitIndex === 'number') {
      const unitSelectors = [
        '#sequence-list button',
        '#sequence-list a',
        '.sequence-navigation button',
        '.sequence-nav button',
        '[role="tablist"] [role="tab"]',
      ];
      let unitNodes = [];
      for (const sel of unitSelectors) {
        const found = Array.from(doc.querySelectorAll(sel));
        if (found.length > 0) {
          unitNodes = found;
          break;
        }
      }
      if (unitNodes.length === 0) {
        return { found: false, frameUrl };
      }
      const target = unitNodes[options.unitIndex];
      if (!target) {
        return {
          found: true,
          frameUrl,
          navigated: false,
          error: `Юнит с индексом ${options.unitIndex} не найден (доступно: ${unitNodes.length})`,
        };
      }
      const buttonText =
        normalizeText(target.getAttribute('data-page-title') || extractCleanText(target)) ||
        `Unit ${options.unitIndex + 1}`;
      target.click();
      return { found: true, frameUrl, navigated: true, target: `unitIndex:${options.unitIndex}`, buttonText };
    }

    const dir = options.direction;
    if (dir !== 'next' && dir !== 'previous') {
      return { found: false, frameUrl, navigated: false, error: 'Укажите direction ("next" | "previous") или unitIndex' };
    }

    const selectors =
      dir === 'next'
        ? [
            '.sequence-nav-button.button-next',
            'button.next-btn',
            'a.next-btn',
            '[data-testid="next-unit-button"]',
          ]
        : [
            '.sequence-nav-button.button-previous',
            'button.previous-btn',
            'a.previous-btn',
            '[data-testid="previous-unit-button"]',
          ];

    const regex = dir === 'next' ? /^(далее|следующ|next)/i : /^(назад|предыдущ|previous|prev)/i;

    let btn = null;
    for (const sel of selectors) {
      const candidate = doc.querySelector(sel);
      if (candidate) {
        btn = candidate;
        break;
      }
    }
    if (!btn) {
      const allControls = Array.from(doc.querySelectorAll('button, a[role="button"], nav a'));
      btn = allControls.find((el) => regex.test(extractCleanText(el))) || null;
    }

    if (!btn) {
      return { found: false, frameUrl };
    }

    const buttonText = extractCleanText(btn) || dir;
    if (btn.disabled || btn.classList.contains('disabled') || btn.getAttribute('aria-disabled') === 'true') {
      return {
        found: true,
        frameUrl,
        navigated: false,
        disabled: true,
        buttonText,
        error: `Кнопка "${buttonText}" отключена (возможно, это крайний юнит)`,
      };
    }

    btn.click();
    return { found: true, frameUrl, navigated: true, target: dir, buttonText };
  }

  globalScope.__openEduMcpExtractor = {
    extractCleanText,
    extractCourseStructure,
    extractTestProblems,
    summarizeTestStatus,
    setTestAnswers,
    submitTestProblem,
    navigateCourseUnit,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
