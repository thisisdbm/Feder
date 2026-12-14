// Feder — a private writing studio. Main application.
import * as db from './db.js';
import * as drive from './drive.js';
import * as X from './export.js';
import { icon } from './icons.js';
import {
  uid, $, $$, h, esc, htmlToText, countWords, plainToHTML, debounce, todayStr, fmtDate, relTime, nf, slug,
  sanitizeHTML, diffParas, saveFile, pickFile, readAsText, readAsDataURL
} from './util.js';

const APP_VERSION = '1.0.0';
const app = document.getElementById('app');

// ============================================================ settings & state
const DEFAULTS = {
  theme: 'auto', wfont: 'iowan', wsize: 19, wlh: 1.65, pageW: 700, paraStyle: 'indent',
  typewriter: false, focusDim: true, spellcheck: true, author: '', autoBackup: true, clientId: '',
  binderOpen: true, inspectorOpen: true, cardSize: 'm'
};
const FONTS = {
  iowan: ['Iowan Old Style', '"Iowan Old Style", "Charter", "Palatino Linotype", Palatino, Georgia, serif'],
  charter: ['Charter', '"Charter", "Bitstream Charter", "Iowan Old Style", Georgia, serif'],
  georgia: ['Georgia', 'Georgia, "Times New Roman", serif'],
  palatino: ['Palatino', '"Palatino Linotype", Palatino, "Book Antiqua", serif'],
  garamond: ['Garamond', '"EB Garamond", Garamond, "Hoefler Text", "Apple Garamond", serif'],
  newyork: ['New York', '"New York", ui-serif, "Iowan Old Style", Georgia, serif'],
  sans: ['System sans', '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif'],
  mono: ['Typewriter', '"Courier Prime", "American Typewriter", "Courier New", ui-monospace, monospace']
};
const ROOTS = [
  ['draft', 'Manuscript', 'book'], ['characters', 'Characters', 'user'], ['places', 'Places', 'pin'],
  ['research', 'Research', 'library'], ['notes', 'Notes', 'note'], ['templates', 'Templates', 'template'], ['trash', 'Trash', 'trash']
];
const ROOT_ICON = Object.fromEntries(ROOTS.map(r => [r[0], r[2]]));
const COLORS = ['#3157c9', '#b4532a', '#2f7d5b', '#8a4bb8', '#b8862b', '#c2416b', '#3a7ca5', '#5c6b73'];

const S = {
  settings: { ...DEFAULTS },
  deviceId: null,
  project: null,
  nodes: new Map(),
  kids: new Map(),
  snapshots: [],
  history: new Map(),
  sel: null,
  view: 'editor',
  split: null,
  expanded: new Set(),
  inspTab: 'info',
  dirty: new Set(),
  driveDirty: false,
  drive: { state: 'off', msg: '' },
  speaking: false
};
const isPhone = () => matchMedia('(max-width: 899px)').matches;

// ============================================================ tiny UI primitives
let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}
const ib = (name, title, onClick, cls = '') => h('button', { class: 'ib ' + cls, title, 'aria-label': title, html: icon(name), onclick: onClick });

function modal({ title, body, buttons = [], wide = false, onClose }) {
  return new Promise(resolve => {
    const back = h('div', { class: 'modal-back' });
    const m = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-label': title });
    let closed = false;
    const close = (v = null) => {
      if (closed) return; closed = true;
      back.remove(); document.removeEventListener('keydown', kd, true); onClose?.(); resolve(v);
    };
    const kd = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    const content = typeof body === 'function' ? body(close) : body;
    m.append(
      h('div', { class: 'modal-h' }, h('h2', { text: title }), ib('x', 'Close', () => close())),
      h('div', { class: 'modal-c' }, content)
    );
    if (buttons.length) {
      m.append(h('div', { class: 'modal-f' }, buttons.map(b => h('button', {
        class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''),
        onclick: async () => {
          if (b.action) { const r = await b.action(close); if (r === false) return; }
          close(b.value !== undefined ? b.value : true);
        }
      }, b.label))));
    }
    back.append(m);
    back.addEventListener('pointerdown', e => { if (e.target === back) close(); });
    document.addEventListener('keydown', kd, true);
    document.body.append(back);
    setTimeout(() => m.querySelector('[autofocus]')?.focus(), 60);
  });
}
function ask(title, { label = '', value = '', placeholder = '', ok = 'OK', type = 'text' } = {}) {
  const input = h('input', { class: 'input', value, placeholder, autofocus: true, type });
  return new Promise(resolve => {
    let res = null;
    modal({
      title,
      body: (close) => {
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { res = input.value; close(true); } });
        return h('label', { class: 'field' }, label && h('span', { text: label }), input);
      },
      buttons: [{ label: 'Cancel', value: null }, { label: ok, primary: true, action: () => { res = input.value; } }]
    }).then(v => resolve(v ? res : null));
    setTimeout(() => input.select(), 80);
  });
}
function confirmBox(title, message, { ok = 'OK', danger = false } = {}) {
  return modal({
    title, body: h('p', { style: { margin: 0, lineHeight: 1.5 }, text: message }),
    buttons: [{ label: 'Cancel', value: false }, { label: ok, primary: !danger, danger, value: true }]
  }).then(Boolean);
}
function menu(anchor, items) {
  closeMenus();
  const back = h('div', { class: 'menu-back', onpointerdown: (e) => { e.preventDefault(); closeMenus(); } });
  const m = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { m.append(h('hr')); continue; }
    if (it.header) { m.append(h('div', { class: 'mh', text: it.header })); continue; }
    m.append(h('button', {
      class: it.danger ? 'danger' : '', role: 'menuitem',
      html: (it.icon ? icon(it.icon) : (it.swatch ? `<span class="swatch" style="background:${it.swatch}"></span>` : '<span style="width:18px"></span>')) + `<span>${esc(it.label)}</span>` + (it.checked ? `<span class="grow"></span>${icon('check')}` : ''),
      onclick: () => { closeMenus(); it.onClick?.(); }
    }));
  }
  document.body.append(back, m);
  let x, y;
  if (anchor && anchor.getBoundingClientRect) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
  else { x = anchor.x; y = anchor.y; }
  const mw = m.offsetWidth, mh = m.offsetHeight;
  if (x + mw > innerWidth - 8) x = innerWidth - mw - 8;
  if (y + mh > innerHeight - 8) y = Math.max(8, (anchor.getBoundingClientRect ? anchor.getBoundingClientRect().top : y) - mh - 4);
  m.style.left = Math.max(8, x) + 'px'; m.style.top = y + 'px';
}
function closeMenus() { $$('.menu, .menu-back').forEach(e => e.remove()); }

// ============================================================ settings
async function saveSettings() { await db.setMeta('settings', S.settings); applySettings(); }
function applySettings() {
  const s = S.settings;
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = s.theme === 'auto' ? (dark ? 'dark' : 'light') : s.theme;
  document.documentElement.dataset.theme = theme;
  const st = document.documentElement.style;
  st.setProperty('--wfont', (FONTS[s.wfont] || FONTS.iowan)[1]);
  st.setProperty('--wsize', s.wsize + 'px');
  st.setProperty('--wlh', s.wlh);
  st.setProperty('--page-w', s.pageW + 'px');
  document.body.classList.toggle('ps-indent', s.paraStyle === 'indent');
  document.body.classList.toggle('ps-block', s.paraStyle !== 'indent');
  document.body.classList.toggle('typewriter', !!s.typewriter);
  document.body.classList.toggle('dim', !!s.focusDim);
  const tc = { light: '#f4f2ee', sepia: '#ebe2d0', dark: '#121212' }[theme];
  $$('meta[name="theme-color"]').forEach(m => m.setAttribute('content', tc));
  $$('.doc').forEach(d => d.spellcheck = !!s.spellcheck);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applySettings);

// ============================================================ project model
const TPL = {
  character: `<h3>Role in the story</h3><p><br></p><h3>Age, look &amp; presence</h3><p><br></p><h3>What they want (external goal)</h3><p><br></p><h3>What they need (inner lack)</h3><p><br></p><h3>Wound &amp; backstory</h3><p><br></p><h3>Greatest fear</h3><p><br></p><h3>Voice &amp; mannerisms</h3><p><br></p><h3>Arc — who they are at the start vs. the end</h3><p><br></p><h3>Key relationships</h3><p><br></p>`,
  place: `<h3>Where &amp; when</h3><p><br></p><h3>What you see, hear, smell</h3><p><br></p><h3>Mood &amp; atmosphere</h3><p><br></p><h3>History &amp; secrets</h3><p><br></p><h3>Who belongs here</h3><p><br></p><h3>Scenes set here</h3><p><br></p>`,
  scene: `<h3>POV &amp; setting</h3><p><br></p><h3>Goal — what does the POV character want here?</h3><p><br></p><h3>Conflict — what stands in the way?</h3><p><br></p><h3>Outcome — disaster, win, or twist?</h3><p><br></p><h3>Value shift (start → end)</h3><p><br></p>`,
  premise: `<h3>Logline</h3><p>When [inciting incident], a [protagonist] must [goal], or else [stakes].</p><h3>Theme</h3><p><br></p><h3>Genre &amp; comparable titles</h3><p><br></p><h3>Why this story, why me?</h3><p><br></p>`,
  outline: `<h2>Act I — Setup</h2><p><strong>Opening image:</strong> </p><p><strong>Inciting incident:</strong> </p><p><strong>Point of no return:</strong> </p><h2>Act II — Confrontation</h2><p><strong>Rising complications:</strong> </p><p><strong>Midpoint reversal:</strong> </p><p><strong>All is lost:</strong> </p><h2>Act III — Resolution</h2><p><strong>Climax:</strong> </p><p><strong>New normal:</strong> </p>`
};
const DEFAULT_LABELS = [['Main plot', '#d9534f'], ['Subplot', '#4a7bd0'], ['Backstory', '#8e5fc9'], ['Idea', '#d69a2d'], ['Research', '#3e9b6e']];
const DEFAULT_STATUS = ['To do', 'First draft', 'Revised', 'Final', 'Done'];

function buildProject({ title, author, template, target, lang }) {
  const pid = uid(), now = Date.now();
  const nodes = [];
  const counter = {};
  const mk = (parentId, type, title, extra = {}) => {
    const key = parentId || 'root';
    counter[key] = (counter[key] || 0);
    const n = {
      id: uid(), projectId: pid, parentId, order: counter[key]++, type, title, content: '', synopsis: '', notes: '',
      label: '', status: '', keywords: [], target: 0, includeInCompile: true, created: now, modified: now, words: 0, ...extra
    };
    n.words = countWords(n.content);
    nodes.push(n);
    return n;
  };
  const roots = {};
  for (const [key, name] of ROOTS) roots[key] = mk(null, 'folder', name, { root: key }).id;
  const tplC = mk(roots.templates, 'text', 'Character sheet', { content: TPL.character });
  mk(roots.templates, 'text', 'Place sheet', { content: TPL.place });
  mk(roots.templates, 'text', 'Scene card', { content: TPL.scene });
  if (template === 'novel') {
    const c1 = mk(roots.draft, 'folder', 'Chapter 1');
    mk(c1.id, 'text', 'Scene 1'); mk(c1.id, 'text', 'Scene 2');
    const c2 = mk(roots.draft, 'folder', 'Chapter 2');
    mk(c2.id, 'text', 'Scene 1');
    mk(roots.characters, 'text', 'Protagonist', { content: tplC.content });
    mk(roots.characters, 'text', 'Antagonist', { content: tplC.content });
    mk(roots.places, 'text', 'Main setting', { content: TPL.place });
    mk(roots.notes, 'text', 'Premise', { content: TPL.premise });
    mk(roots.notes, 'text', 'Plot outline', { content: TPL.outline });
  } else if (template === 'short') {
    mk(roots.draft, 'text', 'Opening'); mk(roots.draft, 'text', 'Middle'); mk(roots.draft, 'text', 'Ending');
    mk(roots.characters, 'text', 'Protagonist', { content: tplC.content });
    mk(roots.notes, 'text', 'Premise', { content: TPL.premise });
  } else if (template === 'nonfiction') {
    mk(roots.draft, 'text', 'Introduction');
    const c1 = mk(roots.draft, 'folder', 'Chapter 1');
    mk(c1.id, 'text', 'Section 1'); mk(c1.id, 'text', 'Section 2');
    mk(roots.draft, 'text', 'Conclusion');
    mk(roots.notes, 'text', 'Outline', { content: '<h3>Core argument</h3><p><br></p><h3>Reader &amp; promise</h3><p><br></p><h3>Chapter map</h3><ol><li><br></li></ol>' });
  } else {
    mk(roots.draft, 'text', 'Untitled');
  }
  for (const n of nodes) n.words = countWords(n.content);
  const project = {
    id: pid, title: title || 'Untitled', subtitle: '', author: author || '', created: now, modified: now,
    color: COLORS[Math.floor(Math.random() * COLORS.length)], lang: lang || 'en', roots,
    labels: DEFAULT_LABELS.map(([name, color]) => ({ id: uid(), name, color })),
    statuses: DEFAULT_STATUS.map(name => ({ id: uid(), name })),
    targets: { words: target || 0, deadline: '', session: 1000 },
    notes: '', compile: {}, ui: { sel: null, view: 'editor', expanded: [roots.draft] }, lastTotal: 0, version: 1
  };
  const firstText = nodes.find(n => n.type === 'text' && isUnder(n, roots.draft, nodes));
  project.ui.sel = firstText ? firstText.id : roots.draft;
  if (firstText) project.ui.expanded.push(firstText.parentId);
  return { project, nodes, snapshots: [], history: [] };
}
function isUnder(n, rootId, list) {
  const map = new Map(list.map(x => [x.id, x]));
  let p = n.parentId;
  while (p) { if (p === rootId) return true; p = map.get(p)?.parentId; }
  return false;
}

// tree helpers
function reindex() {
  S.kids = new Map();
  for (const n of S.nodes.values()) {
    const k = n.parentId || '__root';
    if (!S.kids.has(k)) S.kids.set(k, []);
    S.kids.get(k).push(n);
  }
  for (const arr of S.kids.values()) arr.sort((a, b) => a.order - b.order);
}
const children = (id) => S.kids.get(id || '__root') || [];
const node = (id) => S.nodes.get(id);
const isRoot = (n) => !!n?.root;
const isContainer = (n) => n && (n.type === 'folder');
function ancestors(id) { const out = []; let n = node(id); while (n?.parentId) { n = node(n.parentId); if (n) out.push(n); } return out; }
function rootOf(id) { const n = node(id); if (!n) return null; if (n.root) return n.root; const a = ancestors(id); return a[a.length - 1]?.root || null; }
function isDescendant(id, ofId) { return ancestors(id).some(a => a.id === ofId); }
function descendants(id, out = []) { for (const c of children(id)) { out.push(c); descendants(c.id, out); } return out; }
function wordsUnder(id) { return descendants(id).reduce((s, n) => s + (n.type === 'text' || n.type === 'folder' ? (n.words || 0) : 0), 0); }
const manuscriptWords = () => S.project ? wordsUnder(S.project.roots.draft) : 0;
const api = { children: (id) => children(id) };

