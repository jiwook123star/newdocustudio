(function (globalScope) {
  'use strict';

  const CJK_REGEX = /[\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
  const HANGUL_REGEX = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/;
  const JAPANESE_REGEX = /[\u3040-\u30FF]/;
  const CHINESE_REGEX = /[\u4E00-\u9FFF]/;
  const RTL_REGEX = /[\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeXml(text) {
    return String(text || '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function normalizeText(str) {
    if (!str) return '';
    return String(str).normalize('NFC');
  }

  function detectDominantLanguage(text) {
    const sample = normalizeText(text);
    if (!sample.trim()) return 'unknown';

    let ko = 0;
    let ja = 0;
    let zh = 0;
    let rtl = 0;
    let latin = 0;

    for (let i = 0; i < sample.length; i++) {
      const ch = sample[i];
      if (HANGUL_REGEX.test(ch)) ko++;
      else if (JAPANESE_REGEX.test(ch)) ja++;
      else if (CHINESE_REGEX.test(ch)) zh++;
      else if (RTL_REGEX.test(ch)) rtl++;
      else if (/[A-Za-z]/.test(ch)) latin++;
    }

    const scores = [
      { lang: 'ko', count: ko },
      { lang: 'ja', count: ja },
      { lang: 'zh', count: zh },
      { lang: 'rtl', count: rtl },
      { lang: 'en', count: latin }
    ].sort((a, b) => b.count - a.count);

    return scores[0].count > 0 ? scores[0].lang : 'unknown';
  }

  function isRtlLine(text) {
    const clean = String(text || '');
    const rtlMatches = (clean.match(/[\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
    const ltrMatches = (clean.match(/[A-Za-z\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF]/g) || []).length;
    return rtlMatches > 0 && rtlMatches >= ltrMatches;
  }

  function shouldInsertSpace(prevText, nextText, gap, avgCharWidth, spaceRatio) {
    if (!prevText || !nextText) return false;
    if (/\s$/.test(prevText) || /^\s/.test(nextText)) return false;

    const prevLast = prevText[prevText.length - 1];
    const nextFirst = nextText[0];
    const bothCjk = CJK_REGEX.test(prevLast) && CJK_REGEX.test(nextFirst);

    // CJK 문자는 자간이 좁으므로 임계값을 약간 높여 불필요한 띄어쓰기 방지
    const effectiveRatio = bothCjk ? Math.max(spaceRatio * 1.45, 0.32) : spaceRatio;
    return gap > avgCharWidth * effectiveRatio;
  }

  function groupItemsIntoLines(items, yTolerance) {
    const sorted = items.slice().sort((a, b) => {
      if (Math.abs(b.y - a.y) > yTolerance) return b.y - a.y;
      return a.x - b.x;
    });

    const lines = [];
    for (const item of sorted) {
      let matchedLine = null;
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i--) {
        if (Math.abs(lines[i].y - item.y) <= Math.max(yTolerance, item.fontSize * 0.45)) {
          matchedLine = lines[i];
          break;
        }
      }
      if (!matchedLine) {
        matchedLine = {
          y: item.y,
          maxFontSize: item.fontSize,
          items: [item]
        };
        lines.push(matchedLine);
      } else {
        matchedLine.items.push(item);
        matchedLine.maxFontSize = Math.max(matchedLine.maxFontSize, item.fontSize);
      }
    }

    lines.forEach((line) => {
      line.items.sort((a, b) => a.x - b.x);
    });
    return lines;
  }

  function analyzeLineSegments(line, spaceRatio, colRatio) {
    const segments = [];
    let current = null;

    for (const item of line.items) {
      const charWidth = item.width > 0 && item.str.length > 0
        ? item.width / item.str.length
        : Math.max(item.fontSize * 0.55, 4);

      if (!current) {
        current = {
          xStart: item.x,
          xEnd: item.x + item.width,
          text: item.str,
          fontSize: item.fontSize,
          bold: item.bold,
          avgCharWidth: charWidth
        };
        continue;
      }

      const gap = item.x - current.xEnd;
      const baseCharW = Math.max((current.avgCharWidth + charWidth) / 2, item.fontSize * 0.45, 4);

      if (gap >= baseCharW * colRatio) {
        segments.push(current);
        current = {
          xStart: item.x,
          xEnd: item.x + item.width,
          text: item.str,
          fontSize: item.fontSize,
          bold: item.bold,
          avgCharWidth: charWidth
        };
      } else {
        if (shouldInsertSpace(current.text, item.str, gap, baseCharW, spaceRatio)) {
          current.text += ' ';
        }
        current.text += item.str;
        current.xEnd = Math.max(current.xEnd, item.x + item.width);
        current.fontSize = Math.max(current.fontSize, item.fontSize);
        current.bold = current.bold || item.bold;
        current.avgCharWidth = baseCharW;
      }
    }

    if (current) {
      segments.push(current);
    }

    return segments.map((seg) => ({
      ...seg,
      text: normalizeText(seg.text).replace(/[ \t]+/g, ' ').trim()
    })).filter((seg) => seg.text.length > 0);
  }

  function classifyBlocks(analyzedLines, pageWidthPt) {
    const blocks = [];
    let tableBuffer = [];

    const flushTable = () => {
      if (!tableBuffer.length) return;
      if (tableBuffer.length === 1 && tableBuffer[0].segments.length < 2) {
        const seg = tableBuffer[0].segments[0];
        blocks.push({
          type: 'paragraph',
          tag: 'p',
          text: seg.text,
          fontSize: seg.fontSize,
          bold: seg.bold,
          align: 'left',
          rtl: isRtlLine(seg.text)
        });
      } else {
        const colCount = Math.max(...tableBuffer.map((row) => row.segments.length));
        const rows = tableBuffer.map((row) => {
          const cells = row.segments.map((s) => s.text);
          while (cells.length < colCount) cells.push('');
          return cells;
        });
        blocks.push({
          type: 'table',
          rows
        });
      }
      tableBuffer = [];
    };

    const allFontSizes = analyzedLines
      .flatMap((l) => l.segments.map((s) => s.fontSize))
      .filter((n) => n > 0);
    const medianFont = allFontSizes.length
      ? allFontSizes.slice().sort((a, b) => a - b)[Math.floor(allFontSizes.length / 2)]
      : 11;

    for (let i = 0; i < analyzedLines.length; i++) {
      const line = analyzedLines[i];
      if (!line.segments.length) continue;

      if (line.segments.length >= 2) {
        tableBuffer.push(line);
        continue;
      }

      flushTable();

      const seg = line.segments[0];
      const text = seg.text;
      const rtl = isRtlLine(text);

      // 정렬 추정
      const leftMargin = seg.xStart;
      const rightMargin = Math.max(0, pageWidthPt - seg.xEnd);
      let align = rtl ? 'right' : 'left';
      if (Math.abs(leftMargin - rightMargin) < pageWidthPt * 0.08 && leftMargin > pageWidthPt * 0.14) {
        align = 'center';
      } else if (!rtl && leftMargin > pageWidthPt * 0.45 && rightMargin < pageWidthPt * 0.15) {
        align = 'right';
      }

      let tag = 'p';
      if (seg.fontSize >= medianFont * 1.45 && text.length < 120) {
        tag = 'h2';
      } else if ((seg.fontSize >= medianFont * 1.2 || (seg.bold && seg.fontSize >= medianFont * 1.08)) && text.length < 140) {
        tag = 'h3';
      }

      blocks.push({
        type: 'paragraph',
        tag,
        text,
        fontSize: Math.round(seg.fontSize * 10) / 10,
        bold: seg.bold || tag !== 'p',
        align,
        rtl
      });
    }

    flushTable();
    return blocks;
  }

  function blocksToHtml(blocks) {
    return blocks.map((block) => {
      if (block.type === 'table') {
        const rowsHtml = block.rows.map((cells, rIdx) => {
          const cellTag = rIdx === 0 ? 'th' : 'td';
          const cellsHtml = cells.map((cell) => {
            const dirAttr = isRtlLine(cell) ? ' dir="rtl" style="direction:rtl;text-align:right;"' : '';
            return `<${cellTag}${dirAttr}>${escapeHtml(cell)}</${cellTag}>`;
          }).join('');
          return `<tr>${cellsHtml}</tr>`;
        }).join('');
        return `<table class="docu-table"><tbody>${rowsHtml}</tbody></table>`;
      }

      const tag = block.tag || 'p';
      const styles = [];
      if (block.align) styles.push(`text-align:${block.align}`);
      if (block.rtl) styles.push('direction:rtl');
      if (block.fontSize && tag === 'p') styles.push(`font-size:${Math.max(10, Math.min(28, Math.round(block.fontSize)))}px`);
      const styleAttr = styles.length ? ` style="${styles.join(';')}"` : '';
      const dirAttr = block.rtl ? ' dir="rtl"' : '';
      const inner = block.bold && tag === 'p'
        ? `<strong>${escapeHtml(block.text)}</strong>`
        : escapeHtml(block.text);

      return `<${tag}${dirAttr}${styleAttr}>${inner}</${tag}>`;
    }).join('\n');
  }

  async function runOcrFallback(page, ocrLangs, onOcrProgress) {
    if (!globalScope.Tesseract) {
      throw new Error('Tesseract.js 라이브러리가 로드되지 않아 OCR을 수행할 수 없습니다.');
    }

    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');

    await page.render({ canvasContext: ctx, viewport }).promise;

    const result = await globalScope.Tesseract.recognize(canvas, ocrLangs || 'kor+eng+jpn+chi_sim', {
      logger: (info) => {
        if (typeof onOcrProgress === 'function') {
          onOcrProgress({
            status: info.status || 'recognizing',
            progress: typeof info.progress === 'number' ? info.progress : 0
          });
        }
      }
    });

    const rawText = normalizeText((result && result.data && result.data.text) || '');
    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    return lines.map((line) => {
      const rtl = isRtlLine(line);
      return {
        type: 'paragraph',
        tag: 'p',
        text: line,
        fontSize: 11,
        bold: false,
        align: rtl ? 'right' : 'left',
        rtl
      };
    });
  }

  /**
   * 다국어 PDF 페이지 텍스트/표 추출 및 스캔 OCR 폴백
   */
  async function extractMultilingualPage(page, options = {}) {
    if (!page || typeof page.getViewport !== 'function') {
      throw new Error('유효한 PDF.js 페이지 객체가 필요합니다.');
    }

    const spaceRatio = typeof options.spaceRatio === 'number' ? options.spaceRatio : 0.22;
    const colRatio = typeof options.colRatio === 'number' ? options.colRatio : 1.8;
    const enableOcrFallback = Boolean(options.enableOcrFallback);
    const ocrLangs = options.ocrLangs || 'kor+eng+jpn+chi_sim';
    const onOcrProgress = typeof options.onOcrProgress === 'function' ? options.onOcrProgress : null;

    const viewport = page.getViewport({ scale: 1.0 });
    const widthPt = viewport.width;
    const heightPt = viewport.height;

    const textContent = await page.getTextContent({ normalizeWhitespace: false });
    const rawItems = (textContent && Array.isArray(textContent.items) ? textContent.items : [])
      .map((item) => {
        const str = normalizeText(item.str || '');
        if (!str.trim()) return null;
        const tx = Array.isArray(item.transform) ? item.transform : [11, 0, 0, 11, 0, 0];
        const fontSize = Math.hypot(tx[0], tx[1]) || Math.abs(tx[3]) || 11;
        const fontName = String(item.fontName || '');
        return {
          str,
          x: tx[4],
          y: tx[5],
          width: item.width || str.length * fontSize * 0.55,
          height: item.height || fontSize,
          fontSize,
          bold: /bold|black|heavy|demi/i.test(fontName)
        };
      })
      .filter(Boolean);

    let blocks = [];

    if (rawItems.length === 0 && enableOcrFallback) {
      blocks = await runOcrFallback(page, ocrLangs, onOcrProgress);
    } else if (rawItems.length > 0) {
      const groupedLines = groupItemsIntoLines(rawItems, 3.0);
      const analyzedLines = groupedLines.map((line) => ({
        y: line.y,
        segments: analyzeLineSegments(line, spaceRatio, colRatio)
      }));
      blocks = classifyBlocks(analyzedLines, widthPt);
    }

    const fullText = blocks.map((b) => (b.type === 'table'
      ? b.rows.map((r) => r.join(' ')).join(' ')
      : b.text)).join('\n');

    const tableCount = blocks.filter((b) => b.type === 'table').length;
    const paraCount = blocks.filter((b) => b.type === 'paragraph').length;
    const detectedLang = detectDominantLanguage(fullText);
    const html = blocksToHtml(blocks);

    return {
      widthPt,
      heightPt,
      blocks,
      html,
      tableCount,
      paraCount,
      detectedLang
    };
  }

  function alignToDocxJc(align) {
    if (align === 'center') return 'center';
    if (align === 'right') return 'right';
    if (align === 'justify') return 'both';
    return 'left';
  }

  function buildDocxParagraphXml(block) {
    const jc = alignToDocxJc(block.align);
    const isH2 = block.tag === 'h2';
    const isH3 = block.tag === 'h3';
    const halfPts = isH2 ? 32 : (isH3 ? 26 : Math.round((block.fontSize || 11) * 2));
    const boldTag = (block.bold || isH2 || isH3) ? '<w:b/><w:bCs/>' : '';
    const bidiTag = block.rtl ? '<w:bidi/>' : '';
    const rtlRunTag = block.rtl ? '<w:rtl/>' : '';
    const text = escapeXml(normalizeText(block.text || ''));

    return [
      '<w:p>',
      `<w:pPr><w:jc w:val="${jc}"/>${bidiTag}<w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr>`,
      '<w:r>',
      '<w:rPr>',
      '<w:rFonts w:ascii="Noto Sans" w:hAnsi="Noto Sans" w:eastAsia="맑은 고딕" w:cs="Tahoma"/>',
      boldTag,
      rtlRunTag,
      `<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`,
      '</w:rPr>',
      `<w:t xml:space="preserve">${text}</w:t>`,
      '</w:r>',
      '</w:p>'
    ].join('');
  }

  function buildDocxTableXml(block) {
    const rows = Array.isArray(block.rows) ? block.rows : [];
    const colCount = Math.max(1, ...rows.map((r) => r.length));
    const cellWidth = Math.floor(9000 / colCount);

    const rowsXml = rows.map((cells, rIdx) => {
      const cellsXml = cells.map((cellText) => {
        const text = escapeXml(normalizeText(cellText || ''));
        const rtl = isRtlLine(cellText);
        const shading = rIdx === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '';
        const boldTag = rIdx === 0 ? '<w:b/><w:bCs/>' : '';
        const bidiTag = rtl ? '<w:bidi/>' : '';
        return [
          '<w:tc>',
          `<w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/>${shading}</w:tcPr>`,
          '<w:p>',
          `<w:pPr>${bidiTag}<w:spacing w:after="40"/></w:pPr>`,
          '<w:r>',
          `<w:rPr><w:rFonts w:ascii="Noto Sans" w:hAnsi="Noto Sans" w:eastAsia="맑은 고딕" w:cs="Tahoma"/>${boldTag}<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>`,
          `<w:t xml:space="preserve">${text}</w:t>`,
          '</w:r>',
          '</w:p>',
          '</w:tc>'
        ].join('');
      }).join('');
      return `<w:tr>${cellsXml}</w:tr>`;
    }).join('');

    return [
      '<w:tbl>',
      '<w:tblPr>',
      '<w:tblW w:w="9000" w:type="dxa"/>',
      '<w:tblBorders>',
      '<w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
      '<w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
      '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
      '<w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
      '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
      '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>',
      '</w:tblBorders>',
      '</w:tblPr>',
      rowsXml,
      '</w:tbl>',
      '<w:p/>'
    ].join('');
  }

  /**
   * 다국어 페이지 배열을 JSZip 기반 표준 DOCX(Blob/Uint8Array)로 생성
   */
  async function buildMultilingualDOCX(pages, options = {}) {
    if (!globalScope.JSZip) {
      throw new Error('JSZip 라이브러리가 로드되지 않아 DOCX를 생성할 수 없습니다.');
    }

    const pageList = Array.isArray(pages) ? pages : [];
    const bodyParts = [];

    pageList.forEach((page, pageIdx) => {
      const blocks = Array.isArray(page.blocks) ? page.blocks : [];
      blocks.forEach((block) => {
        if (block.type === 'pageBreak') {
          bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        } else if (block.type === 'table') {
          bodyParts.push(buildDocxTableXml(block));
        } else {
          bodyParts.push(buildDocxParagraphXml(block));
        }
      });

      if (pageIdx < pageList.length - 1) {
        bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      }
    });

    if (!bodyParts.length) {
      bodyParts.push('<w:p><w:r><w:t></w:t></w:r></w:p>');
    }

    const documentXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
      '<w:body>',
      bodyParts.join(''),
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
      '</w:body>',
      '</w:document>'
    ].join('');

    const stylesXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">',
      '<w:docDefaults><w:rPrDefault><w:rPr>',
      '<w:rFonts w:ascii="Noto Sans" w:hAnsi="Noto Sans" w:eastAsia="맑은 고딕" w:cs="Tahoma"/>',
      '<w:sz w:val="22"/><w:szCs w:val="22"/>',
      '</w:rPr></w:rPrDefault></w:docDefaults>',
      '</w:styles>'
    ].join('');

    const contentTypesXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
      '</Types>'
    ].join('');

    const rootRelsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>',
      '</Relationships>'
    ].join('');

    const docRelsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
      '</Relationships>'
    ].join('');

    const zip = new globalScope.JSZip();
    zip.file('[Content_Types].xml', contentTypesXml);
    zip.folder('_rels').file('.rels', rootRelsXml);
    const wordFolder = zip.folder('word');
    wordFolder.file('document.xml', documentXml);
    wordFolder.file('styles.xml', stylesXml);
    wordFolder.folder('_rels').file('document.xml.rels', docRelsXml);

    const outputType = options.outputType || 'blob';
    return zip.generateAsync({
      type: outputType,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      compression: 'DEFLATE'
    });
  }

  /**
   * PDF 책 제본(Booklet / Saddle-Stitch) 엔진
   * - 4의 배수 빈 페이지 패딩
   * - 양면 인쇄·접지 순서 페이지 재배치 (좌철 LTR / 우철 RTL 지원)
   * - 용지 규격(A4, A3, Letter), 가로/세로 시트 배치, 여백 옵션 지원
   */
  async function buildBookletPDF(pdfBytes, options = {}) {
    if (!globalScope.PDFLib) {
      throw new Error('pdf-lib 라이브러리가 로드되지 않아 PDF 제본을 수행할 수 없습니다.');
    }

    const { PDFDocument } = globalScope.PDFLib;
    const PAPER_SIZES_PT = {
      A4: { width: 595.28, height: 841.89 },
      A3: { width: 841.89, height: 1190.55 },
      LETTER: { width: 612, height: 792 }
    };

    const paperKey = String(options.paperSize || 'A4').toUpperCase();
    const basePaper = PAPER_SIZES_PT[paperKey] || PAPER_SIZES_PT.A4;
    const orientation = options.orientation === 'portrait' ? 'portrait' : 'landscape';
    const marginPt = typeof options.marginPt === 'number' ? Math.max(0, options.marginPt) : 18;
    const binding = options.binding === 'right' ? 'right' : 'left'; // left: 좌철(LTR), right: 우철(RTL)

    const sheetWidth = orientation === 'landscape' ? Math.max(basePaper.width, basePaper.height) : Math.min(basePaper.width, basePaper.height);
    const sheetHeight = orientation === 'landscape' ? Math.min(basePaper.width, basePaper.height) : Math.max(basePaper.width, basePaper.height);

    const srcDoc = await PDFDocument.load(pdfBytes);
    const origCount = srcDoc.getPageCount();
    if (origCount === 0) {
      throw new Error('원본 PDF에 페이지가 없습니다.');
    }

    // 4의 배수 패딩 계산
    const paddedCount = Math.ceil(origCount / 4) * 4;
    const blankAdded = paddedCount - origCount;
    const sheetCount = paddedCount / 4;

    const outDoc = await PDFDocument.create();
    const srcPages = srcDoc.getPages();
    const embeddedCache = new Map();

    async function getEmbeddedPage(oneBasedIndex) {
      if (oneBasedIndex < 1 || oneBasedIndex > origCount) return null; // 패딩 빈 페이지
      if (!embeddedCache.has(oneBasedIndex)) {
        const embedded = await outDoc.embedPage(srcPages[oneBasedIndex - 1]);
        embeddedCache.set(oneBasedIndex, embedded);
      }
      return embeddedCache.get(oneBasedIndex);
    }

    function drawSlot(sheetPage, embeddedPage, slotIndex) {
      if (!embeddedPage) return;
      const halfWidth = sheetWidth / 2;
      const slotX = slotIndex === 0 ? 0 : halfWidth;
      const availW = Math.max(20, halfWidth - marginPt * 2);
      const availH = Math.max(20, sheetHeight - marginPt * 2);

      const scale = Math.min(availW / embeddedPage.width, availH / embeddedPage.height);
      const drawW = embeddedPage.width * scale;
      const drawH = embeddedPage.height * scale;
      const x = slotX + marginPt + (availW - drawW) / 2;
      const y = marginPt + (availH - drawH) / 2;

      sheetPage.drawPage(embeddedPage, { x, y, width: drawW, height: drawH });
    }

    const impositionPlan = [];

    for (let s = 0; s < sheetCount; s++) {
      // 좌철(LTR): Front=[P-2s, 2s+1], Back=[2s+2, P-2s-1]
      // 우철(RTL): Front=[2s+1, P-2s], Back=[P-2s-1, 2s+2]
      const outerRight = paddedCount - 2 * s;
      const outerLeft = 2 * s + 1;
      const innerLeft = 2 * s + 2;
      const innerRight = paddedCount - 2 * s - 1;

      const frontPair = binding === 'right' ? [outerLeft, outerRight] : [outerRight, outerLeft];
      const backPair = binding === 'right' ? [innerRight, innerLeft] : [innerLeft, innerRight];

      const frontSheet = outDoc.addPage([sheetWidth, sheetHeight]);
      drawSlot(frontSheet, await getEmbeddedPage(frontPair[0]), 0);
      drawSlot(frontSheet, await getEmbeddedPage(frontPair[1]), 1);

      const backSheet = outDoc.addPage([sheetWidth, sheetHeight]);
      drawSlot(backSheet, await getEmbeddedPage(backPair[0]), 0);
      drawSlot(backSheet, await getEmbeddedPage(backPair[1]), 1);

      impositionPlan.push({ sheet: s + 1, front: frontPair, back: backPair });
    }

    const pdfOutBytes = await outDoc.save();
    return {
      bytes: pdfOutBytes,
      originalPages: origCount,
      paddedPages: paddedCount,
      blankPagesAdded: blankAdded,
      outputSheets: sheetCount * 2,
      impositionPlan
    };
  }

  const engineApi = {
    extractMultilingualPage,
    buildMultilingualDOCX,
    buildBookletPDF,
    detectDominantLanguage,
    normalizeText
  };

  globalScope.MultilingualPdfEngine = engineApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = engineApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
