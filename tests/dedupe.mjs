// Duplicate protection E2E test on fake-x.html + Settings page.
// Runs with Pinpick's default skipDuplicates: true (never disabled until the final toggle test).
import { start, ok, sleep, R } from './common.mjs';

const [, , D, port] = process.argv;
const t = await start(D, port, 'https://x.com/SpaceX');

const tapTile = (id) =>
  t.p.ev(`(() => {
    const el = document.querySelector('[data-pinpick-id=' + ${JSON.stringify(id)} + ']');
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    const rect = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: rect.left + 24, clientY: rect.top + 24 };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    window.dispatchEvent(new PointerEvent('pointerup', opts));
    return true;
  })()`);

// ---- 1. Saving 1 item on x.com populates pinpickSavedIndex with exact file, folder, downloadId, at ----
await t.click('[data-act=start]');
await sleep(600);
await t.click('[data-act=all]');
await sleep(800);
const allItems = await t.get('pinpickTray');
const firstPhoto = allItems.find((i) => !i.isVideo && !i.isGif);
ok(allItems.length >= 4 && !!firstPhoto, 'loaded fixture items on x.com: ' + allItems.length);

const r1 = await t.save([firstPhoto]);
const savedIdx = await t.get('pinpickSavedIndex');
const xKey = 'x:' + firstPhoto.id.replace(/^x-/, '');
const savedRec = savedIdx && savedIdx[xKey];
ok(
  r1.added.length === 1 &&
    !!savedRec &&
    typeof savedRec.file === 'string' &&
    savedRec.file.length > 0 &&
    typeof savedRec.folder === 'string' &&
    savedRec.folder.length > 0 &&
    typeof savedRec.downloadId === 'number' &&
    typeof savedRec.at === 'number',
  'saving 1 item populates pinpickSavedIndex with file, folder, downloadId and timestamp'
);

// ---- 2. Entering Select mode shows .pinpick-saved badge on that already-saved tile ----
const isSelectOn = await t.p.ev(`document.documentElement.classList.contains('pinpick-on')`);
if (isSelectOn) {
  await t.click('[data-act=done]');
  await sleep(300);
}
await t.click('[data-act=start]');
await sleep(700);
const badgeInfo = await t.p
  .ev(`(() => {
    const tile = document.querySelector('[data-pinpick-id=' + ${JSON.stringify(firstPhoto.id)} + ']');
    const allSaved = document.querySelectorAll('[data-pinpick-saved]').length;
    return JSON.stringify({
      hasAttr: !!tile && tile.hasAttribute('data-pinpick-saved'),
      hasBadge: !!tile && !!tile.querySelector('.pinpick-saved'),
      allSaved,
    });
  })()`)
  .then(JSON.parse);
ok(
  badgeInfo.hasAttr && badgeInfo.hasBadge && badgeInfo.allSaved === 1,
  'entering Select mode shows .pinpick-saved badge on the already-saved tile'
);
await t.b.shot(t.p, D + '/dedupe-badge.jpg');

// ---- 3. Tapping already-saved tile skips tray, flashes "Already in …", reveals Pick anyway ----
await tapTile(firstPhoto.id);
await sleep(350);
const trayAfterTap = await t.get('pinpickTray');
const dupPrompt = await t.p
  .ev(`(() => {
    const r = ${R};
    const count = r.querySelector('.count')?.textContent.trim() || '';
    const anyway = r.querySelector('[data-act=anyway]');
    return JSON.stringify({
      count,
      anywayVisible: !!anyway && !anyway.hidden,
      anywayText: anyway ? anyway.textContent.trim() : '',
    });
  })()`)
  .then(JSON.parse);
ok(
  (!trayAfterTap || trayAfterTap.length === 0) &&
    /Already in/i.test(dupPrompt.count) &&
    dupPrompt.anywayVisible &&
    /Pick anyway/i.test(dupPrompt.anywayText),
  'tapping already-saved tile keeps it out of tray, shows Already in and Pick anyway: ' + dupPrompt.count
);

// ---- 4. Clicking Select all skips the already-saved tile and selects only remaining new tiles ----
await t.click('[data-act=all]');
await sleep(700);
const trayAfterAll = await t.get('pinpickTray');
ok(
  Array.isArray(trayAfterAll) &&
    trayAfterAll.length === allItems.length - 1 &&
    !trayAfterAll.some((i) => i.id === firstPhoto.id),
  `Select all skips already-saved tile and picks remaining ${allItems.length - 1} new tiles`
);
await t.set({ pinpickTray: [] });
await sleep(400);

