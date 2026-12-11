(function (globalScope) {
  'use strict';

  const A4_CONTENT_HEIGHT_PX = 940;

  function createPageBreakElement() {
    const hr = document.createElement('div');
    hr.className = 'docu-page-break';
    hr.setAttribute('data-block-type', 'pageBreak');
    hr.setAttribute('contenteditable', 'false');
    hr.innerHTML = '<span>--- 쪽 나누기 (Page Break) ---</span>';
    return hr;
  }

  function getActiveBlockElement(editorEl) {
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode) return editorEl.firstElementChild;
    let node = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    while (node && node !== editorEl) {
      if (/^(P|H1|H2|H3|DIV|LI|TD|TH)$/.test(node.tagName)) return node;
      node = node.parentElement;
    }
    return editorEl.firstElementChild;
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
        block.style.direction = isRtl ? 'ltr' : 'rtl';
        block.setAttribute('dir', isRtl ? 'ltr' : 'rtl');
        block.style.textAlign = isRtl ? 'left' : 'right';
      }
      return;
    }

    if (command === 'fontSizePx') {
      const block = getActiveBlockElement(editorEl);
      if (block && value) block.style.fontSize = `${value}px`;
      return;
    }

    if (command === 'insertTable') {
      const rows = (value && value.rows) || 3;
      const cols = (value && value.cols) || 4;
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

    if (command === 'insertOfficialTemplate') {
      editorEl.innerHTML = [
        '<h2 style="text-align:center;">업 무 기 안 문</h2>',
        '<table class="docu-table"><tbody>',
        '<tr><th>문서번호</th><td>도큐-2026-001</td><th>시행일자</th><td>2026. 12. 11.</td></tr>',
        '<tr><th>수신</th><td>관계 부서장</td><th>기안자</th><td>담당자 (인)</td></tr>',
        '<tr><th>제목</th><td colspan="3"><strong>2026년 하반기 문서 업무 시스템 고도화 계획 보고</strong></td></tr>',
        '</tbody></table>',
        '<h3>1. 추진 배경 및 목적</h3>',
        '<p>가. 사내 문서 작성 및 PDF 변환 업무의 정확도와 생산성을 향상시키고자 함.</p>',
        '<p>나. 표준 HWPX 및 DOCX 포맷의 완벽한 호환 환경을 구축함.</p>',
        '<h3>2. 세부 추진 일정</h3>',
        '<table class="docu-table"><tbody>',
        '<tr><th>구분</th><th>주요 내용</th><th>일정</th><th>비고</th></tr>',
        '<tr><td>1단계</td><td>요구사항 분석 및 설계</td><td>12월 1주</td><td>완료</td></tr>',
        '<tr><td>2단계</td><td>통합 편집기 및 PDF 엔진 배포</td><td>12월 2주</td><td>진행중</td></tr>',
        '</tbody></table>',
        '<p style="text-align:center;">- 끝 -</p>'
      ].join('');
      return;
    }

    if (command === 'formatBlock') {
      document.execCommand('formatBlock', false, `<${value}>`);
      return;
    }

    document.execCommand(command, false, value);
  }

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
        if (rows.length) blocks.push({ type: 'table', rows });
        return;
      }

      const tagName = child.tagName.toLowerCase();
      const tag = ['h1', 'h2', 'h3'].includes(tagName) ? tagName : 'p';
      const text = (child.textContent || '').normalize('NFC').trim();
      if (!text) return;

      const computed = window.getComputedStyle(child);
      const align = child.style.textAlign || computed.textAlign || 'left';
      const rtl = child.style.direction === 'rtl' || child.getAttribute('dir') === 'rtl' || computed.direction === 'rtl';
      const fontSize = parseFloat(child.style.fontSize || computed.fontSize) || 15;
      const bold = tag !== 'p' || !!child.querySelector('strong, b') || parseInt(computed.fontWeight, 10) >= 600;
      const italic = !!child.querySelector('em, i') || computed.fontStyle === 'italic';
      const underline = !!child.querySelector('u') || (computed.textDecorationLine || '').includes('underline');

      blocks.push({
        type: 'paragraph',
        tag,
        text,
        align: align === 'start' ? 'left' : (align === 'end' ? 'right' : align),
        rtl,
        fontSize: Math.round(fontSize * 0.75 * 10) / 10,
        bold,
        italic,
        underline
      });
    });

    return blocks;
  }

  function renderPaginatedPreview(editorEl, previewContainer, options = {}) {
    if (!editorEl || !previewContainer) return { pageCount: 0 };

    const maxPageHeight = options.maxPageHeight || A4_CONTENT_HEIGHT_PX;
    const fontFamily = options.fontFamily || "'Noto Sans KR', 'Inter', sans-serif";
    const footerLabel = options.footerLabel || '도큐스튜디오';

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
      footer.innerHTML = `<span>${footerLabel}</span><span>- ${pageNum} -</span>`;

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
