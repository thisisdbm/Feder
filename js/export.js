// Compile: turn the Manuscript folder into DOCX, EPUB, Markdown, plain text or a printable page
import { esc, xmlEsc, makeZip, countWords, htmlToText, uid } from './util.js';

/** Build a flat list of compile entries from the manuscript tree. */
export function collect(api, rootId, opts) {
  const entries = [];
  const walk = (parentId, depth) => {
    let prevWasText = false;
    for (const n of api.children(parentId)) {
      if (n.includeInCompile === false) continue;
      if (n.type === 'folder') {
        entries.push({ kind: 'heading', level: Math.min(depth, 3), title: n.title || 'Untitled', id: n.id });
        if (n.content && countWords(n.content)) entries.push({ kind: 'text', html: clean(n.content, opts), id: n.id });
        walk(n.id, depth + 1);
        prevWasText = false;
      } else if (n.type === 'text') {
        const empty = !countWords(n.content || '');
        if (empty && !opts.textTitles && !api.children(n.id).length) continue;
        if (prevWasText && opts.separator) entries.push({ kind: 'sep' });
        if (opts.textTitles) entries.push({ kind: 'heading', level: Math.min(depth, 3), title: n.title || 'Untitled', id: n.id, minor: true });
        entries.push({ kind: 'text', html: clean(n.content || '', opts), id: n.id });
        prevWasText = true;
        if (api.children(n.id).length) { walk(n.id, depth + 1); prevWasText = true; }
      }
    }
  };
  walk(rootId, 1);
  return entries;
}

function clean(html, opts) {
  const d = document.createElement('div');
  d.innerHTML = html;
  if (opts.stripAnnotations !== false) d.querySelectorAll('span.anno').forEach(s => s.remove());
  d.querySelectorAll('span').forEach(s => s.replaceWith(...s.childNodes));
  d.querySelectorAll('p').forEach(p => { if (!p.textContent.trim()) p.remove(); });
  return d.innerHTML;
}

function sepText(opts) { return opts.separator || '* * *'; }

// ---------- Plain HTML (print / PDF and EPUB chapters) ----------
export function toHTML(meta, entries, opts) {
  let body = '';
  if (opts.titlePage) {
    body += `<section class="title-page"><h1 class="book-title">${esc(meta.title)}</h1>${meta.subtitle ? `<p class="subtitle">${esc(meta.subtitle)}</p>` : ''}<p class="author">${esc(meta.author || '')}</p><p class="wc">~${Math.round(meta.words / 100) * 100 || meta.words} words</p></section>`;
  }
  let first = true;
  for (const e of entries) {
    if (e.kind === 'heading') { body += `<h${e.level} class="${first ? 'first ' : ''}${e.minor ? 'minor' : 'chapter'}">${esc(e.title)}</h${e.level}>`; first = false; }
    else if (e.kind === 'sep') body += `<p class="sep">${esc(sepText(opts))}</p>`;
    else body += e.html.replace(/<hr\s*\/?>/gi, `<p class="sep">${esc(sepText(opts))}</p>`);
  }
  return body;
}

export function printCSS(opts) {
  const font = opts.font || 'Georgia, "Times New Roman", serif';
  return `
  @page { size: A4; margin: 25mm 22mm; }
  .print-doc { font-family: ${font}; font-size: ${opts.fontSize || 12}pt; line-height: ${opts.doubleSpace ? 2 : 1.5}; color: #000; }
  .print-doc p { margin: 0; text-indent: 1.5em; text-align: ${opts.justify ? 'justify' : 'left'}; }
  .print-doc h1 + p, .print-doc h2 + p, .print-doc h3 + p, .print-doc .sep + p, .print-doc p:first-child { text-indent: 0; }
  .print-doc p.center { text-align: center; text-indent: 0; }
  .print-doc h1.chapter, .print-doc h2.chapter { break-before: page; text-align: center; font-weight: normal; font-size: 1.6em; margin: 3em 0 1.5em; }
  .print-doc h1.first { break-before: auto; }
  .print-doc h3, .print-doc .minor { text-align: center; font-size: 1.1em; margin: 1.5em 0 1em; font-weight: 600; }
  .print-doc .sep { text-align: center; text-indent: 0; margin: 1em 0; }
  .print-doc blockquote { margin: 1em 2em; font-style: italic; }
  .print-doc .title-page { break-after: page; text-align: center; padding-top: 30vh; }
  .print-doc .book-title { font-size: 2.4em; font-weight: normal; margin: 0 0 .4em; }
  .print-doc .author { font-size: 1.2em; margin-top: 2em; text-indent: 0; text-align: center; }
  .print-doc .subtitle, .print-doc .wc { text-indent: 0; text-align: center; color: #444; }
  `;
}

