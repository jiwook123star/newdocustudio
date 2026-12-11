(function (globalScope) {
  'use strict';

  function colIndexToLetter(colIdx) {
    let letter = '';
    let n = colIdx + 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      letter = String.fromCharCode(65 + rem) + letter;
      n = Math.floor((n - 1) / 26);
    }
    return letter;
  }

  function letterToColIndex(letters) {
    let idx = 0;
    const up = letters.toUpperCase();
    for (let i = 0; i < up.length; i++) {
      idx = idx * 26 + (up.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function parseCellRef(ref) {
    const m = /^([A-Z]+)(\d+)$/i.exec(String(ref || '').trim());
    if (!m) return null;
    return { col: letterToColIndex(m[1]), row: parseInt(m[2], 10) - 1 };
  }

  class DocuSpreadsheet {
    constructor(options) {
      this.mode = options.mode === 'hancell' ? 'hancell' : 'excel';
      this.gridContainer = options.gridContainer;
      this.tabsContainer = options.tabsContainer;
      this.formulaInput = options.formulaInput;
      this.cellAddrEl = options.cellAddrEl;
      this.onChange = typeof options.onChange === 'function' ? options.onChange : () => {};

      this.sheets = [this.createEmptySheet(this.mode === 'hancell' ? '시트1' : 'Sheet1', 28, 12)];
      this.activeSheetIndex = 0;
      this.selected = { row: 0, col: 0 };

      this.bindFormulaBar();
      this.render();
    }

    createEmptySheet(name, rows = 28, cols = 12) {
      const data = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));
      const styles = {}; // key: "r:c" -> { bold, align, format, bg }
      return { name, rows, cols, data, styles };
    }

    get activeSheet() {
      return this.sheets[this.activeSheetIndex];
    }

    getCellStyle(r, c) {
      return this.activeSheet.styles[`${r}:${c}`] || {};
    }

    setCellStyle(patch) {
      const key = `${this.selected.row}:${this.selected.col}`;
      this.activeSheet.styles[key] = { ...this.getCellStyle(this.selected.row, this.selected.col), ...patch };
      this.renderGrid();
      this.onChange();
    }

    bindFormulaBar() {
      if (!this.formulaInput) return;
      this.formulaInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.setCellValue(this.selected.row, this.selected.col, this.formulaInput.value);
          this.selectCell(Math.min(this.activeSheet.rows - 1, this.selected.row + 1), this.selected.col);
        }
      });
      this.formulaInput.addEventListener('blur', () => {
        const curRaw = this.activeSheet.data[this.selected.row][this.selected.col];
        if (this.formulaInput.value !== curRaw) {
          this.setCellValue(this.selected.row, this.selected.col, this.formulaInput.value);
        }
      });
    }

    getRangeValues(startRef, endRef, visited) {
      const s = parseCellRef(startRef);
      const e = parseCellRef(endRef);
      if (!s || !e) return [];
      const rMin = Math.min(s.row, e.row);
      const rMax = Math.max(s.row, e.row);
      const cMin = Math.min(s.col, e.col);
      const cMax = Math.max(s.col, e.col);
      const vals = [];
      for (let r = rMin; r <= rMax; r++) {
        for (let c = cMin; c <= cMax; c++) {
          const v = this.evaluateCell(r, c, visited);
          const num = parseFloat(String(v).replace(/[,₩%]/g, ''));
          if (!Number.isNaN(num)) vals.push(num);
        }
      }
      return vals;
    }

    evaluateCell(r, c, visited = new Set()) {
      const sheet = this.activeSheet;
      if (r < 0 || r >= sheet.rows || c < 0 || c >= sheet.cols) return '';
      const raw = String(sheet.data[r][c] ?? '');
      if (!raw.startsWith('=')) return raw;

      const key = `${r}:${c}`;
      if (visited.has(key)) return '#CYCLE!';
      const nextVisited = new Set(visited);
      nextVisited.add(key);

      try {
        let expr = raw.slice(1).trim();

        // 한글 함수명 -> 표준 함수명 치환 (한셀/엑셀 공용)
        expr = expr
          .replace(/합계\s*\(/gi, 'SUM(')
          .replace(/평균\s*\(/gi, 'AVERAGE(')
          .replace(/최소\s*\(/gi, 'MIN(')
          .replace(/최대\s*\(/gi, 'MAX(')
          .replace(/개수\s*\(/gi, 'COUNT(');

        // 범위 함수 치환
        expr = expr.replace(/(SUM|AVERAGE|MIN|MAX|COUNT)\s*\(\s*([A-Z]+\d+)\s*:\s*([A-Z]+\d+)\s*\)/gi, (_, fn, a, b) => {
          const vals = this.getRangeValues(a, b, nextVisited);
          const up = fn.toUpperCase();
          if (up === 'COUNT') return String(vals.length);
          if (!vals.length) return '0';
          if (up === 'SUM') return String(vals.reduce((acc, v) => acc + v, 0));
          if (up === 'AVERAGE') return String(vals.reduce((acc, v) => acc + v, 0) / vals.length);
          if (up === 'MIN') return String(Math.min(...vals));
          if (up === 'MAX') return String(Math.max(...vals));
          return '0';
        });

        // 단일 셀 참조 치환
        expr = expr.replace(/\b([A-Z]+\d+)\b/gi, (ref) => {
          const pos = parseCellRef(ref);
          if (!pos) return '0';
          const val = this.evaluateCell(pos.row, pos.col, nextVisited);
          const num = parseFloat(String(val).replace(/[,₩%]/g, ''));
          return Number.isNaN(num) ? '0' : String(num);
        });

        // 안전한 산술 수식만 허용
        if (!/^[\d+\-*/().\s]+$/.test(expr)) return '#ERR!';
        const computed = Function(`"use strict"; return (${expr});`)();
        if (typeof computed === 'number' && Number.isFinite(computed)) {
          return Math.round(computed * 10000) / 10000;
        }
        return '#ERR!';
      } catch (_e) {
        return '#ERR!';
      }
    }

    formatDisplay(val, style) {
      if (val === '' || val === null || val === undefined) return '';
      const num = parseFloat(String(val).replace(/,/g, ''));
      if (Number.isNaN(num) || String(val).startsWith('#')) return String(val);

      if (style.format === 'comma') return num.toLocaleString('ko-KR');
      if (style.format === 'krw') return `₩${Math.round(num).toLocaleString('ko-KR')}`;
      if (style.format === 'percent') return `${(num * 100).toFixed(1)}%`;
      return String(val);
    }

    setCellValue(r, c, value) {
      this.activeSheet.data[r][c] = value;
      this.renderGrid();
      this.syncFormulaBar();
      this.onChange();
    }

    selectCell(r, c) {
      this.selected = { row: r, col: c };
      this.syncFormulaBar();
      this.highlightSelection();
    }

    syncFormulaBar() {
      const addr = `${colIndexToLetter(this.selected.col)}${this.selected.row + 1}`;
      if (this.cellAddrEl) this.cellAddrEl.textContent = addr;
      if (this.formulaInput) {
        this.formulaInput.value = this.activeSheet.data[this.selected.row][this.selected.col] ?? '';
      }
    }

    highlightSelection() {
      this.gridContainer.querySelectorAll('td.ss-selected').forEach((el) => el.classList.remove('ss-selected'));
      const target = this.gridContainer.querySelector(`td[data-r="${this.selected.row}"][data-c="${this.selected.col}"]`);
      if (target) target.classList.add('ss-selected');
    }

    addRow() {
      const sheet = this.activeSheet;
      sheet.rows += 5;
      for (let i = 0; i < 5; i++) {
        sheet.data.push(Array.from({ length: sheet.cols }, () => ''));
      }
      this.renderGrid();
    }

    addCol() {
      const sheet = this.activeSheet;
      sheet.cols += 2;
      sheet.data.forEach((row) => row.push('', ''));
      this.renderGrid();
    }

    addSheet() {
      const prefix = this.mode === 'hancell' ? '시트' : 'Sheet';
      this.sheets.push(this.createEmptySheet(`${prefix}${this.sheets.length + 1}`, 28, 12));
      this.activeSheetIndex = this.sheets.length - 1;
      this.selected = { row: 0, col: 0 };
      this.render();
    }

    loadTemplate(templateType) {
      const sheet = this.activeSheet;
      sheet.data = Array.from({ length: Math.max(sheet.rows, 20) }, () => Array.from({ length: Math.max(sheet.cols, 10) }, () => ''));
      sheet.styles = {};

      if (templateType === 'hancell-invoice') {
        const rows = [
          ['품목명', '규격', '수량', '단가', '공급가액', '부가세(10%)', '합계금액'],
          ['도큐스튜디오 라이선스', 'Enterprise', '5', '120000', '=C2*D2', '=E2*0.1', '=E2+F2'],
          ['PDF OCR 엔진 모듈', 'Pro', '2', '85000', '=C3*D3', '=E3*0.1', '=E3+F3'],
          ['기술 지원 및 유지보수', '연간', '1', '300000', '=C4*D4', '=E4*0.1', '=E4+F4'],
          ['총합계', '', '=합계(C2:C4)', '', '=합계(E2:E4)', '=합계(F2:F4)', '=합계(G2:G4)']
        ];
        rows.forEach((rData, rIdx) => {
          rData.forEach((val, cIdx) => {
            sheet.data[rIdx][cIdx] = val;
            if (rIdx === 0 || rIdx === 4) {
              sheet.styles[`${rIdx}:${cIdx}`] = { bold: true, bg: rIdx === 0 ? '#ccfbf1' : '#f0fdfa', align: cIdx >= 2 ? 'right' : 'center' };
            } else if (cIdx >= 3) {
              sheet.styles[`${rIdx}:${cIdx}`] = { format: 'krw', align: 'right' };
            }
          });
        });
        [4, 5, 6].forEach((cIdx) => {
          sheet.styles[`4:${cIdx}`] = { ...sheet.styles[`4:${cIdx}`], format: 'krw', align: 'right' };
        });
      } else if (templateType === 'excel-budget') {
        const rows = [
          ['Category', 'Q1', 'Q2', 'Q3', 'Q4', 'Total', 'Average'],
          ['R&D', '4500000', '4800000', '5100000', '5300000', '=SUM(B2:E2)', '=AVERAGE(B2:E2)'],
          ['Marketing', '2200000', '2600000', '2400000', '3100000', '=SUM(B3:E3)', '=AVERAGE(B3:E3)'],
          ['Operations', '1800000', '1850000', '1900000', '1950000', '=SUM(B4:E4)', '=AVERAGE(B4:E4)'],
          ['Grand Total', '=SUM(B2:B4)', '=SUM(C2:C4)', '=SUM(D2:D4)', '=SUM(E2:E4)', '=SUM(F2:F4)', '=AVERAGE(F2:F4)']
        ];
        rows.forEach((rData, rIdx) => {
          rData.forEach((val, cIdx) => {
            sheet.data[rIdx][cIdx] = val;
            if (rIdx === 0 || rIdx === 4) {
              sheet.styles[`${rIdx}:${cIdx}`] = { bold: true, bg: rIdx === 0 ? '#dcfce7' : '#f0fdf4', align: cIdx >= 1 ? 'right' : 'left' };
            } else if (cIdx >= 1) {
              sheet.styles[`${rIdx}:${cIdx}`] = { format: 'comma', align: 'right' };
            }
          });
        });
        for (let cIdx = 1; cIdx <= 6; cIdx++) {
          sheet.styles[`4:${cIdx}`] = { ...sheet.styles[`4:${cIdx}`], format: 'comma', align: 'right' };
        }
      }
      this.render();
      this.onChange();
    }

    loadMatrix(rows, sheetName) {
      const rCount = Math.max(28, rows.length + 5);
      const maxCols = Math.max(12, ...rows.map((r) => r.length + 2));
      const newSheet = this.createEmptySheet(sheetName || (this.mode === 'hancell' ? '추출표' : 'Extracted'), rCount, maxCols);
      rows.forEach((rData, rIdx) => {
        rData.forEach((val, cIdx) => {
          newSheet.data[rIdx][cIdx] = String(val ?? '');
          if (rIdx === 0) newSheet.styles[`0:${cIdx}`] = { bold: true, bg: '#f1f5f9' };
        });
      });
      this.sheets = [newSheet];
      this.activeSheetIndex = 0;
      this.selected = { row: 0, col: 0 };
      this.render();
    }

    loadFromXlsxBuffer(arrayBuffer) {
      if (!globalScope.XLSX) throw new Error('SheetJS(xlsx) 라이브러리가 로드되지 않았습니다.');
      const wb = globalScope.XLSX.read(arrayBuffer, { type: 'array' });
      const loadedSheets = wb.SheetNames.map((name) => {
        const ws = wb.Sheets[name];
        const aoa = globalScope.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
        const rows = Math.max(28, aoa.length + 5);
        const cols = Math.max(12, ...aoa.map((r) => r.length + 2));
        const sheet = this.createEmptySheet(name, rows, cols);
        aoa.forEach((rData, rIdx) => {
          rData.forEach((val, cIdx) => {
            sheet.data[rIdx][cIdx] = String(val ?? '');
          });
        });
        return sheet;
      });
      if (!loadedSheets.length) throw new Error('시트 데이터가 비어 있습니다.');
      this.sheets = loadedSheets;
      this.activeSheetIndex = 0;
      this.selected = { row: 0, col: 0 };
      this.render();
    }

    exportToXlsxBytes() {
      if (!globalScope.XLSX) throw new Error('SheetJS(xlsx) 라이브러리가 로드되지 않았습니다.');
      const wb = globalScope.XLSX.utils.book_new();

      this.sheets.forEach((sheet, idx) => {
        const prevIdx = this.activeSheetIndex;
        this.activeSheetIndex = idx;
        const aoa = [];
        for (let r = 0; r < sheet.rows; r++) {
          const rowVals = [];
          let hasData = false;
          for (let c = 0; c < sheet.cols; c++) {
            const raw = sheet.data[r][c];
            if (raw !== '') hasData = true;
            const evalVal = raw.startsWith('=') ? this.evaluateCell(r, c) : raw;
            const num = parseFloat(String(evalVal));
            rowVals.push(!Number.isNaN(num) && String(evalVal).trim() !== '' && !/^0\d+/.test(String(evalVal)) ? num : evalVal);
          }
          if (hasData || r < 5) aoa.push(rowVals);
        }
        this.activeSheetIndex = prevIdx;

        const ws = globalScope.XLSX.utils.aoa_to_sheet(aoa);
        // 원본 수식 보존
        for (let r = 0; r < sheet.rows; r++) {
          for (let c = 0; c < sheet.cols; c++) {
            const raw = String(sheet.data[r][c] || '');
            if (raw.startsWith('=')) {
              const addr = `${colIndexToLetter(c)}${r + 1}`;
              if (ws[addr]) {
                ws[addr].f = raw.slice(1)
                  .replace(/합계\s*\(/gi, 'SUM(')
                  .replace(/평균\s*\(/gi, 'AVERAGE(')
                  .replace(/최소\s*\(/gi, 'MIN(')
                  .replace(/최대\s*\(/gi, 'MAX(')
                  .replace(/개수\s*\(/gi, 'COUNT(');
              }
            }
          }
        }
        globalScope.XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
      });

      return globalScope.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    }

    renderTabs() {
      if (!this.tabsContainer) return;
      const accent = this.mode === 'hancell' ? 'border-teal-600 text-teal-700 bg-white' : 'border-emerald-600 text-emerald-700 bg-white';
      this.tabsContainer.innerHTML = '';

      this.sheets.forEach((s, idx) => {
        const btn = document.createElement('button');
        btn.className = idx === this.activeSheetIndex
          ? `px-3 py-1 text-xs font-semibold border-t-2 ${accent} rounded-t`
          : 'px-3 py-1 text-xs text-slate-600 hover:bg-slate-200 rounded-t';
        btn.textContent = s.name;
        btn.addEventListener('click', () => {
          this.activeSheetIndex = idx;
          this.selected = { row: 0, col: 0 };
          this.render();
        });
        this.tabsContainer.appendChild(btn);
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded';
      addBtn.textContent = '+ 시트 추가';
      addBtn.addEventListener('click', () => this.addSheet());
      this.tabsContainer.appendChild(addBtn);
    }

    renderGrid() {
      const sheet = this.activeSheet;
      const table = document.createElement('table');
      table.className = 'ss-table w-full border-collapse text-xs select-none bg-white';

      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      const corner = document.createElement('th');
      corner.className = 'w-10 bg-slate-100 border border-slate-300 sticky top-0 left-0 z-20';
      headRow.appendChild(corner);

      for (let c = 0; c < sheet.cols; c++) {
        const th = document.createElement('th');
        th.className = 'min-w-[104px] bg-slate-100 border border-slate-300 py-1 font-semibold text-slate-600 sticky top-0 z-10';
        th.textContent = colIndexToLetter(c);
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (let r = 0; r < sheet.rows; r++) {
        const tr = document.createElement('tr');
        const rowHead = document.createElement('th');
        rowHead.className = 'bg-slate-100 border border-slate-300 text-slate-500 font-medium text-center sticky left-0 z-10';
        rowHead.textContent = String(r + 1);
        tr.appendChild(rowHead);

        for (let c = 0; c < sheet.cols; c++) {
          const td = document.createElement('td');
          td.dataset.r = String(r);
          td.dataset.c = String(c);
          td.className = 'border border-slate-200 px-2 py-1 h-7 cursor-cell outline-none whitespace-nowrap overflow-hidden';

          const st = this.getCellStyle(r, c);
          if (st.bold) td.style.fontWeight = '700';
          if (st.align) td.style.textAlign = st.align;
          if (st.bg) td.style.backgroundColor = st.bg;

          const computed = this.evaluateCell(r, c);
          td.textContent = this.formatDisplay(computed, st);

          td.addEventListener('click', () => this.selectCell(r, c));
          td.addEventListener('dblclick', () => {
            this.selectCell(r, c);
            td.contentEditable = 'true';
            td.textContent = sheet.data[r][c] ?? '';
            td.focus();
            const finish = () => {
              td.contentEditable = 'false';
              this.setCellValue(r, c, td.textContent);
            };
            td.onblur = finish;
            td.onkeydown = (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                td.blur();
                this.selectCell(Math.min(sheet.rows - 1, r + 1), c);
              } else if (e.key === 'Tab') {
                e.preventDefault();
                td.blur();
                this.selectCell(r, Math.min(sheet.cols - 1, c + 1));
              }
            };
          });

          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }

      table.appendChild(tbody);
      this.gridContainer.innerHTML = '';
      this.gridContainer.appendChild(table);
      this.highlightSelection();
      this.syncFormulaBar();
    }

    render() {
      this.renderTabs();
      this.renderGrid();
    }
  }

  globalScope.DocuSpreadsheetEngine = { DocuSpreadsheet, colIndexToLetter };
})(typeof window !== 'undefined' ? window : globalThis);
