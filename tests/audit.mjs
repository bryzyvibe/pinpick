// Regression suite for the 1.20.1 audit fixes:
// A1 (carousels: partial failure, stopped mid-carousel, complete carousel skipped on retry)
// A2 (Show in Finder: never shows foreign file, never falls back on erased id, backup drops downloadIds)
// A3 (Stop: scoped to one tab, cancels offscreen jobs for that tab only)
// A4 (Deleted file in Finder detected and surfaced as missing)
// B1 (Backup import keeps local settings by default, offers inline apply, handles damaged JSON)
// B2 (Within-batch duplicate repins saved once)
// B4 (Clear history confirmation reminds about Duplicate protection)
// B5 (Reset memory & backup index merge serialize through worker)
// C1 (Settings, Sounds, and Recent saves fit a 420px window without horizontal scroll)
// C2 (Recent saves has Show in Finder, one blue button per row)
import fs from 'node:fs';
import { open, ok, sleep } from './lib.mjs';

const [, , D, port] = process.argv;
const b = await open(port, D + '/ext');
const parse = (r) => {
  try {
    return JSON.parse(r);
  } catch {
    throw new Error(String(r));
  }
};
const inWorker = async (body, ms = 30000) =>
  parse(await b.sw.ev(`(async () => { ${body} })().then((r) => JSON.stringify(r ?? null), (e) => 'EXC ' + (e.stack || e))`, ms));
const inPage = async (p, body, ms = 30000) =>
  parse(await p.ev(`(async () => { ${body} })().then((r) => JSON.stringify(r ?? null), (e) => 'EXC ' + (e.stack || e))`, ms));
const page = async (name, w = 1280, h = 900) => {
  const p = await b.tab(`chrome-extension://${b.id}/${name}.html`, w, h);
  await sleep(700);
  return p;
};

const tabA = await page('options');
const tabB = await page('options');

await inWorker(`
  globalThis.__origSaveOne = saveOne;
  globalThis.shown = [];
  chrome.downloads.show = (id) => { shown.push(id); };
  chrome.downloads.showDefaultFolder = () => { shown.push('default folder'); };
  globalThis.pin = (n, hash) => ({ id: String(n), pinId: String(n), src: 'https://i.pinimg.com/736x/aa/bb/cc/' + hash + '.jpg', topic: 'audit', day: '2026-12-25' });
  globalThis.dl = async (filename) => {
    const id = await chrome.downloads.download({ url: 'data:text/plain,x', filename });
    for (let i = 0; i < 80; i++) {
      const [d] = await chrome.downloads.search({ id });
      if (d && d.state === 'complete') return d;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
`);

// ---- A1: Carousel partial failure, stopped carousel, and complete carousel skip ----
const a1 = await inWorker(`
  const makePost = (code) => ({
    id: 'ig-' + code,
    site: 'instagram',
    code,
    complete: true,
    pickedAt: Date.now(),
    isVideo: false,
    handle: 'demo',
    topic: 'audit',
    day: '2026-12-25',
    link: 'https://www.instagram.com/p/' + code + '/',
    slides: [1, 2, 3].map((n) => ({ src: 'https://a.cdninstagram.com/' + n + '.jpg', isVideo: false })),
  });
  let broken = true;
  const got = [];
  saveOne = async (i) => {
    if (broken && i.part[0] === 3) throw new Error('network');
    got.push(i.part[0]);
    return { kind: 'image', id: null, file: i.part[0] + '.jpg' };
  };
  const first = await saveBatch({ items: [makePost('AUDITPOST01')] }, null);
  const beforeRetry = got.length;
  broken = false;
  const retry = await saveBatch({ items: [makePost('AUDITPOST01')] }, null);
  const beforeSecond = got.length;
  const afterComplete = await saveBatch({ items: [makePost('AUDITPOST01')] }, null);
  return {
    first: { saved: first.saved, failed: first.failed, skipped: first.skipped },
    retry: { saved: retry.saved, skipped: retry.skipped, slides: got.slice(beforeRetry) },
    afterComplete: { saved: afterComplete.saved, skipped: afterComplete.skipped, slides: got.slice(beforeSecond) },
  };
`);
ok(a1.first.saved === 2 && a1.first.failed === 1 && a1.first.skipped === 0, 'A1 partial carousel failure does not mark post skipped');
ok(a1.retry.saved === 1 && JSON.stringify(a1.retry.slides) === '[3]', 'A1 retry saves only the missing slide 3');
ok(a1.afterComplete.saved === 0 && a1.afterComplete.skipped === 1 && a1.afterComplete.slides.length === 0, 'A1 complete carousel skips whole post on second try');

