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

  async function granted() {
    const root = await get();
    return root && (await root.queryPermission({ mode: 'readwrite' })) === 'granted' ? root : null;
  }
  async function namesIn(dir) {
    const files = [];
    const dirs = [];
    for await (const [name, handle] of dir.entries()) {
      if (!name.startsWith('.')) (handle.kind === 'file' ? files : dirs).push(name);
    }
    return { files, dirs };
  }

  // A folder inside another, whatever its capitals: "launch videos" is "Launch Videos".
  async function sub(dir, name, create = false) {
    try {
      return await dir.getDirectoryHandle(name);
    } catch (err) {
      if (!err || err.name !== 'NotFoundError') throw err;
      const twin = (await namesIn(dir)).dirs.find((d) => d.toLowerCase() === name.toLowerCase());
      return dir.getDirectoryHandle(twin || name, { create });
    }
  }

  // The highest file number in <chosen folder>/<parts…>, so new picks carry on from there.
  // 0 for a folder that isn't there yet, null when Pinpick can't look.
  async function highest(parts) {
    let dir = await granted();
    if (!dir) return null;
    try {
      for (const part of parts) dir = await sub(dir, part);
      return PinpickNames.highest((await namesIn(dir)).files);
    } catch (err) {
      return err && err.name === 'NotFoundError' ? 0 : null;
    }
  }

  // The folders inside the chosen folder, each with its highest number: [{ name, top }].
  async function folders() {
    const root = await granted();
    if (!root) return null;
    const { dirs } = await namesIn(root);
    return Promise.all(dirs.map(async (name) => ({ name, top: PinpickNames.highest((await namesIn(await root.getDirectoryHandle(name))).files) })));
  }

  // Is this just-downloaded file in the chosen folder? Then the two are the same place.
  async function holds(parts, name, size) {
    let dir = await granted();
    if (!dir) return false;
    try {
      for (const part of parts) dir = await sub(dir, part);
      const file = await (await dir.getFileHandle(name)).getFile();
      return file.size === size && Math.abs(Date.now() - file.lastModified) < 10 * 60 * 1000;
    } catch (_) {
      return false;
    }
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
    for (const part of parts) dir = await sub(dir, part, true);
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

  return { get, set, clear, status, write, highest, folders, holds };
})();
