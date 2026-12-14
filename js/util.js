// Shared helpers: ids, text, dates, sanitising, zip, diff
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const xmlEsc = (s = '') => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const scratch = document.createElement('div');
export function htmlToText(html = '') {
  if (!html) return '';
  scratch.innerHTML = html.replace(/<\/(p|h[1-6]|li|blockquote|div)>/gi, '$&\n').replace(/<br\s*\/?>/gi, '\n');
  return scratch.textContent.replace(/ /g, ' ');
}
export function countWords(html = '') {
  const t = htmlToText(html).trim();
  if (!t) return 0;
  const m = t.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
  return m ? m.length : 0;
}
export function plainToHTML(text = '') {
  return text.replace(/\r\n?/g, '\n').split(/\n{1,}/).map(l => l.trim() ? `<p>${esc(l)}</p>` : '').join('') || '<p><br></p>';
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function todayStr(d = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function fmtDate(ts, withTime = true) {
  if (!ts) return '—';
  const d = new Date(ts);
  const opts = withTime ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' };
  return d.toLocaleString(undefined, opts);
}
export function relTime(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(ts, false);
}
export const nf = (n) => (n || 0).toLocaleString();
export const slug = (s) => (s || 'untitled').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'untitled';

// ---------- HTML sanitising (paste + imports) ----------
const ALLOWED = new Set(['P', 'BR', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'HR', 'SPAN', 'SUP', 'SUB']);
const BLOCKISH = new Set(['DIV', 'SECTION', 'ARTICLE', 'H4', 'H5', 'H6', 'PRE', 'TR', 'TABLE', 'FIGURE']);
export function sanitizeHTML(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const out = document.createElement('div');
  function walk(src, dst) {
    for (const n of src.childNodes) {
      if (n.nodeType === 3) { dst.append(n.textContent); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName;
      if (['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'IFRAME', 'OBJECT', 'NOSCRIPT', 'IMG', 'SVG'].includes(tag)) continue;
      if (ALLOWED.has(tag)) {
        let t = tag === 'B' ? 'STRONG' : tag === 'I' ? 'EM' : tag === 'STRIKE' ? 'S' : tag;
        if (t === 'SPAN') {
          if (n.classList.contains('anno')) { const s = document.createElement('span'); s.className = 'anno'; walk(n, s); dst.append(s); continue; }
          const st = n.getAttribute('style') || '';
          let target = dst;
          if (/font-weight\s*:\s*(bold|[6-9]00)/i.test(st)) { const b = document.createElement('strong'); target.append(b); target = b; }
          if (/font-style\s*:\s*italic/i.test(st)) { const i = document.createElement('em'); target.append(i); target = i; }
          walk(n, target);
          continue;
        }
        const el = document.createElement(t);
        if (t === 'P' && /text-align\s*:\s*center/i.test(n.getAttribute('style') || '')) el.className = 'center';
        if (t === 'P' && n.classList.contains('center')) el.className = 'center';
        walk(n, el);
        dst.append(el);
      } else if (BLOCKISH.has(tag)) {
        const p = document.createElement(tag.startsWith('H') ? 'H3' : 'P');
        walk(n, p);
        dst.append(p);
      } else {
        walk(n, dst);
      }
    }
  }
  walk(doc.body, out);
  // wrap stray inline content into paragraphs
  const final = document.createElement('div');
  let cur = null;
  for (const n of [...out.childNodes]) {
    const isBlock = n.nodeType === 1 && ['P', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'UL', 'OL', 'HR'].includes(n.tagName);
    if (isBlock) { cur = null; final.append(n); }
    else {
      if (n.nodeType === 3 && !n.textContent.trim() && !cur) continue;
      if (!cur) { cur = document.createElement('p'); final.append(cur); }
      cur.append(n);
    }
  }
  // remove nested paragraphs inside paragraphs
  final.querySelectorAll('p p').forEach(pp => pp.replaceWith(...pp.childNodes));
  final.querySelectorAll('p').forEach(pp => { if (!pp.textContent.trim() && !pp.querySelector('br')) pp.remove(); });
  return final.innerHTML;
}

// ---------- Zip writer (store, no compression) ----------
const enc = new TextEncoder();
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function dos(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  };
}
export function makeZip(files, mime = 'application/zip') {
  const parts = [], central = [];
  let offset = 0;
  const { time, date } = dos(new Date());
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const flag = /^[\x20-\x7e]*$/.test(f.name) ? 0 : 0x0800;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, flag, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, flag, true);
    ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: mime });
}

// ---------- Paragraph diff (for snapshot compare) ----------
export function diffParas(a, b) {
  const A = a.filter(Boolean), B = b.filter(Boolean);
  const n = A.length, m = B.length;
  if (n * m > 4_000_000) return [...A.map(t => ({ t: 'del', text: t })), ...B.map(t => ({ t: 'add', text: t }))];
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ t: 'same', text: A[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: 'del', text: A[i++] });
    else out.push({ t: 'add', text: B[j++] });
  }
  while (i < n) out.push({ t: 'del', text: A[i++] });
  while (j < m) out.push({ t: 'add', text: B[j++] });
  return out;
}

// ---------- Save / share a file (iOS-friendly) ----------
export async function saveFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const isTouch = matchMedia('(pointer: coarse)').matches;
  if (isTouch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
  return true;
}
export function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept; inp.multiple = multiple;
    inp.style.display = 'none';
    inp.onchange = () => { resolve([...inp.files]); inp.remove(); };
    document.body.append(inp);
    inp.click();
  });
}
export const readAsText = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsText(f); });
export const readAsDataURL = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