// A1 stopped carousel: stop after slide 1 -> retry fetches slides 2 and 3
const a1Stop = await inWorker(`
  const makePost = (code) => ({
    id: 'ig-' + code,
    site: 'instagram',
    code,
    complete: true,
    pickedAt: Date.now(),
    isVideo: false,
    handle: 'demo',
    topic: 'audit',
    day: '2026-12-25',
    link: 'https://www.instagram.com/p/' + code + '/',
    slides: [1, 2, 3].map((n) => ({ src: 'https://a.cdninstagram.com/' + n + '.jpg', isVideo: false })),
  });
  const got = [];
  let stopLater = true;
  saveOne = (i, signal) => new Promise((res, rej) => {
    if (stopLater && i.part[0] === 1) {
      got.push(1);
      return res({ kind: 'image', id: null, file: '1.jpg' });
    }
    if (stopLater) {
      const t = setTimeout(() => { got.push(i.part[0]); res({ kind: 'image', id: null, file: i.part[0] + '.jpg' }); }, 1500);
      signal.addEventListener('abort', () => { clearTimeout(t); rej(abortError()); });
      return;
    }
    got.push(i.part[0]);
    res({ kind: 'image', id: null, file: i.part[0] + '.jpg' });
  });
  const p = saveBatch({ items: [makePost('STOPCAR01')] }, 777);
  await new Promise((r) => setTimeout(r, 250));
  const set = activeBatches.get('777');
  if (set) for (const b of set) b.controller.abort();
  const stopped = await p;
  const beforeRetry = got.length;
  stopLater = false;
  const retry = await saveBatch({ items: [makePost('STOPCAR01')] }, 777);
  return { cancelled: stopped.cancelled, retrySlides: got.slice(beforeRetry).sort((a, b) => a - b), retrySaved: retry.saved };
`);
ok(a1Stop.cancelled && JSON.stringify(a1Stop.retrySlides) === '[2,3]' && a1Stop.retrySaved === 2, 'A1 stopped carousel resumes only unsaved slides 2 and 3');

// Retry after Save anyway, or with Duplicate protection off: finished slides aren't saved again
const again = await inWorker(`
  const run = async (code, forced) => {
    const pick = { id: 'ig-' + code, site: 'instagram', code, complete: true, pickedAt: Date.now(), isVideo: false, handle: 'demo', topic: 'audit', day: '2026-12-25', link: 'https://www.instagram.com/p/' + code + '/', slides: [1, 2, 3].map((n) => ({ src: 'https://a.cdninstagram.com/' + n + '.jpg', isVideo: false })), ...(forced ? { forceDuplicate: true } : {}) };
    let broken = true;
    const got = [];
    saveOne = async (i) => {
      if (broken && i.part[0] === 3) throw new Error('network');
      got.push(i.part[0]);
      return { kind: 'image', id: null, file: i.part[0] + '.jpg' };
    };
    const first = await saveBatch({ items: [structuredClone(pick)] }, null);
    broken = false;
    const retry = await saveBatch({ items: [{ ...structuredClone(pick), savedSlides: (first.savedSlides || {})[pick.id] }] }, null);
    return { got, done: retry.savedIds.includes(pick.id), whole: !!PinpickDedupe.find(await getSavedIndex(), { id: pick.id, site: 'instagram' }, { wholePost: true }) };
  };
  const forced = await run('FORCEDPOST1', true);
  const s = await getSettings();
  await chrome.storage.local.set({ pinpickSettings: { ...s, skipDuplicates: false } });
  const off = await run('PROTECTOFF1', false);
  await chrome.storage.local.set({ pinpickSettings: s });
  return { forced, off };
`);
ok(again.forced.got.join() === '1,2,3' && again.forced.done && again.forced.whole, 'Retry after Save anyway fetches only the missing slide: ' + again.forced.got);
ok(again.off.got.join() === '1,2,3' && again.off.done, 'Retry with Duplicate protection off fetches only the missing slide: ' + again.off.got);

