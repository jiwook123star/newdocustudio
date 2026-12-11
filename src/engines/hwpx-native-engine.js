(function (globalScope) {
  'use strict';

  function escapeXml(text) {
    return String(text || '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getLocalName(node) {
    return (node && (node.localName || node.nodeName || '').split(':').pop()) || '';
  }

  function parseTableNode(tblNode) {
    const rows = [];
    const trNodes = Array.from(tblNode.childNodes).filter((n) => getLocalName(n) === 'tr');

    trNodes.forEach((tr) => {
      const cells = [];
      const tcNodes = Array.from(tr.childNodes).filter((n) => getLocalName(n) === 'tc');
      tcNodes.forEach((tc) => {
        const texts = [];
        const tNodes = tc.getElementsByTagName('*');
        for (let i = 0; i < tNodes.length; i++) {
          if (getLocalName(tNodes[i]) === 't') {
            texts.push((tNodes[i].textContent || '').normalize('NFC'));
          }
        }
        cells.push(texts.join(' ').trim());
      });
      if (cells.length) rows.push(cells);
    });

    return rows.length ? { type: 'table', rows } : null;
  }

  async function parseHwpx(arrayBuffer) {
    if (!globalScope.JSZip) {
      throw new Error('JSZip 라이브러리가 로드되지 않아 HWPX를 열 수 없습니다.');
    }

    const zip = await globalScope.JSZip.loadAsync(arrayBuffer);
    const sectionKeys = Object.keys(zip.files)
      .filter((name) => /^Contents\/section\d+\.xml$/i.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (!sectionKeys.length) {
      throw new Error('유효한 HWPX 문서가 아닙니다 (Contents/section*.xml 누락).');
    }

    const parser = new DOMParser();
    const blocks = [];

    for (const key of sectionKeys) {
      const xmlStr = await zip.files[key].async('string');
      const doc = parser.parseFromString(xmlStr, 'application/xml');
      const root = doc.documentElement;
      if (!root) continue;

      const children = Array.from(root.childNodes);
      for (const node of children) {
        if (getLocalName(node) !== 'p') continue;
        if (node.getAttribute && node.getAttribute('pageBreak') === '1') {
          blocks.push({ type: 'pageBreak' });
        }

        const innerNodes = Array.from(node.getElementsByTagName('*'));
        const tblNodes = innerNodes.filter((el) => getLocalName(el) === 'tbl');
        if (tblNodes.length > 0) {
          tblNodes.forEach((tbl) => {
            const parsedTbl = parseTableNode(tbl);
            if (parsedTbl) blocks.push(parsedTbl);
          });
          continue;
        }

        const textParts = innerNodes
          .filter((el) => getLocalName(el) === 't')
          .map((el) => (el.textContent || '').normalize('NFC'));
        const text = textParts.join('').trim();
        if (text) {
          blocks.push({ type: 'paragraph', tag: 'p', text, align: 'left', bold: false, rtl: false });
        }
      }
    }

    const html = blocks.map((b) => {
      if (b.type === 'pageBreak') {
        return '<div class="docu-page-break" data-block-type="pageBreak" contenteditable="false"><span>--- 쪽 나누기 (Page Break) ---</span></div>';
      }
      if (b.type === 'table') {
        const rowsHtml = b.rows.map((r, idx) => {
          const cellTag = idx === 0 ? 'th' : 'td';
          return `<tr>${r.map((c) => `<${cellTag}>${escapeHtml(c)}</${cellTag}>`).join('')}</tr>`;
        }).join('');
        return `<table class="docu-table"><tbody>${rowsHtml}</tbody></table>`;
      }
      return `<p>${escapeHtml(b.text)}</p>`;
    }).join('\n');

    return { blocks, html, sectionCount: sectionKeys.length };
  }

  async function buildHwpx(blocks, meta = {}) {
    if (!globalScope.JSZip) {
      throw new Error('JSZip 라이브러리가 로드되지 않아 HWPX를 생성할 수 없습니다.');
    }

    const title = escapeXml(meta.title || '도큐스튜디오 한글 문서');
    const creator = escapeXml(meta.creator || 'DocuStudio');
    const safeBlocks = Array.isArray(blocks) ? blocks : [];

    const sectionParagraphs = safeBlocks.map((block, idx) => {
      if (block.type === 'pageBreak') {
        return `<hp:p id="${idx + 1}" paraPrIDRef="0" styleIDRef="0" pageBreak="1"><hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p>`;
      }
      if (block.type === 'table' && Array.isArray(block.rows)) {
        const rowsXml = block.rows.map((row) => {
          const colsXml = row.map((cell) => [
            '<hp:tc><hp:subList><hp:p paraPrIDRef="0" styleIDRef="0">',
            `<hp:run charPrIDRef="0"><hp:t>${escapeXml((cell || '').normalize('NFC'))}</hp:t></hp:run>`,
            '</hp:p></hp:subList></hp:tc>'
          ].join('')).join('');
          return `<hp:tr>${colsXml}</hp:tr>`;
        }).join('');
        const rowCnt = block.rows.length;
        const colCnt = Math.max(1, ...block.rows.map((r) => r.length));
        return `<hp:p id="${idx + 1}" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:tbl rowCnt="${rowCnt}" colCnt="${colCnt}">${rowsXml}</hp:tbl></hp:run></hp:p>`;
      }

      const text = escapeXml(((block && block.text) || '').normalize('NFC'));
      return `<hp:p id="${idx + 1}" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p>`;
    }).join('\n');

    const sectionXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">',
      sectionParagraphs || '<hp:p id="1" paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p>',
      '</hs:sec>'
    ].join('\n');

    const headerXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" version="1.4" secCnt="1">',
      '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>',
      '</hh:head>'
    ].join('\n');

    const contentHpf = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="">',
      `<opf:metadata><opf:title>${title}</opf:title><opf:language>ko</opf:language><opf:meta name="creator" content="text">${creator}</opf:meta></opf:metadata>`,
      '<opf:manifest>',
      '<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>',
      '<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>',
      '</opf:manifest>',
      '<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine>',
      '</opf:package>'
    ].join('\n');

    const containerXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container">',
      '<ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles>',
      '</ocf:container>'
    ].join('\n');

    const versionXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="0"/>';

    const zip = new globalScope.JSZip();
    zip.file('mimetype', 'application/hwp+zip', { compression: 'STORE' });
    zip.file('version.xml', versionXml);
    zip.folder('META-INF').file('container.xml', containerXml);
    const contents = zip.folder('Contents');
    contents.file('content.hpf', contentHpf);
    contents.file('header.xml', headerXml);
    contents.file('section0.xml', sectionXml);

    return zip.generateAsync({
      type: 'blob',
      mimeType: 'application/hwp+zip',
      compression: 'DEFLATE'
    });
  }

  const hwpxApi = { parseHwpx, buildHwpx };
  globalScope.HwpxNativeEngine = hwpxApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = hwpxApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