// ---- 5. Clicking Pick anyway adds the item with forceDuplicate: true ----
await tapTile(firstPhoto.id);
await sleep(350);
await t.click('[data-act=anyway]');
await sleep(450);
const trayAfterAnyway = await t.get('pinpickTray');
const forced = Array.isArray(trayAfterAnyway) && trayAfterAnyway.find((i) => i.id === firstPhoto.id);
ok(
  !!forced && forced.forceDuplicate === true,
  'clicking Pick anyway adds the item with forceDuplicate: true'
);
await t.set({ pinpickTray: [] });
await sleep(350);

// ---- 6. Backend safety net skips duplicate without forceDuplicate and bar shows Save anyway ----
const cleanItem = { ...firstPhoto };
delete cleanItem.forceDuplicate;
const filesBeforeSkip = new Set(t.files());
const backendRes = await t.opt.ev(
  `chrome.runtime.sendMessage({ type: 'pinpick:download', items: ${JSON.stringify([cleanItem])} })`
);
const filesAfterBackend = t.files().filter((f) => !filesBeforeSkip.has(f));
ok(
  backendRes &&
    backendRes.ok === true &&
    backendRes.saved === 0 &&
    backendRes.skipped === 1 &&
    Array.isArray(backendRes.skippedInfo) &&
    backendRes.skippedInfo.length === 1 &&
    !!backendRes.skippedInfo[0].folder &&
    !!backendRes.skippedInfo[0].file &&
    filesAfterBackend.length === 0,
  'backend pinpick:download skips duplicate without forceDuplicate and returns skippedInfo'
);

// Also trigger Download from the bar with the unforced duplicate in tray -> bar shows Save anyway
await t.set({ pinpickTray: [cleanItem] });
await sleep(600);
await t.click('[data-act=download]');
let barDup = { count: '', anywayVisible: false, anywayText: '' };
for (let i = 0; i < 60; i++) {
  await sleep(100);
  barDup = await t.p
    .ev(`(() => {
      const r = ${R};
      const count = r.querySelector('.count')?.textContent.trim() || '';
      const anyway = r.querySelector('[data-act=anyway]');
      return JSON.stringify({
        count,
        anywayVisible: !!anyway && !anyway.hidden,
        anywayText: anyway ? anyway.textContent.trim() : '',
      });
    })()`)
    .then(JSON.parse);
  if (barDup.anywayVisible && /Save anyway/i.test(barDup.anywayText)) break;
}
ok(
  barDup.anywayVisible && /Save anyway/i.test(barDup.anywayText) && t.files().filter((f) => !filesBeforeSkip.has(f)).length === 0,
  'bar download of duplicate skips file and shows Save anyway: ' + barDup.count
);

// Save anyway that fails keeps the pick, so Retry is there, and Retry fetches only what's missing
await t.b.sw.ev(`(() => {
  globalThis.__saveOne = saveOne; globalThis.__broken = true; globalThis.__got = [];
  saveOne = async (i) => { const n = i.part ? i.part[0] : 0; if (__broken && (n === 3 || !n)) throw new Error('network'); __got.push(n); return { kind: 'image', id: null, file: n + '.jpg' }; };
})()`);
const barWait = async (what) => { let v = false; for (let i = 0; i < 60 && !v; i++) { await sleep(100); v = await t.p.ev(`(() => { const r = ${R}; const shown = (a) => { const e = r.querySelector('[data-act=' + a + ']'); return !!e && !e.hidden; }; const count = r.querySelector('.count').textContent; return ${what}; })()`); } return v; };
const beforeRetry = { pinpickSavedIndex: await t.get('pinpickSavedIndex'), pinpickHistory: await t.get('pinpickHistory') };
await t.click('[data-act=anyway]');
const retryOffered = await barWait(`shown('retry')`);
await sleep(300);
const keptPick = (await t.get('pinpickTray')) || [];
ok(retryOffered && keptPick.length === 1 && keptPick[0].forceDuplicate === true && !!keptPick[0]._err, 'Save anyway that fails keeps the pick and offers Retry');
await t.b.sw.ev(`__got.length = 0; 1`);
const carousel = { id: 'ig-RETRYPOST1', site: 'instagram', code: 'RETRYPOST1', complete: true, pickedAt: Date.now(), isVideo: false, handle: 'demo', topic: 'retry', day: '2026-12-25', forceDuplicate: true, link: 'https://www.instagram.com/p/RETRYPOST1/', slides: [1, 2, 3].map((n) => ({ src: `https://a.cdninstagram.com/${n}.jpg`, isVideo: false })) };
await t.set({ pinpickTray: [carousel] });
await sleep(600);
await t.click('[data-act=download]');
await barWait(`shown('retry') && /failed/.test(count)`);
await sleep(300);
const half = ((await t.get('pinpickTray')) || [])[0] || {};
await t.b.sw.ev(`__broken = false; 1`);
await t.click('[data-act=retry]');
await barWait(`/^Saved 1/.test(count.trim())`);
await sleep(300);
const slidesGot = await t.b.sw.ev(`__got.join()`);
ok((half.savedSlides || []).join() === '1,2' && slidesGot === '1,2,3' && !((await t.get('pinpickTray')) || []).length, 'Retry in the bar fetches only the slide that failed: ' + slidesGot);
await t.b.sw.ev(`saveOne = __saveOne; 1`);
await t.set(beforeRetry);