// ---- A2 & B1: Show in Finder safety, backup downloadId stripping, settings preservation & damaged JSON ----
await inPage(tabA, `const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['x'])); a.download = 'tax-return.txt'; a.click();`);
await sleep(900);
const a2 = await inWorker(`
  const name = async () => {
    const id = shown.pop();
    if (id == null) return 'nothing';
    if (typeof id !== 'number') return id;
    const [d] = await chrome.downloads.search({ id });
    return d ? d.filename.split('/').pop() : 'nothing';
  };
  const [mine] = (await chrome.downloads.search({})).filter((d) => /tax-return/.test(d.filename));
  const old = await dl('Pinterest Pins/Chairs/01 Oak chair.txt');
  await dl('Pinterest Pins/Lamps/07 Newest lamp.txt');
  const ownVia = await reveal(old.id);
  const own = await name();
  const foreignVia = await reveal(mine.id);
  const foreign = await name();
  await chrome.downloads.erase({ id: old.id });
  const erasedVia = await reveal(old.id);
  const erased = await name();
  return { ownVia, own, foreignVia, foreign, erasedVia, erased };
`);
ok(a2.ownVia === 'file' && /Oak chair/.test(a2.own), 'A2 normal Show in Finder still reveals Pinpick file');
ok(a2.foreignVia === 'not found' && !/tax-return/.test(a2.foreign), 'A2a Show in Finder refuses files Pinpick did not save');
ok(a2.erasedVia === 'not found' && !/Newest lamp/.test(a2.erased), 'A2b Show in Finder does not fall back to a different pick when record is gone');

const importing = async (rawText) => {
  await inPage(
    tabA,
    `const t = new DataTransfer(); t.items.add(new File([${JSON.stringify(rawText)}], 'b.json', { type: 'application/json' })); $('importFile').files = t.files; $('importFile').dispatchEvent(new Event('change'));`
  );
  await sleep(900);
};
await inWorker(`await chrome.storage.local.set({ pinpickSettings: { ...(await getSettings()), root: 'My References', skipDuplicates: true } });`);
await importing(
  JSON.stringify({
    pinpickBackup: 1,
    pinpickSettings: { root: 'Other Mac', skipDuplicates: false, collections: ['Imported Board'] },
    pinpickSounds: [{ id: 'yt-1', savedAt: Date.now(), savedMp3: { videoId: 'abc12345678', file: 'Song.mp3', folder: 'Songs', downloadId: 19, at: Date.now() }, from: [] }],
    pinpickHistory: [{ id: 'h1', site: 'pinterest', kind: 'image', file: '01 Chair.jpg', folder: 'Chairs', link: 'https://www.pinterest.com/pin/123/', downloadId: 21, at: Date.now() }],
    pinpickSavedIndex: { 'pin:123456789': { file: '01 Chair.jpg', folder: 'Pinterest Pins/Chairs', at: Date.now(), site: 'pinterest', kind: 'image', downloadId: 7 } },
  })
);
const imp = await inWorker(`
  const r = await chrome.storage.local.get(['pinpickSettings', 'pinpickSavedIndex', 'pinpickSounds', 'pinpickHistory']);
  return {
    root: r.pinpickSettings.root,
    skipDuplicates: r.pinpickSettings.skipDuplicates,
    collections: r.pinpickSettings.collections,
    record: r.pinpickSavedIndex['pin:123456789'],
    soundDlId: r.pinpickSounds[0]?.savedMp3?.downloadId ?? null,
    histDlId: r.pinpickHistory[0]?.downloadId ?? null,
  };
`);
ok(imp.record && imp.record.downloadId == null && imp.soundDlId == null && imp.histDlId == null, 'A2c backup import strips downloadId from index, sounds, and history');
ok(imp.root === 'My References' && imp.skipDuplicates === true && imp.collections.includes('Imported Board'), 'B1 backup import keeps local settings by default while merging collections');
const applyBtnShown = await inPage(tabA, `return !$('backupSettingsAsk').hidden && !$('applyBackupSettings').hidden;`);
ok(applyBtnShown, 'B1 offers inline button to apply backup settings');
await inPage(tabA, `$('applyBackupSettings').click();`);
await sleep(400);
const appliedRoot = await inWorker(`return (await getSettings()).root;`);
ok(appliedRoot === 'Other Mac', 'B1 clicking apply uses backup settings');

