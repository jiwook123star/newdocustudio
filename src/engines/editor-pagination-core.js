(function (globalScope) {
  'use strict';

  const A4_CONTENT_HEIGHT_PX = 940; // A4(1123px) - 상하 여백

  function createPageBreakElement() {
    const hr = document.createElement('div');
    hr.className = 'docu-page-break';
    hr.setAttribute('data-block-type', 'pageBreak');
    hr.setAttribute('contenteditable', 'false');
    hr.innerHTML = '<span>--- 페이지 나누기 (Page Break) ---</span>';
    return hr;
  }

  function applyCommand(editorEl, command, value = null) {
    if (!editorEl) return;
    editorEl.focus();

    if (command === 'pageBreak') {
      const sel = window.getSelection();
      const breakEl = createPageBreakElement();
      const afterPara = document.createElement('p');
      afterPara.innerHTML = '<br>';

      if (sel && sel.rangeCount > 0 && editorEl.contains(sel.anchorNode)) {
        const range = sel.getRangeAt(0);
        range.collapse(false);
        range.insertNode(afterPara);
        range.insertNode(breakEl);
      } else {
        editorEl.appendChild(breakEl);
        editorEl.appendChild(afterPara);
      }
      return;
    }

    if (command === 'toggleRtl') {
      const block = getActiveBlockElement(editorEl);
      if (block) {
        const isRtl = block.style.direction === 'rtl' || block.getAttribute('dir') === 'rtl';
        if (isRtl) {
          block.style.direction = 'ltr';
          block.setAttribute('dir', 'ltr');
          if (block.style.textAlign === 'right') block.style.textAlign = 'left';
        } else {
          block.style.direction = 'rtl';
          block.setAttribute('dir', 'rtl');
          block.style.textAlign = 'right';
        }
      }
      return;
    }

    if (command === 'fontSizePx') {
      const block = getActiveBlockElement(editorEl);
      if (block && value) {
        block.style.fontSize = `${value}px`;
      }
      return;
    }

    if (command === 'insertTable') {
      const rows = (value && value.rows) || 3;
      const cols = (value && value.cols) || 3;
      const table = document.createElement('table');
      table.className = 'docu-table';
      const tbody = document.createElement('tbody');

      for (let r = 0; r < rows; r++) {
        const tr = document.createElement('tr');
        for (let c = 0; c < cols; c++) {
          const cell = document.createElement(r === 0 ? 'th' : 'td');
          cell.textContent = r === 0 ? `항목 ${c + 1}` : '';
          tr.appendChild(cell);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      editorEl.appendChild(table);
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      editorEl.appendChild(p);
      return;
    }

    if (command === 'formatBlock') {
      document.execCommand('formatBlock', false, `<${value}>`);
      return;
    }

    document.execCommand(command, false, value);
  }

  function getActiveBlockElement(editorEl) {
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode) return editorEl.firstElementChild;
    let node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    while (node && node !== editorEl) {
      if (/^(P|H2|H3|DIV|LI|TD|TH)$/.test(node.tagName)) {
        return node;
      }
      node = node.parentElement;
    }
    return editorEl.firstElementChild;
  }

  /**
   * 에디터 DOM을 내보내기(DOCX/HWPX/페이지 분할)용 구조화 블록 배열로 직렬화
   */
  function serializeEditorBlocks(editorEl) {
    if (!editorEl) return [];
    const blocks = [];

    Array.from(editorEl.children).forEach((child) => {
      if (child.classList.contains('docu-page-break') || child.getAttribute('data-block-type') === 'pageBreak') {
        blocks.push({ type: 'pageBreak' });
        return;
      }

      if (child.tagName === 'TABLE') {
        const rows = Array.from(child.querySelectorAll('tr')).map((tr) =>
          Array.from(tr.querySelectorAll('th, td')).map((cell) => (cell.textContent || '').normalize('NFC').trim())
        );
        if (rows.length) {
          blocks.push({ type: 'table', rows });
        }
        return;
      }

      const tagName = child.tagName.toLowerCase();
      const tag = (tagName === 'h2' || tagName === 'h3') ? tagName : 'p';
      const text = (child.textContent || '').normalize('NFC').trim();
      if (!text) return;

      const computed = window.getComputedStyle(child);
      const align = child.style.textAlign || computed.textAlign || 'left';
      const rtl = child.style.direction === 'rtl' || child.getAttribute('dir') === 'rtl' || computed.direction === 'rtl';
      const fontSize = parseFloat(child.style.fontSize || computed.fontSize) || 14;
      const bold = tag !== 'p' || !!child.querySelector('strong, b') || parseInt(computed.fontWeight, 10) >= 600;

      blocks.push({
        type: 'paragraph',
        tag,
        text,
        align: align === 'start' ? 'left' : (align === 'end' ? 'right' : align),
        rtl,
        fontSize: Math.round(fontSize * 0.75 * 10) / 10, // px -> pt 근사치
        bold
      });
    });

    return blocks;
  }

  /**
   * 에디터 본문을 A4 페이지 단위 시트로 분할 렌더링
   */
  function renderPaginatedPreview(editorEl, previewContainer, options = {}) {
    if (!editorEl || !previewContainer) return { pageCount: 0 };

    const maxPageHeight = options.maxPageHeight || A4_CONTENT_HEIGHT_PX;
    const fontFamily = options.fontFamily || "'Noto Sans KR', 'Inter', sans-serif";
    const versionBadge = options.versionBadge || '';

    previewContainer.innerHTML = '';
    const nodes = Array.from(editorEl.children);

    const createSheet = (pageNum) => {
      const sheet = document.createElement('div');
      sheet.className = 'a4-sheet';
      sheet.style.fontFamily = fontFamily;

      const body = document.createElement('div');
      body.className = 'a4-sheet-body';

      const footer = document.createElement('div');
      footer.className = 'a4-sheet-footer';
      footer.innerHTML = `<span>도큐스튜디오 ${versionBadge}</span><span>Page ${pageNum}</span>`;

      sheet.appendChild(body);
      sheet.appendChild(footer);
      previewContainer.appendChild(sheet);
      return { sheet, body };
    };

    let pageNum = 1;
    let current = createSheet(pageNum);

    nodes.forEach((node) => {
      if (node.classList.contains('docu-page-break') || node.getAttribute('data-block-type') === 'pageBreak') {
        pageNum += 1;
        current = createSheet(pageNum);
        return;
      }

      const clone = node.cloneNode(true);
      current.body.appendChild(clone);

      if (current.body.scrollHeight > maxPageHeight && current.body.children.length > 1) {
        current.body.removeChild(clone);
        pageNum += 1;
        current = createSheet(pageNum);
        current.body.appendChild(clone);
      }
    });

    return { pageCount: pageNum };
  }

  const paginationApi = {
    applyCommand,
    serializeEditorBlocks,
    renderPaginatedPreview,
    createPageBreakElement
  };

  globalScope.EditorPaginationCore = paginationApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = paginationApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
