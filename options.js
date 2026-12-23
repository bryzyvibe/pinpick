// Pinpick settings page: folder name and subfolder layout, stored in chrome.storage.local.
const DEFAULTS = { root: 'Pinterest Pins', rootX: 'X Posts', rootInstagram: 'Instagram', rootYouTube: 'YouTube', soundFiles: true, layout: 'search-date', collection: '', collections: [], boardSecret: true, boardAuto: false, ytFormat: 'mp4', ytVideoQuality: 'max', ytAudioQuality: '320' };
const $ = (id) => document.getElementById(id);
const rootInput = $('root');
const preview = $('preview');
let settings = { ...DEFAULTS };
let downloadDir = null; // learned from the newest Pinpick file, when there is one
let savedTimer = null;

const today = (() => {
  const d = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
})();

// Same cleaning as the service worker, so the preview matches what gets saved.
function clean(name) {
  return (
    String(name || '')
      .replace(/[\\/:*?"<>|~\x00-\x1f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 60)
      .trim() || 'Pins'
  );
}
function rootPath(root, fallback = DEFAULTS.root) {
  const parts = String(root || '').split('/').filter((p) => p.replace(/[.\s]/g, '')).map(clean);
  return parts.length ? parts.join('/') : fallback;
}
function collectionName() {
  const name = String(settings.collection || '').trim();
  return name ? clean(name) : 'Collection';
}
function subfolder(layout) {
  return { 'search-date': `ui animation ${today}`, search: 'ui animation', date: today, none: '', collection: collectionName() }[layout];
}
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

let flat = false; // this browser drops folders (learned from the last download)
let kept = { has: false }; // a folder picked with "Choose a folder…"
let chosen = { has: false }; // the same, while picks go there (not while Downloads is in use)

function render() {
  const sub = subfolder(settings.layout);
  const root = rootPath(settings.root);
  const base = downloadDir ? esc(downloadDir) : 'Downloads';
  // The folder itself, then what goes inside it (an example, since it depends on the search).
  preview.innerHTML = `<span class="dim">${base} / </span>${root.split('/').map(esc).join(' / ')}`;
  const ex = (x) => `<span class="path">${esc(x)}</span>`;
  $('inside').innerHTML = {
    'search-date': `Inside it, every search gets a folder for each day. Picks from “ui animation” today go to ${ex(`ui animation ${today} / 01 Neon logo study.jpg`)}`,
    search: `Inside it, every search gets its own folder. Picks from “ui animation” go to ${ex('ui animation / 01 Neon logo study.jpg')}`,
    date: `Inside it, every day gets its own folder. Today's picks go to ${ex(`${today} / 01 Neon logo study.jpg`)}`,
    none: `Every pick goes straight into it, like ${ex('01 Neon logo study.jpg')}`,
    collection: `Inside it, every pick goes into your collection, whatever you search: ${ex(`${collectionName()} / 01 Neon logo study.jpg`)}`,
  }[settings.layout];
  if (chosen.has) {
    preview.innerHTML = `${esc(chosen.name)}<span class="dim"> · a folder you chose</span>`;
  } else if (flat) preview.textContent = downloadDir || 'Downloads'; // this browser won't make Pinpick's folders
  $('inside').hidden = flat && !chosen.has;
  $('flat').hidden = !flat || chosen.has;
  $('needsOk').hidden = !chosen.has || chosen.permission === 'granted';
  $('open').hidden = chosen.has;
  $('useChosen').hidden = chosen.has || !kept.has;
  if (kept.has) $('useChosen').textContent = `Use “${kept.name}” again`;
  $('choose').textContent = chosen.has ? 'Change folder…' : 'Choose a folder…';
  $('choose').classList.toggle('primary', !chosen.has && flat);
  $('useDownloads').hidden = !chosen.has;
  $('chosenNote').hidden = !chosen.has;
  $('downloadsNote').hidden = chosen.has;
  $('nameCard').hidden = chosen.has; // the chosen folder takes the place of Downloads/<name>
  $('flatExample').textContent = `Downloads / ${sub || root.split('/').pop()} – 01 Neon logo study.jpg`;
  document.querySelectorAll('.today').forEach((el) => (el.textContent = today));
  document.querySelectorAll('input[name=layout]').forEach((r) => (r.checked = r.value === settings.layout));
  if (document.activeElement !== $('collection')) $('collection').value = settings.collection || '';
  $('boardSecret').checked = settings.boardSecret !== false;
  $('boardAuto').checked = settings.boardAuto === true;
  $('soundFiles').checked = settings.soundFiles !== false;
  document.querySelectorAll('input[name=ytFormat]').forEach((r) => (r.checked = r.value === (settings.ytFormat || 'mp4')));
  document.querySelectorAll('input[name=ytVideoQuality]').forEach((r) => (r.checked = r.value === (settings.ytVideoQuality || 'max')));
  document.querySelectorAll('input[name=ytAudioQuality]').forEach((r) => (r.checked = r.value === (settings.ytAudioQuality || '320')));
  $('ytVideoQualityRow').hidden = (settings.ytFormat || 'mp4') !== 'mp4';
  $('ytAudioQualityRow').hidden = (settings.ytFormat || 'mp4') !== 'mp3';
}

// Each site's switch is the browser's own permission for it, so it's always true to what Pinpick can do.
const SITES = [
  { key: 'X', root: 'rootX', name: 'X', open: 'x.com', origins: ['https://x.com/*', 'https://*.twimg.com/*'] },
  { key: 'Instagram', root: 'rootInstagram', name: 'Instagram', open: 'instagram.com', origins: ['https://www.instagram.com/*', 'https://*.cdninstagram.com/*', 'https://*.fbcdn.net/*'] },
  { key: 'YouTube', root: 'rootYouTube', name: 'YouTube', open: 'youtube.com', origins: ['https://*.youtube.com/*', 'https://*.googlevideo.com/*', 'https://i.ytimg.com/*'] },
];
async function refreshSites() {
  for (const { key, origins } of SITES) {
    const on = await chrome.permissions.contains({ origins }).catch(() => false);
    $(`site${key}`).checked = on;
    $(`nameCard${key}`).hidden = !on;
    $(`note${key}`).textContent = chosen.has ? `Made inside “${chosen.name}”.` : 'Made in Downloads, next to your main Pinpick folder.';
  }
}
function siteNote(text) {
  $('siteNote').textContent = text;
  $('siteNote').hidden = !text;
}
function setSiteRoot({ key, root }, value) {
  $(`root${key}`).value = settings[root] = rootPath(value, DEFAULTS[root]);
  save();
}
for (const site of SITES) {
  const box = $(`site${site.key}`);
  box.addEventListener('change', async () => {
    const want = box.checked;
    const ask = { origins: site.origins };
    siteNote('');
    try {
      const done = await (want ? chrome.permissions.request(ask) : chrome.permissions.remove(ask));
      if (want) siteNote(done ? `${site.name} is on. Open ${site.open} and press Select at the bottom of the page.` : `${site.name} stays off, because your browser wasn't given the OK.`);
    } catch (err) {
      siteNote(`Your browser couldn't switch this (${(err && err.message) || err}).`);
    }
    refreshSites();
  });
  const input = $(`root${site.key}`);
  let typing = null;
  input.addEventListener('input', () => {
    settings[site.root] = input.value;
    clearTimeout(typing);
    typing = setTimeout(save, 400);
  });
  input.addEventListener('blur', () => setSiteRoot(site, input.value));
  $(`reset${site.key}`).addEventListener('click', () => setSiteRoot(site, DEFAULTS[site.root]));
}
chrome.permissions.onAdded.addListener(refreshSites);
chrome.permissions.onRemoved.addListener(refreshSites);

async function save() {
  await chrome.storage.local.set({ pinpickSettings: settings });
  const s = $('saved');
  s.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => s.classList.remove('show'), 1400);
}

let typing = null;
rootInput.addEventListener('input', () => {
  settings.root = rootInput.value;
  render();
  clearTimeout(typing);
  typing = setTimeout(save, 400);
});
rootInput.addEventListener('blur', () => {
  rootInput.value = rootPath(rootInput.value);
  settings.root = rootInput.value;
  render();
  save();
});
$('reset').addEventListener('click', () => {
  rootInput.value = settings.root = DEFAULTS.root;
  render();
  save();
});
document.querySelectorAll('input[name=layout]').forEach((r) =>
  r.addEventListener('change', () => {
    if (r.value === 'collection' && settings.layout !== 'collection') settings.prevLayout = settings.layout;
    settings.layout = r.value;
    if (r.value === 'collection' && !String(settings.collection || '').trim()) setTimeout(() => $('collection').focus(), 0);
    render();
    save();
  })
);
// Naming a collection switches to it; it's remembered in the bar's list of recent collections.
let typingCollection = null;
$('collection').addEventListener('input', () => {
  settings.collection = $('collection').value;
  if (settings.layout !== 'collection') settings.prevLayout = settings.layout;
  settings.layout = 'collection';
  render();
  clearTimeout(typingCollection);
  typingCollection = setTimeout(save, 400);
});
$('collection').addEventListener('blur', () => {
  const name = $('collection').value.trim();
  if (!name) return;
  settings.collection = name;
  settings.collections = [name, ...(settings.collections || []).filter((c) => c.toLowerCase() !== name.toLowerCase())].slice(0, 12);
  save();
});
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.pinpickSettings) return;
  settings = { ...DEFAULTS, ...(ch.pinpickSettings.newValue || {}) };
  refreshChosen(); // changed from Pinpick's bar
});
['boardSecret', 'boardAuto', 'soundFiles'].forEach((key) =>
  $(key).addEventListener('change', () => {
    settings[key] = $(key).checked;
    save();
  })
);
['ytFormat', 'ytVideoQuality', 'ytAudioQuality'].forEach((name) =>
  document.querySelectorAll(`input[name=${name}]`).forEach((r) =>
    r.addEventListener('change', () => {
      if (!r.checked) return;
      settings[name] = r.value;
      render();
      save();
    })
  )
);
$('open').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'pinpick:reveal', downloadId: null, from: 'folder' }));