// B1 damaged backup structure must not throw
await importing(JSON.stringify({ pinpickBackup: 1, pinpickSettings: 'bad', pinpickSounds: 'not-array', pinpickHistory: 42, pinpickSavedIndex: ['bad'] }));
const dmgNote = await inPage(tabA, `return $('backupNote').textContent.trim();`);
ok(dmgNote.length > 0, 'B1 damaged backup payload handled gracefully with inline note');

await inWorker(`const s = await getSettings(); await chrome.storage.local.set({ pinpickSettings: { ...s, root: 'Pinterest Pins', skipDuplicates: true }, pinpickSavedIndex: {} });`);

// ---- A3: Stop belongs to one tab ----
await inWorker(`
  saveOne = (_i, signal) => new Promise((res, rej) => {
    const t = setTimeout(() => res({ kind: 'image', id: null, file: 'x.jpg' }), 1500);
    signal.addEventListener('abort', () => { clearTimeout(t); rej(abortError()); });
  });
`);
const sendDl = (p, n) =>
  inPage(
    p,
    `const r = await chrome.runtime.sendMessage({ type: 'pinpick:download', items: [{ id: '${n}', pinId: '${n}', src: 'https://i.pinimg.com/736x/aa/bb/cc/${'abcdef0123456789'.slice(0, 7)}${n}.jpg', topic: 'audit', day: 'd' }] }); return { saved: r.saved, cancelled: r.cancelled };`
  );
const both = Promise.all([sendDl(tabA, 111000111), sendDl(tabB, 222000222)]);
await sleep(600);
await inPage(tabA, `await chrome.runtime.sendMessage({ type: 'pinpick:cancel' });`);
const [stopped, other] = await both;
ok(stopped.cancelled && !other.cancelled && other.saved === 1, 'A3 Stop cancels only its own tab and leaves other tab saving');

// ---- A4: Deleted file in Finder ----
const gone = await inWorker(`
  const d = await dl('Pinterest Pins/Gone/01 Gone.txt');
  await keepSavedIndex([{ item: pin(99887766, 'abcdefabcdef12345678'), info: { file: '01 Gone.txt', folder: 'Pinterest Pins/Gone', downloadId: d.id } }]);
  return { id: d.id, filename: d.filename };
`);
fs.unlinkSync(gone.filename);
const a4 = await inWorker(`
  const t0 = Date.now();
  let exists = true;
  while (exists && Date.now() - t0 < 12000) {
    exists = (await chrome.downloads.search({ id: ${gone.id} }))[0].exists;
    if (exists) await new Promise((r) => setTimeout(r, 400));
  }
  await new Promise((r) => setTimeout(r, 400));
  saveOne = async () => ({ kind: 'image', id: null, file: 'x.jpg' });
  const r = await saveBatch({ items: [pin(99887766, 'abcdefabcdef12345678')] }, null);
  return { saved: r.saved, skipped: r.skipped, missing: (r.skippedInfo || []).some((i) => i.missing) };
`);
ok(a4.saved === 1 || a4.missing, 'A4 deleted file is saved again or marked missing in skippedInfo');