// ============================================================ persistence
function touch(n, { quiet = false } = {}) {
  const now = Date.now();
  if (n) { n.modified = now; S.dirty.add(n.id); }
  S.project.modified = now;
  flush();
  if (!quiet) scheduleDrive();
}
const flush = debounce(() => flushNow(), 700);
async function flushNow() {
  flush.cancel();
  if (!S.project) return;
  const list = [...S.dirty].map(id => node(id)).filter(Boolean);
  S.dirty.clear();
  for (const n of list) if (n.type === 'text' || n.type === 'folder') n.words = countWords(n.content);
  try {
    await db.putMany('nodes', list);
    updateHistory();
    await db.put('projects', S.project);
  } catch (e) { console.error(e); toast('Could not save: ' + e.message); }
  updateStatus();
}
function updateHistory() {
  const total = manuscriptWords();
  const today = todayStr();
  let rec = S.history.get(today);
  if (!rec) {
    const start = typeof S.project.lastTotal === 'number' ? S.project.lastTotal : total;
    rec = { projectId: S.project.id, date: today, start, end: total };
    S.history.set(today, rec);
  }
  rec.end = total;
  S.project.lastTotal = total;
  db.put('history', rec).catch(() => { });
}
const todayWords = () => { const r = S.history.get(todayStr()); return r ? r.end - r.start : 0; };
function streakOf(histMap) {
  let streak = 0;
  const d = new Date();
  for (let i = 0; i < 3650; i++) {
    const key = todayStr(d);
    const net = histMap.get(key) || 0;
    if (net > 0) streak++;
    else if (i > 0) break;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}
const saveUI = debounce(() => {
  if (!S.project) return;
  S.project.ui = { sel: S.sel, view: S.view, expanded: [...S.expanded], split: S.split };
  db.put('projects', S.project).catch(() => { });
}, 500);

async function bundleFor(pid) {
  if (S.project?.id === pid) await flushNow();
  const b = await db.loadProject(pid);
  return { format: 'feder', version: 1, app: APP_VERSION, exportedAt: Date.now(), ...b };
}
function remapBundle(b) {
  const map = new Map();
  const nid = (old) => { if (!old) return old; if (!map.has(old)) map.set(old, uid()); return map.get(old); };
  const pid = uid();
  const project = { ...b.project, id: pid, roots: Object.fromEntries(Object.entries(b.project.roots).map(([k, v]) => [k, nid(v)])) };
  project.ui = { ...(project.ui || {}), sel: nid(project.ui?.sel), expanded: (project.ui?.expanded || []).map(nid), split: null };
  const nodes = b.nodes.map(n => ({ ...n, id: nid(n.id), parentId: nid(n.parentId), projectId: pid, trashedFrom: nid(n.trashedFrom) }));
  const snapshots = (b.snapshots || []).map(s => ({ ...s, id: uid(), nodeId: nid(s.nodeId), projectId: pid }));
  const history = (b.history || []).map(r => ({ ...r, projectId: pid }));
  return { project, nodes, snapshots, history };
}
async function importBundle(b, { askReplace = true } = {}) {
  if (!b || b.format !== 'feder' || !b.project || !Array.isArray(b.nodes)) throw new Error('This is not a Feder backup file.');
  const existing = await db.get('projects', b.project.id);
  if (existing && askReplace) {
    const choice = await modal({
      title: 'Project already exists',
      body: h('p', { style: { margin: 0, lineHeight: 1.5 }, html: `<b>${esc(existing.title)}</b> is already on this device (last changed ${relTime(existing.modified)}). The backup is from ${relTime(b.project.modified)}.` }),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Keep both', value: 'copy' }, { label: 'Replace', primary: true, value: 'replace' }]
    });
    if (!choice) return null;
    if (choice === 'copy') { const c = remapBundle(b); c.project.title += ' (copy)'; await db.saveBundle(c); return c.project.id; }
  }
  if (existing) await db.deleteProject(b.project.id);
  await db.saveBundle(b);
  return b.project.id;
}

// ============================================================ Google Drive
function setDrive(state, msg = '') {
  S.drive = { state, msg };
  const dot = $('#drive-dot');
  if (dot) { dot.className = 'dot ' + ({ ok: 'ok', busy: 'busy', warn: 'warn', error: 'warn' }[state] || ''); dot.parentElement.title = 'Google Drive backup' + (msg ? ' — ' + msg : ''); }
  const st = $('#drive-status');
  if (st) st.textContent = driveStatusText();
}
function driveStatusText() {
  if (!drive.wasEverConnected()) return 'Not connected';
  if (S.drive.state === 'busy') return 'Backing up…';
  if (S.drive.state === 'error') return 'Last backup failed: ' + S.drive.msg;
  const last = S.project?.driveBackupAt;
  if (!drive.isConnected()) return 'Session expired — tap Reconnect to continue backups' + (last ? ` (last backup ${relTime(last)})` : '');
  return last ? `Connected · last backup ${relTime(last)}` : 'Connected · no backup yet for this project';
}
const driveSoon = debounce(() => driveBackup(false), 90_000);
function scheduleDrive() {
  if (!S.settings.autoBackup || !drive.wasEverConnected()) return;
  S.driveDirty = true;
  driveSoon();
}
async function driveBackup(manual) {
  if (!S.project) return;
  if (!drive.wasEverConnected() && !manual) return;
  if (!drive.isConnected()) {
    setDrive('warn', 'Reconnect Google Drive');
    if (manual) reconnectDrive({ action: 'backup' });
    return;
  }
  setDrive('busy', 'Backing up…');
  try {
    const bundle = await bundleFor(S.project.id);
    await drive.backupProject(bundle, S.deviceId);
    S.project.driveBackupAt = Date.now();
    S.driveDirty = false;
    await db.put('projects', S.project);
    setDrive('ok', 'Backed up ' + relTime(S.project.driveBackupAt));
    if (manual) toast('Backed up to Google Drive');
  } catch (e) {
    if (e instanceof drive.DriveAuthError) { setDrive('warn', 'Reconnect Google Drive'); if (manual) reconnectDrive({ action: 'backup' }); }
    else { setDrive('error', e.message); if (manual) toast(e.message, 5000); }
  }
}
async function reconnectDrive(after) {
  if (!S.settings.clientId) { toast('Add your Google Client ID first'); openSettings('drive'); return; }
  await flushNow();
  drive.connect(S.settings.clientId, { pid: S.project?.id || null, ...after });
}
async function checkRemoteNewer() {
  if (!S.project || !drive.isConnected()) return;
  try {
    const r = await drive.remoteMain(S.project.id);
    if (!r) return;
    const savedAt = +(r.appProperties?.savedAt || 0);
    if (r.appProperties?.deviceId !== S.deviceId && savedAt > (S.project.modified || 0) + 2000) {
      const ok = await confirmBox('Newer version on Google Drive', `“${S.project.title}” was changed on another device ${relTime(savedAt)}. Load that version? Your current version here will be kept as a snapshot-free copy in the library.`, { ok: 'Load newer' });
      if (!ok) return;
      const remote = await drive.download(r.id);
      const local = await bundleFor(S.project.id);
      const copy = remapBundle(local);
      copy.project.title += ` (this device, ${todayStr()})`;
      await db.saveBundle(copy);
      await db.deleteProject(remote.project.id);
      await db.saveBundle(remote);
      await openProject(remote.project.id, { skipCheck: true });
      toast('Loaded the newer version from Drive');
    }
  } catch (e) { if (!(e instanceof drive.DriveAuthError)) console.warn(e); }
}

// ============================================================ library
async function renderLibrary() {
  closeMenus();
  if (S.project) await flushNow();
  S.project = null; S.nodes = new Map(); S.kids = new Map();
  document.body.classList.remove('focus');
  await db.setMeta('lastProject', null);
  const projects = (await db.getAll('projects')).sort((a, b) => b.modified - a.modified);
  const hist = await db.getAll('history');
  const byDay = new Map();
  for (const r of hist) byDay.set(r.date, (byDay.get(r.date) || 0) + (r.end - r.start));
  const totalWords = projects.reduce((s, p) => s + (p.lastTotal || 0), 0);
  const today = byDay.get(todayStr()) || 0;
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Writing late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = (S.settings.author || '').split(' ')[0];

  const grid = h('div', { class: 'proj-grid' });
  for (const p of projects) {
    const pct = p.targets?.words ? Math.min(100, (p.lastTotal || 0) / p.targets.words * 100) : 0;
    const more = ib('more', 'Project options', (e) => { e.stopPropagation(); projectMenu(e.currentTarget, p); });
    grid.append(h('article', { class: 'proj-card', style: `--c:${p.color || COLORS[0]}`, onclick: () => openProject(p.id) },
      h('div', { class: 'spine' }), more,
      h('h3', { text: p.title }),
      h('p', { class: 'author', text: p.author || ' ' }),
      h('div', { class: 'meta' }, h('span', { text: `${nf(p.lastTotal)} words${p.targets?.words ? ' of ' + nf(p.targets.words) : ''}` }), h('span', { text: relTime(p.modified) })),
      p.targets?.words ? h('div', { class: 'bar' + (pct >= 100 ? ' done' : '') }, h('i', { style: { width: pct + '%' } })) : null
    ));
  }
  app.innerHTML = '';
  app.append(h('div', { class: 'library' }, h('div', { class: 'lib-inner' },
    h('header', { class: 'lib-head' },
      h('div', { class: 'brand' }, h('div', { class: 'brand-mark', html: icon('feather') }), 'Feder'),
      h('span', { class: 'grow' }),
      ib('cloud', 'Restore from Google Drive', () => openDriveRestore()),
      ib('settings', 'Settings', () => openSettings())
    ),
    h('section', { class: 'lib-hero' },
      h('h1', { text: `${greet}${name ? ', ' + name : ''}.` }),
      h('p', { text: projects.length ? 'Pick up where you left off, or start something new.' : 'Your writing desk is empty. Start a project — everything stays on this device, backed up to your Google Drive if you want.' }),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', html: icon('plus') + 'New project', onclick: newProjectDialog }),
        h('button', { class: 'btn', html: icon('upload') + 'Import', onclick: importDialog }),
        h('button', { class: 'btn', html: icon('cloud') + 'From Drive', onclick: () => openDriveRestore() })
      )
    ),
    projects.length ? h('div', { class: 'lib-stats' },
      stat(nf(projects.length), projects.length === 1 ? 'project' : 'projects'),
      stat(nf(totalWords), 'words in manuscripts'),
      stat((today > 0 ? '+' : '') + nf(today), 'words today'),
      stat(nf(streakOf(byDay)), 'day streak')
    ) : null,
    projects.length ? h('h2', { class: 'lib-section-title', text: 'Projects' }) : null,
    projects.length ? grid : h('div', { class: 'empty-lib' }, h('h3', { text: 'No projects yet' }), h('p', { text: 'Create a novel, short story or non-fiction book. Import a Word file to bring an existing draft in.' }))
  )));
}
const stat = (b, s) => h('div', { class: 'stat' }, h('b', { text: b }), h('span', { text: s }));

function projectMenu(anchor, p) {
  menu(anchor, [
    { icon: 'open', label: 'Open', onClick: () => openProject(p.id) },
    { icon: 'download', label: 'Export backup (.json)', onClick: async () => { const b = await bundleFor(p.id); saveFile(new Blob([JSON.stringify(b)], { type: 'application/json' }), `${slug(p.title)}-${todayStr()}.feder.json`); } },
    { icon: 'copy', label: 'Duplicate', onClick: async () => { const c = remapBundle(await bundleFor(p.id)); c.project.title += ' (copy)'; c.project.modified = Date.now(); await db.saveBundle(c); renderLibrary(); } },
    '-',
    { icon: 'trash', label: 'Delete project…', danger: true, onClick: async () => { if (await confirmBox('Delete project?', `“${p.title}” and all its documents and snapshots will be removed from this device. Google Drive backups are not touched.`, { ok: 'Delete', danger: true })) { await db.deleteProject(p.id); toast('Project deleted'); renderLibrary(); } } }
  ]);
}

function newProjectDialog() {
  const title = h('input', { class: 'input', placeholder: 'e.g. The Salt Road', autofocus: true });
  const author = h('input', { class: 'input', value: S.settings.author || '', placeholder: 'Your name' });
  const target = h('input', { class: 'input', type: 'number', min: 0, step: 1000, value: 80000 });
  const lang = h('select', { class: 'select' }, h('option', { value: 'en', text: 'English' }), h('option', { value: 'de', text: 'Deutsch' }));
  const tpls = [['novel', 'Novel', 'Chapters & scenes, character and place sheets, plot outline', 80000], ['short', 'Short story', 'Three scene skeleton, premise notes', 7500], ['nonfiction', 'Non-fiction', 'Intro, chapters with sections, outline', 60000], ['blank', 'Blank', 'Just an empty manuscript', 0]];
  const pick = h('div', { class: 'tpl-pick' }, tpls.map(([v, n, d, t], i) => h('label', {}, h('input', { type: 'radio', name: 'tpl', value: v, checked: i === 0, onchange: () => target.value = t }), h('b', { text: n }), h('span', { text: d }))));
  modal({
    title: 'New project',
    body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', { text: 'Title' }), title),
      h('label', { class: 'field' }, h('span', { text: 'Author' }), author),
      h('div', { class: 'field' }, h('span', { text: 'Start from' }), pick),
      h('div', { class: 'meta-grid' },
        h('label', { class: 'field' }, h('span', { text: 'Word target' }), target),
        h('label', { class: 'field' }, h('span', { text: 'Language' }), lang))
    ),
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Create', primary: true, action: async () => {
        const template = $('input[name=tpl]:checked').value;
        const b = buildProject({ title: title.value.trim() || 'Untitled', author: author.value.trim(), template, target: +target.value || 0, lang: lang.value });
        if (author.value.trim() && !S.settings.author) { S.settings.author = author.value.trim(); saveSettings(); }
        await db.saveBundle(b);
        navigator.storage?.persist?.().catch(() => { });
        setTimeout(() => openProject(b.project.id), 50);
      }
    }]
  });
}

async function importDialog() {
  const files = await pickFile('.json,.feder,application/json,.docx,.txt,.md,.markdown');
  if (!files.length) return;
  const f = files[0];
  try {
    if (/\.docx$/i.test(f.name)) {
      const b = buildProject({ title: f.name.replace(/\.docx$/i, ''), author: S.settings.author, template: 'blank', target: 0 });
      b.nodes = b.nodes.filter(n => !(n.parentId === b.project.roots.draft));
      await db.saveBundle(b);
      await openProject(b.project.id);
      await importDocx(f, S.project.roots.draft);
      return;
    }
    if (/\.(txt|md|markdown)$/i.test(f.name)) {
      const b = buildProject({ title: f.name.replace(/\.\w+$/, ''), author: S.settings.author, template: 'blank', target: 0 });
      const doc = b.nodes.find(n => n.parentId === b.project.roots.draft);
      const txt = await readAsText(f);
      doc.content = /\.txt$/i.test(f.name) ? plainToHTML(txt) : mdToHTML(txt);
      doc.title = f.name.replace(/\.\w+$/, '');
      doc.words = countWords(doc.content);
      await db.saveBundle(b);
      return openProject(b.project.id);
    }
    const data = JSON.parse(await readAsText(f));
    const bundles = data.format === 'feder-library' ? data.bundles : [data];
    let last = null;
    for (const b of bundles) last = await importBundle(b) || last;
    if (last) { toast(bundles.length > 1 ? `Imported ${bundles.length} projects` : 'Project imported'); bundles.length > 1 ? renderLibrary() : openProject(last); }
  } catch (e) { toast('Import failed: ' + e.message, 5000); }
}