// ---- 7. pinpick:yt-url-mp3 returns { ok: false, duplicate: true, where } for indexed MP3 ----
const curIdx = (await t.get('pinpickSavedIndex')) || {};
await t.set({
  pinpickSavedIndex: {
    ...curIdx,
    'yt:dQw4w9WgXcQ:mp3': {
      file: '01 Never Gonna Give You Up.mp3',
      folder: 'YouTube/Songs',
      at: Date.now(),
      site: 'youtube',
      kind: 'mp3',
      downloadId: 777,
    },
  },
});
await sleep(300);
const ytDupRes = await t.opt.ev(
  `chrome.runtime.sendMessage({ type: 'pinpick:yt-url-mp3', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })`
);
ok(
  ytDupRes && ytDupRes.ok === false && ytDupRes.duplicate === true && typeof ytDupRes.where === 'string' && /Songs/.test(ytDupRes.where),
  'pinpick:yt-url-mp3 returns duplicate response with where label: ' + (ytDupRes && ytDupRes.where)
);

// ---- 8. Settings UI: default checked, live count, Backup export/import, 2-step Reset memory ----
await t.b.call('Target.activateTarget', { targetId: t.opt.id });
await sleep(500);
const optInitial = await t.opt
  .ev(`JSON.stringify({
    checked: $('skipDuplicates').checked,
    count: $('dedupeCount').textContent.trim(),
    resetVisible: !$('resetDedupe').hidden,
    confirmHidden: $('resetDedupeYes').hidden && $('resetDedupeNo').hidden,
  })`)
  .then(JSON.parse);
ok(
  optInitial.checked === true && /^2 saved references tracked$/.test(optInitial.count) && optInitial.resetVisible && optInitial.confirmHidden,
  'Settings shows skipDuplicates checked by default and live count: ' + optInitial.count
);
await t.opt.ev(`$('dedupeCard').scrollIntoView({ block: 'center' })`);
await sleep(200);
await t.b.shot(t.opt, D + '/dedupe-options.jpg');

// Export backup and verify pinpickSavedIndex is included
const backupJson = await t.opt.ev(`(async () => {
  const was = URL.createObjectURL;
  let blob;
  URL.createObjectURL = (b) => { blob = b; return was.call(URL, b); };
  $('exportBackup').click();
  await new Promise((r) => setTimeout(r, 250));
  URL.createObjectURL = was;
  return blob ? await blob.text() : '';
})()`);
const parsedBackup = JSON.parse(backupJson || '{}');
ok(
  parsedBackup.pinpickBackup === 1 &&
    parsedBackup.pinpickSavedIndex &&
    !!parsedBackup.pinpickSavedIndex[xKey] &&
    !!parsedBackup.pinpickSavedIndex['yt:dQw4w9WgXcQ:mp3'],
  'Backup export preserves pinpickSavedIndex entries'
);