// Moving a folder: many files go at once, and the memory is rewritten a few times, not once per file
const moved = await inWorker(`
  const index = {};
  for (let i = 0; i < 300; i++) index['x:moved' + i] = { file: i + '.jpg', folder: 'X Posts', at: Date.now(), site: 'x', kind: 'image', downloadId: 500000 + i };
  await chrome.storage.local.set({ pinpickSavedIndex: index });
  let writes = 0;
  const count = (c) => { if (c.pinpickSavedIndex) writes++; };
  chrome.storage.onChanged.addListener(count);
  const missing = async () => Object.values((await chrome.storage.local.get('pinpickSavedIndex')).pinpickSavedIndex).filter((r) => r.missing).length;
  const settle = async (want) => { for (let i = 0; i < 60 && (await missing()) !== want; i++) await new Promise((r) => setTimeout(r, 100)); return missing(); };
  for (let i = 0; i < 300; i++) { chrome.downloads.onChanged.dispatch({ id: 500000 + i, exists: { current: false } }); if (i % 10 === 0) await new Promise((r) => setTimeout(r, 20)); }
  const gone = await settle(300);
  for (let i = 0; i < 100; i++) chrome.downloads.onChanged.dispatch({ id: 500000 + i, exists: { current: true } });
  const left = await settle(200);
  chrome.storage.onChanged.removeListener(count);
  return { gone, left, writes };
`);
ok(moved.gone === 300 && moved.left === 200 && moved.writes <= 4, 'moving 300 files is noted in a few writes, and undone when they come back: ' + JSON.stringify(moved));

// ---- B2: Same picture twice in one batch ----
const b2 = await inWorker(`
  await chrome.storage.local.set({ pinpickSavedIndex: {} });
  const r = await saveBatch({ items: [pin(333000333, 'feedfacefeedface1111'), pin(444000444, 'feedfacefeedface1111')] }, null);
  return { saved: r.saved, skipped: r.skipped };
`);
ok(b2.saved === 1 && b2.skipped === 1, 'B2 two repins of one picture in the same batch are saved once');

// ---- B5: Worker-serialized reset & import ----
const b5 = await inPage(
  tabA,
  `
  await chrome.runtime.sendMessage({ type: 'pinpick:dedupe-import', index: { 'x:B5TestKey': { file: 'a.jpg', folder: 'X', at: Date.now(), downloadId: 99 } } });
  const afterImp = (await chrome.storage.local.get('pinpickSavedIndex')).pinpickSavedIndex;
  await chrome.runtime.sendMessage({ type: 'pinpick:dedupe-reset' });
  const afterReset = (await chrome.storage.local.get('pinpickSavedIndex')).pinpickSavedIndex;
  return { hasKey: !!afterImp['x:B5TestKey'], strippedId: afterImp['x:B5TestKey']?.downloadId == null, resetEmpty: Object.keys(afterReset || {}).length === 0 };
`
);
ok(b5.hasKey && b5.strippedId && b5.resetEmpty, 'B5 worker-serialized import strips ids and reset clears index');

// ---- C1, B4, C2: Narrow 420px layout, Clear history note, and Show in Finder in Recent saves ----
await inWorker(`
  const now = Date.now();
  await chrome.storage.local.set({
    pinpickHistory: [{ id: '1', site: 'pinterest', kind: 'image', title: 'Oak shelving', file: '01 Oak shelving.jpg', folder: 'Pinterest Pins/shelving', link: 'https://www.pinterest.com/pin/1/', at: now }],
    pinpickSounds: [{ id: 'a', kind: 'song', title: 'Golden Hour', artist: 'Demo Artist', savedAt: now, from: [{ link: 'https://www.instagram.com/p/x/', handle: 'studio', file: '02 Tour.mp4', folder: 'studio', at: now }] }],
  });
`);
for (const name of ['options', 'sounds', 'history']) {
  const p = await page(name, 420, 900);
  const over = await inPage(
    p,
    `
    document.querySelectorAll('#preview .dim').forEach((e) => { e.textContent = 'Downloads / '; });
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  `
  );
  ok(over <= 0, `C1 ${name}.html fits a 420px window without sideways scrolling (over=${over})`);
}

const histPage = await page('history');
const c2 = await inPage(
  histPage,
  `
  const acts = [...document.querySelectorAll('#list .acts > *')].map((e) => e.textContent.trim());
  const blues = document.querySelectorAll('#list .acts .primary').length;
  $('clearBtn').click();
  const clearNote = $('clearNote') && !$('clearNote').hidden ? $('clearNote').textContent.trim() : '';
  return { acts, blues, clearNote };
`
);
ok(c2.acts.some((x) => /Finder/.test(x)) && c2.blues === 1, 'C2 Recent saves has Show in Finder and keeps one blue button per row');
ok(/duplicate/i.test(c2.clearNote) && /Settings/i.test(c2.clearNote), 'B4 Clear history confirmation notes that Duplicate protection is reset in Settings');

process.exit(0);