// ============================================================ workspace
async function openProject(id, { skipCheck = false } = {}) {
  closeMenus();
  if (S.project) await flushNow();
  const { project, nodes, snapshots, history } = await db.loadProject(id);
  if (!project) return renderLibrary();
  S.project = project;
  S.nodes = new Map(nodes.map(n => [n.id, n]));
  S.snapshots = snapshots;
  S.history = new Map(history.map(r => [r.date, r]));
  reindex();
  S.expanded = new Set(project.ui?.expanded || [project.roots.draft]);
  S.sel = node(project.ui?.sel) ? project.ui.sel : project.roots.draft;
  S.view = project.ui?.view || 'editor';
  S.split = node(project.ui?.split) ? project.ui.split : null;
  await db.setMeta('lastProject', id);
  if (typeof project.lastTotal !== 'number') { project.lastTotal = manuscriptWords(); }
  renderWorkspace();
  if (!skipCheck) checkRemoteNewer();
}

let ws;
function renderWorkspace() {
  app.innerHTML = '';
  const phone = isPhone();
  ws = h('div', { class: 'ws' + (!phone && !S.settings.binderOpen ? ' no-binder' : '') + (!phone && !S.settings.inspectorOpen ? ' no-inspector' : '') });
  const views = h('div', { class: 'seg', id: 'views' },
    ...[['editor', 'pen', 'Write'], ['cork', 'grid', 'Corkboard'], ['outline', 'list', 'Outline']].map(([v, ic, lbl]) =>
      h('button', { 'data-v': v, class: S.view === v ? 'on' : '', title: lbl, html: icon(ic) + `<span class="lbl">${lbl}</span>`, onclick: () => setView(v) })));
  const driveBtn = ib('cloud', 'Google Drive backup', () => driveMenu(driveBtn), 'desk-only');
  driveBtn.append(h('span', { class: 'dot', id: 'drive-dot' }));
  const top = h('header', { class: 'topbar' },
    ib('menu', 'Binder', toggleBinder),
    h('div', { class: 'crumbs' }, h('span', { class: 'proj', id: 'crumb-proj', text: S.project.title }), h('span', { class: 'doc-t', id: 'crumb-doc' })),
    views,
    ib('search', 'Search (⌘K)', openSearch, 'desk-only'),
    ib('split', 'Split editor', toggleSplit, 'desk-only' + (S.split ? ' on' : '')),
    ib('focus', 'Focus mode (⌘⇧F)', toggleFocus, 'desk-only'),
    driveBtn,
    ib('panel', 'Inspector', toggleInspector),
    ib('more', 'More', (e) => mainMenu(e.currentTarget))
  );
  const binder = h('aside', { class: 'binder', id: 'binder' });
  const main = h('main', { class: 'main' }, h('div', { class: 'pane primary', id: 'pane1' }), h('div', { class: 'pane secondary hidden', id: 'pane2' }));
  const insp = h('aside', { class: 'inspector', id: 'inspector' });
  ws.append(top, h('div', { class: 'ws-body' }, binder, main, insp), h('div', { class: 'scrim', onclick: closeDrawers }),
    h('button', { class: 'btn small focus-exit', html: icon('unfocus') + 'Exit focus', onclick: toggleFocus }));
  app.append(ws);
  renderBinder();
  renderMain();
  renderInspector();
  setDrive(S.drive.state === 'off' ? (drive.wasEverConnected() ? (drive.isConnected() ? 'ok' : 'warn') : 'off') : S.drive.state, S.drive.msg);
}
function closeDrawers() { ws?.classList.remove('show-binder', 'show-inspector'); }
function toggleBinder() {
  if (isPhone()) { ws.classList.remove('show-inspector'); ws.classList.toggle('show-binder'); return; }
  S.settings.binderOpen = !S.settings.binderOpen; saveSettings(); ws.classList.toggle('no-binder', !S.settings.binderOpen);
}
function toggleInspector() {
  if (isPhone()) { ws.classList.remove('show-binder'); ws.classList.toggle('show-inspector'); return; }
  S.settings.inspectorOpen = !S.settings.inspectorOpen; saveSettings(); ws.classList.toggle('no-inspector', !S.settings.inspectorOpen);
}
function setView(v) {
  S.view = v; saveUI();
  $$('#views button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  renderMain();
}
function select(id, { view } = {}) {
  if (!node(id)) return;
  S.sel = id;
  for (const a of ancestors(id)) S.expanded.add(a.id);
  if (view) { S.view = view; $$('#views button').forEach(b => b.classList.toggle('on', b.dataset.v === view)); }
  saveUI();
  renderBinder();
  renderMain();
  renderInspector();
  if (isPhone()) closeDrawers();
}
function updateCrumbs() {
  const n = node(S.sel);
  const cp = $('#crumb-proj'), cd = $('#crumb-doc');
  if (cp) cp.textContent = S.project.title;
  if (cd) cd.textContent = n ? (n.title || 'Untitled') : '';
}

// ============================================================ binder
const nodeIcon = (n) => n.root ? ROOT_ICON[n.root] : n.type === 'folder' ? 'folder' : n.type === 'image' ? 'image' : n.type === 'pdf' ? 'pdf' : n.type === 'link' ? 'link' : (n.words ? 'doc' : 'docEmpty');
const labelOf = (id) => S.project.labels.find(l => l.id === id);
const statusOf = (id) => S.project.statuses.find(s => s.id === id);

function renderBinder() {
  const el = $('#binder');
  if (!el) return;
  const scrollTop = $('.tree', el)?.scrollTop || 0;
  el.innerHTML = '';
  const addBtn = ib('plus', 'Add', (e) => addMenu(e.currentTarget));
  el.append(h('div', { class: 'panel-head' }, h('h2', { text: 'Binder' }), ib('search', 'Search', openSearch, 'phone-only'), addBtn, ib('x', 'Close', closeDrawers, 'phone-only')));
  const tree = h('div', { class: 'tree', role: 'tree' });
  const draw = (n, depth) => {
    const kids = children(n.id);
    const open = S.expanded.has(n.id);
    const canOpen = kids.length > 0;
    const lab = labelOf(n.label);
    const row = h('div', {
      class: 'tn' + (n.id === S.sel ? ' sel' : '') + (n.root ? ' root' : ''), role: 'treeitem', 'data-id': n.id,
      style: { paddingLeft: (4 + depth * 16) + 'px' }, draggable: !n.root && !isPhone() ? 'true' : null,
      onclick: (e) => { if (e.target.closest('.tw, .more')) return; select(n.id); },
      ondblclick: (e) => { if (!n.root || n.root !== 'trash') renameNode(n.id); },
      oncontextmenu: (e) => { e.preventDefault(); nodeMenu({ x: e.clientX, y: e.clientY }, n.id); }
    },
      h('button', { class: 'tw' + (open ? '' : ' closed'), style: { visibility: canOpen ? 'visible' : 'hidden' }, html: icon('chevD'), 'aria-label': 'Expand', onclick: () => { open ? S.expanded.delete(n.id) : S.expanded.add(n.id); saveUI(); renderBinder(); } }),
      h('span', { class: 'ico', html: icon(nodeIcon(n)) }),
      h('span', { class: 't', text: n.title || 'Untitled' }),
      lab ? h('span', { class: 'lbl-dot', style: { background: lab.color }, title: lab.name }) : null,
      n.root === 'trash' && kids.length ? h('span', { class: 'wc', text: kids.length }) : null,
      ib('more', 'Options', (e) => { e.stopPropagation(); nodeMenu(e.currentTarget, n.id); }, 'more')
    );
    longPress(row, (pt) => nodeMenu(pt, n.id));
    if (!isPhone()) dragRow(row, n);
    tree.append(row);
    if (open) for (const k of kids) draw(k, depth + 1);
  };
  const roots = children(null);
  for (const r of roots) {
    if (r.root === 'trash') tree.append(h('div', { class: 'tree-gap' }));
    draw(r, 0);
  }
  el.append(tree);
  tree.scrollTop = scrollTop;
  // footer
  const total = manuscriptWords(), tgt = S.project.targets?.words || 0, sess = S.project.targets?.session || 0, today = todayWords();
  el.append(h('div', { class: 'binder-foot' },
    h('div', { class: 'row' }, h('span', { text: 'Manuscript' }), h('span', { id: 'bf-total', text: `${nf(total)}${tgt ? ' / ' + nf(tgt) : ''}` })),
    tgt ? h('div', { class: 'bar' + (total >= tgt ? ' done' : '') }, h('i', { id: 'bf-total-bar', style: { width: Math.min(100, total / tgt * 100) + '%' } })) : null,
    h('div', { class: 'row' }, h('span', { text: 'Today' }), h('span', { id: 'bf-today', text: `${today > 0 ? '+' : ''}${nf(today)}${sess ? ' / ' + nf(sess) : ''}` })),
    h('div', { class: 'row', style: { marginTop: '4px' } },
      h('button', { class: 'btn small ghost', html: icon('home') + 'Library', onclick: renderLibrary }),
      h('button', { class: 'btn small ghost', html: icon('chart') + 'Stats', onclick: openTargets }))
  ));
  updateCrumbs();
}
function longPress(el, fn) {
  let t, sx, sy;
  el.addEventListener('touchstart', (e) => { const p = e.touches[0]; sx = p.clientX; sy = p.clientY; t = setTimeout(() => { navigator.vibrate?.(10); fn({ x: sx, y: sy }); }, 520); }, { passive: true });
  el.addEventListener('touchmove', (e) => { const p = e.touches[0]; if (Math.abs(p.clientX - sx) > 8 || Math.abs(p.clientY - sy) > 8) clearTimeout(t); }, { passive: true });
  el.addEventListener('touchend', () => clearTimeout(t));
  el.addEventListener('touchcancel', () => clearTimeout(t));
}
let dragId = null;
function dragRow(row, n) {
  row.addEventListener('dragstart', (e) => { dragId = n.id; row.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.id); });
  row.addEventListener('dragend', () => { dragId = null; $$('.tn').forEach(r => r.classList.remove('dragging', 'drop-before', 'drop-after', 'drop-into')); });
  row.addEventListener('dragover', (e) => {
    if (!dragId || dragId === n.id || isDescendant(n.id, dragId)) return;
    e.preventDefault();
    const r = row.getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
    const zone = n.root ? 'into' : y < .28 ? 'before' : y > .72 ? 'after' : (n.type === 'folder' || n.type === 'text' ? 'into' : 'after');
    row.classList.remove('drop-before', 'drop-after', 'drop-into');
    row.classList.add('drop-' + zone);
    row.dataset.zone = zone;
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after', 'drop-into'));
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    const zone = row.dataset.zone;
    row.classList.remove('drop-before', 'drop-after', 'drop-into');
    if (!dragId || dragId === n.id) return;
    if (zone === 'into') { moveNode(dragId, n.id, children(n.id).length); S.expanded.add(n.id); }
    else { const sib = children(n.parentId).filter(x => x.id !== dragId); let idx = sib.findIndex(x => x.id === n.id); if (zone === 'after') idx++; moveNode(dragId, n.parentId, idx); }
  });
}