// Inline 2-step Reset memory (Cancel keeps data, Confirm clears without window.confirm)
await t.opt.ev(`(() => { window.__confirmCalled = false; window.confirm = () => { window.__confirmCalled = true; return true; }; $('resetDedupe').click(); })()`);
await sleep(150);
ok(
  await t.opt.ev(`$('resetDedupe').hidden && !$('resetDedupeYes').hidden && !$('resetDedupeNo').hidden && !window.__confirmCalled`),
  'Reset memory reveals inline Confirm reset and Cancel without native confirm'
);
await t.opt.ev(`$('resetDedupeNo').click()`);
await sleep(150);
ok(
  (await t.opt.ev(`!$('resetDedupe').hidden && $('dedupeCount').textContent.trim() === '2 saved references tracked'`)),
  'Cancel keeps tracked references intact'
);

await t.opt.ev(`$('resetDedupe').click()`);
await sleep(100);
await t.opt.ev(`$('resetDedupeYes').click()`);
await sleep(350);
const afterResetIdx = await t.get('pinpickSavedIndex');
const afterResetFlag = await t.get('pinpickSavedIndexBackfilled');
const afterResetCount = await t.opt.ev(`$('dedupeCount').textContent.trim()`);
ok(
  afterResetIdx &&
    Object.keys(afterResetIdx).length === 0 &&
    afterResetFlag === 1 &&
    afterResetCount === '0 saved references tracked',
  'Confirm reset clears pinpickSavedIndex, keeps backfill flag and updates count to 0'
);

// Import backup restores pinpickSavedIndex and updates live count
await t.opt.ev(`(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([${JSON.stringify(backupJson)}], 'pinpick-backup.json', { type: 'application/json' }));
  const input = $('importFile');
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
})()`);
await sleep(450);
const restoredIdx = await t.get('pinpickSavedIndex');
const restoredCount = await t.opt.ev(`$('dedupeCount').textContent.trim()`);
ok(
  restoredIdx &&
    !!restoredIdx[xKey] &&
    !!restoredIdx['yt:dQw4w9WgXcQ:mp3'] &&
    restoredCount === '2 saved references tracked',
  'Backup import restores pinpickSavedIndex and live count: ' + restoredCount
);

// ---- 9. Turning #skipDuplicates OFF in Settings hides .pinpick-saved and allows normal re-selection ----
await t.opt.ev(`(() => { const c = $('skipDuplicates'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
await sleep(500);
ok((await t.get('pinpickSettings')).skipDuplicates === false, 'unchecking skipDuplicates saves false');

await t.back();
await sleep(500);
const isOnNow = await t.p.ev(`document.documentElement.classList.contains('pinpick-on')`);
if (!isOnNow) {
  await t.click('[data-act=start]');
  await sleep(500);
}
const badgeStateOff = await t.p
  .ev(`(() => {
    const attrCount = document.querySelectorAll('[data-pinpick-saved]').length;
    const badges = [...document.querySelectorAll('.pinpick-saved')];
    const anyVisible = badges.some((b) => parseFloat(getComputedStyle(b).opacity) > 0);
    return JSON.stringify({ attrCount, anyVisible });
  })()`)
  .then(JSON.parse);
ok(badgeStateOff.attrCount === 0 && !badgeStateOff.anyVisible, 'turning skipDuplicates OFF hides .pinpick-saved badges');

await t.set({ pinpickTray: [] });
await sleep(300);
await tapTile(firstPhoto.id);
await sleep(400);
const trayWhenOff = await t.get('pinpickTray');
const reselected = Array.isArray(trayWhenOff) && trayWhenOff.find((i) => i.id === firstPhoto.id);
const barWhenOff = await t.p
  .ev(`(() => {
    const r = ${R};
    const b = r.querySelector('[data-act=anyway]');
    const tile = document.querySelector('[data-pinpick-id=' + ${JSON.stringify(firstPhoto.id)} + ']');
    return JSON.stringify({
      tileSelected: !!tile && tile.hasAttribute('data-pinpick-sel'),
      pickAnyway: !!b && !b.hidden && /Pick anyway/i.test(b.textContent),
    });
  })()`)
  .then(JSON.parse);
ok(
  !!reselected && !reselected.forceDuplicate && barWhenOff.tileSelected && !barWhenOff.pickAnyway,
  'turning skipDuplicates OFF allows normal re-selection without Pick anyway prompt'
);

process.exit(0);