// ---------- Markdown & plain text ----------
function inlineMD(node) {
  let s = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) s += n.textContent.replace(/([*_`\\])/g, '\\$1');
    else if (n.nodeType === 1) {
      const t = n.tagName, inner = inlineMD(n);
      if (t === 'STRONG' || t === 'B') s += `**${inner}**`;
      else if (t === 'EM' || t === 'I') s += `*${inner}*`;
      else if (t === 'S') s += `~~${inner}~~`;
      else if (t === 'BR') s += '  \n';
      else s += inner;
    }
  }
  return s;
}
function htmlToMD(html, opts) {
  const d = document.createElement('div');
  d.innerHTML = html;
  const out = [];
  for (const n of d.children) {
    const t = n.tagName;
    if (t === 'P') out.push(inlineMD(n));
    else if (/^H[1-3]$/.test(t)) out.push('#'.repeat(+t[1] + 1) + ' ' + inlineMD(n));
    else if (t === 'BLOCKQUOTE') out.push(inlineMD(n).split('\n').map(l => '> ' + l).join('\n'));
    else if (t === 'UL') out.push([...n.children].map(li => '- ' + inlineMD(li)).join('\n'));
    else if (t === 'OL') out.push([...n.children].map((li, i) => `${i + 1}. ` + inlineMD(li)).join('\n'));
    else if (t === 'HR') out.push(sepText(opts));
    else out.push(inlineMD(n));
  }
  return out.join('\n\n');
}
export function toMarkdown(meta, entries, opts) {
  const out = [];
  if (opts.titlePage) out.push(`# ${meta.title}\n\n${meta.author ? '*' + meta.author + '*' : ''}`);
  for (const e of entries) {
    if (e.kind === 'heading') out.push('#'.repeat(e.level + (opts.titlePage ? 1 : 0)) + ' ' + e.title);
    else if (e.kind === 'sep') out.push(`<center>${sepText(opts)}</center>`.replace(/<\/?center>/g, ''));
    else out.push(htmlToMD(e.html, opts));
  }
  return out.filter(Boolean).join('\n\n') + '\n';
}
export function toPlain(meta, entries, opts) {
  const out = [];
  if (opts.titlePage) out.push(`${meta.title.toUpperCase()}\n${meta.author || ''}`);
  for (const e of entries) {
    if (e.kind === 'heading') out.push(`\n${e.title}\n`);
    else if (e.kind === 'sep') out.push(sepText(opts));
    else out.push(htmlToText(e.html.replace(/<hr\s*\/?>/gi, `<p>${sepText(opts)}</p>`)).replace(/\n{3,}/g, '\n\n').trim());
  }
  return out.join('\n\n') + '\n';
}

// ---------- DOCX ----------
function runs(node, fmt = {}) {
  let x = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) {
      const text = n.textContent;
      if (!text) continue;
      let rpr = '';
      if (fmt.b) rpr += '<w:b/>';
      if (fmt.i) rpr += '<w:i/>';
      if (fmt.u) rpr += '<w:u w:val="single"/>';
      if (fmt.s) rpr += '<w:strike/>';
      if (fmt.sup) rpr += '<w:vertAlign w:val="superscript"/>';
      if (fmt.sub) rpr += '<w:vertAlign w:val="subscript"/>';
      x += `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
    } else if (n.nodeType === 1) {
      const t = n.tagName;
      if (t === 'BR') { x += '<w:r><w:br/></w:r>'; continue; }
      const f = { ...fmt };
      if (t === 'STRONG' || t === 'B') f.b = true;
      if (t === 'EM' || t === 'I') f.i = true;
      if (t === 'U') f.u = true;
      if (t === 'S') f.s = true;
      if (t === 'SUP') f.sup = true;
      if (t === 'SUB') f.sub = true;
      x += runs(n, f);
    }
  }
  return x;
}
const para = (style, inner, extra = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${extra}</w:pPr>${inner}</w:p>`;

export function toDocx(meta, entries, opts) {
  let body = '';
  let afterBreak = true;
  let firstHeading = true;
  if (opts.titlePage) {
    body += para('TitleMeta', `<w:r><w:t xml:space="preserve">${xmlEsc(meta.author || '')}</w:t></w:r>`);
    body += para('TitleMeta', `<w:r><w:t xml:space="preserve">~${(Math.round(meta.words / 100) * 100 || meta.words).toLocaleString('en')} words</w:t></w:r>`);
    body += para('BookTitle', `<w:r><w:t xml:space="preserve">${xmlEsc(meta.title)}</w:t></w:r>`, '<w:spacing w:before="4800"/>');
    if (meta.subtitle) body += para('Subtitle', `<w:r><w:t xml:space="preserve">${xmlEsc(meta.subtitle)}</w:t></w:r>`);
    body += para('Subtitle', `<w:r><w:t xml:space="preserve">by ${xmlEsc(meta.author || '')}</w:t></w:r>`);
    body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    firstHeading = true;
  }
  for (const e of entries) {
    if (e.kind === 'heading') {
      const style = e.minor ? 'Heading3' : `Heading${e.level}`;
      const pb = (!e.minor && e.level === 1 && !firstHeading) ? '<w:pageBreakBefore/>' : '';
      body += para(style, `<w:r><w:t xml:space="preserve">${xmlEsc(e.title)}</w:t></w:r>`, pb);
      firstHeading = false; afterBreak = true;
    } else if (e.kind === 'sep') {
      body += para('Separator', `<w:r><w:t xml:space="preserve">${xmlEsc(sepText(opts))}</w:t></w:r>`);
      afterBreak = true;
    } else {
      const d = document.createElement('div');
      d.innerHTML = e.html;
      for (const n of d.children) {
        const t = n.tagName;
        if (t === 'P') {
          const center = n.classList.contains('center');
          body += para(center ? 'Separator' : (afterBreak ? 'FirstPara' : 'Normal'), runs(n));
          afterBreak = center;
        } else if (/^H[1-3]$/.test(t)) {
          body += para('Heading3', runs(n)); afterBreak = true;
        } else if (t === 'BLOCKQUOTE') {
          const ps = n.querySelectorAll('p');
          if (ps.length) ps.forEach(p => body += para('Quote', runs(p)));
          else body += para('Quote', runs(n));
          afterBreak = true;
        } else if (t === 'UL' || t === 'OL') {
          [...n.children].forEach((li, i) => body += para('ListPara', `<w:r><w:t xml:space="preserve">${t === 'UL' ? '•' : (i + 1) + '.'}\t</w:t></w:r>` + runs(li)));
          afterBreak = true;
        } else if (t === 'HR') {
          body += para('Separator', `<w:r><w:t xml:space="preserve">${xmlEsc(sepText(opts))}</w:t></w:r>`); afterBreak = true;
        } else { body += para('Normal', runs(n)); afterBreak = false; }
      }
    }
  }
  const font = opts.docxFont || 'Times New Roman';
  const size = (opts.fontSize || 12) * 2;
  const line = opts.doubleSpace ? 480 : 360;
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const document_xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>${opts.titlePage ? '<w:titlePg/>' : ''}</w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="${opts.lang === 'de' ? 'de-DE' : 'en-GB'}"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="${line}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="720"/>${opts.justify ? '<w:jc w:val="both"/>' : ''}</w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="FirstPara"><w:name w:val="First Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="FirstPara"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="1440" w:after="480"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:sz w:val="${size + 12}"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="FirstPara"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="720" w:after="360"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:sz w:val="${size + 6}"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="FirstPara"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="480" w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Separator"><w:name w:val="Scene Separator"/><w:basedOn w:val="Normal"/><w:next w:val="FirstPara"/><w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:right="720" w:firstLine="0"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListPara"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720" w:hanging="360" w:firstLine="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="BookTitle"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr><w:rPr><w:sz w:val="${size + 24}"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TitleMeta"><w:name w:val="Title Meta"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:firstLine="0"/><w:jc w:val="right"/></w:pPr></w:style>
</w:styles>`;
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr ${W}><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEsc((meta.author || '').split(' ').slice(-1)[0] || '')}${meta.author ? ' / ' : ''}${xmlEsc(meta.title)} / </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`;
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(meta.title)}</dc:title><dc:creator>${xmlEsc(meta.author || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>` },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>` },
    { name: 'word/document.xml', data: document_xml },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/footer1.xml', data: footer }
  ];
  return makeZip(files, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}

// ---------- EPUB 3 ----------
function toXHTML(html) {
  const doc = document.implementation.createHTMLDocument('x');
  doc.body.innerHTML = html;
  const ser = new XMLSerializer();
  return [...doc.body.childNodes].map(n => ser.serializeToString(n)).join('\n').replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
}
const xhtmlPage = (title, body, lang) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${xmlEsc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>`;

export function toEpub(meta, entries, opts) {
  const lang = opts.lang || 'en';
  // split into chapters at level-1 headings
  const chapters = [];
  let cur = null;
  for (const e of entries) {
    if (e.kind === 'heading' && e.level === 1 && !e.minor) { cur = { title: e.title, items: [e] }; chapters.push(cur); }
    else { if (!cur) { cur = { title: meta.title, items: [] }; chapters.push(cur); } cur.items.push(e); }
  }
  if (!chapters.length) chapters.push({ title: meta.title, items: [] });
  const files = [];
  files.push({ name: 'mimetype', data: 'application/epub+zip' });
  files.push({ name: 'META-INF/container.xml', data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>` });
  const css = `body{font-family:serif;line-height:1.5;margin:0 5%;}p{margin:0;text-indent:1.5em;text-align:justify;}h1+p,h2+p,h3+p,.sep+p,p.first{text-indent:0;}p.center{text-align:center;text-indent:0;}h1,h2{text-align:center;font-weight:normal;margin:3em 0 1.5em;page-break-before:always;}h3{text-align:center;font-size:1em;font-weight:bold;margin:1.5em 0 1em;}.sep{text-align:center;text-indent:0;margin:1em 0;}blockquote{margin:1em 2em;font-style:italic;}.title-page{text-align:center;margin-top:30%;}.title-page h1{font-size:2em;page-break-before:avoid;}.title-page p{text-indent:0;text-align:center;}`;
  files.push({ name: 'OEBPS/style.css', data: css });
  const manifest = [], spine = [], navItems = [];
  if (opts.titlePage) {
    files.push({ name: 'OEBPS/title.xhtml', data: xhtmlPage(meta.title, `<section class="title-page" epub:type="titlepage"><h1>${xmlEsc(meta.title)}</h1>${meta.subtitle ? `<p>${xmlEsc(meta.subtitle)}</p>` : ''}<p>${xmlEsc(meta.author || '')}</p></section>`, lang) });
    manifest.push('<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="title"/>');
  }
  chapters.forEach((c, i) => {
    const html = toHTML(meta, c.items, { ...opts, titlePage: false });
    const fn = `chap-${String(i + 1).padStart(3, '0')}.xhtml`;
    files.push({ name: 'OEBPS/' + fn, data: xhtmlPage(c.title, toXHTML(html), lang) });
    manifest.push(`<item id="c${i + 1}" href="${fn}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="c${i + 1}"/>`);
    navItems.push({ fn, title: c.title });
  });
  files.push({ name: 'OEBPS/nav.xhtml', data: xhtmlPage('Contents', `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${navItems.map(n => `<li><a href="${n.fn}">${xmlEsc(n.title)}</a></li>`).join('')}</ol></nav>`, lang) });
  const bookId = 'urn:uuid:' + (meta.id || uid());
  files.push({ name: 'OEBPS/toc.ncx', data: `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${bookId}"/></head><docTitle><text>${xmlEsc(meta.title)}</text></docTitle><navMap>${navItems.map((n, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${xmlEsc(n.title)}</text></navLabel><content src="${n.fn}"/></navPoint>`).join('')}</navMap></ncx>` });
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  files.push({ name: 'OEBPS/content.opf', data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${bookId}</dc:identifier>
<dc:title>${xmlEsc(meta.title)}</dc:title>
<dc:creator>${xmlEsc(meta.author || 'Unknown')}</dc:creator>
<dc:language>${lang}</dc:language>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
${manifest.join('\n')}
</manifest>
<spine toc="ncx">
${spine.join('\n')}
</spine>
</package>` });
  return makeZip(files, 'application/epub+zip');
}