// ---------- node operations
function newNodeData(type, title, extra = {}) {
  return { id: uid(), projectId: S.project.id, parentId: null, order: 0, type, title, content: '', synopsis: '', notes: '', label: '', status: '', keywords: [], target: 0, includeInCompile: true, created: Date.now(), modified: Date.now(), words: 0, ...extra };
}
function insertionPoint(preferRoot = null) {
  let sel = node(S.sel);
  const r = sel ? rootOf(sel.id) : null;
  if (!sel || r === 'trash' || (preferRoot && r !== preferRoot && (r === 'templates'))) {
    const pid = S.project.roots[preferRoot || 'draft'];
    return { parentId: pid, index: children(pid).length };
  }
  if (sel.type === 'folder') return { parentId: sel.id, index: children(sel.id).length };
  const sibs = children(sel.parentId);
  return { parentId: sel.parentId, index: sibs.findIndex(x => x.id === sel.id) + 1 };
}
function addNode(n, { parentId, index }, { open = true } = {}) {
  n.parentId = parentId;
  const sibs = children(parentId).slice();
  sibs.splice(index, 0, n);
  sibs.forEach((s, i) => { if (s.order !== i) { s.order = i; S.dirty.add(s.id); } });
  n.order = sibs.indexOf(n);
  S.nodes.set(n.id, n);
  S.dirty.add(n.id);
  reindex();
  S.expanded.add(parentId);
  touch(n);
  if (open) select(n.id); else renderBinder();
  return n;
}
function createDoc(type = 'text', title) {
  const n = newNodeData(type, title || (type === 'folder' ? 'New folder' : 'Untitled'));
  if (type === 'text') n.content = '<p><br></p>';
  addNode(n, insertionPoint());
  if (S.view === 'editor' && type === 'text') setTimeout(() => { const t = $('#pane1 .doc-title-input'); t?.focus(); t?.select(); }, 60);
  return n;
}
function createFromTemplate(tpl) {
  const preferRoot = /charac|figur|person/i.test(tpl.title) ? 'characters' : /place|setting|ort|location/i.test(tpl.title) ? 'places' : null;
  const sel = node(S.sel);
  const selRoot = sel ? rootOf(sel.id) : null;
  let point;
  if (preferRoot && selRoot !== preferRoot) point = { parentId: S.project.roots[preferRoot], index: children(S.project.roots[preferRoot]).length };
  else point = insertionPoint();
  const n = newNodeData('text', 'New ' + tpl.title.replace(/\s*(sheet|card|template)$/i, '').toLowerCase(), { content: tpl.content, synopsis: tpl.synopsis || '' });
  n.words = countWords(n.content);
  addNode(n, point);
  setTimeout(() => { const t = $('#pane1 .doc-title-input'); t?.focus(); t?.select(); }, 60);
}
function moveNode(id, parentId, index) {
  const n = node(id);
  if (!n || n.root) return;
  if (id === parentId || isDescendant(parentId, id)) return toast("Can't move a folder into itself");
  const oldParent = n.parentId;
  n.parentId = parentId;
  const sibs = children(parentId).filter(x => x.id !== id);
  sibs.splice(Math.max(0, Math.min(index, sibs.length)), 0, n);
  sibs.forEach((s, i) => { s.order = i; S.dirty.add(s.id); });
  if (oldParent !== parentId) children(oldParent).filter(x => x.id !== id).forEach((s, i) => { s.order = i; S.dirty.add(s.id); });
  reindex();
  touch(n);
  renderBinder();
  if (S.view !== 'editor' || S.sel === parentId || S.sel === oldParent) renderMain();
}
function nudge(id, dir) {
  const n = node(id); const sibs = children(n.parentId); const i = sibs.indexOf(n);
  const j = i + dir; if (j < 0 || j >= sibs.length) return;
  moveNode(id, n.parentId, j);
}
function indentNode(id) {
  const n = node(id); const sibs = children(n.parentId); const i = sibs.indexOf(n);
  if (i <= 0) return toast('Nothing above to indent under');
  const prev = sibs[i - 1];
  if (prev.type !== 'folder' && prev.type !== 'text') return;
  moveNode(id, prev.id, children(prev.id).length); S.expanded.add(prev.id); renderBinder();
}
function outdentNode(id) {
  const n = node(id); const parent = node(n.parentId);
  if (!parent || parent.root) return toast('Already at the top level');
  const sibs = children(parent.parentId);
  moveNode(id, parent.parentId, sibs.indexOf(parent) + 1);
}
async function renameNode(id) {
  const n = node(id);
  if (n.root === 'trash') return;
  const v = await ask('Rename', { value: n.title, ok: 'Rename' });
  if (v == null) return;
  n.title = v.trim() || 'Untitled';
  touch(n); renderBinder(); renderMain(); renderInspector();
}
function trashNode(id) {
  const n = node(id);
  if (!n || n.root) return;
  const next = (() => { const sibs = children(n.parentId); const i = sibs.indexOf(n); return sibs[i + 1] || sibs[i - 1] || node(n.parentId); })();
  n.trashedFrom = n.parentId;
  moveNode(id, S.project.roots.trash, children(S.project.roots.trash).length);
  if (S.sel === id || isDescendant(S.sel, id)) select(next?.id || S.project.roots.draft);
  if (S.split === id) { S.split = null; renderMain(); }
  toast(`Moved “${n.title}” to Trash`);
}
function restoreNode(id) {
  const n = node(id);
  const target = node(n.trashedFrom) && rootOf(n.trashedFrom) !== 'trash' ? n.trashedFrom : S.project.roots.draft;
  delete n.trashedFrom;
  moveNode(id, target, children(target).length);
  select(id);
}
async function deleteForever(ids) {
  const all = new Set();
  for (const id of ids) { all.add(id); descendants(id).forEach(d => all.add(d.id)); }
  for (const id of all) S.nodes.delete(id);
  const snaps = S.snapshots.filter(s => all.has(s.nodeId));
  S.snapshots = S.snapshots.filter(s => !all.has(s.nodeId));
  await db.delMany('nodes', [...all]);
  await db.delMany('snapshots', snaps.map(s => s.id));
  reindex();
  touch(null);
  if (!node(S.sel)) S.sel = S.project.roots.trash;
  if (S.split && !node(S.split)) S.split = null;
  renderBinder(); renderMain(); renderInspector();
}
async function emptyTrash() {
  const kids = children(S.project.roots.trash);
  if (!kids.length) return toast('Trash is already empty');
  if (!await confirmBox('Empty Trash?', `${kids.length} item(s) and their snapshots will be deleted permanently.`, { ok: 'Empty Trash', danger: true })) return;
  await deleteForever(kids.map(k => k.id));
  toast('Trash emptied');
}
function duplicateNode(id) {
  const src = node(id);
  const copyTree = (n, parentId, order) => {
    const c = { ...structuredClone(n), id: uid(), parentId, order, created: Date.now(), modified: Date.now() };
    delete c.root;
    S.nodes.set(c.id, c); S.dirty.add(c.id);
    children(n.id).forEach((k, i) => copyTree(k, c.id, i));
    return c;
  };
  const sibs = children(src.parentId);
  const c = copyTree(src, src.parentId, src.order + 0.5);
  c.title = src.title + ' (copy)';
  reindex();
  children(src.parentId).forEach((s, i) => { s.order = i; S.dirty.add(s.id); });
  reindex();
  touch(c);
  select(c.id);
}
function convertNode(id) {
  const n = node(id);
  n.type = n.type === 'folder' ? 'text' : 'folder';
  if (n.type === 'text' && !n.content) n.content = '<p><br></p>';
  touch(n); renderBinder(); renderMain(); renderInspector();
}
function moveToDialog(id) {
  const n = node(id);
  const list = h('div', { class: 'results' });
  return modal({
    title: `Move “${n.title}” to…`,
    body: (close) => {
      const draw = (x, depth) => {
        if (x.id === id || x.root === 'trash') return;
        if (x.type === 'folder' || x.type === 'text') {
          list.append(h('div', { class: 'result', style: { paddingLeft: (12 + depth * 18) + 'px' }, onclick: () => { moveNode(id, x.id, children(x.id).length); S.expanded.add(x.id); renderBinder(); close(); } },
            h('b', { html: icon(nodeIcon(x)) + ' ' + esc(x.title) })));
          for (const k of children(x.id)) draw(k, depth + 1);
        }
      };
      children(null).forEach(r => draw(r, 0));
      return list;
    }
  });
}
function nodeMenu(anchor, id) {
  const n = node(id);
  if (!n) return;
  const inTrash = rootOf(id) === 'trash' && !n.root;
  if (n.root) {
    return menu(anchor, [
      n.root === 'trash' ? { icon: 'trash', label: 'Empty Trash…', danger: true, onClick: emptyTrash } : null,
      n.root !== 'trash' ? { icon: 'docPlus', label: 'New document here', onClick: () => { S.sel = id; createDoc('text'); } } : null,
      n.root !== 'trash' ? { icon: 'folderPlus', label: 'New folder here', onClick: () => { S.sel = id; createDoc('folder'); } } : null,
      n.root !== 'trash' ? { icon: 'pen', label: 'Rename', onClick: () => renameNode(id) } : null,
      n.root === 'research' ? { icon: 'upload', label: 'Import files…', onClick: () => { S.sel = id; importIntoBinder(); } } : null
    ]);
  }
  if (inTrash) {
    return menu(anchor, [
      { icon: 'restore', label: 'Put back', onClick: () => restoreNode(id) },
      { icon: 'trash', label: 'Delete permanently…', danger: true, onClick: async () => { if (await confirmBox('Delete permanently?', `“${n.title}” cannot be recovered afterwards.`, { ok: 'Delete', danger: true })) deleteForever([id]); } }
    ]);
  }
  menu(anchor, [
    { icon: 'pen', label: 'Rename', onClick: () => renameNode(id) },
    { icon: 'docPlus', label: 'New document below', onClick: () => { S.sel = id; createDoc('text'); } },
    n.type === 'folder' ? { icon: 'folderPlus', label: 'New folder inside', onClick: () => { S.sel = id; createDoc('folder'); } } : null,
    !isPhone() && (n.type === 'text' || n.type === 'image' || n.type === 'pdf') ? { icon: 'split', label: 'Open in split', onClick: () => { S.split = id; saveUI(); renderMain(); } } : null,
    '-',
    { icon: 'up', label: 'Move up', onClick: () => nudge(id, -1) },
    { icon: 'down', label: 'Move down', onClick: () => nudge(id, 1) },
    { icon: 'indent', label: 'Indent', onClick: () => indentNode(id) },
    { icon: 'outdent', label: 'Outdent', onClick: () => outdentNode(id) },
    { icon: 'moveTo', label: 'Move to…', onClick: () => moveToDialog(id) },
    '-',
    n.type === 'text' ? { icon: 'camera', label: 'Take snapshot', onClick: () => takeSnapshot(id) } : null,
    { icon: 'copy', label: 'Duplicate', onClick: () => duplicateNode(id) },
    n.type === 'folder' || n.type === 'text' ? { icon: 'swap', label: n.type === 'folder' ? 'Convert to document' : 'Convert to folder', onClick: () => convertNode(id) } : null,
    { icon: 'trash', label: 'Move to Trash', danger: true, onClick: () => trashNode(id) }
  ]);
}
function addMenu(anchor) {
  const tpls = children(S.project.roots.templates).filter(t => t.type === 'text');
  menu(anchor, [
    { icon: 'docPlus', label: 'New document', onClick: () => createDoc('text') },
    { icon: 'folderPlus', label: 'New folder', onClick: () => createDoc('folder') },
    { icon: 'link', label: 'New web link', onClick: async () => { const url = await ask('Web link', { placeholder: 'https://…', ok: 'Add', type: 'url' }); if (url) { const n = newNodeData('link', url.replace(/^https?:\/\//, '').slice(0, 60), { url }); addNode(n, insertionPoint('research')); } } },
    { icon: 'upload', label: 'Import files…', onClick: importIntoBinder },
    tpls.length ? '-' : null,
    tpls.length ? { header: 'From template' } : null,
    ...tpls.map(t => ({ icon: 'template', label: t.title, onClick: () => createFromTemplate(t) }))
  ]);
}

// ---------- importing files into the binder
function mdToHTML(md) {
  const inl = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>').replace(/(^|\W)_(?!\s)(.+?)_(?=\W|$)/g, '$1<em>$2</em>');
  return md.replace(/\r\n?/g, '\n').split(/\n{2,}/).map(b => {
    b = b.trim(); if (!b) return '';
    let m;
    if ((m = b.match(/^(#{1,6})\s+([\s\S]*)$/))) { const l = Math.min(3, m[1].length); return `<h${l}>${inl(m[2])}</h${l}>`; }
    if (/^(\*\s*){3,}$|^-{3,}$|^#$|^_{3,}$/.test(b)) return '<hr>';
    if (b.startsWith('>')) return `<blockquote><p>${inl(b.replace(/^>\s?/gm, '')).replace(/\n/g, '<br>')}</p></blockquote>`;
    if (/^[-*]\s/.test(b)) return '<ul>' + b.split('\n').map(l => `<li>${inl(l.replace(/^[-*]\s+/, ''))}</li>`).join('') + '</ul>';
    if (/^\d+\.\s/.test(b)) return '<ol>' + b.split('\n').map(l => `<li>${inl(l.replace(/^\d+\.\s+/, ''))}</li>`).join('') + '</ol>';
    return `<p>${inl(b).replace(/\n/g, '<br>')}</p>`;
  }).join('') || '<p><br></p>';
}
async function unzip(buf) {
  const dv = new DataView(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not a valid .docx file');
  const count = dv.getUint16(e + 10, true), cd = dv.getUint32(e + 16, true);
  const dec = new TextDecoder();
  const files = {};
  let p = cd;
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    files[dec.decode(new Uint8Array(buf, p + 46, nl))] = { method, csize, lo };
    p += 46 + nl + xl + cl;
  }
  return async (name) => {
    const f = files[name]; if (!f) return null;
    const start = f.lo + 30 + dv.getUint16(f.lo + 26, true) + dv.getUint16(f.lo + 28, true);
    const data = new Uint8Array(buf, start, f.csize);
    if (f.method === 0) return dec.decode(data);
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read .docx files (needs iOS 16.4+ / a recent browser)');
    const out = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    return dec.decode(out);
  };
}
function parseDocx(xml) {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const val = (el) => el?.getAttributeNS(W, 'val') ?? el?.getAttribute('w:val');
  const on = (rPr, tag) => { const el = rPr?.getElementsByTagNameNS(W, tag)[0]; if (!el) return false; const v = val(el); return v == null || !/^(0|false|none)$/i.test(v); };
  const chapters = [];
  let chap = null, scene = null;
  const ensure = () => { if (!chap) { chap = { title: null, scenes: [] }; chapters.push(chap); } if (!scene) { scene = { title: null, html: '' }; chap.scenes.push(scene); } };
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  if (!body) return chapters;
  for (const p of body.getElementsByTagNameNS(W, 'p')) {
    const pPr = p.getElementsByTagNameNS(W, 'pPr')[0];
    const style = val(pPr?.getElementsByTagNameNS(W, 'pStyle')[0]) || '';
    const jc = val(pPr?.getElementsByTagNameNS(W, 'jc')[0]);
    let html = '', text = '';
    for (const r of p.getElementsByTagNameNS(W, 'r')) {
      if (r.parentNode.localName === 'del') continue;
      const rPr = r.getElementsByTagNameNS(W, 'rPr')[0];
      let s = '';
      for (const c of r.children) {
        if (c.localName === 't') s += esc(c.textContent);
        else if (c.localName === 'tab') s += ' ';
        else if (c.localName === 'br' && val(c) !== 'page') s += '<br>';
      }
      if (!s) continue;
      text += s;
      if (on(rPr, 'b')) s = `<strong>${s}</strong>`;
      if (on(rPr, 'i')) s = `<em>${s}</em>`;
      if (on(rPr, 'u')) s = `<u>${s}</u>`;
      if (on(rPr, 'strike')) s = `<s>${s}</s>`;
      html += s;
    }
    const plain = text.replace(/<br>/g, '').trim();
    const hm = style.match(/(heading|berschrift|titre|title)\s*([1-3])?/i);
    const level = hm ? (/title/i.test(hm[1]) ? 1 : +(hm[2] || 1)) : 0;
    if (level === 1 && plain) { chap = { title: plain, scenes: [] }; chapters.push(chap); scene = null; continue; }
    if (level === 2 && plain) { if (!chap) { chap = { title: null, scenes: [] }; chapters.push(chap); } scene = { title: plain, html: '' }; chap.scenes.push(scene); continue; }
    if (!plain) continue;
    ensure();
    if (/^(\*\s*){3}$|^#$|^\*$|^⁂$|^~+$/.test(plain)) { scene.html += '<hr>'; continue; }
    if (level === 3) { scene.html += `<h3>${html}</h3>`; continue; }
    scene.html += `<p${jc === 'center' ? ' class="center"' : ''}>${html}</p>`;
  }
  return chapters;
}
async function importDocx(file, parentId) {
  const read = await unzip(await file.arrayBuffer());
  const xml = await read('word/document.xml');
  if (!xml) throw new Error('No document found in this .docx');
  const chapters = parseDocx(xml);
  const base = file.name.replace(/\.docx$/i, '');
  let count = 0, first = null;
  const addText = (pid, title, html) => { const n = newNodeData('text', title, { content: html || '<p><br></p>' }); n.words = countWords(n.content); n.parentId = pid; n.order = children(pid).length; S.nodes.set(n.id, n); S.dirty.add(n.id); reindex(); count++; first ||= n; return n; };
  const addFolder = (pid, title) => { const n = newNodeData('folder', title); n.parentId = pid; n.order = children(pid).length; S.nodes.set(n.id, n); S.dirty.add(n.id); reindex(); return n; };
  const hasChapters = chapters.some(c => c.title);
  for (const c of chapters) {
    if (c.title || hasChapters) {
      const f = addFolder(parentId, c.title || 'Front matter');
      S.expanded.add(f.id);
      c.scenes.forEach((s, i) => addText(f.id, s.title || (c.scenes.length > 1 ? `Scene ${i + 1}` : 'Text'), s.html));
    } else c.scenes.forEach((s, i) => addText(parentId, s.title || (c.scenes.length > 1 ? `${base} ${i + 1}` : base), s.html));
  }
  S.expanded.add(parentId);
  touch(null);
  await flushNow();
  toast(`Imported ${count} document${count === 1 ? '' : 's'} from ${file.name}`);
  if (first) select(first.id); else renderBinder();
}
async function importIntoBinder() {
  const files = await pickFile('image/*,application/pdf,.pdf,.txt,.md,.markdown,.html,.htm,.docx', true);
  if (!files.length) return;
  const sel = node(S.sel);
  let added = 0;
  for (const f of files) {
    try {
      if (/\.docx$/i.test(f.name)) {
        const r = sel ? rootOf(sel.id) : 'draft';
        await importDocx(f, r === 'draft' || r === 'trash' || !r ? S.project.roots.draft : insertionPoint().parentId);
        continue;
      }
      let n;
      if (f.type.startsWith('image/')) n = newNodeData('image', f.name, { data: await readAsDataURL(f), mime: f.type });
      else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) n = newNodeData('pdf', f.name, { data: await readAsDataURL(f), mime: 'application/pdf' });
      else if (/\.html?$/i.test(f.name)) n = newNodeData('text', f.name.replace(/\.\w+$/, ''), { content: sanitizeHTML(await readAsText(f)) });
      else if (/\.(md|markdown)$/i.test(f.name)) n = newNodeData('text', f.name.replace(/\.\w+$/, ''), { content: mdToHTML(await readAsText(f)) });
      else n = newNodeData('text', f.name.replace(/\.\w+$/, ''), { content: plainToHTML(await readAsText(f)) });
      n.words = countWords(n.content);
      const media = n.type === 'image' || n.type === 'pdf';
      const point = media && (!sel || !['research', 'characters', 'places', 'notes'].includes(rootOf(sel.id))) ? { parentId: S.project.roots.research, index: children(S.project.roots.research).length } : insertionPoint();
      addNode(n, point, { open: false });
      added++;
    } catch (e) { toast(`${f.name}: ${e.message}`, 4000); }
  }
  if (added) { await flushNow(); toast(`Imported ${added} file${added === 1 ? '' : 's'}`); renderBinder(); }
}

// ============================================================ main panes
function containerFor(id) {
  const n = node(id);
  if (!n) return null;
  if (n.type === 'folder' || children(n.id).length) return n;
  return node(n.parentId) || n;
}
function renderMain() {
  const p1 = $('#pane1'), p2 = $('#pane2');
  if (!p1) return;
  stopSpeaking();
  const n = node(S.sel);
  p1.innerHTML = '';
  if (!n) { p1.append(emptyPane('Nothing selected', 'Choose a document in the binder.')); }
  else if (S.view === 'cork') renderCork(p1, containerFor(n.id));
  else if (S.view === 'outline') renderOutline(p1, containerFor(n.id));
  else renderEditorFor(p1, n);
  // split
  const showSplit = S.split && node(S.split) && !isPhone();
  p2.classList.toggle('hidden', !showSplit);
  $$('.topbar .ib[title^="Split"]').forEach(b => b.classList.toggle('on', !!showSplit));
  p2.innerHTML = '';
  if (showSplit) {
    const sn = node(S.split);
    p2.append(h('div', { class: 'pane-head' }, h('span', { class: 'grow', text: sn.title || 'Untitled' }),
      ib('swap', 'Show current document here', () => { if (node(S.sel)?.type === 'text') { S.split = S.sel; saveUI(); renderMain(); } }),
      ib('x', 'Close split', () => { S.split = null; saveUI(); renderMain(); })));
    renderEditorFor(p2, sn, { compact: true });
  }
  updateCrumbs();
  updateStatus();
}
function toggleSplit() {
  if (S.split) S.split = null;
  else {
    const n = node(S.sel);
    const cands = descendants(S.project.roots.characters).concat(descendants(S.project.roots.notes)).filter(x => x.type === 'text');
    S.split = (n?.type === 'text' ? (cands[0]?.id !== n.id ? cands[0]?.id : null) : null) || (n?.type === 'text' ? n.id : cands[0]?.id) || null;
    if (!S.split) return toast('Nothing to open in split yet');
  }
  saveUI(); renderMain();
}
function emptyPane(title, text, ...actions) {
  return h('div', { class: 'empty-pane' }, h('div', { html: icon('feather', 'big') }), h('h3', { text: title }), h('p', { text }), h('div', { class: 'row', style: { justifyContent: 'center' } }, ...actions));
}

// ---------- editor
function renderEditorFor(pane, n, { compact = false } = {}) {
  if (n.type === 'image' || n.type === 'pdf' || n.type === 'link') return renderMedia(pane, n);
  let items;
  if (n.type === 'text') items = [{ kind: 'text', n }];
  else {
    items = [];
    const walk = (pid, depth) => {
      for (const c of children(pid)) {
        if (c.type === 'folder') { items.push({ kind: 'folder', n: c, depth }); walk(c.id, depth + 1); }
        else if (c.type === 'text') { items.push({ kind: 'text', n: c }); if (children(c.id).length) walk(c.id, depth + 1); }
      }
    };
    walk(n.id, 0);
    if (!items.some(i => i.kind === 'text')) {
      pane.append(emptyPane(n.title, n.root === 'trash' ? 'Trash is empty.' : 'This folder has no documents yet.',
        n.root !== 'trash' ? h('button', { class: 'btn primary', html: icon('docPlus') + 'New document', onclick: () => createDoc('text') }) : null,
        n.root !== 'trash' ? h('button', { class: 'btn', html: icon('grid') + 'Corkboard', onclick: () => setView('cork') }) : null));
      return;
    }
  }
  const multi = items.length > 1 || n.type === 'folder';
  const page = h('div', { class: 'page' + (multi ? ' multi' : '') });
  const scroller = h('div', { class: 'scroller' }, page);
  const lang = S.project.lang || 'en';
  for (const it of items) {
    if (it.kind === 'folder') { page.append(h('div', { class: 'folder-title', text: it.n.title, onclick: () => select(it.n.id) })); continue; }
    const d = it.n;
    const docEl = h('div', { class: 'doc', contenteditable: 'true', spellcheck: S.settings.spellcheck ? 'true' : 'false', lang, 'data-id': d.id, 'data-ph': 'Start writing…', html: d.content || '<p><br></p>' });
    wireDoc(docEl, scroller);
    const sec = h('section', { class: 'doc-sec', 'data-id': d.id });
    if (multi) sec.append(h('div', { class: 'sec-title', text: d.title || 'Untitled', title: 'Open this document', onclick: () => select(d.id) }));
    else sec.append(h('input', {
      class: 'doc-title-input', value: d.title, placeholder: 'Untitled', 'aria-label': 'Document title',
      oninput: (e) => { d.title = e.target.value; touch(d); updateCrumbs(); renderBinderSoon(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); const p = docEl.querySelector('p'); docEl.focus(); if (p) placeCaret(p, true); } }
    }));
    sec.append(docEl);
    markEmpty(docEl);
    page.append(sec);
  }
  const status = h('footer', { class: 'statusbar', 'data-pane': pane.id });
  pane.append(fmtBar(pane), scroller, status);
  pane._docs = items.filter(i => i.kind === 'text').map(i => i.n.id);
  updateStatus();
}
const renderBinderSoon = debounce(() => renderBinder(), 400);
function markEmpty(el) { el.classList.toggle('is-empty', !el.textContent.trim() && el.querySelectorAll('p,li,h1,h2,h3').length <= 1 && !el.querySelector('hr')); }
function placeCaret(el, atStart) {
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(atStart);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
let activeDoc = null;
const recount = debounce(() => updateStatus(), 300);
function wireDoc(el, scroller) {
  el.addEventListener('focus', () => { activeDoc = el; document.execCommand('defaultParagraphSeparator', false, 'p'); });
  el.addEventListener('input', () => onDocInput(el, scroller));
  el.addEventListener('paste', (e) => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    if (html) document.execCommand('insertHTML', false, sanitizeHTML(html));
    else if (/\n/.test(text)) document.execCommand('insertHTML', false, plainToHTML(text));
    else document.execCommand('insertText', false, text);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); return; }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); toggleAnno(); }
  });
  el.addEventListener('keyup', (e) => { if (S.settings.typewriter && /Arrow|Page|Home|End/.test(e.key)) centerCaret(scroller); });
  el.addEventListener('click', (e) => { if (e.target.closest('.anno') && e.altKey) { const a = e.target.closest('.anno'); a.replaceWith(...a.childNodes); onDocInput(el, scroller); } });
}
function onDocInput(el, scroller) {
  const n = node(el.dataset.id);
  if (!n) return;
  if (!el.innerHTML.trim() || el.innerHTML === '<br>') { el.innerHTML = '<p><br></p>'; placeCaret(el.firstChild, true); }
  n.content = el.innerHTML;
  markEmpty(el);
  touch(n);
  recount();
  syncPeers(n, el);
  if (S.settings.typewriter && scroller) centerCaret(scroller);
}
const syncPeers = debounce((n, src) => { $$(`.doc[data-id="${n.id}"]`).forEach(d => { if (d !== src && document.activeElement !== d) d.innerHTML = n.content; }); }, 500);
function caretRect() {
  const s = getSelection(); if (!s.rangeCount) return null;
  const r = s.getRangeAt(0).cloneRange(); r.collapse(true);
  let rect = r.getClientRects()[0];
  if (!rect) { const el = s.anchorNode?.nodeType === 1 ? s.anchorNode : s.anchorNode?.parentElement; rect = el?.getBoundingClientRect(); }
  return rect;
}
function centerCaret(scroller) {
  const rect = caretRect(); if (!rect) return;
  const sr = scroller.getBoundingClientRect();
  const target = sr.top + sr.height * .42;
  scroller.scrollTop += rect.top - target;
}
document.addEventListener('selectionchange', () => {
  if (!document.body.classList.contains('focus')) return;
  const s = getSelection(); if (!s.rangeCount) return;
  let el = s.anchorNode?.nodeType === 1 ? s.anchorNode : s.anchorNode?.parentElement;
  const doc = el?.closest?.('.doc'); if (!doc) return;
  while (el && el.parentElement !== doc) el = el.parentElement;
  $$('.doc > .cur').forEach(c => c !== el && c.classList.remove('cur'));
  el?.classList?.add('cur');
});

function fmtBar(pane) {
  const cmd = (c, v = null) => () => { document.execCommand(c, false, v); };
  const block = (tag) => () => {
    const cur = (document.queryCommandValue('formatBlock') || '').toLowerCase();
    document.execCommand('formatBlock', false, cur === tag ? 'p' : tag);
  };
  const center = () => {
    const s = getSelection(); if (!s.rangeCount) return;
    let el = s.anchorNode?.nodeType === 1 ? s.anchorNode : s.anchorNode?.parentElement;
    const doc = el?.closest('.doc'); if (!doc) return;
    while (el && el.parentElement !== doc) el = el.parentElement;
    if (el?.tagName === 'P') { el.classList.toggle('center'); onDocInput(doc, doc.closest('.scroller')); }
  };
  const btns = [
    ['undo', 'Undo', cmd('undo')], ['redo', 'Redo', cmd('redo')], '|',
    ['bold', 'Bold (⌘B)', cmd('bold')], ['italic', 'Italic (⌘I)', cmd('italic')], ['underline', 'Underline (⌘U)', cmd('underline')], ['strike', 'Strikethrough', cmd('strikeThrough')], '|',
    ['heading', 'Heading', block('h3')], ['quote', 'Block quote', block('blockquote')], ['center', 'Centre paragraph', center],
    ['ul', 'Bulleted list', cmd('insertUnorderedList')], ['ol', 'Numbered list', cmd('insertOrderedList')],
    ['⁂', 'Scene break', () => document.execCommand('insertHTML', false, '<hr><p><br></p>')], '|',
    ['anno', 'Inline annotation (⌘⇧A) — left out when compiling', toggleAnno], ['clear', 'Clear formatting', () => { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'p'); }], '|',
    ['camera', 'Take snapshot (⌘5)', () => { const id = activeDoc?.dataset.id || (node(S.sel)?.type === 'text' ? S.sel : null); if (id) takeSnapshot(id); }],
    ['speak', 'Read aloud', () => toggleSpeak(pane)]
  ];
  const bar = h('div', { class: 'fmtbar', role: 'toolbar' });
  for (const b of btns) {
    if (b === '|') { bar.append(h('span', { class: 'sepv' })); continue; }
    const [ic, title, fn] = b;
    const btn = ic.length === 1
      ? h('button', { class: 'ib txtb', title, 'aria-label': title, text: ic })
      : h('button', { class: 'ib', title, 'aria-label': title, html: icon(ic) });
    btn.addEventListener('pointerdown', (e) => e.preventDefault());
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (ic !== 'camera' && ic !== 'speak' && !(document.activeElement?.classList?.contains('doc'))) { activeDoc?.focus(); }
      fn();
    });
    if (ic === 'speak') btn.dataset.speak = '1';
    bar.append(btn);
  }
  return bar;
}
function toggleAnno() {
  const sel = getSelection(); if (!sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  const startEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
  const doc = startEl?.closest('.doc'); if (!doc) return;
  const anc = startEl.closest('span.anno');
  if (anc) anc.replaceWith(...anc.childNodes);
  else if (r.collapsed) {
    const s = document.createElement('span'); s.className = 'anno'; s.textContent = 'note';
    r.insertNode(s);
    const nr = document.createRange(); nr.selectNodeContents(s); sel.removeAllRanges(); sel.addRange(nr);
  } else {
    const s = document.createElement('span'); s.className = 'anno';
    s.append(r.extractContents()); r.insertNode(s);
  }
  onDocInput(doc, doc.closest('.scroller'));
}

// read aloud (proofreading by ear)
function stopSpeaking() { if (S.speaking) { speechSynthesis.cancel(); S.speaking = false; $$('[data-speak]').forEach(b => { b.classList.remove('on'); b.innerHTML = icon('speak'); }); } }
function toggleSpeak(pane) {
  if (!('speechSynthesis' in window)) return toast('Read aloud is not supported here');
  if (S.speaking) return stopSpeaking();
  const sel = getSelection();
  let text = sel && !sel.isCollapsed && pane.contains(sel.anchorNode) ? sel.toString() : '';
  if (!text) text = $$('.doc', pane).map(d => htmlToText(d.innerHTML.replace(/<span class="anno">.*?<\/span>/g, ''))).join('\n\n');
  if (!text.trim()) return toast('Nothing to read');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = S.project.lang === 'de' ? 'de-DE' : 'en-GB';
  const voices = speechSynthesis.getVoices().filter(v => v.lang.startsWith(u.lang.slice(0, 2)));
  const best = voices.find(v => /premium|enhanced|natural|neural/i.test(v.name)) || voices.find(v => v.localService) || voices[0];
  if (best) u.voice = best;
  u.rate = 1;
  u.onend = u.onerror = () => stopSpeaking();
  speechSynthesis.speak(u);
  S.speaking = true;
  $$('[data-speak]', pane).forEach(b => { b.classList.add('on'); b.innerHTML = icon('stop'); });
}

function renderMedia(pane, n) {
  const view = h('div', { class: 'media-view' });
  view.append(h('input', { class: 'doc-title-input', style: { maxWidth: '700px' }, value: n.title, oninput: (e) => { n.title = e.target.value; touch(n); updateCrumbs(); renderBinderSoon(); } }));
  if (n.type === 'image') view.append(h('img', { src: n.data, alt: n.title }));
  else if (n.type === 'pdf') {
    const blobUrl = () => { const [meta, b64] = n.data.split(','); const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u8], { type: 'application/pdf' })); };
    const url = blobUrl();
    view.append(h('div', { class: 'row' }, h('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener', html: icon('open') + 'Open PDF' })));
    if (!isPhone()) view.append(h('iframe', { src: url, title: n.title }));
  } else if (n.type === 'link') {
    const inp = h('input', { class: 'input', value: n.url || '', style: { maxWidth: '700px' }, oninput: (e) => { n.url = e.target.value; touch(n); } });
    view.append(inp, h('a', { class: 'btn primary', href: n.url, target: '_blank', rel: 'noopener', html: icon('open') + 'Open link' }));
  }
  view.append(h('p', { class: 'small-note', text: 'Notes and synopsis for this item live in the inspector.' }));
  pane.append(h('div', { class: 'scroller' }, view));
}