// ---- Backup & transfer (Export / Import between browsers) ----
function showBackupNote(text) {
  $('backupNote').textContent = text;
  $('backupNote').hidden = !text;
}
$('exportBackup').addEventListener('click', async () => {
  const keys = ['pinpickSettings', 'pinpickSounds', 'pinpickTops', 'pinpickBoardChoice'];
  const data = await chrome.storage.local.get(keys);
  const payload = {
    pinpickBackup: 1,
    exportedAt: new Date().toISOString(),
    pinpickSettings: data.pinpickSettings || settings,
    pinpickSounds: data.pinpickSounds || [],
    pinpickTops: data.pinpickTops || {},
    pinpickBoardChoice: data.pinpickBoardChoice || {},
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { download: `pinpick-backup-${today}.json`, href: URL.createObjectURL(blob) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  showBackupNote(`Exported ${payload.pinpickSounds.length} sounds and ${(payload.pinpickSettings.collections || []).length} collections.`);
});
$('importBackup').addEventListener('click', () => {
  $('importFile').value = '';
  $('importFile').click();
});
$('importFile').addEventListener('change', async () => {
  const file = $('importFile').files && $('importFile').files[0];
  if (!file) return;
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (_) {
    showBackupNote("That file couldn't be read as a Pinpick backup.");
    return;
  }
  if (!data || typeof data !== 'object' || (!data.pinpickBackup && !data.pinpickSounds && !data.pinpickSettings)) {
    showBackupNote("That doesn't look like a Pinpick backup file.");
    return;
  }
  const cur = await chrome.storage.local.get(['pinpickSettings', 'pinpickSounds', 'pinpickTops', 'pinpickBoardChoice']);
  const curSettings = { ...DEFAULTS, ...(cur.pinpickSettings || {}) };
  const inSettings = data.pinpickSettings && typeof data.pinpickSettings === 'object' ? data.pinpickSettings : {};
  const seenCol = new Set();
  const collections = [...(inSettings.collections || []), ...(curSettings.collections || [])]
    .map((c) => String(c || '').trim())
    .filter((c) => c && !seenCol.has(c.toLowerCase()) && seenCol.add(c.toLowerCase()))
    .slice(0, 12);
  const nextSettings = { ...curSettings, ...inSettings, collections };

  // Merge sounds by id (preserving any existing local sounds and keeping newest metadata).
  const byId = new Map((cur.pinpickSounds || []).map((s) => [s.id, s]));
  for (const s of Array.isArray(data.pinpickSounds) ? data.pinpickSounds : []) {
    if (!s || !s.id) continue;
    const old = byId.get(s.id);
    if (!old) {
      byId.set(s.id, s);
      continue;
    }
    const seenFrom = new Set();
    const from = [...(s.from || []), ...(old.from || [])].filter((f) => f && f.link && !seenFrom.has(f.link) && seenFrom.add(f.link)).slice(0, 20);
    byId.set(s.id, {
      ...old,
      ...s,
      named: s.named || old.named || null,
      vibe: s.vibe || old.vibe || null,
      match: s.match || old.match || null,
      savedMp3: s.savedMp3 || old.savedMp3 || null,
      savedAt: Math.max(s.savedAt || 0, old.savedAt || 0),
      from,
    });
  }
  const nextSounds = [...byId.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)).slice(0, 1000);

  // Merge folder counters taking the higher number so numbering never collides.
  const nextTops = { ...(cur.pinpickTops || {}) };
  for (const [k, v] of Object.entries(data.pinpickTops || {})) {
    const n = Number(v) || 0;
    if (n > (Number(nextTops[k]) || 0)) nextTops[k] = n;
  }

  // Keep existing browser's Pinterest board choices, adding any missing ones from backup.
  const nextBoards = { ...(data.pinpickBoardChoice || {}), ...(cur.pinpickBoardChoice || {}) };

  await chrome.storage.local.set({
    pinpickSettings: nextSettings,
    pinpickSounds: nextSounds,
    pinpickTops: nextTops,
    pinpickBoardChoice: nextBoards,
  });
  settings = nextSettings;
  rootInput.value = settings.root;
  for (const { key, root } of SITES) $(`root${key}`).value = settings[root];
  await refreshChosen();
  showBackupNote(`Imported ${nextSounds.length} sounds, ${collections.length} collections and ${Object.keys(nextTops).length} folder counters ✓`);
});

async function refreshChosen() {
  kept = await PinpickFolder.status();
  // The chosen folder can turn out to be the one in Downloads: one place, so show one.
  const { pinpickSame, pinpickFlat } = await chrome.storage.local.get(['pinpickSame', 'pinpickFlat']);
  if (pinpickSame && !pinpickFlat && pinpickSame === rootPath(settings.root)) kept = { has: false };
  chosen = settings.place === 'downloads' ? { has: false } : kept;
  render();
  refreshSites();
}
$('choose').addEventListener('click', async () => {
  if (!window.showDirectoryPicker) {
    alert("This browser can't let extensions pick a folder. Pinpick will keep saving to Downloads.");
    return;
  }
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'pinpick-folder', mode: 'readwrite', startIn: 'downloads' });
  } catch (err) {
    if (err && err.name === 'AbortError') return; // closed the picker
    alert(`That folder can't be used (${err && err.message}). Try a folder inside it, or make a new one like “Pinterest Pins”.`);
    return;
  }
  await PinpickFolder.set(handle);
  await chrome.storage.local.remove('pinpickSame'); // learned again from the next download
  settings.place = 'chosen';
  await refreshChosen();
  save();
});
$('useDownloads').addEventListener('click', async () => {
  settings.place = 'downloads'; // the chosen folder is kept, so going back is one click
  await refreshChosen();
  save();
});
$('useChosen').addEventListener('click', async () => {
  settings.place = 'chosen';
  await refreshChosen();
  save();
});
$('allow').addEventListener('click', async () => {
  const handle = await PinpickFolder.get().catch(() => null);
  if (handle) await handle.requestPermission({ mode: 'readwrite' }).catch(() => {});
  await refreshChosen();
});
// Arriving from Pinpick's toolbar (Choose a folder / Reconnect folder): point at the card.
function highlight(section = location.hash.slice(1)) {
  if (!/^(folder|reconnect)$/.test(section)) return;
  const card = $('folderCard');
  card.scrollIntoView({ block: 'center' });
  card.classList.remove('lit');
  void card.offsetWidth;
  card.classList.add('lit');
}
window.addEventListener('hashchange', () => highlight());
// The service worker asks whether this page is really on screen after switching to it.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'pinpick:settings-visible' || document.visibilityState !== 'visible') return;
  if (msg.section) highlight(msg.section);
  sendResponse({ visible: true });
});
window.addEventListener('focus', refreshChosen);

(async () => {
  const { pinpickSettings } = await chrome.storage.local.get('pinpickSettings');
  settings = { ...DEFAULTS, ...(pinpickSettings || {}) };
  flat = (await chrome.storage.local.get('pinpickFlat')).pinpickFlat === true;
  rootInput.value = settings.root;
  for (const { key, root } of SITES) $(`root${key}`).value = settings[root];
  $('welcome').hidden = !/[?&]welcome/.test(location.search) && !!pinpickSettings;
  await refreshChosen();
  highlight();
  // Show the real download folder if Pinpick has saved something before.
  const res = await chrome.runtime.sendMessage({ type: 'pinpick:latest' }).catch(() => null);
  if (res && res.path) {
    const at = Math.max(...[rootPath(settings.root), ...SITES.map(({ root }) => rootPath(settings[root], DEFAULTS[root]))].map((r) => res.path.lastIndexOf(`/${r.split('/')[0]}/`)));
    if (at > 0) {
      downloadDir = res.path.slice(0, at).replace(/^\/Users\/[^/]+/, '~');
      render();
    }
  }
})();
