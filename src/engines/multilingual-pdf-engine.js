(function (globalScope) {
  'use strict';

  const CJK_REGEX = /[\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
  const HANGUL_REGEX = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/;
  const JAPANESE_REGEX = /[\u3040-\u30FF]/;
  const CHINESE_REGEX = /[\u4E00-\u9FFF]/;
  const RTL_REGEX = /[\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const LIST_PREFIX_REGEX = /^([•●◦▪▫■□◆◇▶▷\-–—*]|(\d{1,3}[.)])|([가-힣][.)])|(\([0-9가-힣a-zA-Z]{1,2}\))|([①-⑳])|※)\s*/;
  const SENTENCE_END_REGEX = /[.!?。！？…]|[다요음함임됨]\.\s*$/;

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
    return String(str)
      .normalize('NFC')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '');
  }

  function detectDominantLanguage(text) {
    const sample = normalizeText(text);
    if (!sample.trim()) return 'unknown';

    let ko = 0, ja = 0, zh = 0, rtl = 0, latin = 0;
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

  /**
   * PDF 가짜 볼드/그림자(동일 문자를 0.8pt 이내에 중복 배치) 제거
   */
  function deduplicateOverlappingItems(items) {
    const kept = [];
    for (const item of items) {
      let duplicate = null;
      for (let i = kept.length - 1; i >= Math.max(0, kept.length - 12); i--) {
        const prev = kept[i];
        if (
          prev.str === item.str &&
          Math.abs(prev.x - item.x) <= 0.9 &&
          Math.abs(prev.y - item.y) <= 0.9
        ) {
          duplicate = prev;
          break;
        }
      }
      if (duplicate) {
        duplicate.bold = true;
      } else {
        kept.push(item);
      }
    }
    return kept;
  }

  /**
   * 깨진 인코딩(ToUnicode 누락, PUA 문자 다량 포함) 여부 감지
   */
  function isGarbledOrSparse(items) {
    const joined = items.map((it) => it.str).join('').replace(/\s+/g, '');
    if (joined.length < 12) return true;
    let badCount = 0;
    for (let i = 0; i < joined.length; i++) {
      const code = joined.charCodeAt(i);
      if (code === 0xFFFD || (code >= 0xE000 && code <= 0xF8FF)) {
        badCount++;
      }
    }
    return badCount / joined.length > 0.25;
  }

  function shouldInsertSpace(prevText, nextText, gap, avgCharWidth, spaceRatio) {
    if (!prevText || !nextText) return false;
    if (/\s$/.test(prevText) || /^\s/.test(nextText)) return false;

    const prevLast = prevText[prevText.length - 1];
    const nextFirst = nextText[0];
    const bothCjk = CJK_REGEX.test(prevLast) && CJK_REGEX.test(nextFirst);

    if (/[([{"'“‘]/.test(prevLast) || /[.,;:!?)\]}"'”’%]/.test(nextFirst)) {
      return gap > avgCharWidth * Math.max(spaceRatio * 1.8, 0.45);
    }

    const effectiveRatio = bothCjk ? Math.max(spaceRatio * 1.5, 0.34) : spaceRatio;
    return gap > avgCharWidth * effectiveRatio;
  }

  function groupItemsIntoLines(items) {
    const sorted = items.slice().sort((a, b) => {
      if (Math.abs(b.y - a.y) > 2.2) return b.y - a.y;
      return a.x - b.x;
    });

    const lines = [];
    for (const item of sorted) {
      let matched = null;
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
        const tol = Math.max(2.5, Math.min(lines[i].maxFontSize, item.fontSize) * 0.48);
        if (Math.abs(lines[i].y - item.y) <= tol) {
          matched = lines[i];
          break;
        }
      }
      if (!matched) {
        lines.push({
          y: item.y,
          maxFontSize: item.fontSize,
          items: [item]
        });
      } else {
        matched.items.push(item);
        matched.y = (matched.y * (matched.items.length - 1) + item.y) / matched.items.length;
        matched.maxFontSize = Math.max(matched.maxFontSize, item.fontSize);
      }
    }

    lines.sort((a, b) => b.y - a.y);
    lines.forEach((line) => line.items.sort((a, b) => a.x - b.x));
    return lines;
  }

  /**
   * 2단(Multi-Column) 레이아웃 감지 및 영역 분리
   */
  function splitTwoColumnRegions(items, pageWidthPt) {
    if (items.length < 24 || pageWidthPt < 300) {
      return [{ items, xMin: 0, xMax: pageWidthPt }];
    }

    const centerMin = pageWidthPt * 0.44;
    const centerMax = pageWidthPt * 0.56;
    const midX = pageWidthPt * 0.5;

    const topBanner = [];
    const leftCol = [];
    const rightCol = [];
    const bottomFooter = [];

    const allLines = groupItemsIntoLines(items);
    let leftLineCount = 0;
    let rightLineCount = 0;
    let crossingLineCount = 0;

    allLines.forEach((line) => {
      const minX = Math.min(...line.items.map((it) => it.x));
      const maxX = Math.max(...line.items.map((it) => it.x + it.width));
      const spansCenter = line.items.some((it) => it.x < centerMin && (it.x + it.width) > centerMax);
      const hasLeft = minX < centerMin;
      const hasRight = maxX > centerMax;

      if (spansCenter) {
        crossingLineCount++;
      } else if (hasLeft && !hasRight) {
        leftLineCount++;
      } else if (!hasLeft && hasRight) {
        rightLineCount++;
      } else if (hasLeft && hasRight) {
        // 좌우에 모두 세그먼트가 있고 중앙에 뚜렷한 빈 공간(gutter)이 있는지 확인
        const leftEnd = Math.max(...line.items.filter((it) => it.x + it.width <= midX + 8).map((it) => it.x + it.width), 0);
        const rightStart = Math.min(...line.items.filter((it) => it.x >= midX - 8).map((it) => it.x), pageWidthPt);
        if (rightStart - leftEnd >= 12) {
          leftLineCount++;
          rightLineCount++;
        } else {
          crossingLineCount++;
        }
      }
    });

    const isTwoColumn = leftLineCount >= 5 && rightLineCount >= 5 && crossingLineCount <= Math.max(4, allLines.length * 0.25);
    if (!isTwoColumn) {
      return [{ items, xMin: 0, xMax: pageWidthPt }];
    }

    // 2단 시작/끝 Y 경계 계산
    let colStartY = -Infinity;
    let colEndY = Infinity;
    const bodyLines = [];

    allLines.forEach((line) => {
      const spansCenter = line.items.some((it) => it.x < centerMin && (it.x + it.width) > centerMax);
      if (!spansCenter) {
        bodyLines.push(line);
        if (line.y > colStartY) colStartY = line.y;
        if (line.y < colEndY) colEndY = line.y;
      }
    });

    allLines.forEach((line) => {
      const spansCenter = line.items.some((it) => it.x < centerMin && (it.x + it.width) > centerMax);
      if (spansCenter && line.y >= colStartY - 2) {
        topBanner.push(...line.items);
      } else if (spansCenter && line.y <= colEndY + 2) {
        bottomFooter.push(...line.items);
      } else {
        line.items.forEach((it) => {
          const itemMid = it.x + it.width / 2;
          if (itemMid < midX) leftCol.push(it);
          else rightCol.push(it);
        });
      }
    });

    const regions = [];
    if (topBanner.length) regions.push({ items: topBanner, xMin: 0, xMax: pageWidthPt });
    if (leftCol.length) regions.push({ items: leftCol, xMin: 0, xMax: midX });
    if (rightCol.length) regions.push({ items: rightCol, xMin: midX, xMax: pageWidthPt });
    if (bottomFooter.length) regions.push({ items: bottomFooter, xMin: 0, xMax: pageWidthPt });
    return regions;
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

      if (gap >= baseCharW * colRatio && gap >= 12) {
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

    if (current) segments.push(current);

    return segments
      .map((seg) => ({
        ...seg,
        text: normalizeText(seg.text).replace(/[ \t]+/g, ' ').trim()
      }))
      .filter((seg) => seg.text.length > 0);
  }

  /**
   * 표 후보 행들의 X좌표 클러스터링으로 고정 열(Column Anchor) 계산 및 빈 셀 매칭
   */
  function buildAlignedTableBlock(tableLines) {
    const allStarts = [];
    tableLines.forEach((line) => {
      line.segments.forEach((seg) => allStarts.push(seg.xStart));
    });
    allStarts.sort((a, b) => a - b);

    const anchors = [];
    const clusterTol = 22;
    allStarts.forEach((x) => {
      const existing = anchors.find((a) => Math.abs(a.center - x) <= clusterTol);
      if (existing) {
        existing.sum += x;
        existing.count += 1;
        existing.center = existing.sum / existing.count;
      } else {
        anchors.push({ sum: x, count: 1, center: x });
      }
    });
    anchors.sort((a, b) => a.center - b.center);

    const colCount = Math.max(2, anchors.length);
    const rows = tableLines.map((line) => {
      const rowCells = new Array(colCount).fill('');
      line.segments.forEach((seg) => {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let c = 0; c < anchors.length; c++) {
          const dist = Math.abs(seg.xStart - anchors[c].center);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = c;
          }
        }
        rowCells[bestIdx] = rowCells[bestIdx]
          ? `${rowCells[bestIdx]} ${seg.text}`
          : seg.text;
      });
      return rowCells;
    });

    return { type: 'table', rows };
  }

  function mergeParagraphLines(pLines, regionWidth, regionXMin, medianFont) {
    if (!pLines.length) return [];
    const merged = [];

    for (let i = 0; i < pLines.length; i++) {
      const cur = pLines[i];
      const seg = cur.segments[0];
      const text = seg.text;
      const rtl = isRtlLine(text);

      const leftMargin = Math.max(0, seg.xStart - regionXMin);
      const rightMargin = Math.max(0, (regionXMin + regionWidth) - seg.xEnd);

      let align = rtl ? 'right' : 'left';
      if (Math.abs(leftMargin - rightMargin) < regionWidth * 0.08 && leftMargin > regionWidth * 0.14 && (seg.xEnd - seg.xStart) < regionWidth * 0.72) {
        align = 'center';
      } else if (!rtl && leftMargin > regionWidth * 0.45 && rightMargin < regionWidth * 0.15) {
        align = 'right';
      }

      let tag = 'p';
      if (seg.fontSize >= medianFont * 1.42 && text.length < 110) {
        tag = 'h2';
      } else if ((seg.fontSize >= medianFont * 1.18 || (seg.bold && seg.fontSize >= medianFont * 1.06)) && text.length < 120) {
        tag = 'h3';
      }

      const prevBlock = merged.length ? merged[merged.length - 1] : null;
      let shouldMerge = false;

      if (prevBlock && prevBlock.type === 'paragraph' && prevBlock.tag === 'p' && tag === 'p') {
        const yGap = prevBlock._lastY - cur.y;
        const lineHeight = Math.max(prevBlock.fontSize, seg.fontSize) * 1.2;
        const sameAlign = prevBlock.align === align && prevBlock.rtl === rtl;
        const similarFont = Math.abs(prevBlock.fontSize - seg.fontSize) <= 1.5;
        const startsList = LIST_PREFIX_REGEX.test(text);
        const prevEndsSentence = SENTENCE_END_REGEX.test(prevBlock.text.trim());
        const prevLineRatio = prevBlock._lastLineWidth / Math.max(1, regionWidth);
        const strongIndent = (seg.xStart - prevBlock._firstX) > seg.fontSize * 1.4;

        if (
          sameAlign &&
          similarFont &&
          !startsList &&
          !strongIndent &&
          yGap > 0 &&
          yGap <= lineHeight * 1.65 &&
          (!prevEndsSentence || prevLineRatio >= 0.72)
        ) {
          shouldMerge = true;
        }
      }

      if (shouldMerge) {
        const prevText = prevBlock.text;
        if (/[A-Za-z]-$/.test(prevText) && /^[a-z]/.test(text)) {
          prevBlock.text = prevText.slice(0, -1) + text;
        } else {
          const prevLast = prevText[prevText.length - 1] || '';
          const nextFirst = text[0] || '';
          const joiner = (CJK_REGEX.test(prevLast) && CJK_REGEX.test(nextFirst) && prevText.length > 0 && !/\s$/.test(prevText)) ? ' ' : ' ';
          prevBlock.text = `${prevText}${joiner}${text}`;
        }
        prevBlock._lastY = cur.y;
        prevBlock._lastLineWidth = seg.xEnd - seg.xStart;
      } else {
        merged.push({
          type: 'paragraph',
          tag,
          text,
          fontSize: Math.round(seg.fontSize * 10) / 10,
          bold: seg.bold || tag !== 'p',
          align,
          rtl,
          _lastY: cur.y,
          _firstX: seg.xStart,
          _lastLineWidth: seg.xEnd - seg.xStart
        });
      }
    }

    return merged.map(({ _lastY, _firstX, _lastLineWidth, ...clean }) => clean);
  }

  function classifyRegionBlocks(analyzedLines, regionWidth, regionXMin, medianFont) {
    const blocks = [];
    let tableBuffer = [];
    let paraBuffer = [];

    const flushParas = () => {
      if (!paraBuffer.length) return;
      blocks.push(...mergeParagraphLines(paraBuffer, regionWidth, regionXMin, medianFont));
      paraBuffer = [];
    };

    const flushTable = () => {
      if (!tableBuffer.length) return;
      // 1행짜리 2열은 단순 좌우 머리말/쪽번호일 가능성이 높으므로 2행 이상이거나 3열 이상일 때만 표로 인정
      if (tableBuffer.length === 1 && tableBuffer[0].segments.length < 3) {
        const mergedText = tableBuffer[0].segments.map((s) => s.text).join('   ');
        const first = tableBuffer[0].segments[0];
        const last = tableBuffer[0].segments[tableBuffer[0].segments.length - 1];
        paraBuffer.push({
          y: tableBuffer[0].y,
          segments: [{
            ...first,
            xEnd: last.xEnd,
            text: mergedText
          }]
        });
      } else {
        flushParas();
        blocks.push(buildAlignedTableBlock(tableBuffer));
      }
      tableBuffer = [];
    };

    for (let i = 0; i < analyzedLines.length; i++) {
      const line = analyzedLines[i];
      if (!line.segments.length) continue;

      if (line.segments.length >= 2) {
        // 바로 직전 표 행과 세로 간격이 너무 멀면 별도 표로 분리
        if (tableBuffer.length > 0) {
          const prevY = tableBuffer[tableBuffer.length - 1].y;
          if (prevY - line.y > medianFont * 3.8) {
            flushTable();
          }
        }
        tableBuffer.push(line);
      } else {
        flushTable();
        paraBuffer.push(line);
      }
    }

    flushTable();
    flushParas();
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
      if (block.fontSize && tag === 'p') styles.push(`font-size:${Math.max(11, Math.min(26, Math.round(block.fontSize * 1.25)))}px`);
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
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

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
    const paragraphs = rawText
      .split(/\n{2,}/)
      .map((para) => para.replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ').trim())
      .filter(Boolean);

    return paragraphs.map((text) => {
      const rtl = isRtlLine(text);
      return {
        type: 'paragraph',
        tag: 'p',
        text,
        fontSize: 11,
        bold: false,
        align: rtl ? 'right' : 'left',
        rtl
      };
    });
  }

  /**
   * 정밀 다국어 PDF 페이지 텍스트/표/다단 추출 및 하이브리드 OCR 폴백
   */
  async function extractMultilingualPage(page, options = {}) {
    if (!page || typeof page.getViewport !== 'function') {
      throw new Error('유효한 PDF.js 페이지 객체가 필요합니다.');
    }

    const spaceRatio = typeof options.spaceRatio === 'number' ? options.spaceRatio : 0.22;
    const colRatio = typeof options.colRatio === 'number' ? options.colRatio : 1.8;
    const enableOcrFallback = Boolean(options.enableOcrFallback);
    const forceOcr = Boolean(options.forceOcr);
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
          bold: /bold|black|heavy|demi|semibold/i.test(fontName)
        };
      })
      .filter(Boolean);

    const dedupedItems = deduplicateOverlappingItems(rawItems);
    let blocks = [];
    let ocrUsed = false;
    let layoutMode = 'single-column';

    if (forceOcr || (enableOcrFallback && (dedupedItems.length === 0 || isGarbledOrSparse(dedupedItems)))) {
      blocks = await runOcrFallback(page, ocrLangs, onOcrProgress);
      ocrUsed = true;
      layoutMode = 'ocr';
    } else if (dedupedItems.length > 0) {
      const allSizes = dedupedItems.map((it) => it.fontSize).sort((a, b) => a - b);
      const medianFont = allSizes[Math.floor(allSizes.length / 2)] || 11;

      const regions = splitTwoColumnRegions(dedupedItems, widthPt);
      if (regions.length > 1) layoutMode = 'multi-column';

      regions.forEach((region) => {
        const groupedLines = groupItemsIntoLines(region.items);
        const analyzedLines = groupedLines.map((line) => ({
          y: line.y,
          segments: analyzeLineSegments(line, spaceRatio, colRatio)
        }));
        const regionBlocks = classifyRegionBlocks(
          analyzedLines,
          region.xMax - region.xMin,
          region.xMin,
          medianFont
        );
        blocks.push(...regionBlocks);
      });
    }

    const fullText = blocks
      .map((b) => (b.type === 'table' ? b.rows.map((r) => r.join(' ')).join(' ') : b.text))
      .join('\n');

    return {
      widthPt,
      heightPt,
      blocks,
      html: blocksToHtml(blocks),
      tableCount: blocks.filter((b) => b.type === 'table').length,
      paraCount: blocks.filter((b) => b.type === 'paragraph').length,
      detectedLang: detectDominantLanguage(fullText),
      ocrUsed,
      layoutMode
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
    const isH1 = block.tag === 'h1';
    const isH2 = block.tag === 'h2';
    const isH3 = block.tag === 'h3';
    const halfPts = isH1 ? 38 : (isH2 ? 32 : (isH3 ? 26 : Math.round((block.fontSize || 11) * 2)));
    const boldTag = (block.bold || isH1 || isH2 || isH3) ? '<w:b/><w:bCs/>' : '';
    const italicTag = block.italic ? '<w:i/><w:iCs/>' : '';
    const underlineTag = block.underline ? '<w:u w:val="single"/>' : '';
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
      italicTag,
      underlineTag,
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
        const shading = rIdx === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2FF"/>' : '';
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

    return zip.generateAsync({
      type: options.outputType || 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      compression: 'DEFLATE'
    });
  }

  /**
   * 분철(권 분할) 및 책 제본(Booklet) 시그니처 배치표 계산 (미리보기 & PDF 빌드 공용)
   */
  function calculateBookletImposition(totalPages, options = {}) {
    const binding = options.binding === 'right' ? 'right' : 'left';
    const rawPerVol = parseInt(options.pagesPerVolume, 10) || 0; // 0이면 전체 1권
    const pagesPerVol = rawPerVol > 0 ? Math.max(4, Math.ceil(rawPerVol / 4) * 4) : totalPages;

    const volumes = [];
    let cursor = 1;
    let volIdx = 1;

    while (cursor <= totalPages) {
      const startPage = cursor;
      const endPage = Math.min(totalPages, cursor + pagesPerVol - 1);
      const actualCount = endPage - startPage + 1;
      const paddedCount = Math.ceil(actualCount / 4) * 4;
      const blankAdded = paddedCount - actualCount;
      const sheetCount = paddedCount / 4;

      const mapLocalToGlobal = (localNum) => {
        if (localNum < 1 || localNum > actualCount) return null; // 빈 페이지 패딩
        return startPage + localNum - 1;
      };

      const sheets = [];
      for (let s = 0; s < sheetCount; s++) {
        const outerRight = paddedCount - 2 * s;
        const outerLeft = 2 * s + 1;
        const innerLeft = 2 * s + 2;
        const innerRight = paddedCount - 2 * s - 1;

        const frontLocal = binding === 'right' ? [outerLeft, outerRight] : [outerRight, outerLeft];
        const backLocal = binding === 'right' ? [innerRight, innerLeft] : [innerLeft, innerRight];

        sheets.push({
          sheetNum: s + 1,
          front: [mapLocalToGlobal(frontLocal[0]), mapLocalToGlobal(frontLocal[1])],
          back: [mapLocalToGlobal(backLocal[0]), mapLocalToGlobal(backLocal[1])]
        });
      }

      volumes.push({
        volumeIndex: volIdx,
        startPage,
        endPage,
        actualCount,
        paddedPages: paddedCount,
        blankAdded,
        sheets
      });

      cursor = endPage + 1;
      volIdx += 1;
    }

    return {
      totalPages,
      binding,
      pagesPerVolume: rawPerVol > 0 ? pagesPerVol : 0,
      volumeCount: volumes.length,
      volumes
    };
  }

  /**
   * PDF 책 제본 / 분철 PDF 생성 (단일권 PDF 또는 분철권별 PDF 배열 반환)
   */
  async function buildBookletPDF(pdfBytes, options = {}) {
    if (!globalScope.PDFLib) {
      throw new Error('pdf-lib 라이브러리가 로드되지 않아 PDF 제본을 수행할 수 없습니다.');
    }

    const { PDFDocument } = globalScope.PDFLib;
    const PAPER_SIZES_PT = {
      A4: { width: 595.28, height: 841.89 },
      A3: { width: 841.89, height: 1190.55 },
      B5: { width: 498.9, height: 708.66 },
      LETTER: { width: 612, height: 792 }
    };

    const paperKey = String(options.paperSize || 'A4').toUpperCase();
    const basePaper = PAPER_SIZES_PT[paperKey] || PAPER_SIZES_PT.A4;
    const orientation = options.orientation === 'portrait' ? 'portrait' : 'landscape';
    const marginPt = typeof options.marginPt === 'number' ? Math.max(0, options.marginPt) : 18;
    const mode = options.mode === 'split-only' ? 'split-only' : 'booklet'; // booklet(중철) | split-only(단순 분철)

    const sheetWidth = orientation === 'landscape'
      ? Math.max(basePaper.width, basePaper.height)
      : Math.min(basePaper.width, basePaper.height);
    const sheetHeight = orientation === 'landscape'
      ? Math.min(basePaper.width, basePaper.height)
      : Math.max(basePaper.width, basePaper.height);

    const srcDoc = await PDFDocument.load(pdfBytes);
    const origCount = srcDoc.getPageCount();
    if (origCount === 0) throw new Error('원본 PDF에 페이지가 없습니다.');

    const plan = calculateBookletImposition(origCount, options);
    const srcPages = srcDoc.getPages();
    const volumeOutputs = [];

    for (const vol of plan.volumes) {
      const outDoc = await PDFDocument.create();

      if (mode === 'split-only') {
        const indices = [];
        for (let p = vol.startPage; p <= vol.endPage; p++) indices.push(p - 1);
        const copied = await outDoc.copyPages(srcDoc, indices);
        copied.forEach((pg) => outDoc.addPage(pg));
      } else {
        const embeddedCache = new Map();
        const getEmbedded = async (pageNum) => {
          if (!pageNum) return null;
          if (!embeddedCache.has(pageNum)) {
            embeddedCache.set(pageNum, await outDoc.embedPage(srcPages[pageNum - 1]));
          }
          return embeddedCache.get(pageNum);
        };

        const drawSlot = (sheetPage, embeddedPage, slotIndex) => {
          if (!embeddedPage) return;
          const halfW = sheetWidth / 2;
          const slotX = slotIndex === 0 ? 0 : halfW;
          const availW = Math.max(20, halfW - marginPt * 2);
          const availH = Math.max(20, sheetHeight - marginPt * 2);
          const scale = Math.min(availW / embeddedPage.width, availH / embeddedPage.height);
          const drawW = embeddedPage.width * scale;
          const drawH = embeddedPage.height * scale;
          const x = slotX + marginPt + (availW - drawW) / 2;
          const y = marginPt + (availH - drawH) / 2;
          sheetPage.drawPage(embeddedPage, { x, y, width: drawW, height: drawH });
        };

        for (const sheet of vol.sheets) {
          const frontSheet = outDoc.addPage([sheetWidth, sheetHeight]);
          drawSlot(frontSheet, await getEmbedded(sheet.front[0]), 0);
          drawSlot(frontSheet, await getEmbedded(sheet.front[1]), 1);

          const backSheet = outDoc.addPage([sheetWidth, sheetHeight]);
          drawSlot(backSheet, await getEmbedded(sheet.back[0]), 0);
          drawSlot(backSheet, await getEmbedded(sheet.back[1]), 1);
        }
      }

      const bytes = await outDoc.save();
      volumeOutputs.push({
        volumeIndex: vol.volumeIndex,
        startPage: vol.startPage,
        endPage: vol.endPage,
        bytes
      });
    }

    return {
      plan,
      volumeOutputs,
      bytes: volumeOutputs[0].bytes // 단일권 하위 호환
    };
  }

  const engineApi = {
    extractMultilingualPage,
    buildMultilingualDOCX,
    calculateBookletImposition,
    buildBookletPDF,
    detectDominantLanguage,
    normalizeText
  };

  globalScope.MultilingualPdfEngine = engineApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = engineApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