// ---------- status bar
function updateStatus() {
  const today = todayWords(), sess = S.project?.targets?.session || 0;
  for (const bar of $$('.statusbar')) {
    const pane = bar.closest('.pane');
    const ids = pane?._docs || [];
    const words = ids.reduce((s, id) => { const n = node(id); return s + (n ? countWords(n.content) : 0); }, 0);
    const single = ids.length === 1 ? node(ids[0]) : null;
    const chars = single ? htmlToText(single.content).replace(/\s/g, '').length : 0;
    bar.innerHTML = '';
    bar.append(h('span', { class: 'itm', text: `${nf(words)} words${single ? ` · ${nf(chars)} chars` : ''}` }));
    if (single?.target) {
      const pct = Math.min(100, words / single.target * 100);
      bar.append(h('span', { class: 'itm' }, h('span', { class: 'bar' + (pct >= 100 ? ' done' : '') }, h('i', { style: { width: pct + '%' } })), `${Math.round(pct)}% of ${nf(single.target)}`));
    }
    if (pane?.id === 'pane1') {
      bar.append(h('span', { class: 'grow' }));
      bar.append(h('button', { class: 'itm', title: 'Targets & stats', onclick: openTargets }, h('span', { html: icon('target') }),
        `Today ${today > 0 ? '+' : ''}${nf(today)}${sess ? ' / ' + nf(sess) : ''}`,
        sess ? h('span', { class: 'bar' + (today >= sess ? ' done' : '') }, h('i', { style: { width: Math.max(0, Math.min(100, today / sess * 100)) + '%' } })) : null));
    }
  }
  const iw = $('#insp-words'), sn = node(S.sel);
  if (iw && sn) iw.textContent = sn.type === 'folder' ? `${nf(wordsUnder(sn.id))} words inside` : `${nf(countWords(sn.content))} words`;
  const tot = $('#bf-total');
  if (tot && S.project) {
    const total = manuscriptWords(), tgt = S.project.targets?.words || 0;
    tot.textContent = `${nf(total)}${tgt ? ' / ' + nf(tgt) : ''}`;
    const b = $('#bf-total-bar'); if (b && tgt) b.style.width = Math.min(100, total / tgt * 100) + '%';
    const t = $('#bf-today'); if (t) t.textContent = `${today > 0 ? '+' : ''}${nf(today)}${sess ? ' / ' + nf(sess) : ''}`;
  }
}

