(function () {
  'use strict';

  const VIEWS = ['home', 'word', 'hwpx', 'excel', 'hancell', 'pdf', 'booklet'];

  const state = {
    meta: {
      name: '도큐스튜디오 (DocuStudio)',
      subtitle: '올인원 문서 오피스',
      version: '2.0.0',
      platform: 'web'
    },
    currentView: 'home',
    excelSheet: null,
    hancellSheet: null,
    pdf: {
      doc: null,
      fileName: '',
      extractedPages: [],
      previewPageIndex: 0
    },
    booklet: {
      bytes: null,
      fileName: '',
      pdfDoc: null,
      pageCount: 0,
      plan: null,
      activeVolIdx: 0,
      activeSheetIdx: 0,
      side: 'front',
      thumbCache: new Map()
    }
  };

  function showToast(message, type = 'info') {
    const el = document.getElementById('toast-banner');
    const txt = document.getElementById('toast-text');
    el.className = 'px-5 py-2 text-xs font-medium flex items-center justify-between shrink-0 ' + (
      type === 'error'
        ? 'bg-red-600 text-white'
        : type === 'success'
          ? 'bg-emerald-600 text-white'
          : 'bg-indigo-600 text-white'
    );
    txt.textContent = message;
    el.classList.remove('hidden');
  }

  function hideToast() {
    document.getElementById('toast-banner').classList.add('hidden');
  }

  function assertEnginesReady() {
    const missing = [];
    if (!window.EditorPaginationCore) missing.push('EditorPaginationCore');
    if (!window.MultilingualPdfEngine) missing.push('MultilingualPdfEngine');
    if (!window.HwpxNativeEngine) missing.push('HwpxNativeEngine');
    if (!window.DocuSpreadsheetEngine) missing.push('DocuSpreadsheetEngine');
    if (missing.length) {
      throw new Error(`필수 엔진 로드 누락: ${missing.join(', ')}`);
    }

    if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.min.js';
    }
  }

  async function syncAppVersion() {
    try {
      if (window.docuStudioAPI && typeof window.docuStudioAPI.getAppMeta === 'function') {
        const meta = await window.docuStudioAPI.getAppMeta();
        if (meta && meta.version) state.meta = { ...state.meta, ...meta };
      } else {
        const res = await fetch('../package.json').catch(() => null);
        if (res && res.ok) {
          const pkg = await res.json();
          if (pkg && pkg.version) state.meta.version = pkg.version;
        }
      }
    } catch (err) {
      console.warn('[VersionSync]', err.message);
    }

    const vTag = `v${state.meta.version}`;
    document.title = `${state.meta.name} - ${state.meta.subtitle} ${vTag}`;
    document.querySelectorAll('.js-app-version').forEach((node) => {
      node.textContent = vTag;
    });
    document.getElementById('info-modal-body').innerHTML = [
      `<p><strong>앱 이름:</strong> ${state.meta.name} - ${state.meta.subtitle}</p>`,
      `<p><strong>현재 버전:</strong> ${vTag}</p>`,
      `<p><strong>실행 환경:</strong> ${window.docuStudioAPI ? 'Electron Desktop (' + state.meta.platform + ')' : 'Web Standalone'}</p>`
    ].join('');
  }

  /* ================= 자동 / 수동 업데이트 UI 연동 ================= */
  function setupAutoUpdaterUI() {
    const banner = document.getElementById('update-banner');
    const textEl = document.getElementById('update-banner-text');
    const actionBtn = document.getElementById('btn-update-action');
    const dismissBtn = document.getElementById('btn-update-dismiss');
    const checkTopBtn = document.getElementById('btn-check-update-top');
    const checkModalBtn = document.getElementById('btn-check-update-modal');

    let currentUpdateState = 'idle';
    let manualChecking = false;

    dismissBtn.addEventListener('click', () => banner.classList.add('hidden'));

    const runManualCheck = async () => {
      if (!window.docuStudioAPI || !window.docuStudioAPI.updater) {
        return showToast('웹 브라우저 미리보기 모드에서는 자동 업데이트를 지원하지 않습니다.', 'info');
      }
      manualChecking = true;
      showToast('최신 버전을 확인하는 중입니다...', 'info');
      const res = await window.docuStudioAPI.updater.check();
      if (!res.ok) {
        manualChecking = false;
        showToast(res.reason || '업데이트를 확인할 수 없습니다.', 'error');
      }
    };

    checkTopBtn.addEventListener('click', runManualCheck);
    checkModalBtn.addEventListener('click', runManualCheck);

    if (!window.docuStudioAPI || !window.docuStudioAPI.updater) return;

    actionBtn.addEventListener('click', () => {
      if (currentUpdateState === 'available') {
        window.docuStudioAPI.updater.download();
      } else if (currentUpdateState === 'downloaded') {
        window.docuStudioAPI.updater.install();
      }
    });

    window.docuStudioAPI.updater.onStatus((info) => {
      currentUpdateState = info.state;

      if (info.state === 'available') {
        manualChecking = false;
        textEl.textContent = `새 버전 v${info.version}이 출시되었습니다! (현재 v${state.meta.version})`;
        actionBtn.textContent = info.canAutoInstall ? '지금 다운로드' : '다운로드 페이지 열기';
        actionBtn.disabled = false;
        banner.classList.remove('hidden');
        hideToast();
      } else if (info.state === 'latest') {
        if (manualChecking) {
          manualChecking = false;
          showToast(`현재 최신 버전(v${state.meta.version})을 사용 중입니다.`, 'success');
        }
      } else if (info.state === 'downloading') {
        textEl.textContent = `새 버전 업데이트 다운로드 중... (${info.percent}%)`;
        actionBtn.textContent = `${info.percent}%`;
        actionBtn.disabled = true;
        banner.classList.remove('hidden');
      } else if (info.state === 'downloaded') {
        textEl.textContent = `v${info.version} 다운로드가 완료되었습니다. 재시작하면 자동 설치됩니다.`;
        actionBtn.textContent = '지금 재시작 및 설치';
        actionBtn.disabled = false;
        banner.classList.remove('hidden');
      } else if (info.state === 'silent-error') {
        if (manualChecking) {
          manualChecking = false;
          showToast('업데이트 확인에 실패했습니다. 네트워크 또는 공개 릴리스 상태를 확인해 주세요.', 'error');
        }
      }
    });
  }

  async function saveBinary(data, defaultName, mimeType, filterName, ext) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
    if (window.docuStudioAPI && typeof window.docuStudioAPI.saveFile === 'function') {
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      const res = await window.docuStudioAPI.saveFile({
        defaultName,
        filters: [{ name: filterName, extensions: [ext] }],
        base64Data: btoa(binary)
      });
      if (res && res.error) throw new Error(res.error);
      if (res && !res.canceled) showToast(`저장 완료: ${res.filePath}`, 'success');
      return;
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`다운로드 시작: ${defaultName}`, 'success');
  }

  function navigate(viewName) {
    if (!VIEWS.includes(viewName)) return;
    state.currentView = viewName;

    VIEWS.forEach((v) => {
      const el = document.getElementById(`view-${v}`);
      if (el) el.classList.toggle('hidden', v !== viewName);
    });

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      const active = btn.dataset.nav === viewName;
      btn.classList.toggle('ring-2', active);
      btn.classList.toggle('ring-white/80', active);
      btn.classList.toggle('bg-white/15', active);
    });

    if (viewName === 'word') refreshDocumentPreview('word');
    if (viewName === 'hwpx') refreshDocumentPreview('hwpx');
  }

  /* ================= WORD & HWPX 독립 문서 편집기 ================= */
  function refreshDocumentPreview(kind) {
    try {
      const editorEl = document.getElementById(`${kind}-editor`);
      const previewEl = document.getElementById(`${kind}-preview`);
      const fontEl = document.getElementById(`${kind}-font`);
      const countEl = document.getElementById(`${kind}-page-count`);
      const res = window.EditorPaginationCore.renderPaginatedPreview(editorEl, previewEl, {
        fontFamily: fontEl ? fontEl.value : undefined,
        footerLabel: `${kind === 'hwpx' ? '한글 HWPX' : 'MS Word'} · DocuStudio v${state.meta.version}`
      });
      if (countEl) countEl.textContent = `총 ${res.pageCount}쪽`;
    } catch (err) {
      showToast(`페이지 미리보기 오류: ${err.message}`, 'error');
    }
  }

  function setupDocumentEditor(kind) {
    const editorEl = document.getElementById(`${kind}-editor`);
    const fontEl = document.getElementById(`${kind}-font`);
    const sizeEl = document.getElementById(`${kind}-size`);

    document.querySelectorAll(`[data-editor="${kind}"][data-cmd]`).forEach((btn) => {
      btn.addEventListener('click', () => {
        window.EditorPaginationCore.applyCommand(editorEl, btn.dataset.cmd, btn.dataset.val || null);
        refreshDocumentPreview(kind);
      });
    });

    if (fontEl) {
      fontEl.addEventListener('change', (e) => {
        editorEl.style.fontFamily = e.target.value;
        refreshDocumentPreview(kind);
      });
    }

    if (sizeEl) {
      sizeEl.addEventListener('change', (e) => {
        window.EditorPaginationCore.applyCommand(editorEl, 'fontSizePx', e.target.value);
        refreshDocumentPreview(kind);
      });
    }

    let timer = null;
    editorEl.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => refreshDocumentPreview(kind), 320);
    });

    if (kind === 'word') {
      document.getElementById('word-open-input').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) await openFileInTarget(file, 'word');
        e.target.value = '';
      });
      document.getElementById('word-save-btn').addEventListener('click', async () => {
        try {
          const blocks = window.EditorPaginationCore.serializeEditorBlocks(editorEl);
          const blob = await window.MultilingualPdfEngine.buildMultilingualDOCX([{ blocks }]);
          await saveBinary(blob, `Word_DocuStudio_v${state.meta.version}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word Document', 'docx');
        } catch (err) {
          showToast(`DOCX 저장 실패: ${err.message}`, 'error');
        }
      });
    } else if (kind === 'hwpx') {
      document.getElementById('hwpx-open-input').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) await openFileInTarget(file, 'hwpx');
        e.target.value = '';
      });
      document.getElementById('hwpx-save-btn').addEventListener('click', async () => {
        try {
          const blocks = window.EditorPaginationCore.serializeEditorBlocks(editorEl);
          const blob = await window.HwpxNativeEngine.buildHwpx(blocks, {
            title: '도큐스튜디오 한글 문서',
            creator: `DocuStudio v${state.meta.version}`
          });
          await saveBinary(blob, `HWPX_DocuStudio_v${state.meta.version}.hwpx`, 'application/hwp+zip', 'HWPX Document', 'hwpx');
        } catch (err) {
          showToast(`HWPX 저장 실패: ${err.message}`, 'error');
        }
      });
    }
  }

  /* ================= EXCEL & HANCELL 독립 스프레드시트 ================= */
  function setupSpreadsheets() {
    state.excelSheet = new window.DocuSpreadsheetEngine.DocuSpreadsheet({
      mode: 'excel',
      gridContainer: document.getElementById('excel-grid'),
      tabsContainer: document.getElementById('excel-tabs'),
      formulaInput: document.getElementById('excel-formula'),
      cellAddrEl: document.getElementById('excel-addr')
    });

    state.hancellSheet = new window.DocuSpreadsheetEngine.DocuSpreadsheet({
      mode: 'hancell',
      gridContainer: document.getElementById('hancell-grid'),
      tabsContainer: document.getElementById('hancell-tabs'),
      formulaInput: document.getElementById('hancell-formula'),
      cellAddrEl: document.getElementById('hancell-addr')
    });

    const bindSheetToolbar = (mode, instance) => {
      document.querySelectorAll(`[data-ss="${mode}"]`).forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.act;
          if (act === 'bold') instance.setCellStyle({ bold: !instance.getCellStyle(instance.selected.row, instance.selected.col).bold });
          else if (act === 'left' || act === 'center' || act === 'right') instance.setCellStyle({ align: act });
          else if (act === 'comma' || act === 'krw' || act === 'percent' || act === 'general') instance.setCellStyle({ format: act });
          else if (act === 'addRow') instance.addRow();
          else if (act === 'addCol') instance.addCol();
          else if (act === 'template') instance.loadTemplate(btn.dataset.tpl);
        });
      });

      document.getElementById(`${mode}-open-input`).addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) await openFileInTarget(file, mode);
        e.target.value = '';
      });

      document.getElementById(`${mode}-save-btn`).addEventListener('click', async () => {
        try {
          const bytes = instance.exportToXlsxBytes();
          const prefix = mode === 'hancell' ? 'Hancell' : 'Excel';
          await saveBinary(
            bytes,
            `${prefix}_DocuStudio_v${state.meta.version}.xlsx`,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Spreadsheet',
            'xlsx'
          );
        } catch (err) {
          showToast(`스프레드시트 저장 실패: ${err.message}`, 'error');
        }
      });
    };

    bindSheetToolbar('excel', state.excelSheet);
    bindSheetToolbar('hancell', state.hancellSheet);
  }

  /* ================= PDF 정밀 인식 & 좌우 비교 뷰 ================= */
  async function renderPdfComparePage(index) {
    const pages = state.pdf.extractedPages;
    if (!state.pdf.doc || !pages.length) return;
    const clamped = Math.max(0, Math.min(pages.length - 1, index));
    state.pdf.previewPageIndex = clamped;

    const info = pages[clamped];
    document.getElementById('pdf-compare-indicator').textContent =
      `페이지 ${clamped + 1} / ${pages.length} · 레이아웃: ${info.layoutMode} · 언어: ${info.detectedLang} · 표 ${info.tableCount}개 · 문단 ${info.paraCount}개${info.ocrUsed ? ' · [OCR 적용됨]' : ''}`;

    const canvas = document.getElementById('pdf-orig-canvas');
    const page = await state.pdf.doc.getPage(clamped + 1);
    const viewport = page.getViewport({ scale: 1.15 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const outEl = document.getElementById('pdf-extracted-preview');
    outEl.innerHTML = info.html || '<p class="text-slate-400">(추출된 텍스트가 없습니다. OCR 옵션을 켜고 다시 시도해 주세요.)</p>';
  }

  function setupPdfRecognizer() {
    document.getElementById('btn-run-pdf-extract').addEventListener('click', async () => {
      const fileInput = document.getElementById('input-pdf-extract');
      const file = fileInput.files && fileInput.files[0];
      if (!file) return showToast('인식할 PDF 파일을 선택해 주세요.', 'error');
      await runPdfExtractionFile(file);
    });

    document.getElementById('pdf-prev-page').addEventListener('click', () => renderPdfComparePage(state.pdf.previewPageIndex - 1));
    document.getElementById('pdf-next-page').addEventListener('click', () => renderPdfComparePage(state.pdf.previewPageIndex + 1));

    document.getElementById('pdf-extracted-preview').addEventListener('input', (e) => {
      if (state.pdf.extractedPages[state.pdf.previewPageIndex]) {
        state.pdf.extractedPages[state.pdf.previewPageIndex].html = e.target.innerHTML;
      }
    });

    const getCombinedHtml = () => state.pdf.extractedPages
      .map((p) => p.html)
      .join('\n<div class="docu-page-break" data-block-type="pageBreak" contenteditable="false"><span>--- 쪽 나누기 (Page Break) ---</span></div>\n');

    document.getElementById('btn-pdf-to-word').addEventListener('click', () => {
      if (!state.pdf.extractedPages.length) return;
      document.getElementById('word-editor').innerHTML = getCombinedHtml();
      navigate('word');
      showToast('PDF 추출 결과를 MS 워드 편집기로 보냈습니다.', 'success');
    });

    document.getElementById('btn-pdf-to-hwpx').addEventListener('click', () => {
      if (!state.pdf.extractedPages.length) return;
      document.getElementById('hwpx-editor').innerHTML = getCombinedHtml();
      navigate('hwpx');
      showToast('PDF 추출 결과를 한글(HWPX) 편집기로 보냈습니다.', 'success');
    });

    document.getElementById('btn-pdf-tables-to-excel').addEventListener('click', () => {
      if (!state.pdf.extractedPages.length) return;
      const allRows = [];
      state.pdf.extractedPages.forEach((pg, pIdx) => {
        pg.blocks.filter((b) => b.type === 'table').forEach((tbl, tIdx) => {
          allRows.push([`[페이지 ${pIdx + 1} - 표 ${tIdx + 1}]`]);
          tbl.rows.forEach((r) => allRows.push(r));
          allRows.push([]);
        });
      });
      if (!allRows.length) return showToast('추출된 표(Table)가 없습니다. 열 분리 임계비를 낮춰 다시 시도해 보세요.', 'error');
      state.excelSheet.loadMatrix(allRows, 'PDF_추출표');
      navigate('excel');
      showToast('PDF에서 인식된 모든 표를 MS 엑셀로 불러왔습니다.', 'success');
    });

    document.getElementById('btn-pdf-save-docx').addEventListener('click', async () => {
      try {
        const blob = await window.MultilingualPdfEngine.buildMultilingualDOCX(state.pdf.extractedPages);
        const base = (state.pdf.fileName || 'Extracted').replace(/\.pdf$/i, '');
        await saveBinary(blob, `${base}_변환.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word Document', 'docx');
      } catch (err) {
        showToast(`DOCX 저장 실패: ${err.message}`, 'error');
      }
    });
  }

  async function runPdfExtractionFile(file) {
    const progressEl = document.getElementById('pdf-extract-progress');
    progressEl.classList.remove('hidden');
    try {
      assertEnginesReady();
      const buf = await file.arrayBuffer();
      const pdfDoc = await window.pdfjsLib.getDocument({ data: buf }).promise;
      state.pdf.doc = pdfDoc;
      state.pdf.fileName = file.name;

      const spaceRatio = parseFloat(document.getElementById('input-space-ratio').value) || 0.22;
      const colRatio = parseFloat(document.getElementById('input-col-ratio').value) || 1.8;
      const enableOcrFallback = document.getElementById('check-ocr-fallback').checked;
      const forceOcr = document.getElementById('check-force-ocr').checked;
      const ocrLangs = document.getElementById('input-ocr-langs').value.trim() || 'kor+eng+jpn+chi_sim';

      const results = [];
      for (let p = 1; p <= pdfDoc.numPages; p++) {
        progressEl.textContent = `정밀 분석 중 (${p} / ${pdfDoc.numPages} 페이지)...`;
        const page = await pdfDoc.getPage(p);
        const res = await window.MultilingualPdfEngine.extractMultilingualPage(page, {
          spaceRatio,
          colRatio,
          enableOcrFallback,
          forceOcr,
          ocrLangs,
          onOcrProgress: ({ status, progress }) => {
            progressEl.textContent = `페이지 ${p}/${pdfDoc.numPages} OCR 인식 중 (${status} ${Math.round(progress * 100)}%)`;
          }
        });
        results.push(res);
      }

      state.pdf.extractedPages = results;
      ['btn-pdf-to-word', 'btn-pdf-to-hwpx', 'btn-pdf-tables-to-excel', 'btn-pdf-save-docx'].forEach((id) => {
        document.getElementById(id).disabled = false;
      });

      progressEl.textContent = `완료: ${file.name} (${results.length}페이지 정밀 분석 완료)`;
      document.getElementById('pdf-compare-box').classList.remove('hidden');
      await renderPdfComparePage(0);
      showToast('PDF 정밀 인식이 완료되었습니다.', 'success');
    } catch (err) {
      progressEl.classList.add('hidden');
      showToast(`PDF 인식 실패: ${err.message}`, 'error');
    }
  }

  /* ================= PDF 분철 & 책 제본 + 실시간 미리보기 ================= */
  async function getBookletPageThumb(pageNum) {
    if (!pageNum || !state.booklet.pdfDoc) return null;
    if (state.booklet.thumbCache.has(pageNum)) return state.booklet.thumbCache.get(pageNum);

    const page = await state.booklet.pdfDoc.getPage(pageNum);
    const vp = page.getViewport({ scale: 0.75 });
    const c = document.createElement('canvas');
    c.width = vp.width;
    c.height = vp.height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    state.booklet.thumbCache.set(pageNum, c);
    return c;
  }

  function readBookletOptions() {
    return {
      mode: document.getElementById('booklet-mode').value,
      paperSize: document.getElementById('booklet-paper').value,
      orientation: document.getElementById('booklet-orientation').value,
      binding: document.getElementById('booklet-binding').value,
      marginPt: parseFloat(document.getElementById('booklet-margin').value) || 18,
      pagesPerVolume: parseInt(document.getElementById('booklet-per-vol').value, 10) || 0
    };
  }

  async function refreshBookletPreview() {
    if (!state.booklet.pdfDoc) return;
    const opts = readBookletOptions();
    const plan = window.MultilingualPdfEngine.calculateBookletImposition(state.booklet.pageCount, opts);
    state.booklet.plan = plan;

    if (state.booklet.activeVolIdx >= plan.volumes.length) state.booklet.activeVolIdx = 0;
    const vol = plan.volumes[state.booklet.activeVolIdx];
    if (state.booklet.activeSheetIdx >= vol.sheets.length) state.booklet.activeSheetIdx = 0;

    const volSelect = document.getElementById('booklet-vol-select');
    volSelect.innerHTML = plan.volumes
      .map((v, idx) => `<option value="${idx}" ${idx === state.booklet.activeVolIdx ? 'selected' : ''}>제 ${v.volumeIndex}권 (${v.startPage}~${v.endPage}p · 빈쪽 +${v.blankAdded})</option>`)
      .join('');

    document.getElementById('booklet-summary-bar').textContent =
      `원본 ${plan.totalPages}p → 총 ${plan.volumeCount}권 분철 · 현재 제${vol.volumeIndex}권 (${vol.sheets.length}장 양면 인쇄 / 패딩 후 ${vol.paddedPages}p)`;

    const sheetListEl = document.getElementById('booklet-sheet-list');
    sheetListEl.innerHTML = '';
    vol.sheets.forEach((s, idx) => {
      const btn = document.createElement('button');
      const active = idx === state.booklet.activeSheetIdx;
      btn.className = active
        ? 'w-full text-left px-3 py-2 rounded-lg text-xs font-semibold bg-purple-600 text-white'
        : 'w-full text-left px-3 py-2 rounded-lg text-xs bg-slate-100 hover:bg-slate-200 text-slate-700';
      const fmt = (p) => (p ? `${p}p` : '빈쪽');
      btn.innerHTML = `<div>시트 ${s.sheetNum}</div><div class="text-[10px] opacity-80">앞[${fmt(s.front[0])} | ${fmt(s.front[1])}] · 뒤[${fmt(s.back[0])} | ${fmt(s.back[1])}]</div>`;
      btn.addEventListener('click', () => {
        state.booklet.activeSheetIdx = idx;
        refreshBookletPreview();
      });
      sheetListEl.appendChild(btn);
    });

    const sheet = vol.sheets[state.booklet.activeSheetIdx];
    const pair = state.booklet.side === 'back' ? sheet.back : sheet.front;

    const canvas = document.getElementById('booklet-preview-canvas');
    const isLandscape = opts.orientation === 'landscape';
    canvas.width = isLandscape ? 840 : 600;
    canvas.height = isLandscape ? 594 : 840;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const marginPx = Math.round(opts.marginPt * 1.1);
    const halfW = canvas.width / 2;

    const drawHalf = async (pageNum, slotIdx) => {
      const slotX = slotIdx === 0 ? 0 : halfW;
      const availW = Math.max(40, halfW - marginPx * 2);
      const availH = Math.max(40, canvas.height - marginPx * 2);

      ctx.save();
      ctx.strokeStyle = '#cbd5e1';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(slotX + marginPx, marginPx, availW, availH);
      ctx.restore();

      if (!pageNum) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(slotX + marginPx + 1, marginPx + 1, availW - 2, availH - 2);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 15px "Noto Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('자동 추가된 빈 페이지', slotX + halfW / 2, canvas.height / 2);
        ctx.font = '12px "Noto Sans KR", sans-serif';
        ctx.fillText('(4의 배수 제본 패딩)', slotX + halfW / 2, canvas.height / 2 + 22);
        return;
      }

      const thumb = await getBookletPageThumb(pageNum);
      if (thumb) {
        const scale = Math.min(availW / thumb.width, availH / thumb.height);
        const w = thumb.width * scale;
        const h = thumb.height * scale;
        const x = slotX + marginPx + (availW - w) / 2;
        const y = marginPx + (availH - h) / 2;
        ctx.drawImage(thumb, x, y, w, h);
        ctx.strokeStyle = '#e2e8f0';
        ctx.strokeRect(x, y, w, h);
      }

      ctx.fillStyle = 'rgba(88, 28, 135, 0.88)';
      ctx.fillRect(slotX + halfW / 2 - 34, canvas.height - 34, 68, 22);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`원본 ${pageNum}p`, slotX + halfW / 2, canvas.height - 19);
    };

    await drawHalf(pair[0], 0);
    await drawHalf(pair[1], 1);

    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(halfW, 0);
    ctx.lineTo(halfW, canvas.height);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 11px "Noto Sans KR", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('▼ 중앙 접지/제본선', halfW, 16);

    document.getElementById('booklet-side-label').textContent =
      `제 ${vol.volumeIndex}권 · 시트 ${sheet.sheetNum} · ${state.booklet.side === 'front' ? '앞면 (Front)' : '뒷면 (Back)'} [${opts.binding === 'right' ? '우철' : '좌철'}]`;
  }

  async function loadBookletFile(file) {
    try {
      assertEnginesReady();
      const buf = await file.arrayBuffer();
      const cloned = buf.slice(0);
      const pdfDoc = await window.pdfjsLib.getDocument({ data: cloned }).promise;

      state.booklet.bytes = buf;
      state.booklet.fileName = file.name;
      state.booklet.pdfDoc = pdfDoc;
      state.booklet.pageCount = pdfDoc.numPages;
      state.booklet.activeVolIdx = 0;
      state.booklet.activeSheetIdx = 0;
      state.booklet.side = 'front';
      state.booklet.thumbCache.clear();

      document.getElementById('booklet-preview-area').classList.remove('hidden');
      document.getElementById('btn-build-booklet').disabled = false;
      await refreshBookletPreview();
      showToast(`제본 미리보기 준비 완료 (${file.name}, 총 ${pdfDoc.numPages}페이지)`, 'success');
    } catch (err) {
      showToast(`PDF 불러오기 실패: ${err.message}`, 'error');
    }
  }

  function setupBookletStudio() {
    document.getElementById('input-pdf-booklet').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await loadBookletFile(file);
    });

    ['booklet-mode', 'booklet-paper', 'booklet-orientation', 'booklet-binding', 'booklet-margin', 'booklet-per-vol'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => refreshBookletPreview());
    });

    document.getElementById('booklet-vol-select').addEventListener('change', (e) => {
      state.booklet.activeVolIdx = parseInt(e.target.value, 10) || 0;
      state.booklet.activeSheetIdx = 0;
      refreshBookletPreview();
    });

    document.getElementById('btn-side-front').addEventListener('click', () => {
      state.booklet.side = 'front';
      refreshBookletPreview();
    });
    document.getElementById('btn-side-back').addEventListener('click', () => {
      state.booklet.side = 'back';
      refreshBookletPreview();
    });

    document.getElementById('btn-build-booklet').addEventListener('click', async () => {
      if (!state.booklet.bytes) return showToast('먼저 PDF 파일을 불러와 주세요.', 'error');
      try {
        const opts = readBookletOptions();
        const result = await window.MultilingualPdfEngine.buildBookletPDF(state.booklet.bytes, opts);
        const base = state.booklet.fileName.replace(/\.pdf$/i, '');

        if (result.volumeOutputs.length === 1) {
          await saveBinary(result.volumeOutputs[0].bytes, `${base}_제본.pdf`, 'application/pdf', 'PDF Document', 'pdf');
        } else {
          const zip = new window.JSZip();
          result.volumeOutputs.forEach((vol) => {
            zip.file(`${base}_제${vol.volumeIndex}권_(${vol.startPage}-${vol.endPage}p).pdf`, vol.bytes);
          });
          const zipBlob = await zip.generateAsync({ type: 'blob' });
          await saveBinary(zipBlob, `${base}_분철_${result.volumeOutputs.length}권.zip`, 'application/zip', 'ZIP Archive', 'zip');
        }
      } catch (err) {
        showToast(`제본/분철 PDF 저장 실패: ${err.message}`, 'error');
      }
    });
  }

  /* ================= 홈 화면 파일 자동 라우팅 ================= */
  async function openFileInTarget(file, forcedTarget = null) {
    try {
      assertEnginesReady();
      const ext = file.name.split('.').pop().toLowerCase();
      const target = forcedTarget || (
        ext === 'hwpx' ? 'hwpx'
          : ext === 'docx' ? 'word'
            : (ext === 'xlsx' || ext === 'xls' || ext === 'csv') ? 'excel'
              : ext === 'pdf' ? 'pdf' : null
      );

      if (!target) throw new Error(`지원하지 않는 파일 형식입니다: .${ext}`);

      if (target === 'word') {
        const buf = await file.arrayBuffer();
        const res = await window.mammoth.convertToHtml({ arrayBuffer: buf });
        document.getElementById('word-editor').innerHTML = res.value || '<p></p>';
        navigate('word');
        showToast(`MS 워드에서 열었습니다: ${file.name}`, 'success');
      } else if (target === 'hwpx') {
        const buf = await file.arrayBuffer();
        const parsed = await window.HwpxNativeEngine.parseHwpx(buf);
        document.getElementById('hwpx-editor').innerHTML = parsed.html || '<p></p>';
        navigate('hwpx');
        showToast(`한글(HWPX)에서 열었습니다: ${file.name}`, 'success');
      } else if (target === 'excel' || target === 'hancell') {
        const buf = await file.arrayBuffer();
        const sheetInst = target === 'hancell' ? state.hancellSheet : state.excelSheet;
        sheetInst.loadFromXlsxBuffer(buf);
        navigate(target);
        showToast(`${target === 'hancell' ? '한셀' : 'MS 엑셀'}에서 열었습니다: ${file.name}`, 'success');
      } else if (target === 'pdf') {
        navigate('pdf');
        await runPdfExtractionFile(file);
      }
    } catch (err) {
      showToast(`파일 열기 실패: ${err.message}`, 'error');
    }
  }

  function setupHomeDropzone() {
    const zone = document.getElementById('home-dropzone');
    const fileInput = document.getElementById('home-quick-file');

    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('border-indigo-500', 'bg-indigo-50/70');
    });
    zone.addEventListener('dragleave', () => {
      zone.classList.remove('border-indigo-500', 'bg-indigo-50/70');
    });
    zone.addEventListener('drop', async (e) => {
      e.preventDefault();
      zone.classList.remove('border-indigo-500', 'bg-indigo-50/70');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await openFileInTarget(file);
    });
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await openFileInTarget(file);
      e.target.value = '';
    });
  }

  window.addEventListener('DOMContentLoaded', async () => {
    try {
      await syncAppVersion();
      assertEnginesReady();

      document.getElementById('btn-close-toast').addEventListener('click', hideToast);
      document.querySelectorAll('[data-nav]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(btn.dataset.nav));
      });
      document.getElementById('btn-app-info').addEventListener('click', () => {
        document.getElementById('info-modal').classList.remove('hidden');
      });
      document.getElementById('btn-close-info').addEventListener('click', () => {
        document.getElementById('info-modal').classList.add('hidden');
      });

      setupAutoUpdaterUI();
      setupHomeDropzone();
      setupDocumentEditor('word');
      setupDocumentEditor('hwpx');
      setupSpreadsheets();
      setupPdfRecognizer();
      setupBookletStudio();

      navigate('home');
    } catch (err) {
      showToast(`초기화 오류: ${err.message}`, 'error');
    }
  });
})();
