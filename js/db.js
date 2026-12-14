// IndexedDB storage layer for Feder
const DB_NAME = 'feder';
const VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      const n = d.createObjectStore('nodes', { keyPath: 'id' });
      n.createIndex('projectId', 'projectId');
      const s = d.createObjectStore('snapshots', { keyPath: 'id' });
      s.createIndex('nodeId', 'nodeId');
      s.createIndex('projectId', 'projectId');
      const h = d.createObjectStore('history', { keyPath: ['projectId', 'date'] });
      h.createIndex('projectId', 'projectId');
      d.createObjectStore('meta');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbPromise;
}

const p = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const done = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });

export async function get(store, key) {
  const d = await open();
  return p(d.transaction(store).objectStore(store).get(key));
}
export async function getAll(store) {
  const d = await open();
  return p(d.transaction(store).objectStore(store).getAll());
}
export async function byIndex(store, index, value) {
  const d = await open();
  return p(d.transaction(store).objectStore(store).index(index).getAll(value));
}
export async function put(store, value) {
  const d = await open();
  const t = d.transaction(store, 'readwrite');
  t.objectStore(store).put(value);
  return done(t);
}
export async function putMany(store, values) {
  if (!values.length) return;
  const d = await open();
  const t = d.transaction(store, 'readwrite');
  const os = t.objectStore(store);
  for (const v of values) os.put(v);
  return done(t);
}
export async function del(store, key) {
  const d = await open();
  const t = d.transaction(store, 'readwrite');
  t.objectStore(store).delete(key);
  return done(t);
}
export async function delMany(store, keys) {
  if (!keys.length) return;
  const d = await open();
  const t = d.transaction(store, 'readwrite');
  const os = t.objectStore(store);
  for (const k of keys) os.delete(k);
  return done(t);
}
export async function delByIndex(store, index, value) {
  const d = await open();
  const t = d.transaction(store, 'readwrite');
  const os = t.objectStore(store);
  const req = os.index(index).openKeyCursor(IDBKeyRange.only(value));
  req.onsuccess = () => {
    const c = req.result;
    if (c) { os.delete(c.primaryKey); c.continue(); }
  };
  return done(t);
}
export async function getMeta(key, fallback = null) {
  const d = await open();
  const v = await p(d.transaction('meta').objectStore('meta').get(key));
  return v === undefined ? fallback : v;
}
export async function setMeta(key, value) {
  const d = await open();
  const t = d.transaction('meta', 'readwrite');
  t.objectStore('meta').put(value, key);
  return done(t);
}

// Whole-project helpers
export async function loadProject(id) {
  const [project, nodes, snapshots, history] = await Promise.all([
    get('projects', id), byIndex('nodes', 'projectId', id),
    byIndex('snapshots', 'projectId', id), byIndex('history', 'projectId', id)
  ]);
  return { project, nodes, snapshots, history };
}
export async function deleteProject(id) {
  await delByIndex('nodes', 'projectId', id);
  await delByIndex('snapshots', 'projectId', id);
  await delByIndex('history', 'projectId', id);
  await del('projects', id);
}
export async function saveBundle(bundle) {
  await put('projects', bundle.project);
  await putMany('nodes', bundle.nodes || []);
  await putMany('snapshots', bundle.snapshots || []);
  await putMany('history', bundle.history || []);
}