// ---------- corkboard
function renderCork(pane, container) {
  if (!container) return;
  const size = { s: '180px', m: '230px', l: '300px' }[S.settings.cardSize] || '230px';
  const grid = h('div', { class: 'cork-grid', style: `--card-w:${size}` });
  const kids = children(container.id);
  for (const k of kids) grid.append(indexCard(k));
  if (container.root !== 'trash') grid.append(h('button', { class: 'add-card', html: icon('plus') + ' New card', onclick: () => { S.sel = container.id; const n = createDoc('text'); setView('cork'); setTimeout(() => $(`.icard[data-id="${n.id}"] input`)?.select(), 50); } }));
  const sizeSeg = h('div', { class: 'seg' }, ...['s', 'm', 'l'].map(sz => h('button', { class: S.settings.cardSize === sz ? 'on' : '', text: sz.toUpperCase(), onclick: () => { S.settings.cardSize = sz; saveSettings(); renderMain(); } })));
  const cork = h('div', { class: 'cork' },
    h('div', { class: 'cork-head' },
      container.parentId ? ib('back', 'Up one level', () => select(container.parentId)) : null,
      h('h2', { text: container.title }),
      h('span', { class: 'muted', style: { fontSize: '13px' }, text: `${kids.length} card${kids.length === 1 ? '' : 's'}` }),
      sizeSeg),
    grid);
  if (!kids.length && container.root === 'trash') grid.append(h('p', { class: 'muted', text: 'Trash is empty.' }));
  sortable(grid, cork, (id, to) => {
    const arr = children(container.id).filter(x => x.id !== id);
    arr.splice(to, 0, node(id));
    arr.forEach((x, i) => { x.order = i; S.dirty.add(x.id); });
    reindex(); touch(node(id)); renderBinder();
  });
  pane.append(cork);
}
function indexCard(n) {
  const lab = labelOf(n.label), st = statusOf(n.status);
  const words = n.type === 'folder' ? wordsUnder(n.id) : (n.words || 0);
  const ta = h('textarea', { placeholder: n.type === 'folder' ? 'What happens in this part…' : 'Synopsis — what happens here?', 'aria-label': 'Synopsis', oninput: (e) => { n.synopsis = e.target.value; touch(n); } });
  ta.value = n.synopsis || '';
  return h('div', { class: 'icard' + (n.type === 'folder' ? ' folder' : '') + (n.id === S.sel ? ' sel' : ''), 'data-id': n.id, style: lab ? `--lc:${lab.color}` : '' },
    h('div', { class: 'ch' },
      h('button', { class: 'ib grip', title: 'Drag to reorder', 'aria-label': 'Drag to reorder', html: icon('grip') }),
      h('input', { value: n.title, 'aria-label': 'Title', oninput: (e) => { n.title = e.target.value; touch(n); renderBinderSoon(); } }),
      ib('open', 'Open', () => select(n.id, { view: n.type === 'folder' ? 'cork' : 'editor' }))),
    ta,
    st ? h('span', { class: 'stamp', text: st.name }) : null,
    h('div', { class: 'cf' }, h('span', { text: lab ? lab.name : (n.type === 'folder' ? `${children(n.id).length} items` : '') }), h('span', { text: `${nf(words)} w` }))
  );
}
function sortable(grid, scrollEl, onMove) {
  grid.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.grip'); if (!grip) return;
    const card = grip.closest('.icard'); if (!card) return;
    e.preventDefault();
    const from = $$('.icard', grid).indexOf(card);
    const rect = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add('floating');
    Object.assign(ghost.style, { width: rect.width + 'px', height: rect.height + 'px', left: rect.left + 'px', top: rect.top + 'px' });
    document.body.append(ghost);
    card.classList.add('ghost');
    const dx = e.clientX - rect.left, dy = e.clientY - rect.top;
    let raf;
    const move = (ev) => {
      ghost.style.left = ev.clientX - dx + 'px'; ghost.style.top = ev.clientY - dy + 'px';
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.icard');
      if (over && over !== card && grid.contains(over)) {
        const r = over.getBoundingClientRect();
        grid.insertBefore(card, ev.clientX < r.left + r.width / 2 ? over : over.nextSibling);
      }
      const sr = scrollEl.getBoundingClientRect();
      cancelAnimationFrame(raf);
      const edge = ev.clientY < sr.top + 60 ? -12 : ev.clientY > sr.bottom - 60 ? 12 : 0;
      if (edge) { const step = () => { scrollEl.scrollTop += edge; raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); }
    };
    const up = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      ghost.remove(); card.classList.remove('ghost');
      const to = $$('.icard', grid).indexOf(card);
      if (to !== from) onMove(card.dataset.id, to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('pointercancel', up, { once: true });
  });
}

// ---------- outliner
function renderOutline(pane, container) {
  if (!container) return;
  const labels = S.project.labels, statuses = S.project.statuses;
  const tbody = h('tbody');
  const row = (n, depth) => {
    const words = n.type === 'folder' ? wordsUnder(n.id) : (n.words || 0);
    const syn = h('textarea', { rows: 1, placeholder: '—', oninput: (e) => { n.synopsis = e.target.value; touch(n); } }); syn.value = n.synopsis || '';
    const labSel = h('select', { onchange: (e) => { n.label = e.target.value; touch(n); renderBinder(); } }, h('option', { value: '', text: '—' }), ...labels.map(l => h('option', { value: l.id, text: l.name, selected: n.label === l.id })));
    const stSel = h('select', { onchange: (e) => { n.status = e.target.value; touch(n); } }, h('option', { value: '', text: '—' }), ...statuses.map(s => h('option', { value: s.id, text: s.name, selected: n.status === s.id })));
    const pct = n.target ? Math.min(100, words / n.target * 100) : 0;
    tbody.append(h('tr', { class: n.type === 'folder' ? 'folder' : '' },
      h('td', {}, h('div', { class: 'ttl', style: { paddingLeft: depth * 18 + 'px' } },
        h('span', { class: 'ico muted', html: icon(nodeIcon(n)) }),
        h('input', { value: n.title, oninput: (e) => { n.title = e.target.value; touch(n); renderBinderSoon(); } }),
        ib('open', 'Open', () => select(n.id, { view: n.type === 'folder' ? 'outline' : 'editor' }), 'open'))),
      h('td', { style: { width: '34%' } }, syn),
      h('td', { style: { width: '120px' } }, labSel),
      h('td', { style: { width: '120px' } }, stSel),
      h('td', { class: 'wcell', style: { width: '90px' } }, nf(words), n.target ? h('div', { class: 'bar' + (pct >= 100 ? ' done' : ''), style: { marginTop: '5px' } }, h('i', { style: { width: pct + '%' } })) : null),
      h('td', { style: { width: '90px' } }, n.type === 'text' ? h('input', { class: 'num', type: 'number', min: 0, step: 100, value: n.target || '', placeholder: '—', onchange: (e) => { n.target = +e.target.value || 0; touch(n); renderMain(); } }) : null)
    ));
    for (const k of children(n.id)) row(k, depth + 1);
  };
  for (const k of children(container.id)) row(k, 0);
  const total = wordsUnder(container.id);
  pane.append(h('div', { class: 'outl' },
    h('div', { class: 'cork-head', style: { padding: '16px 16px 4px', margin: 0, maxWidth: 'none' } },
      container.parentId ? ib('back', 'Up one level', () => select(container.parentId)) : null,
      h('h2', { text: container.title }), h('span', { class: 'muted', style: { fontSize: '13px' }, text: `${nf(total)} words` })),
    h('table', {}, h('thead', {}, h('tr', {}, ...['Title', 'Synopsis', 'Label', 'Status', 'Words', 'Target'].map(t => h('th', { text: t })))), tbody)));
  if (!tbody.children.length) $('.outl', pane).append(h('p', { class: 'muted', style: { padding: '16px' }, text: 'Empty.' }));
}

// ============================================================ inspector
function renderInspector() {
  const el = $('#inspector');
  if (!el) return;
  const n = node(S.sel);
  el.innerHTML = '';
  el.append(h('div', { class: 'panel-head' }, h('h2', { text: 'Inspector' }), ib('x', 'Close', closeDrawers, 'phone-only')));
  el.append(h('div', { class: 'insp-tabs' }, h('div', { class: 'seg' },
    ...[['info', 'Info'], ['notes', 'Notes'], ['snaps', 'Snapshots']].map(([k, l]) => h('button', { class: S.inspTab === k ? 'on' : '', text: l, onclick: () => { S.inspTab = k; renderInspector(); } })))));
  const body = h('div', { class: 'insp-body' });
  el.append(body);
  if (!n) return;
  if (S.inspTab === 'info') inspInfo(body, n);
  else if (S.inspTab === 'notes') inspNotes(body, n);
  else inspSnaps(body, n);
}
function inspInfo(body, n) {
  const words = n.type === 'folder' ? wordsUnder(n.id) : (n.words || 0);
  const syn = h('textarea', { class: 'textarea', rows: 4, placeholder: 'A short summary — shows on the corkboard', oninput: (e) => { n.synopsis = e.target.value; touch(n); } }); syn.value = n.synopsis || '';
  body.append(h('label', { class: 'field' }, h('span', { text: 'Title' }), h('input', { class: 'input', value: n.title, disabled: n.root === 'trash', oninput: (e) => { n.title = e.target.value; touch(n); updateCrumbs(); renderBinderSoon(); const t = $('#pane1 .doc-title-input'); if (t && document.activeElement !== t) t.value = n.title; } })));
  if (n.root === 'trash') { body.append(h('p', { class: 'small-note', text: 'Items in the Trash stay here until you empty it. Use “Put back” in an item’s menu to restore it.' })); return; }
  body.append(h('label', { class: 'field' }, h('span', { text: 'Synopsis' }), syn));
  const lab = h('select', { class: 'select', onchange: (e) => { n.label = e.target.value; touch(n); renderBinder(); } }, h('option', { value: '', text: 'No label' }), ...S.project.labels.map(l => h('option', { value: l.id, text: l.name, selected: n.label === l.id })));
  const st = h('select', { class: 'select', onchange: (e) => { n.status = e.target.value; touch(n); } }, h('option', { value: '', text: 'No status' }), ...S.project.statuses.map(s => h('option', { value: s.id, text: s.name, selected: n.status === s.id })));
  body.append(h('div', { class: 'meta-grid' }, h('label', { class: 'field' }, h('span', { text: 'Label' }), lab), h('label', { class: 'field' }, h('span', { text: 'Status' }), st)));
  // keywords
  const kw = h('div', { class: 'kw' });
  const drawKw = () => {
    kw.innerHTML = '';
    (n.keywords || []).forEach((k, i) => kw.append(h('span', { class: 'chip' }, k, h('button', { html: icon('x'), 'aria-label': 'Remove', onclick: () => { n.keywords.splice(i, 1); touch(n); drawKw(); } }))));
    const inp = h('input', { placeholder: '+ keyword', onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) { e.preventDefault(); n.keywords = [...(n.keywords || []), inp.value.trim()]; touch(n); drawKw(); kw.querySelector('input').focus(); } } });
    kw.append(inp);
  };
  drawKw();
  body.append(h('div', { class: 'field' }, h('span', { text: 'Keywords' }), kw));
  if (n.type === 'text') {
    const pct = n.target ? Math.min(100, words / n.target * 100) : 0;
    body.append(h('label', { class: 'field' }, h('span', { text: 'Document target (words)' }),
      h('input', { class: 'input', type: 'number', min: 0, step: 100, value: n.target || '', placeholder: 'No target', onchange: (e) => { n.target = +e.target.value || 0; touch(n); renderInspector(); updateStatus(); } }),
      n.target ? h('div', { class: 'bar' + (pct >= 100 ? ' done' : ''), style: { marginTop: '4px' } }, h('i', { style: { width: pct + '%' } })) : null));
  }
  if (rootOf(n.id) === 'draft' && !n.root) {
    body.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: n.includeInCompile !== false, onchange: (e) => { n.includeInCompile = e.target.checked; touch(n); } }), 'Include in compile'));
  }
  body.append(h('div', { class: 'dates' },
    h('div', { id: 'insp-words', text: `${nf(words)} words${n.type === 'folder' ? ' inside' : ''}` }),
    h('div', { text: `Created ${fmtDate(n.created)}` }),
    h('div', { text: `Modified ${fmtDate(n.modified)}` })));
}
function inspNotes(body, n) {
  const dn = h('textarea', { class: 'textarea notes', placeholder: 'Notes about this document — ideas, things to fix, research links…', oninput: (e) => { n.notes = e.target.value; touch(n); } }); dn.value = n.notes || '';
  const pn = h('textarea', { class: 'textarea notes', placeholder: 'A scratchpad for the whole project.', oninput: (e) => { S.project.notes = e.target.value; touch(null); } }); pn.value = S.project.notes || '';
  body.append(h('label', { class: 'field' }, h('span', { text: 'Document notes' }), dn), h('label', { class: 'field' }, h('span', { text: 'Project notes' }), pn));
}
function inspSnaps(body, n) {
  if (n.type !== 'text') { body.append(h('p', { class: 'small-note', text: 'Snapshots are saved versions of a single document. Select a document to see or take snapshots.' })); return; }
  body.append(h('button', { class: 'btn primary', html: icon('camera') + 'Take snapshot', onclick: () => takeSnapshot(n.id) }),
    h('p', { class: 'small-note', text: 'Freeze this version before a big rewrite. You can compare or roll back any time.' }));
  const snaps = S.snapshots.filter(s => s.nodeId === n.id).sort((a, b) => b.created - a.created);
  if (!snaps.length) body.append(h('p', { class: 'muted', text: 'No snapshots yet.' }));
  for (const s of snaps) {
    body.append(h('div', { class: 'snap' },
      h('div', { class: 's-t' }, h('b', { text: s.title || 'Untitled snapshot' }), h('span', { text: `${fmtDate(s.created)} · ${nf(s.words)} w` })),
      ib('more', 'Snapshot options', (e) => menu(e.currentTarget, [
        { icon: 'swap', label: 'Compare with current', onClick: () => compareSnapshot(s) },
        { icon: 'restore', label: 'Roll back to this', onClick: () => rollback(s) },
        { icon: 'pen', label: 'Rename', onClick: async () => { const v = await ask('Rename snapshot', { value: s.title }); if (v != null) { s.title = v; await db.put('snapshots', s); renderInspector(); } } },
        { icon: 'trash', label: 'Delete', danger: true, onClick: async () => { S.snapshots = S.snapshots.filter(x => x.id !== s.id); await db.del('snapshots', s.id); renderInspector(); } }
      ]))));
  }
}
async function takeSnapshot(id, title) {
  const n = node(id);
  if (!n || n.type !== 'text') return;
  await flushNow();
  const s = { id: uid(), projectId: S.project.id, nodeId: id, title: title || `Snapshot — ${n.title}`, content: n.content, words: countWords(n.content), created: Date.now() };
  S.snapshots.push(s);
  await db.put('snapshots', s);
  toast('Snapshot saved');
  if (S.inspTab === 'snaps') renderInspector();
}
function compareSnapshot(s) {
  const n = node(s.nodeId);
  const paras = (html) => { const d = document.createElement('div'); d.innerHTML = html; return [...d.children].map(c => c.textContent.trim()); };
  const diff = diffParas(paras(s.content), paras(n.content));
  const box = h('div', { class: 'diff' });
  for (let i = 0; i < diff.length; i++) {
    const d = diff[i], nx = diff[i + 1];
    if (d.t === 'del' && nx?.t === 'add') {
      // changed paragraph: show a word-level diff inline
      const wd = diffParas(d.text.split(/(\s+)/), nx.text.split(/(\s+)/));
      box.append(h('p', { class: 'chg', html: wd.map(w => w.t === 'same' ? esc(w.text) : `<${w.t === 'add' ? 'ins' : 'del'}>${esc(w.text)}</${w.t === 'add' ? 'ins' : 'del'}>`).join('') }));
      i++;
    } else box.append(h('p', { class: d.t, text: d.text }));
  }
  if (!diff.some(d => d.t !== 'same')) box.prepend(h('p', { class: 'muted', text: 'No differences — the snapshot matches the current text.' }));
  modal({
    title: 'Snapshot vs. current', wide: true,
    body: h('div', { class: 'stack' }, h('p', { class: 'small-note', html: `<b>${esc(s.title)}</b> (${fmtDate(s.created)}, ${nf(s.words)} words) → current (${nf(countWords(n.content))} words). <span style="color:var(--ok)">Green</span> = added since, <span style="color:var(--danger)">red</span> = removed.` }), box),
    buttons: [{ label: 'Close' }, { label: 'Roll back to snapshot', action: () => rollback(s) }]
  });
}
async function rollback(s) {
  const n = node(s.nodeId);
  if (!await confirmBox('Roll back?', 'The current text will be saved as a snapshot first, then replaced with this snapshot.', { ok: 'Roll back' })) return false;
  await takeSnapshot(n.id, `Before rollback — ${fmtDate(Date.now())}`);
  n.content = s.content;
  touch(n);
  await flushNow();
  renderMain(); renderInspector();
  toast('Rolled back');
}

