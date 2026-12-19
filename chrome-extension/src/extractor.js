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
   * Resolve a potentially relative URL against the document location.
   * @param {string | null | undefined} rawUrl
   * @param {Document | null | undefined} doc
   * @returns {string | null}
   */
  function resolveAbsoluteUrl(rawUrl, doc) {
    if (!rawUrl) return null;
    const trimmed = String(rawUrl).trim();
    if (!trimmed) return null;
    if (/^data:image\//i.test(trimmed)) return trimmed;
    try {
      const base = doc && doc.location ? doc.location.href : undefined;
      return base ? new URL(trimmed, base).toString() : trimmed;
    } catch {
      return trimmed;
    }
  }

  /**
   * Check whether a table element is a decorative/internal layout table (e.g. MathJax or MatchingTable).
   * @param {Element} tableEl
   * @returns {boolean}
   */
  function isIgnoredTable(tableEl) {
    if (!tableEl) return true;
    if (tableEl.matches('.matching-table')) return true;
    if (
      tableEl.closest(
        'mjx-container, .MathJax, .MathJax_Display, .MathJax_CHTML, .MathJax_SVG, .status, .notification'
      )
    ) {
      return true;
    }
    return false;
  }

  /**
   * Check whether an image element is meaningful (not a hidden/status/assistive icon).
   * @param {Element} imgEl
   * @returns {boolean}
   */
  function isMeaningfulImage(imgEl) {
    if (!imgEl) return false;
    const rawSrc = imgEl.getAttribute('src') || imgEl.getAttribute('data-src') || '';
    if (!rawSrc.trim()) return false;
    if (
      imgEl.closest(
        'mjx-container, mjx-assistive-mml, .MathJax, .MathJax_CHTML, .MathJax_SVG, .sr, .sr-only, .visually-hidden, .status-icon'
      )
    ) {
      return false;
    }
    if (imgEl.getAttribute('aria-hidden') === 'true' && !normalizeText(imgEl.getAttribute('alt') || '')) {
      return false;
    }
    return true;
  }

  /**
   * Extract readable text from an element without mutating the live DOM.
   * Preserves MathJax LaTeX expressions, marks images, formats tables, and removes duplicate assistive nodes.
   * @param {Element | null | undefined} el
   * @returns {string}
   */
  function extractCleanText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    const ownerDoc = clone.ownerDocument;

    // Replace MathJax TeX scripts with inline/display LaTeX markers
    const texScripts = clone.querySelectorAll('script[type^="math/tex"]');
    for (const script of texScripts) {
      const type = (script.getAttribute('type') || '').toLowerCase();
      const tex = (script.textContent || '').trim();
      const textNode = ownerDoc.createTextNode(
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

    // Replace meaningful images with readable inline placeholders
    const imgs = clone.querySelectorAll('img');
    for (const img of imgs) {
      if (!isMeaningfulImage(img)) {
        img.remove();
        continue;
      }
      const alt = normalizeText(img.getAttribute('alt') || '');
      const title = normalizeText(img.getAttribute('title') || '');
      const desc = alt || title;
      const marker = desc ? ` [Изображение: ${desc}] ` : ' [Изображение] ';
      img.replaceWith(ownerDoc.createTextNode(marker));
    }

    // Format tables into readable line-separated rows instead of smashing cell texts together
    const tables = Array.from(clone.querySelectorAll('table')).reverse();
    if (clone.nodeType === 1 && clone.tagName === 'TABLE') {
      tables.push(clone);
    }
    for (const table of tables) {
      if (isIgnoredTable(table)) continue;
      const lines = [];
      const caption = table.querySelector('caption');
      if (caption) {
        const capText = normalizeText(caption.textContent || '');
        if (capText) lines.push(capText);
      }
      const trs = Array.from(table.querySelectorAll('tr'));
      for (const tr of trs) {
        const cells = Array.from(tr.children).filter(
          (c) => c.tagName === 'TD' || c.tagName === 'TH'
        );
        if (cells.length === 0) continue;
        const cellTexts = cells.map((c) => normalizeText(c.textContent || '').replace(/\n+/g, ' '));
        lines.push(cellTexts.join(' | '));
      }
      if (table === clone) {
        return normalizeText(lines.join('\n'));
      }
      table.replaceWith(ownerDoc.createTextNode(`\n${lines.join('\n')}\n`));
    }

    return normalizeText(clone.textContent || '');
  }

  /**
   * Extract metadata for meaningful images inside a container element.
   * @param {Element | null | undefined} root
   * @param {Document | null | undefined} doc
   * @param {string} [defaultLocation='problem']
   * @param {Set<string>} [seenUrls]
   */
  function extractImages(root, doc, defaultLocation = 'problem', seenUrls = new Set()) {
    if (!root) return [];
    const ownerDoc = doc || root.ownerDocument;
    const imgs = Array.from(root.querySelectorAll('img'));
    const results = [];

    for (const img of imgs) {
      if (!isMeaningfulImage(img)) continue;
      const rawSrc = img.getAttribute('src') || img.getAttribute('data-src') || '';
      const src = resolveAbsoluteUrl(rawSrc, ownerDoc);
      if (!src) continue;

      const alt = normalizeText(img.getAttribute('alt') || '') || null;
      const title = normalizeText(img.getAttribute('title') || '') || null;
      const figure = img.closest('figure');
      const figcaption = figure ? figure.querySelector('figcaption') : null;
      const caption = figcaption ? extractCleanText(figcaption) || null : null;

      const widthAttr = Number.parseInt(img.getAttribute('width') || '', 10);
      const heightAttr = Number.parseInt(img.getAttribute('height') || '', 10);
      const width = img.naturalWidth || (Number.isFinite(widthAttr) ? widthAttr : null);
      const height = img.naturalHeight || (Number.isFinite(heightAttr) ? heightAttr : null);

      const dedupeKey = `${src}::${defaultLocation}`;
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);

      results.push({
        index: results.length + 1,
        src,
        alt,
        title,
        caption,
        width,
        height,
        location: defaultLocation,
      });
    }

    return results;
  }

  /**
   * Format headers + rows into a compact GFM Markdown table.
   * @param {string[]} headers
   * @param {string[][]} rows
   * @returns {string}
   */
  function formatMarkdownTable(headers, rows) {
    const colCount = Math.max(
      headers.length,
      ...rows.map((r) => r.length),
      0
    );
    if (colCount === 0) return '';

    const escapeCell = (val) =>
      normalizeText(String(val ?? ''))
        .replace(/\|/g, '\\|')
        .replace(/\n+/g, '<br>');

    const padRow = (row) => {
      const out = [];
      for (let i = 0; i < colCount; i++) {
        out.push(escapeCell(row[i] ?? ''));
      }
      return `| ${out.join(' | ')} |`;
    };

    const lines = [];
    if (headers.length > 0) {
      lines.push(padRow(headers));
      lines.push(`| ${Array(colCount).fill('---').join(' | ')} |`);
      for (const r of rows) lines.push(padRow(r));
    } else if (rows.length > 0) {
      lines.push(padRow(rows[0]));
      lines.push(`| ${Array(colCount).fill('---').join(' | ')} |`);
      for (const r of rows.slice(1)) lines.push(padRow(r));
    }

    return lines.join('\n');
  }

  /**
   * Extract structured tables (excluding MatchingTable and internal MathJax tables) from a container.
   * @param {Element | null | undefined} root
   * @returns {Array<{ index: number, caption: string | null, headers: string[], rows: string[][], markdown: string, hasInputs: boolean }>}
   */
  function extractTables(root) {
    if (!root) return [];
    const allTables = Array.from(root.querySelectorAll('table')).filter((t) => !isIgnoredTable(t));
    // Keep only top-level tables (avoid duplicating nested layout tables)
    const topTables = allTables.filter(
      (t) => !allTables.some((other) => other !== t && other.contains(t))
    );

    const results = [];
    topTables.forEach((table) => {
      const captionEl = table.querySelector(':scope > caption');
      const caption = captionEl ? extractCleanText(captionEl) || null : null;

      const allTrs = Array.from(table.querySelectorAll('tr')).filter(
        (tr) => tr.closest('table') === table
      );
      if (allTrs.length === 0) return;

      const parseRowCells = (tr) => {
        const cells = Array.from(tr.children).filter(
          (c) => c.tagName === 'TD' || c.tagName === 'TH'
        );
        const out = [];
        for (const cell of cells) {
          const text = extractCleanText(cell);
          const colspan = Number.parseInt(cell.getAttribute('colspan') || '1', 10);
          out.push(text);
          if (Number.isFinite(colspan) && colspan > 1) {
            for (let k = 1; k < Math.min(colspan, 10); k++) {
              out.push('');
            }
          }
        }
        return out;
      };

      let headers = [];
      let bodyTrs = allTrs;

      const thead = table.querySelector(':scope > thead');
      if (thead) {
        const headTr = thead.querySelector('tr');
        if (headTr) {
          headers = parseRowCells(headTr);
          bodyTrs = allTrs.filter((tr) => !thead.contains(tr));
        }
      } else {
        const firstCells = Array.from(allTrs[0].children).filter(
          (c) => c.tagName === 'TD' || c.tagName === 'TH'
        );
        const allTh = firstCells.length > 0 && firstCells.every((c) => c.tagName === 'TH');
        if (allTh) {
          headers = parseRowCells(allTrs[0]);
          bodyTrs = allTrs.slice(1);
        }
      }

      const rows = bodyTrs.map(parseRowCells).filter((r) => r.length > 0);
      const hasInputs = Boolean(
        table.querySelector('input, select, textarea')
      );

      results.push({
        index: results.length + 1,
        caption,
        headers,
        rows,
        markdown: formatMarkdownTable(headers, rows),
        hasInputs,
      });
    });

    return results;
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
        const optImages = extractImages(fieldContainer, wrapper.ownerDocument, 'option');
        if (optImages.length > 0) {
          opt.images = optImages;
        }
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

    const qImages = extractImages(wrapper, wrapper.ownerDocument, 'question');
    const qTables = extractTables(wrapper);

    const questionObj = {
      index,
      type,
      prompt: prompt || null,
      options: options.length > 0 ? options : undefined,
      currentAnswer,
      status: detectStatus(wrapper),
      feedback: feedback || null,
    };
    if (qImages.length > 0) {
      questionObj.images = qImages;
    }
    if (qTables.length > 0) {
      questionObj.tables = qTables;
    }
    return questionObj;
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
   * Detect and extract a MatchingTableVueApp (OpenEdu / UrFU) block inside a problem container.
   * @param {Element} innerProblem
   */
  function parseMatchingTable(innerProblem) {
    const appEl =
      innerProblem.querySelector('.adv-app[data-type="MatchingTableVueApp"]') ||
      innerProblem.querySelector('table.matching-table')?.closest('.adv-app') ||
      innerProblem.querySelector('table.matching-table')?.parentElement;

    const tableEl = appEl ? appEl.querySelector('table.matching-table') : null;
    if (!appEl || !tableEl) return null;

    // Extract prompt text shown above the table inside the Vue app
    let prompt = '';
    const rootChildren = Array.from(appEl.children);
    const vueRoot = rootChildren.find((c) => c.querySelector('table.matching-table')) || appEl;
    for (const child of Array.from(vueRoot.children)) {
      if (child === tableEl || child.contains(tableEl)) break;
      const txt = extractCleanText(child);
      if (txt) {
        prompt = prompt ? `${prompt}\n${txt}` : txt;
      }
    }

    const rows = Array.from(tableEl.querySelectorAll('tr'));
    const tableHeaders = [];
    if (rows.length > 0) {
      const firstRowCells = Array.from(rows[0].children);
      const allFixed = firstRowCells.every(
        (td) => !td.matches('.conf-answers-place, .conf-inputable, [data-problem-type="answers"]')
      );
      if (allFixed) {
        for (const td of firstRowCells) {
          tableHeaders.push(extractCleanText(td));
        }
      }
    }

    const cells = [];
    const options = [];
    const seenOptionIds = new Set();

    rows.forEach((tr, rIdx) => {
      const tds = Array.from(tr.children);
      const fixedCells = tds.filter(
        (td) => !td.matches('.conf-answers-place, .conf-inputable, [data-problem-type="answers"]')
      );
      const fixedTextsInRow = fixedCells
        .map((td) => extractCleanText(td))
        .filter(Boolean);
      const rowLabel = fixedTextsInRow.join(' | ') || `Row ${rIdx + 1}`;
      const rowImages = [];
      for (const ftd of fixedCells) {
        rowImages.push(...extractImages(ftd, innerProblem.ownerDocument, 'matching_cell'));
      }

      tds.forEach((td, cIdx) => {
        if (!td.matches('.conf-answers-place, .conf-inputable, [data-problem-type="answers"]')) {
          return;
        }
        const cellId = td.getAttribute('id') || `cell_${rIdx}_${cIdx}`;
        const capAttr = td.getAttribute('capacity');
        const capacity = capAttr && /^\d+$/.test(capAttr.trim()) ? Number.parseInt(capAttr.trim(), 10) : null;

        const placedEls = Array.from(td.querySelectorAll('[data-problem-type="answer"], .answer'));
        const assignedAnswers = placedEls.map((el) => {
          const ansId = el.getAttribute('id') || '';
          const label = extractCleanText(el);
          if (ansId && !seenOptionIds.has(ansId)) {
            seenOptionIds.add(ansId);
            const optObj = {
              id: ansId,
              value: ansId,
              label,
              selected: true,
              placedInCellId: cellId,
            };
            const cardImgs = extractImages(el, innerProblem.ownerDocument, 'matching_option');
            if (cardImgs.length > 0) {
              optObj.images = cardImgs;
            }
            options.push(optObj);
          }
          return { id: ansId || null, label };
        });

        const cellObj = {
          cellId,
          rowIndex: rIdx,
          rowLabel,
          colIndex: cIdx,
          colLabel: tableHeaders[cIdx] || null,
          capacity,
          assignedAnswers,
        };
        if (rowImages.length > 0) {
          cellObj.images = rowImages;
        }
        cells.push(cellObj);
      });
    });

    // Collect remaining unplaced answers from the answers bank
    const bankAnswers = Array.from(
      appEl.querySelectorAll('.answers [data-problem-type="answer"], .answers .answer')
    );
    for (const el of bankAnswers) {
      if (tableEl.contains(el)) continue;
      const ansId = el.getAttribute('id') || '';
      const label = extractCleanText(el);
      if (!label && !ansId) continue;
      if (ansId && seenOptionIds.has(ansId)) continue;
      if (ansId) seenOptionIds.add(ansId);
      const optObj = {
        id: ansId || null,
        value: ansId || label,
        label,
        selected: false,
        placedInCellId: null,
      };
      const cardImgs = extractImages(el, innerProblem.ownerDocument, 'matching_option');
      if (cardImgs.length > 0) {
        optObj.images = cardImgs;
      }
      options.push(optObj);
    }

    const currentAnswer = {};
    let hasAnyAssigned = false;
    for (const cell of cells) {
      if (cell.assignedAnswers.length > 0) {
        hasAnyAssigned = true;
        currentAnswer[cell.rowLabel] = cell.assignedAnswers.map((a) => a.label);
      }
    }

    const hiddenInput = innerProblem.querySelector('.capa_inputtype input[type="text"], input[name^="input_"]');
    const status = detectStatus(innerProblem);
    const mtImages = extractImages(appEl, innerProblem.ownerDocument, 'matching_table');

    const mtQuestion = {
      index: 1,
      type: 'matching_table',
      prompt: prompt || null,
      tableHeaders,
      cells,
      options,
      currentAnswer: hasAnyAssigned ? currentAnswer : null,
      rawInputValue: hiddenInput && hiddenInput.value ? hiddenInput.value : null,
      status,
      feedback: null,
    };
    if (mtImages.length > 0) {
      mtQuestion.images = mtImages;
    }
    return mtQuestion;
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

      // Extract introductory text paragraphs, tables, and figures before response wrappers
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
        if (
          child.matches('p, ul, ol, pre, blockquote, .problem-statement, table, figure') ||
          (child.matches('div') &&
            !child.querySelector('.wrapper-problem-response, .action, .adv-app[data-type="MatchingTableVueApp"]') &&
            child.querySelector('table, img, figure'))
        ) {
          const txt = extractCleanText(child);
          if (txt) introParts.push(txt);
        }
      }
      const introText = introParts.length > 0 ? introParts.join('\n') : null;

      // Check for MatchingTableVueApp before generic response wrappers
      const matchingTableQuestion = parseMatchingTable(innerProblem);
      let questions;
      if (matchingTableQuestion) {
        questions = [matchingTableQuestion];
      } else {
        const responseWrappers = getResponseWrappers(innerProblem);
        questions = responseWrappers.map((w, qIdx) => parseQuestionWrapper(w, qIdx + 1));

        // If there's a single question with no own prompt, use introText as its prompt
        if (questions.length === 1 && !questions[0].prompt && introText) {
          questions[0].prompt = introText;
        }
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

      const problemImages = extractImages(innerProblem, doc, 'problem');
      const problemTables = extractTables(innerProblem);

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

      if (problemImages.length > 0) {
        result.images = problemImages;
      }
      if (problemTables.length > 0) {
        result.tables = problemTables;
      }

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
   * Wait a short delay for Vue/React microtask DOM updates.
   * @param {number} ms
   */
  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Simulate HTML5 Drag-and-Drop as a fallback if click-to-place did not move the card.
   * @param {Element} sourceEl
   * @param {Element} targetEl
   */
  function dispatchDragDrop(sourceEl, targetEl) {
    const win = sourceEl.ownerDocument?.defaultView || globalScope;
    const DragEv = win.DragEvent || win.Event || Event;
    let dataTransfer = null;
    try {
      dataTransfer = win.DataTransfer ? new win.DataTransfer() : null;
    } catch {
      dataTransfer = null;
    }
    const init = dataTransfer ? { bubbles: true, cancelable: true, dataTransfer } : { bubbles: true, cancelable: true };
    sourceEl.dispatchEvent(new DragEv('dragstart', init));
    targetEl.dispatchEvent(new DragEv('dragenter', init));
    targetEl.dispatchEvent(new DragEv('dragover', init));
    targetEl.dispatchEvent(new DragEv('drop', init));
    sourceEl.dispatchEvent(new DragEv('dragend', init));
  }

  /**
   * Simulate Pointer + Mouse drag using real element bounding-box coordinates
   * (works with Dragula, SortableJS, jQuery UI, and custom Vue pointer/mouse drag handlers).
   * @param {Element} sourceEl
   * @param {Element} targetEl
   */
  async function dispatchPointerMouseDrag(sourceEl, targetEl) {
    const win = sourceEl.ownerDocument?.defaultView || globalScope;
    const doc = sourceEl.ownerDocument || globalScope.document;
    const MouseEv = win.MouseEvent || MouseEvent;
    const PointerEv = win.PointerEvent || MouseEv;

    if (typeof sourceEl.scrollIntoView === 'function') {
      sourceEl.scrollIntoView({ block: 'center', inline: 'center' });
    }
    const srcRect = sourceEl.getBoundingClientRect();
    const tgtRect = targetEl.getBoundingClientRect();

    const sx = srcRect.left + srcRect.width / 2;
    const sy = srcRect.top + srcRect.height / 2;
    const tx = tgtRect.left + tgtRect.width / 2;
    const ty = tgtRect.top + tgtRect.height / 2;

    const commonDown = {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: sx,
      clientY: sy,
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    };
    sourceEl.dispatchEvent(new PointerEv('pointerdown', commonDown));
    sourceEl.dispatchEvent(new MouseEv('mousedown', commonDown));
    await delay(30);

    // Move slightly to trigger drag threshold, then move to target center
    const midX = sx + (tx - sx) * 0.5;
    const midY = sy + (ty - sy) * 0.5;
    for (const [x, y, el] of [
      [sx + 8, sy + 8, doc],
      [midX, midY, doc],
      [tx, ty, targetEl],
    ]) {
      const moveInit = {
        bubbles: true,
        cancelable: true,
        view: win,
        clientX: x,
        clientY: y,
        button: 0,
        buttons: 1,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      };
      el.dispatchEvent(new PointerEv('pointermove', moveInit));
      el.dispatchEvent(new MouseEv('mousemove', moveInit));
      doc.dispatchEvent(new MouseEv('mousemove', moveInit));
      await delay(25);
    }

    const upInit = {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: tx,
      clientY: ty,
      button: 0,
      buttons: 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    };
    targetEl.dispatchEvent(new PointerEv('pointerup', upInit));
    targetEl.dispatchEvent(new MouseEv('mouseup', upInit));
    doc.dispatchEvent(new MouseEv('mouseup', upInit));
    await delay(50);
  }

  /**
   * Move a MatchingTable answer card element into a target dropzone element
   * (either a table cell or the answers bank) using click-to-place, pointer/mouse drag, and HTML5 DnD fallbacks.
   * @param {Element} answerEl
   * @param {Element} targetEl
   * @returns {Promise<boolean>}
   */
  async function moveMatchingCard(answerEl, targetEl) {
    if (!answerEl || !targetEl) return false;
    if (targetEl.contains(answerEl)) return true;

    // Strategy 1: Pointer + Mouse drag with bounding-box coordinates (Dragula / Vue drag)
    await dispatchPointerMouseDrag(answerEl, targetEl);
    if (targetEl.contains(answerEl)) return true;

    // Strategy 2: Click-to-select + click-to-place
    answerEl.click();
    await delay(40);
    targetEl.click();
    await delay(60);
    if (targetEl.contains(answerEl)) return true;

    // Strategy 3: HTML5 drag-and-drop fallback
    dispatchDragDrop(answerEl, targetEl);
    await delay(60);

    return targetEl.contains(answerEl);
  }

  /**
   * Normalize matching table assignment input into [{ cellKey, answerKeys: string[] }].
   * Accepts an object map ({ [cellIdOrRowLabel]: answer | answer[] }),
   * an array of { cell/cellId, answer/answers/answerIds }, or a JSON string of either.
   * @param {any} rawValue
   */
  function normalizeMatchingPairs(rawValue) {
    let val = rawValue;
    if (typeof val === 'string') {
      try {
        val = JSON.parse(val);
      } catch {
        return [];
      }
    }

    if (Array.isArray(val)) {
      const pairs = [];
      for (const entry of val) {
        if (!entry || typeof entry !== 'object') continue;
        const cellKey = entry.cellId ?? entry.cell ?? entry.rowLabel ?? entry.target;
        const rawAns = entry.answerIds ?? entry.answers ?? entry.answer ?? entry.value;
        if (cellKey === undefined || cellKey === null) continue;
        const answerKeys = Array.isArray(rawAns)
          ? rawAns.map((a) => String(a))
          : rawAns !== undefined && rawAns !== null
            ? [String(rawAns)]
            : [];
        pairs.push({ cellKey: String(cellKey), answerKeys });
      }
      return pairs;
    }

    if (val && typeof val === 'object') {
      return Object.entries(val).map(([cellKey, rawAns]) => ({
        cellKey: String(cellKey),
        answerKeys: Array.isArray(rawAns)
          ? rawAns.map((a) => String(a))
          : rawAns !== undefined && rawAns !== null
            ? [String(rawAns)]
            : [],
      }));
    }

    return [];
  }

  /**
   * Apply answers to a MatchingTableVueApp problem.
   * @param {Element} innerProblem
   * @param {any} item
   */
  async function applyMatchingTableAnswers(innerProblem, item) {
    const appEl =
      innerProblem.querySelector('.adv-app[data-type="MatchingTableVueApp"]') ||
      innerProblem.querySelector('table.matching-table')?.closest('.adv-app') ||
      innerProblem.querySelector('table.matching-table')?.parentElement;
    const tableEl = appEl ? appEl.querySelector('table.matching-table') : null;
    if (!appEl || !tableEl) {
      return {
        questionIndex: item.questionIndex ?? 1,
        type: 'matching_table',
        applied: false,
        error: 'Таблица соответствий не найдена',
      };
    }

    const parsed = parseMatchingTable(innerProblem);
    const pairs = normalizeMatchingPairs(item.matches ?? item.value);
    if (pairs.length === 0) {
      return {
        questionIndex: item.questionIndex ?? 1,
        type: 'matching_table',
        applied: false,
        error: 'Передайте соответствия в формате { "Строка или cellId": "Ответ" | ["Ответ 1", "Ответ 2"] }',
      };
    }

    const bankEl = appEl.querySelector('.answers[data-problem-type="answers"], .answers');
    const allCells = parsed.cells;

    const findCellMeta = (cellKey) => {
      const norm = normalizeText(cellKey).toLowerCase();
      return (
        allCells.find((c) => c.cellId === cellKey) ||
        allCells.find((c) => normalizeText(c.rowLabel).toLowerCase() === norm) ||
        allCells.find((c) => normalizeText(`${c.rowLabel} | ${c.colLabel || ''}`).toLowerCase() === norm)
      );
    };

    const findAnswerElement = (answerKey) => {
      const allCards = Array.from(appEl.querySelectorAll('[data-problem-type="answer"], .answers .answer'));
      const norm = normalizeText(answerKey).toLowerCase();
      return (
        allCards.find((el) => el.getAttribute('id') === answerKey) ||
        allCards.find((el) => normalizeText(extractCleanText(el)).toLowerCase() === norm)
      );
    };

    const placements = [];
    const errors = [];

    for (const pair of pairs) {
      const cellMeta = findCellMeta(pair.cellKey);
      if (!cellMeta) {
        errors.push(`Ячейка "${pair.cellKey}" не найдена`);
        continue;
      }

      const escapedCellId =
        typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(cellMeta.cellId) : cellMeta.cellId;
      const cellEl =
        tableEl.querySelector(`#${escapedCellId}`) ||
        Array.from(tableEl.querySelectorAll('.conf-answers-place, .conf-inputable, [data-problem-type="answers"]'))[
          allCells.indexOf(cellMeta)
        ];

      if (!cellEl) {
        errors.push(`DOM-элемент ячейки "${cellMeta.cellId}" не найден`);
        continue;
      }

      const desiredCards = [];
      for (const ansKey of pair.answerKeys) {
        const cardEl = findAnswerElement(ansKey);
        if (!cardEl) {
          errors.push(`Вариант ответа "${ansKey}" не найден`);
          continue;
        }
        desiredCards.push({ ansKey, cardEl });
      }

      // Return any currently placed cards in this cell that are not in desiredCards back to bank
      if (bankEl) {
        const existingCards = Array.from(cellEl.querySelectorAll('[data-problem-type="answer"]'));
        for (const existing of existingCards) {
          if (!desiredCards.some((d) => d.cardEl === existing)) {
            await moveMatchingCard(existing, bankEl);
          }
        }
      }

      const placedLabels = [];
      for (const { ansKey, cardEl } of desiredCards) {
        const moved = await moveMatchingCard(cardEl, cellEl);
        if (moved) {
          placedLabels.push(extractCleanText(cardEl) || ansKey);
        } else {
          errors.push(`Не удалось переместить "${ansKey}" в ячейку "${cellMeta.rowLabel}"`);
        }
      }

      placements.push({
        cellId: cellMeta.cellId,
        rowLabel: cellMeta.rowLabel,
        placed: placedLabels,
      });
    }

    const hiddenInput = innerProblem.querySelector('.capa_inputtype input[type="text"], input[name^="input_"]');
    return {
      questionIndex: item.questionIndex ?? 1,
      type: 'matching_table',
      applied: errors.length === 0 && placements.length > 0,
      placements,
      hiddenInputValue: hiddenInput ? hiddenInput.value : null,
      error: errors.length > 0 ? errors.join('; ') : undefined,
    };
  }

  /**
   * Fill/select answers in a test problem without submitting.
   * @param {Document} [doc]
   * @param {{ problemId?: string, answers: Array<{ questionIndex: number, value?: any, matches?: any, optionIndex?: number, optionIndices?: number[] }> }} [options]
   */
  async function setTestAnswers(doc = globalScope.document, options = {}) {
    const frameUrl = doc.location ? doc.location.href : '';
    const resolved = resolveProblemContainer(doc, options.problemId);
    if (!resolved) {
      return { found: false, frameUrl };
    }

    const { container, problemId } = resolved;
    const innerProblem = container.querySelector('.problem') || container;
    const answers = Array.isArray(options.answers) ? options.answers : [];
    const results = [];

    // Handle MatchingTableVueApp problems first
    if (parseMatchingTable(innerProblem)) {
      for (const item of answers) {
        const mtResult = await applyMatchingTableAnswers(innerProblem, item);
        results.push(mtResult);
      }
      return {
        found: true,
        problemId,
        frameUrl,
        results,
      };
    }

    const wrappers = getResponseWrappers(innerProblem);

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

        if (!targetRadio.checked) {
          targetRadio.click();
        }
        if (!targetRadio.checked) {
          targetRadio.checked = true;
          dispatchInputEvents(targetRadio);
        }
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
            cb.click();
            if (cb.checked !== shouldCheck) {
              cb.checked = shouldCheck;
              dispatchInputEvents(cb);
            }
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

  /**
   * Convert a Blob or ArrayBuffer to base64 string without exceeding call stack limits.
   * @param {ArrayBuffer} buffer
   * @returns {string}
   */
  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, sub);
    }
    if (typeof btoa === 'function') {
      return btoa(binary);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    throw new Error('Base64 encoding is not available in this environment');
  }

  /**
   * Collect images from one or all problems in the document and fetch them as base64
   * inside the authenticated browser page context.
   * @param {Document} [doc]
   * @param {{ problemId?: string, maxImages?: number, maxBytes?: number }} [options]
   */
  async function getProblemImages(doc = globalScope.document, options = {}) {
    const frameUrl = doc.location ? doc.location.href : '';
    const maxImages =
      typeof options.maxImages === 'number' ? Math.max(1, Math.min(options.maxImages, 12)) : 6;
    const maxBytes =
      typeof options.maxBytes === 'number' ? Math.max(10_000, options.maxBytes) : 5 * 1024 * 1024;

    const containers = findProblemContainers(doc);
    let targets = [];
    if (options.problemId) {
      const resolved = resolveProblemContainer(doc, options.problemId);
      if (!resolved) {
        return { found: false, frameUrl, images: [] };
      }
      targets = [resolved];
    } else {
      targets = containers.map((container, idx) => ({
        container,
        problemId: getProblemId(container, idx),
      }));
    }

    const collected = [];
    const seenSrc = new Set();

    for (const target of targets) {
      const innerProblem = target.container.querySelector('.problem') || target.container;
      const imgs = extractImages(innerProblem, doc, 'problem');
      for (const img of imgs) {
        if (seenSrc.has(img.src)) continue;
        seenSrc.add(img.src);
        collected.push({
          ...img,
          problemId: target.problemId,
          index: collected.length + 1,
        });
        if (collected.length >= maxImages) break;
      }
      if (collected.length >= maxImages) break;
    }

    const fetched = [];
    for (const meta of collected) {
      const item = { ...meta };
      try {
        if (/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.test(meta.src)) {
          const match = meta.src.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
          item.mimeType = match[1];
          item.data = match[2];
        } else if (typeof fetch === 'function') {
          const resp = await fetch(meta.src, { credentials: 'include' });
          if (!resp.ok) {
            item.error = `HTTP ${resp.status}`;
          } else {
            const contentType = (resp.headers.get('content-type') || 'image/png').split(';')[0].trim();
            const buf = await resp.arrayBuffer();
            if (buf.byteLength > maxBytes) {
              item.error = `Изображение слишком большое (${Math.round(buf.byteLength / 1024)} КБ)`;
            } else {
              item.mimeType = contentType.startsWith('image/') ? contentType : 'image/png';
              item.data = arrayBufferToBase64(buf);
              item.byteLength = buf.byteLength;
            }
          }
        } else {
          item.error = 'fetch API недоступен';
        }
      } catch (err) {
        item.error = err instanceof Error ? err.message : String(err);
      }
      fetched.push(item);
    }

    return {
      found: targets.length > 0,
      frameUrl,
      images: fetched,
    };
  }

  globalScope.__openEduMcpExtractor = {
    extractCleanText,
    extractImages,
    extractTables,
    extractCourseStructure,
    extractTestProblems,
    summarizeTestStatus,
    setTestAnswers,
    submitTestProblem,
    navigateCourseUnit,
    getProblemImages,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
