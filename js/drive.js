// Google Drive backup (client-side only, OAuth implicit/redirect flow — works in iOS home-screen apps)
import { todayStr } from './util.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'Feder Backups';
const TOKEN_KEY = 'feder.gtoken';
const FOLDER_KEY = 'feder.gfolder';
const NONCE_KEY = 'feder.gnonce';
const KEEP_DAILY = 14;

export class DriveAuthError extends Error { constructor() { super('Google Drive needs to be reconnected'); this.name = 'DriveAuthError'; } }

export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

export function getToken() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    if (t && t.exp > Date.now() + 60_000) return t.token;
  } catch { }
  return null;
}
export const isConnected = () => !!getToken();
export const wasEverConnected = () => !!localStorage.getItem('feder.gever');

export function connect(clientId, after = null) {
  if (!clientId) throw new Error('Add your Google OAuth Client ID in Settings first.');
  const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  localStorage.setItem(NONCE_KEY, nonce);
  const state = btoa(JSON.stringify({ n: nonce, after }));
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state
  });
  const hint = localStorage.getItem('feder.ghint');
  if (hint) params.set('login_hint', hint);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + params.toString());
}

/** Call on boot. Returns null if no OAuth result in URL, else {ok, error, after}. */
export function handleRedirect() {
  const hash = location.hash.slice(1);
  if (!hash || !(hash.includes('access_token=') || hash.includes('error='))) return null;
  const q = new URLSearchParams(hash);
  history.replaceState(null, '', redirectUri() + location.search);
  let state = {};
  try { state = JSON.parse(atob(q.get('state') || '')); } catch { }
  const expected = localStorage.getItem(NONCE_KEY);
  localStorage.removeItem(NONCE_KEY);
  if (q.get('error')) return { ok: false, error: q.get('error') };
  if (!expected || state.n !== expected) return { ok: false, error: 'state_mismatch' };
  const token = q.get('access_token');
  const exp = Date.now() + (parseInt(q.get('expires_in') || '3600', 10) * 1000);
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, exp }));
  localStorage.setItem('feder.gever', '1');
  return { ok: true, after: state.after || null };
}

export async function disconnect() {
  const t = getToken();
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(FOLDER_KEY);
  localStorage.removeItem('feder.gever');
  if (t) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); } catch { } }
}

async function api(path, opts = {}) {
  const t = getToken();
  if (!t) throw new DriveAuthError();
  const url = path.startsWith('http') ? path : 'https://www.googleapis.com/drive/v3/' + path;
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.headers || {}) } });
  if (r.status === 401) { localStorage.removeItem(TOKEN_KEY); throw new DriveAuthError(); }
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    const err = new Error(`Drive error ${r.status}: ${txt.slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  return r;
}

async function find(q, fields = 'files(id,name,modifiedTime,appProperties,size)') {
  const r = await api('files?' + new URLSearchParams({ q, fields, spaces: 'drive', pageSize: '200', orderBy: 'modifiedTime desc' }));
  return (await r.json()).files || [];
}

async function folderId() {
  const cached = localStorage.getItem(FOLDER_KEY);
  if (cached) return cached;
  const found = await find(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  let id = found[0]?.id;
  if (!id) {
    const r = await api('files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }) });
    id = (await r.json()).id;
  }
  localStorage.setItem(FOLDER_KEY, id);
  return id;
}

async function upload(meta, body, fileId) {
  const b = 'feder' + Math.random().toString(36).slice(2);
  const payload = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=multipart&fields=id,modifiedTime`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime`;
  const r = await api(url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: payload });
  return r.json();
}

const projClause = (pid) => `appProperties has { key='federProjectId' and value='${pid}' }`;
const kindClause = (k) => `appProperties has { key='kind' and value='${k}' }`;

async function backupInner(bundle, deviceId) {
  const fid = await folderId();
  const p = bundle.project;
  const json = JSON.stringify(bundle);
  const safeTitle = (p.title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-');
  const props = { federProjectId: p.id, kind: 'main', savedAt: String(p.modified || Date.now()), deviceId };
  const main = await find(`'${fid}' in parents and trashed=false and ${projClause(p.id)} and ${kindClause('main')}`);
  if (main.length) await upload({ name: `${safeTitle}.feder.json`, appProperties: props }, json, main[0].id);
  else await upload({ name: `${safeTitle}.feder.json`, parents: [fid], mimeType: 'application/json', appProperties: props }, json);

  // one rolling copy per day, keep the last KEEP_DAILY days
  const day = todayStr();
  const dailyProps = { federProjectId: p.id, kind: 'daily', day, savedAt: props.savedAt, deviceId };
  const daily = await find(`'${fid}' in parents and trashed=false and ${projClause(p.id)} and ${kindClause('daily')}`);
  const todays = daily.find(f => f.appProperties?.day === day);
  if (todays) await upload({ name: `${safeTitle} — ${day}.feder.json`, appProperties: dailyProps }, json, todays.id);
  else {
    await upload({ name: `${safeTitle} — ${day}.feder.json`, parents: [fid], mimeType: 'application/json', appProperties: dailyProps }, json);
    const old = daily.sort((a, b) => (b.appProperties?.day || '').localeCompare(a.appProperties?.day || '')).slice(KEEP_DAILY - 1);
    for (const f of old) { try { await api(`files/${f.id}`, { method: 'DELETE' }); } catch { } }
  }
  return Date.now();
}

export async function backupProject(bundle, deviceId) {
  try { return await backupInner(bundle, deviceId); }
  catch (e) {
    if (e.status === 404) { localStorage.removeItem(FOLDER_KEY); return backupInner(bundle, deviceId); }
    throw e;
  }
}

/** All backups in the Feder folder, newest first. */
export async function listBackups() {
  const fid = await folderId();
  return find(`'${fid}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`);
}

export async function remoteMain(pid) {
  const fid = await folderId();
  const main = await find(`'${fid}' in parents and trashed=false and ${projClause(pid)} and ${kindClause('main')}`);
  return main[0] || null;
}

export async function download(fileId) {
  const r = await api(`files/${fileId}?alt=media`);
  return r.json();
}