// ============================================================ menus & dialogs
function mainMenu(anchor) {
  const phone = isPhone();
  menu(anchor, [
    phone ? { icon: 'focus', label: 'Focus mode', onClick: toggleFocus } : null,
    phone ? { icon: 'cloud', label: 'Drive: ' + driveStatusText().split(' · ')[0].replace(/ —.*/, ''), onClick: () => drive.wasEverConnected() ? driveMenu({ x: 0, y: 0 }) : openSettings('drive') } : null,
    phone ? '-' : null,
    { icon: 'compile', label: 'Compile / export…', onClick: openCompile },
    { icon: 'target', label: 'Targets & stats', onClick: openTargets },
    { icon: 'search', label: 'Search project', onClick: openSearch },
    { icon: 'tag', label: 'Project, labels & status…', onClick: openProjectSettings },
    '-',
    { icon: 'download', label: 'Download backup (.json)', onClick: async () => { const b = await bundleFor(S.project.id); saveFile(new Blob([JSON.stringify(b)], { type: 'application/json' }), `${slug(S.project.title)}-${todayStr()}.feder.json`); } },
    { icon: 'cloud', label: 'Back up to Google Drive now', onClick: () => driveBackup(true) },
    { icon: 'upload', label: 'Import files into binder…', onClick: importIntoBinder },
    '-',
    { icon: 'settings', label: 'Settings', onClick: () => openSettings() },
    { icon: 'home', label: 'Library', onClick: renderLibrary }
  ]);
}
function driveMenu(anchor) {
  if (!drive.wasEverConnected()) return openSettings('drive');
  menu(anchor, [
    { header: driveStatusText() },
    drive.isConnected() ? { icon: 'cloud', label: 'Back up now', onClick: () => driveBackup(true) } : { icon: 'cloud', label: 'Reconnect & back up', onClick: () => reconnectDrive({ action: 'backup' }) },
    { icon: 'restore', label: 'Restore from Drive…', onClick: () => openDriveRestore() },
    { icon: 'settings', label: 'Drive settings', onClick: () => openSettings('drive') }
  ]);
}

function openSearch() {
  closeDrawers();
  const input = h('input', { class: 'input', placeholder: 'Search titles, text, synopses, notes…', autofocus: true, type: 'search' });
  const results = h('div', { class: 'results' });
  const scope = h('select', { class: 'select', style: { width: 'auto' } }, h('option', { value: 'all', text: 'Everywhere' }), h('option', { value: 'draft', text: 'Manuscript only' }));
  const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let closeFn;
  const run = debounce(() => {
    results.innerHTML = '';
    const q = norm(input.value.trim());
    if (q.length < 2) return;
    let count = 0;
    for (const n of S.nodes.values()) {
      if (n.root) continue;
      const r = rootOf(n.id);
      if (r === 'trash' || (scope.value === 'draft' && r !== 'draft')) continue;
      const fields = [['title', n.title], ['text', htmlToText(n.content)], ['synopsis', n.synopsis], ['notes', n.notes], ['keyword', (n.keywords || []).join(' ')]];
      const hit = fields.find(([, v]) => norm(v).includes(q));
      if (!hit) continue;
      const src = hit[1] || '';
      const i = norm(src).indexOf(q);
      const start = Math.max(0, i - 50);
      const snippet = (start ? '…' : '') + esc(src.slice(start, i)) + '<mark>' + esc(src.slice(i, i + q.length)) + '</mark>' + esc(src.slice(i + q.length, i + q.length + 90)) + '…';
      const occ = norm(htmlToText(n.content)).split(q).length - 1;
      results.append(h('div', { class: 'result', onclick: () => { closeFn(); select(n.id, { view: 'editor' }); setTimeout(() => revealText(n.id, input.value.trim()), 80); } },
        h('b', { html: icon(nodeIcon(n)) + ' ' + esc(n.title || 'Untitled') + (occ > 1 ? ` <span class="muted" style="font-weight:400">· ${occ} matches</span>` : '') }),
        h('p', { html: `<span class="muted">${hit[0]}:</span> ${snippet}` })));
      if (++count >= 100) break;
    }
    if (!count) results.append(h('p', { class: 'muted', text: 'No matches.' }));
  }, 180);
  input.addEventListener('input', run);
  scope.addEventListener('change', run);
  modal({ title: 'Search', wide: true, body: (close) => { closeFn = close; return h('div', { class: 'stack' }, h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, input, scope), results); } });
}
function revealText(id, q) {
  const el = $(`#pane1 .doc[data-id="${id}"]`); if (!el || !q) return;
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const nq = norm(q);
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let t;
  while ((t = tw.nextNode())) {
    const i = norm(t.textContent).indexOf(nq);
    if (i >= 0) {
      const r = document.createRange(); r.setStart(t, i); r.setEnd(t, Math.min(t.length, i + q.length));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      t.parentElement.scrollIntoView({ block: 'center' });
      return;
    }
  }
}

function openTargets() {
  const p = S.project;
  p.targets ||= { words: 0, deadline: '', session: 1000 };
  const total = manuscriptWords();
  const days = [];
  const d = new Date();
  d.setDate(d.getDate() - 29);
  for (let i = 0; i < 30; i++) { const k = todayStr(d); const r = S.history.get(k); days.push({ k, net: r ? r.end - r.start : 0 }); d.setDate(d.getDate() + 1); }
  const max = Math.max(1, ...days.map(x => x.net));
  const histMap = new Map([...S.history.values()].map(r => [r.date, r.end - r.start]));
  const written = days.filter(x => x.net > 0);
  const avg = written.length ? Math.round(written.reduce((s, x) => s + x.net, 0) / written.length) : 0;
  const words = h('input', { class: 'input', type: 'number', min: 0, step: 1000, value: p.targets.words || '' });
  const deadline = h('input', { class: 'input', type: 'date', value: p.targets.deadline || '' });
  const session = h('input', { class: 'input', type: 'number', min: 0, step: 100, value: p.targets.session || '' });
  const plan = h('div', { class: 'callout' });
  const drawPlan = () => {
    const t = +words.value || 0;
    if (!t) { plan.textContent = 'Set a manuscript target to see your progress and the pace you need.'; return; }
    const left = Math.max(0, t - total);
    let txt = `${nf(total)} of ${nf(t)} words (${Math.round(total / t * 100)}%). ${left ? nf(left) + ' to go.' : 'Target reached — well done.'}`;
    if (deadline.value && left) {
      const dl = new Date(deadline.value + 'T23:59:59');
      const daysLeft = Math.max(1, Math.ceil((dl - new Date()) / 86400000));
      txt += ` ${daysLeft} day${daysLeft === 1 ? '' : 's'} until the deadline → about ${nf(Math.ceil(left / daysLeft))} words a day.`;
      if (avg) txt += ` At your recent pace (${nf(avg)} on writing days) you’d finish ${avg * daysLeft >= left ? 'on time' : 'late — consider more writing days or a later date'}.`;
    }
    plan.textContent = txt;
  };
  [words, deadline].forEach(i => i.addEventListener('input', drawPlan));
  drawPlan();
  const chart = h('div', { class: 'chart', title: 'Net words per day, last 30 days' }, ...days.map(x => h('div', { class: (x.net <= 0 ? 'zero' : '') + (x.k === todayStr() ? ' today' : ''), style: { height: Math.max(2, Math.max(0, x.net) / max * 100) + '%' }, title: `${x.k}: ${x.net > 0 ? '+' : ''}${nf(x.net)}` })));
  modal({
    title: 'Targets & stats',
    body: h('div', { class: 'stack' },
      h('div', { class: 'kpis' }, stat(nf(total), 'manuscript words'), stat((todayWords() > 0 ? '+' : '') + nf(todayWords()), 'today'), stat(nf(streakOf(histMap)), 'day streak'), stat(nf(avg), 'avg / writing day')),
      h('div', { class: 'field' }, h('span', { text: 'Last 30 days' }), chart),
      plan,
      h('div', { class: 'meta-grid' }, h('label', { class: 'field' }, h('span', { text: 'Manuscript target' }), words), h('label', { class: 'field' }, h('span', { text: 'Deadline' }), deadline)),
      h('label', { class: 'field' }, h('span', { text: 'Daily session target' }), session),
      h('p', { class: 'small-note', text: 'Today’s count is net: words added minus words deleted in the manuscript. Cutting is writing too — a negative day after a hard edit is fine.' })),
    buttons: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, action: () => { p.targets = { words: +words.value || 0, deadline: deadline.value, session: +session.value || 0 }; touch(null); renderBinder(); updateStatus(); } }]
  });
}

function openProjectSettings() {
  const p = S.project;
  const title = h('input', { class: 'input', value: p.title });
  const subtitle = h('input', { class: 'input', value: p.subtitle || '', placeholder: 'Optional' });
  const author = h('input', { class: 'input', value: p.author || '' });
  const lang = h('select', { class: 'select' }, h('option', { value: 'en', text: 'English', selected: p.lang !== 'de' }), h('option', { value: 'de', text: 'Deutsch', selected: p.lang === 'de' }));
  const color = h('div', { class: 'row' }, ...COLORS.map(c => h('button', { class: 'ib' + (p.color === c ? ' on' : ''), style: { background: c, width: '28px', height: '28px', borderRadius: '50%', outline: p.color === c ? '2px solid var(--ink)' : 'none', outlineOffset: '2px' }, 'aria-label': c, onclick: (e) => { p.color = c; $$('.ib', color).forEach(b => b.style.outline = 'none'); e.currentTarget.style.outline = '2px solid var(--ink)'; } })));
  const labels = structuredClone(p.labels), statuses = structuredClone(p.statuses);
  const labBox = h('div', { class: 'stack' }), stBox = h('div', { class: 'stack' });
  const drawLabels = () => {
    labBox.innerHTML = '';
    labels.forEach((l, i) => labBox.append(h('div', { class: 'lbl-row' },
      h('input', { type: 'color', value: l.color, oninput: (e) => l.color = e.target.value }),
      h('input', { class: 'input', value: l.name, oninput: (e) => l.name = e.target.value }),
      ib('x', 'Remove', () => { labels.splice(i, 1); drawLabels(); }))));
    labBox.append(h('button', { class: 'btn small', html: icon('plus') + 'Add label', onclick: () => { labels.push({ id: uid(), name: 'New label', color: COLORS[labels.length % COLORS.length] }); drawLabels(); } }));
  };
  const drawStatus = () => {
    stBox.innerHTML = '';
    statuses.forEach((s, i) => stBox.append(h('div', { class: 'lbl-row' },
      h('input', { class: 'input', value: s.name, oninput: (e) => s.name = e.target.value }),
      ib('up', 'Move up', () => { if (i) { [statuses[i - 1], statuses[i]] = [statuses[i], statuses[i - 1]]; drawStatus(); } }),
      ib('x', 'Remove', () => { statuses.splice(i, 1); drawStatus(); }))));
    stBox.append(h('button', { class: 'btn small', html: icon('plus') + 'Add status', onclick: () => { statuses.push({ id: uid(), name: 'New status' }); drawStatus(); } }));
  };
  drawLabels(); drawStatus();
  modal({
    title: 'Project settings',
    body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', { text: 'Title' }), title),
      h('label', { class: 'field' }, h('span', { text: 'Subtitle' }), subtitle),
      h('div', { class: 'meta-grid' }, h('label', { class: 'field' }, h('span', { text: 'Author' }), author), h('label', { class: 'field' }, h('span', { text: 'Language' }), lang)),
      h('div', { class: 'field' }, h('span', { text: 'Colour' }), color),
      h('div', { class: 'field' }, h('span', { text: 'Labels' }), labBox),
      h('div', { class: 'field' }, h('span', { text: 'Status' }), stBox)),
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Save', primary: true, action: () => {
        Object.assign(p, { title: title.value.trim() || 'Untitled', subtitle: subtitle.value.trim(), author: author.value.trim(), lang: lang.value, labels, statuses });
        touch(null); renderBinder(); renderMain(); renderInspector(); updateCrumbs();
      }
    }]
  });
}

