// Pinpick's chosen folder: a folder the user picked on the settings page (the browser's
// File System Access API), kept in this extension's IndexedDB. Pinpick writes picks into it
// directly, with real subfolders, in any Chromium browser, including ones that drop the folders
// a download asks for (Cra before 1.0.3). Used by the settings page and the offscreen helper page.
const PinpickFolder = (() => {
  const DB = 'pinpick';
  const STORE = 'handles';
  const KEY = 'folder';

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function run(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(req && req.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  const get = () => run('readonly', (s) => s.get(KEY));
  const set = (handle) => run('readwrite', (s) => s.put(handle, KEY));
  const clear = () => run('readwrite', (s) => s.delete(KEY));

  // { has, name, permission: 'granted' | 'prompt' | 'denied' }
  async function status() {
    let handle = null;
    try {
      handle = await get();
    } catch (_) {}
    if (!handle) return { has: false };
    let permission = 'prompt';
    try {
      permission = await handle.queryPermission({ mode: 'readwrite' });
    } catch (_) {}
    return { has: true, name: handle.name, permission };
  }

  // "01_123.jpg", then "01_123 (2).jpg" while the name is taken.
  async function newFile(dir, name) {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 1; n < 1000; n++) {
      const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
      try {
        await dir.getFileHandle(candidate);
      } catch (err) {
        if (err && err.name === 'NotFoundError') return dir.getFileHandle(candidate, { create: true });
        if (err && err.name === 'TypeMismatchError') continue; // a folder has that name
        throw err;
      }
    }
    throw new Error('too many files with this name');
  }

  // Save a blob as <chosen folder>/<parts…>/<name>. Returns the path shown to the user.
  async function write(parts, name, blob) {
    const root = await get();
    if (!root) throw Object.assign(new Error('No folder chosen'), { code: 'none' });
    if ((await root.queryPermission({ mode: 'readwrite' })) !== 'granted') {
      throw Object.assign(new Error('Pinpick needs your OK to use the folder again'), { code: 'permission' });
    }
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    const file = await newFile(dir, name);
    const out = await file.createWritable();
    try {
      await out.write(blob);
      await out.close();
    } catch (err) {
      await out.abort().catch(() => {});
      await dir.removeEntry(file.name).catch(() => {});
      throw err;
    }
    return [root.name, ...parts, file.name].join('/');
  }

  return { get, set, clear, status, write };
})();