function openCompile() {
  const p = S.project;
  const o = { format: 'docx', titlePage: true, separator: '* * *', textTitles: false, stripAnnotations: true, docxFont: 'Times New Roman', fontSize: 12, doubleSpace: true, justify: false, lang: p.lang || 'en', ...(p.compile || {}) };
  const fmt = h('div', { class: 'seg', style: { flexWrap: 'wrap' } });
  const formats = [['docx', 'Word'], ['epub', 'EPUB'], ['pdf', 'PDF / Print'], ['md', 'Markdown'], ['txt', 'Text']];
  const opts = h('div', { class: 'stack' });
  const info = h('p', { class: 'small-note' });
  const draw = () => {
    fmt.innerHTML = '';
    formats.forEach(([v, l]) => fmt.append(h('button', { class: o.format === v ? 'on' : '', text: l, onclick: () => { o.format = v; draw(); } })));
    opts.innerHTML = '';
    const chk = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!o[key], onchange: (e) => o[key] = e.target.checked }), label);
    opts.append(
      chk('titlePage', 'Title page'),
      chk('textTitles', 'Use document titles as scene headings'),
      chk('stripAnnotations', 'Leave out inline annotations'),
      h('label', { class: 'field' }, h('span', { text: 'Scene separator' }), h('input', { class: 'input', value: o.separator, oninput: (e) => o.separator = e.target.value })));
    if (o.format === 'docx' || o.format === 'pdf') {
      opts.append(h('div', { class: 'meta-grid' },
        h('label', { class: 'field' }, h('span', { text: 'Font' }), h('select', { class: 'select', onchange: (e) => o.docxFont = e.target.value }, ...['Times New Roman', 'Georgia', 'Garamond', 'Palatino Linotype', 'Courier New', 'Arial'].map(f => h('option', { value: f, text: f, selected: o.docxFont === f })))),
        h('label', { class: 'field' }, h('span', { text: 'Size (pt)' }), h('input', { class: 'input', type: 'number', min: 9, max: 16, value: o.fontSize, oninput: (e) => o.fontSize = +e.target.value || 12 }))),
        chk('doubleSpace', 'Double-spaced (standard manuscript format)'), chk('justify', 'Justified text'));
    }
    if (o.format === 'epub') opts.append(h('label', { class: 'field' }, h('span', { text: 'Book language' }), h('select', { class: 'select', onchange: (e) => o.lang = e.target.value }, h('option', { value: 'en', text: 'English', selected: o.lang === 'en' }), h('option', { value: 'de', text: 'Deutsch', selected: o.lang === 'de' }))));
    const entries = X.collect(api, p.roots.draft, o);
    const docs = entries.filter(e => e.kind === 'text').length;
    info.textContent = `${docs} document${docs === 1 ? '' : 's'} from the Manuscript, ${nf(entries.filter(e => e.kind === 'text').reduce((s, e) => s + countWords(e.html), 0))} words. Folders become chapter headings; untick “Include in compile” in the inspector to leave something out.`;
  };
  draw();
  modal({
    title: 'Compile manuscript',
    body: h('div', { class: 'stack' }, fmt, opts, info),
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Compile', primary: true, action: async () => {
        p.compile = o; touch(null, { quiet: true });
        await flushNow();
        const entries = X.collect(api, p.roots.draft, o);
        const meta = { id: p.id, title: p.title, subtitle: p.subtitle, author: p.author || S.settings.author, words: entries.filter(e => e.kind === 'text').reduce((s, e) => s + countWords(e.html), 0) };
        const base = slug(p.title);
        if (o.format === 'docx') await saveFile(X.toDocx(meta, entries, o), base + '.docx');
        else if (o.format === 'epub') await saveFile(X.toEpub(meta, entries, o), base + '.epub');
        else if (o.format === 'md') await saveFile(new Blob([X.toMarkdown(meta, entries, o)], { type: 'text/markdown' }), base + '.md');
        else if (o.format === 'txt') await saveFile(new Blob([X.toPlain(meta, entries, o)], { type: 'text/plain' }), base + '.txt');
        else {
          const root = $('#print-root');
          root.innerHTML = `<style>${X.printCSS({ ...o, font: `"${o.docxFont}", Georgia, serif` })}</style><div class="print-doc">${X.toHTML(meta, entries, o)}</div>`;
          setTimeout(() => { window.print(); }, 100);
          window.addEventListener('afterprint', () => { root.innerHTML = ''; }, { once: true });
        }
      }
    }]
  });
}

function openSettings(section) {
  const s = S.settings;
  const set = (k, v) => { s[k] = v; saveSettings(); };
  const seg = (key, options) => h('div', { class: 'seg' }, ...options.map(([v, l]) => h('button', { class: s[key] === v ? 'on' : '', text: l, onclick: (e) => { set(key, v); $$('button', e.currentTarget.parentElement).forEach(b => b.classList.remove('on')); e.currentTarget.classList.add('on'); } })));
  const range = (key, min, max, step, fmt) => { const out = h('span', { class: 'muted', text: fmt(s[key]) }); return h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, h('input', { type: 'range', min, max, step, value: s[key], style: { flex: 1, accentColor: 'var(--accent)' }, oninput: (e) => { set(key, +e.target.value); out.textContent = fmt(+e.target.value); } }), out); };
  const chk = (key, label, after) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => { set(key, e.target.checked); after?.(); } }), label);
  const sect = (title, ...kids) => h('section', { class: 'stack' }, h('h3', { style: { margin: '6px 0 0', fontSize: '13px', textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--muted)' }, text: title }), ...kids);

  // Drive section
  const clientId = h('input', { class: 'input', value: s.clientId, placeholder: '1234…apps.googleusercontent.com', onchange: (e) => set('clientId', e.target.value.trim()) });
  const status = h('p', { class: 'small-note', id: 'drive-status', text: driveStatusText() });
  const connected = drive.wasEverConnected();
  const driveSec = sect('Google Drive backup',
    status,
    h('label', { class: 'field' }, h('span', { text: 'OAuth Client ID' }), clientId),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary small', html: icon('cloud') + (connected ? 'Reconnect' : 'Connect Google Drive'), onclick: () => { set('clientId', clientId.value.trim()); reconnectDrive({ action: 'settings' }); } }),
      connected ? h('button', { class: 'btn small', text: 'Back up now', onclick: () => driveBackup(true) }) : null,
      h('button', { class: 'btn small', text: 'Restore…', onclick: () => openDriveRestore() }),
      connected ? h('button', { class: 'btn small danger', text: 'Disconnect', onclick: async () => { await drive.disconnect(); setDrive('off'); toast('Disconnected from Google Drive'); } }) : null),
    chk('autoBackup', 'Back up automatically while I write (about every 2 minutes after changes)'),
    h('details', { open: !s.clientId },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '14px' }, text: 'One-time setup (free, ~5 minutes)' }),
      h('ol', { class: 'steps' },
        h('li', { html: 'Open <b>console.cloud.google.com</b> and pick or create a project (you can reuse the one from Sweep).' }),
        h('li', { html: 'APIs &amp; Services → <b>Library</b> → enable <b>Google Drive API</b>.' }),
        h('li', { html: '<b>OAuth consent screen</b> → External, keep it in <i>Testing</i>, and add your Gmail under <b>Test users</b>.' }),
        h('li', { html: '<b>Credentials</b> → Create credentials → <b>OAuth client ID</b> → type <b>Web application</b>.' }),
        h('li', { html: `Authorised JavaScript origin: <code>${esc(location.origin)}</code>` }),
        h('li', { html: `Authorised redirect URI: <code>${esc(drive.redirectUri())}</code>` }),
        h('li', { html: 'Copy the Client ID, paste it above, tap <b>Connect</b>.' })),
      h('p', { class: 'small-note', text: 'Feder can only see files it created itself (a “Feder Backups” folder) — not the rest of your Drive. Google signs you out of the app after about an hour; the cloud icon turns amber and one tap reconnects.' })));

  const est = h('p', { class: 'small-note', text: 'Checking storage…' });
  navigator.storage?.estimate?.().then(async (e) => {
    const persisted = await navigator.storage.persisted?.();
    est.textContent = `Using ${(e.usage / 1048576).toFixed(1)} MB on this device. ${persisted ? 'Storage is protected from automatic clean-up.' : 'Storage may be cleared by the browser if space runs low — keep Drive backups on, or add Feder to your home screen.'}`;
  }).catch(() => est.textContent = '');

  modal({
    title: 'Settings',
    body: h('div', { class: 'stack', style: { gap: '22px' } },
      sect('Appearance',
        seg('theme', [['auto', 'Auto'], ['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']]),
        h('label', { class: 'field' }, h('span', { text: 'Writing font' }), h('select', { class: 'select', onchange: (e) => set('wfont', e.target.value) }, ...Object.entries(FONTS).map(([k, [n]]) => h('option', { value: k, text: n, selected: s.wfont === k })))),
        h('div', { class: 'field' }, h('span', { text: 'Text size' }), range('wsize', 14, 28, 1, v => v + 'px')),
        h('div', { class: 'field' }, h('span', { text: 'Line spacing' }), range('wlh', 1.3, 2.1, .05, v => v.toFixed(2))),
        h('div', { class: 'field' }, h('span', { text: 'Page width' }), range('pageW', 480, 980, 20, v => v + 'px')),
        h('div', { class: 'field' }, h('span', { text: 'Paragraphs' }), seg('paraStyle', [['indent', 'Indented (book)'], ['block', 'Spaced (web)']]))),
      sect('Writing',
        h('label', { class: 'field' }, h('span', { text: 'Your name (default author)' }), h('input', { class: 'input', value: s.author, onchange: (e) => set('author', e.target.value.trim()) })),
        chk('typewriter', 'Typewriter scrolling — keep the line you’re typing centred'),
        chk('focusDim', 'Dim other paragraphs in focus mode'),
        chk('spellcheck', 'Spellcheck')),
      driveSec,
      sect('Data on this device',
        est,
        h('div', { class: 'row' },
          S.project ? h('button', { class: 'btn small', html: icon('download') + 'This project', onclick: async () => { const b = await bundleFor(S.project.id); saveFile(new Blob([JSON.stringify(b)], { type: 'application/json' }), `${slug(S.project.title)}-${todayStr()}.feder.json`); } }) : null,
          h('button', { class: 'btn small', html: icon('download') + 'All projects', onclick: exportAll }),
          h('button', { class: 'btn small', html: icon('upload') + 'Import…', onclick: importDialog }),
          h('button', { class: 'btn small', text: 'Protect storage', onclick: async () => { const ok = await navigator.storage?.persist?.(); toast(ok ? 'Storage protected' : 'The browser declined — add Feder to your home screen and try again'); } }))),
      h('p', { class: 'small-note', html: `Feder ${APP_VERSION} · your writing never leaves this device except for backups you control.` })
    ),
    onClose: () => { if (S.project) { renderMain(); } }
  });
  if (section === 'drive') setTimeout(() => driveSec.scrollIntoView({ block: 'start' }), 120);
}
async function exportAll() {
  const projects = await db.getAll('projects');
  const bundles = [];
  for (const p of projects) bundles.push(await bundleFor(p.id));
  saveFile(new Blob([JSON.stringify({ format: 'feder-library', exportedAt: Date.now(), bundles })], { type: 'application/json' }), `feder-library-${todayStr()}.json`);
}
async function openDriveRestore() {
  if (!drive.wasEverConnected() || !drive.isConnected()) {
    if (!S.settings.clientId) return openSettings('drive');
    return reconnectDrive({ action: 'restore' });
  }
  const list = h('div', { class: 'results' }, h('p', { class: 'muted', text: 'Loading backups…' }));
  let closeFn;
  modal({ title: 'Restore from Google Drive', wide: true, body: (close) => { closeFn = close; return h('div', { class: 'stack' }, h('p', { class: 'small-note', text: 'Main backups are updated as you write; dated copies keep the last 14 days.' }), list); } });
  try {
    const files = await drive.listBackups();
    list.innerHTML = '';
    if (!files.length) list.append(h('p', { class: 'muted', text: 'No backups in your Drive yet.' }));
    files.sort((a, b) => (a.appProperties?.kind === 'main' ? -1 : 1) - (b.appProperties?.kind === 'main' ? -1 : 1) || b.modifiedTime.localeCompare(a.modifiedTime));
    for (const f of files) {
      const main = f.appProperties?.kind === 'main';
      list.append(h('div', {
        class: 'result', onclick: async () => {
          try {
            toast('Downloading…');
            const b = await drive.download(f.id);
            const id = await importBundle(b);
            if (id) { closeFn(); toast('Restored'); openProject(id, { skipCheck: true }); }
          } catch (e) { toast('Restore failed: ' + e.message, 5000); }
        }
      }, h('b', { html: icon(main ? 'cloud' : 'file') + ' ' + esc(f.name) }),
        h('p', { text: `${main ? 'Latest backup' : 'Daily copy'} · ${fmtDate(Date.parse(f.modifiedTime))} · ${f.size ? (f.size / 1024).toFixed(0) + ' KB' : ''}` })));
    }
  } catch (e) {
    list.innerHTML = '';
    if (e instanceof drive.DriveAuthError) { closeFn?.(); reconnectDrive({ action: 'restore' }); }
    else list.append(h('p', { class: 'muted', text: 'Could not load backups: ' + e.message }));
  }
}

// ============================================================ focus mode & shortcuts
function toggleFocus() {
  const on = !document.body.classList.contains('focus');
  document.body.classList.toggle('focus', on);
  closeDrawers();
  if (on) { (activeDoc && document.body.contains(activeDoc) ? activeDoc : $('#pane1 .doc'))?.focus(); if (!S.settings.focusDim) document.body.classList.remove('dim'); }
  else $$('.doc > .cur').forEach(c => c.classList.remove('cur'));
}
document.addEventListener('keydown', (e) => {
  if (!S.project) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (e.key === 'Escape' && document.body.classList.contains('focus') && !$('.modal-back')) { toggleFocus(); return; }
  if (!mod) return;
  if (k === 'k' || (e.shiftKey && k === 'f' && false)) { e.preventDefault(); openSearch(); }
  else if (e.shiftKey && k === 'f') { e.preventDefault(); toggleFocus(); }
  else if (k === '1' && e.altKey) { e.preventDefault(); setView('editor'); }
  else if (k === '2' && e.altKey) { e.preventDefault(); setView('cork'); }
  else if (k === '3' && e.altKey) { e.preventDefault(); setView('outline'); }
  else if (k === '5') { e.preventDefault(); const id = activeDoc?.dataset.id || S.sel; takeSnapshot(id); }
  else if (k === 's') { e.preventDefault(); flushNow().then(() => toast('Saved')); }
  else if (e.altKey && k === 'n') { e.preventDefault(); createDoc('text'); }
});
window.addEventListener('resize', debounce(() => {
  if (!S.project || !ws) return;
  const phone = isPhone();
  ws.classList.toggle('no-binder', !phone && !S.settings.binderOpen);
  ws.classList.toggle('no-inspector', !phone && !S.settings.inspectorOpen);
  if (!phone) closeDrawers();
}, 200));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushNow();
    if (S.driveDirty && drive.isConnected() && S.settings.autoBackup) { driveSoon.cancel(); driveBackup(false); }
  } else if (S.project) {
    setDrive(drive.wasEverConnected() ? (drive.isConnected() ? 'ok' : 'warn') : 'off');
    checkRemoteNewer();
  }
});
window.addEventListener('pagehide', () => flushNow());

// ============================================================ boot
async function boot() {
  try {
    S.settings = { ...DEFAULTS, ...(await db.getMeta('settings', {})) };
  } catch (e) {
    app.innerHTML = `<div class="empty-pane"><h3>Storage unavailable</h3><p>Feder needs browser storage (IndexedDB). Private browsing mode can block it.</p></div>`;
    return;
  }
  applySettings();
  S.deviceId = await db.getMeta('deviceId');
  if (!S.deviceId) { S.deviceId = uid(); await db.setMeta('deviceId', S.deviceId); }
  const oauth = drive.handleRedirect();
  if (oauth) {
    if (oauth.ok) toast('Google Drive connected');
    else toast('Google Drive connection failed: ' + oauth.error, 5000);
  }
  const last = oauth?.after?.pid || await db.getMeta('lastProject');
  if (last && await db.get('projects', last)) await openProject(last, { skipCheck: !!oauth });
  else await renderLibrary();
  if (oauth?.ok) {
    const a = oauth.after?.action;
    if (a === 'backup' && S.project) driveBackup(true);
    else if (a === 'restore') openDriveRestore();
    else if (a === 'settings') { if (S.project) driveBackup(false); openSettings('drive'); }
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
}
boot();

// expose for debugging in the console
window.feder = { S, db, flushNow };
