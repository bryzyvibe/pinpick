// Pinpick settings page: folder name, collections, sites and subfolder layout, stored in chrome.storage.local.
const DEFAULTS = { root: 'Pinterest Pins', rootX: 'X Posts', rootInstagram: 'Instagram', rootYouTube: 'YouTube', soundFiles: true, skipDuplicates: true, layout: 'search-date', collection: '', collections: [], boardSecret: true, boardAuto: false, ytFormat: 'mp4', ytVideoQuality: 'max', ytCompatible: true, ytAudioQuality: '320' };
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
let linkedFolders = null; // existing subfolders inside a granted linked folder, or null
let linkedFolderName = '';

const FOLDER_SVG =
  '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5a2 2 0 0 1 2-2h3.2l1.6 1.8H15a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7.8Z"/></svg>';

function selectCollection(name) {
  if (settings.layout !== 'collection') settings.prevLayout = settings.layout;
  settings.layout = 'collection';
  settings.collection = name;
  render();
  save();
}

function removeCollection(name) {
  const target = name.toLowerCase();
  settings.collections = (settings.collections || []).filter((c) => String(c || '').trim().toLowerCase() !== target);
  if (String(settings.collection || '').trim().toLowerCase() === target) {
    settings.collection = '';
    if (settings.layout === 'collection') settings.layout = settings.prevLayout || 'search-date';
  }
  render();
  save();
}

function renderCollections() {
  const listEl = $('collectionsList');
  const emptyEl = $('collectionsEmpty');
  const countEl = $('collectionsCount');
  const activeName = settings.layout === 'collection' ? String(settings.collection || '').trim().toLowerCase() : '';
  const items = (settings.collections || []).map((c) => String(c || '').trim()).filter(Boolean);

  countEl.hidden = !items.length;
  if (items.length) countEl.textContent = `${items.length} saved`;
  emptyEl.hidden = items.length > 0;
  listEl.hidden = items.length === 0;

  if (items.length) {
    const frag = document.createDocumentFragment();
    for (const name of items) {
      const chip = document.createElement('div');
      chip.className = 'col-chip' + (activeName && activeName === name.toLowerCase() ? ' active' : '');

      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'col-name';
      pick.innerHTML = FOLDER_SVG;
      const label = document.createElement('span');
      label.textContent = name;
      pick.append(label);
      pick.title = `Collect into “${name}”`;
      pick.addEventListener('click', () => selectCollection(name));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'col-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove ${name}`);
      del.title = `Remove “${name}”`;
      del.addEventListener('click', () => removeCollection(name));

      chip.append(pick, del);
      frag.append(chip);
    }
    listEl.replaceChildren(frag);
  } else {
    listEl.replaceChildren();
  }

  // Existing folders from a linked folder handle (when granted), or a concise tip to link one.
  const wrap = $('syncedFoldersWrap');
  const tip = $('syncedFoldersTip');
  if (Array.isArray(linkedFolders)) {
    tip.hidden = true;
    wrap.hidden = false;
    const sorted = linkedFolders.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const where = linkedFolderName ? `“${linkedFolderName}”` : 'your linked folder';
    $('syncedFoldersHead').textContent = sorted.length
      ? `Synced folders in ${where} (${sorted.length})`
      : `No subfolders in ${where} yet — folders you create there appear automatically under Or collect into.`;
    const sList = $('syncedFoldersList');
    sList.hidden = !sorted.length;
    if (sorted.length) {
      const frag = document.createDocumentFragment();
      for (const folder of sorted) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'folder-chip' + (activeName && activeName === folder.name.toLowerCase() ? ' active' : '');
        btn.innerHTML = FOLDER_SVG;
        const text = document.createElement('span');
        text.textContent = folder.name;
        btn.append(text);
        if (folder.top > 0) {
          const top = document.createElement('span');
          top.className = 'top';
          top.textContent = String(folder.top);
          top.title = `Highest file number: ${folder.top}`;
          btn.append(top);
        }
        btn.title = `Collect into “${folder.name}”`;
        btn.addEventListener('click', () => selectCollection(folder.name));
        frag.append(btn);
      }
      sList.replaceChildren(frag);
    } else {
      sList.replaceChildren();
    }
  } else {
    wrap.hidden = true;
    tip.hidden = false;
  }
}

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
  $('skipDuplicates').checked = settings.skipDuplicates !== false;
  document.querySelectorAll('input[name=ytFormat]').forEach((r) => (r.checked = r.value === (settings.ytFormat || 'mp4')));
  document.querySelectorAll('input[name=ytVideoQuality]').forEach((r) => (r.checked = r.value === (settings.ytVideoQuality || 'max')));
  document.querySelectorAll('input[name=ytAudioQuality]').forEach((r) => (r.checked = r.value === (settings.ytAudioQuality || '320')));
  $('ytCompatible').checked = settings.ytCompatible !== false;
  $('ytVideoQualityRow').hidden = (settings.ytFormat || 'mp4') !== 'mp4';
  $('ytAudioQualityRow').hidden = (settings.ytFormat || 'mp4') !== 'mp3';
  renderCollections();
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
  renderCollections();
  save();
});
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.pinpickSettings) {
    settings = { ...DEFAULTS, ...(ch.pinpickSettings.newValue || {}) };
    if (document.activeElement !== rootInput) rootInput.value = settings.root;
    for (const { key, root } of SITES) {
      const inp = $(`root${key}`);
      if (document.activeElement !== inp) inp.value = settings[root];
    }
    refreshChosen(); // changed from Pinpick's bar
  }
  if (ch.pinpickLog) renderLog(ch.pinpickLog.newValue);
  if (ch.pinpickSavedIndex) renderDedupeCount(ch.pinpickSavedIndex.newValue);
});
['boardSecret', 'boardAuto', 'soundFiles', 'skipDuplicates'].forEach((key) =>
  $(key).addEventListener('change', () => {
    settings[key] = $(key).checked;
    save();
  })
);

function renderDedupeCount(index) {
  const n = PinpickDedupe.countUnique(index);
  $('dedupeCount').textContent = `${n} saved ${n === 1 ? 'reference' : 'references'} tracked`;
}
$('resetDedupe').addEventListener('click', () => {
  $('resetDedupe').hidden = true;
  $('resetDedupeYes').hidden = false;
  $('resetDedupeNo').hidden = false;
});
$('resetDedupeNo').addEventListener('click', () => {
  $('resetDedupeYes').hidden = true;
  $('resetDedupeNo').hidden = true;
  $('resetDedupe').hidden = false;
});
$('resetDedupeYes').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'pinpick:dedupe-reset' }).catch(() => null);
  if (!res || res.ok === false) {
    await chrome.storage.local.set({ pinpickSavedIndex: {}, pinpickSavedIndexBackfilled: 1 });
  }
  renderDedupeCount({});
  $('resetDedupeYes').hidden = true;
  $('resetDedupeNo').hidden = true;
  $('resetDedupe').hidden = false;
});
['ytFormat', 'ytVideoQuality', 'ytAudioQuality'].forEach((name) =>
  document.querySelectorAll(`input[name=${name}]`).forEach((r) =>
    r.addEventListener('change', () => {
      if (!r.checked) return;
      settings[name] = r.value;
      if (name === 'ytVideoQuality' && (r.value === '2160' || r.value === '1440')) settings.ytCompatible = false;
      render();
      save();
    })
  )
);
$('ytCompatible').addEventListener('change', () => {
  settings.ytCompatible = $('ytCompatible').checked;
  if (settings.ytCompatible && (settings.ytVideoQuality === '2160' || settings.ytVideoQuality === '1440')) {
    settings.ytVideoQuality = 'max';
  }
  render();
  save();
});
$('open').addEventListener('click', () => {
  showFolderError('');
  chrome.runtime.sendMessage({ type: 'pinpick:reveal', downloadId: null, from: 'folder' });
});

// ---- Sidebar section jump & active highlight ----
const secLinks = [...document.querySelectorAll('.sec-nav a')];
function setActiveSec(hash) {
  secLinks.forEach((a) => {
    if (a.getAttribute('href') === hash) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
}
secLinks.forEach((a) => {
  a.addEventListener('click', (e) => {
    const href = a.getAttribute('href');
    setActiveSec(href);
    // If #nameCard is hidden (chosen folder active), scroll to the first visible site folder card.
    if (href === '#nameCard' && $('nameCard').hidden) {
      const fallback = ['nameCardX', 'nameCardInstagram', 'nameCardYouTube', 'boardsCard'].map($).find((el) => el && !el.hidden);
      if (fallback) {
        e.preventDefault();
        fallback.scrollIntoView({ block: 'start' });
      }
    }
  });
});
if (typeof IntersectionObserver !== 'undefined') {
  const secTargets = [
    { el: $('folderCard'), hash: '#folderCard' },
    { el: $('sortCard'), hash: '#folderCard' },
    { el: $('collectionsCard'), hash: '#collectionsCard' },
    { el: $('dedupeCard'), hash: '#dedupeCard' },
    { el: $('sitesCard'), hash: '#sitesCard' },
    { el: $('nameCard'), hash: '#nameCard' },
    { el: $('nameCardX'), hash: '#nameCard' },
    { el: $('nameCardInstagram'), hash: '#nameCard' },
    { el: $('nameCardYouTube'), hash: '#nameCard' },
    { el: $('boardsCard'), hash: '#nameCard' },
    { el: $('backupCard'), hash: '#backupCard' },
    { el: $('helpCard'), hash: '#backupCard' },
    { el: $('diagCard'), hash: '#diagCard' },
  ].filter((t) => t.el);
  const io = new IntersectionObserver(
    (entries) => {
      const hit = entries.find((entry) => entry.isIntersecting);
      if (!hit) return;
      const match = secTargets.find((t) => t.el === hit.target);
      if (match) setActiveSec(match.hash);
    },
    { rootMargin: '-18% 0px -68% 0px', threshold: 0 }
  );
  secTargets.forEach((t) => io.observe(t.el));
}

// ---- Backup & transfer (Export / Import between browsers) ----
let pendingBackupSettings = null;

const SETTINGS_STRINGS = ['root', 'rootX', 'rootInstagram', 'rootYouTube', 'collection'];
const SETTINGS_ROOTS = new Set(['root', 'rootX', 'rootInstagram', 'rootYouTube']);
const SETTINGS_ENUMS = {
  layout: ['search-date', 'search', 'date', 'collection', 'none'],
  place: ['', 'downloads', 'chosen'],
  ytFormat: ['mp4', 'mp3'],
  ytVideoQuality: ['max', '2160', '1440', '1080', '720', '480', '360'],
  ytAudioQuality: ['320', '256', '192', '128'],
};
const SETTINGS_BOOLS = ['boardSecret', 'boardAuto', 'soundFiles', 'skipDuplicates', 'ytCompatible'];

function isPlainObj(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function sanitizeSettings(raw) {
  if (!isPlainObj(raw)) return {};
  const out = {};
  for (const k of SETTINGS_STRINGS) {
    if (typeof raw[k] !== 'string') continue;
    const trimmed = raw[k].trim().slice(0, k === 'collection' ? 80 : 120);
    if (SETTINGS_ROOTS.has(k)) {
      if (trimmed) out[k] = rootPath(trimmed, DEFAULTS[k]);
    } else {
      out[k] = trimmed;
    }
  }
  for (const [k, allowed] of Object.entries(SETTINGS_ENUMS)) {
    if (typeof raw[k] === 'string' && allowed.includes(raw[k])) out[k] = raw[k];
  }
  for (const k of SETTINGS_BOOLS) {
    if (typeof raw[k] === 'boolean') out[k] = raw[k];
  }
  if (Array.isArray(raw.collections)) {
    out.collections = raw.collections
      .filter((c) => typeof c === 'string')
      .map((c) => c.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 24);
  }
  return out;
}

function showBackupNote(text) {
  $('backupNote').textContent = text;
  $('backupNote').hidden = !text;
}
function hideBackupSettingsAsk() {
  pendingBackupSettings = null;
  $('backupSettingsAsk').hidden = true;
}
const toMs = (at) => {
  if (typeof at === 'number' && Number.isFinite(at)) return at;
  const n = Date.parse(at);
  return Number.isFinite(n) ? n : 0;
};
$('exportBackup').addEventListener('click', async () => {
  const keys = ['pinpickSettings', 'pinpickSounds', 'pinpickHistory', 'pinpickTops', 'pinpickBoardChoice', 'pinpickSavedIndex'];
  const data = await chrome.storage.local.get(keys);
  const payload = {
    pinpickBackup: 1,
    exportedAt: new Date().toISOString(),
    pinpickSettings: data.pinpickSettings || settings,
    pinpickSounds: data.pinpickSounds || [],
    pinpickHistory: data.pinpickHistory || [],
    pinpickTops: data.pinpickTops || {},
    pinpickBoardChoice: data.pinpickBoardChoice || {},
    pinpickSavedIndex: data.pinpickSavedIndex || {},
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { download: `pinpick-backup-${today}.json`, href: URL.createObjectURL(blob) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  const tracked = PinpickDedupe.countUnique(payload.pinpickSavedIndex);
  const trackedText = tracked > 0 ? `, ${tracked} tracked ${tracked === 1 ? 'reference' : 'references'}` : '';
  showBackupNote(
    `Exported ${payload.pinpickSounds.length} sounds, ${payload.pinpickHistory.length} recent saves${trackedText} and ${(payload.pinpickSettings.collections || []).length} collections.`
  );
});
$('importBackup').addEventListener('click', () => {
  $('importFile').value = '';
  $('importFile').click();
});
$('applyBackupSettings').addEventListener('click', async () => {
  if (!pendingBackupSettings) return;
  const patch = pendingBackupSettings;
  hideBackupSettingsAsk();
  settings = { ...settings, ...patch, collections: settings.collections || [] };
  await chrome.storage.local.set({ pinpickSettings: settings });
  rootInput.value = settings.root;
  for (const { key, root } of SITES) $(`root${key}`).value = settings[root];
  await refreshChosen();
  showBackupNote('Updated this browser’s settings from the backup ✓');
});
$('dismissBackupSettings').addEventListener('click', hideBackupSettingsAsk);
$('importFile').addEventListener('change', async () => {
  const file = $('importFile').files && $('importFile').files[0];
  if (!file) return;
  hideBackupSettingsAsk();
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (_) {
    showBackupNote("That file couldn't be read as a Pinpick backup.");
    return;
  }
  if (!isPlainObj(data) || (!data.pinpickBackup && !data.pinpickSounds && !data.pinpickSettings && !data.pinpickHistory && !data.pinpickSavedIndex)) {
    showBackupNote("That doesn't look like a Pinpick backup file.");
    return;
  }
  try {
    const cur = await chrome.storage.local.get(['pinpickSettings', 'pinpickSounds', 'pinpickHistory', 'pinpickTops', 'pinpickBoardChoice', 'pinpickSavedIndex']);
    const curSettings = { ...DEFAULTS, ...(isPlainObj(cur.pinpickSettings) ? cur.pinpickSettings : {}) };
    const inSettings = sanitizeSettings(data.pinpickSettings);
    const seenCol = new Set();
    const collections = [...(Array.isArray(inSettings.collections) ? inSettings.collections : []), ...(Array.isArray(curSettings.collections) ? curSettings.collections : [])]
      .filter((c) => typeof c === 'string')
      .map((c) => c.trim())
      .filter((c) => c && !seenCol.has(c.toLowerCase()) && seenCol.add(c.toLowerCase()))
      .slice(0, 12);
    // Keep this browser's settings by default; only merge collections automatically.
    const nextSettings = { ...curSettings, collections };

    // Offer an inline option if the backup has different known settings.
    const diffSettings = {};
    for (const [k, v] of Object.entries(inSettings)) {
      if (k === 'collections' || k === 'place') continue;
      if (curSettings[k] !== v) diffSettings[k] = v;
    }

    const cleanFrom = (arr) =>
      (Array.isArray(arr) ? arr : []).filter((f) => isPlainObj(f) && typeof f.link === 'string' && f.link);

    // Merge sounds by id (preserving local sounds and stripping foreign downloadIds from imported savedMp3).
    const byId = new Map(
      (Array.isArray(cur.pinpickSounds) ? cur.pinpickSounds : [])
        .filter((s) => isPlainObj(s) && typeof s.id === 'string' && s.id)
        .map((s) => [s.id, s])
    );
    for (const s of Array.isArray(data.pinpickSounds) ? data.pinpickSounds : []) {
      if (!isPlainObj(s) || typeof s.id !== 'string' || !s.id) continue;
      let inMp3 = null;
      if (isPlainObj(s.savedMp3)) {
        const { downloadId: _drop, ...restMp3 } = s.savedMp3;
        inMp3 = restMp3;
      }
      const { savedMp3: _rawMp3, ...restSound } = s;
      const old = byId.get(s.id);
      if (!old) {
        byId.set(s.id, {
          ...restSound,
          from: cleanFrom(s.from).slice(0, 20),
          ...(inMp3 ? { savedMp3: inMp3 } : {}),
        });
        continue;
      }
      const seenFrom = new Set();
      const from = [...cleanFrom(s.from), ...cleanFrom(old.from)]
        .filter((f) => !seenFrom.has(f.link) && seenFrom.add(f.link))
        .slice(0, 20);
      byId.set(s.id, {
        ...old,
        ...restSound,
        named: (isPlainObj(s.named) && s.named) || old.named || null,
        vibe: (typeof s.vibe === 'string' && s.vibe) || old.vibe || null,
        match: (isPlainObj(s.match) && s.match) || old.match || null,
        savedMp3: isPlainObj(old.savedMp3) ? old.savedMp3 : inMp3,
        savedAt: Math.max(Number(s.savedAt) || 0, Number(old.savedAt) || 0),
        from,
      });
    }
    const nextSounds = [...byId.values()].sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0)).slice(0, 1000);

    // Merge recent saves history deduplicating by id|at, stripping foreign downloadIds and marking imported entries.
    const histByKey = new Map();
    for (const item of Array.isArray(cur.pinpickHistory) ? cur.pinpickHistory : []) {
      if (!isPlainObj(item)) continue;
      const key = `${item.id || ''}|${item.at || ''}`;
      if (!histByKey.has(key)) histByKey.set(key, item);
    }
    for (const item of Array.isArray(data.pinpickHistory) ? data.pinpickHistory : []) {
      if (!isPlainObj(item)) continue;
      const key = `${item.id || ''}|${item.at || ''}`;
      if (!histByKey.has(key)) {
        const { downloadId: _drop, ...restHist } = item;
        histByKey.set(key, { ...restHist, imported: true });
      }
    }
    const nextHistory = [...histByKey.values()].sort((a, b) => toMs(b.at) - toMs(a.at)).slice(0, 250);

    // Merge folder counters taking the higher number so numbering never collides.
    const nextTops = { ...(isPlainObj(cur.pinpickTops) ? cur.pinpickTops : {}) };
    if (isPlainObj(data.pinpickTops)) {
      for (const [k, v] of Object.entries(data.pinpickTops)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        const n = Number(v);
        if (Number.isFinite(n) && n > (Number(nextTops[k]) || 0)) nextTops[k] = n;
      }
    }

    // Keep existing browser's Pinterest board choices, adding any missing ones from backup.
    const nextBoards = {};
    if (isPlainObj(data.pinpickBoardChoice)) {
      for (const [k, v] of Object.entries(data.pinpickBoardChoice)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (typeof v === 'string' || isPlainObj(v)) nextBoards[k] = v;
      }
    }
    if (isPlainObj(cur.pinpickBoardChoice)) {
      for (const [k, v] of Object.entries(cur.pinpickBoardChoice)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        nextBoards[k] = v;
      }
    }

    // Strip foreign downloadIds from duplicate-protection records and serialize merge through the worker.
    const strippedSavedIndex = isPlainObj(data.pinpickSavedIndex) ? PinpickDedupe.stripDownloadIds(data.pinpickSavedIndex) : {};

    await chrome.storage.local.set({
      pinpickSettings: nextSettings,
      pinpickSounds: nextSounds,
      pinpickHistory: nextHistory,
      pinpickTops: nextTops,
      pinpickBoardChoice: nextBoards,
    });

    const r = await chrome.runtime.sendMessage({ type: 'pinpick:dedupe-import', index: strippedSavedIndex }).catch(() => null);
    let nextSavedIndex;
    if (r && r.ok !== false) {
      if (isPlainObj(r.index)) {
        nextSavedIndex = r.index;
      } else {
        const fresh = await chrome.storage.local.get(PinpickDedupe.STORAGE_KEY);
        nextSavedIndex = isPlainObj(fresh[PinpickDedupe.STORAGE_KEY]) ? fresh[PinpickDedupe.STORAGE_KEY] : {};
      }
    } else {
      nextSavedIndex = PinpickDedupe.merge(cur.pinpickSavedIndex, strippedSavedIndex, { stripIncomingDownloadIds: true });
      await chrome.storage.local.set({ pinpickSavedIndex: nextSavedIndex });
    }

    settings = nextSettings;
    rootInput.value = settings.root;
    for (const { key, root } of SITES) $(`root${key}`).value = settings[root];
    renderDedupeCount(nextSavedIndex);
    await refreshChosen();
    const tracked = PinpickDedupe.countUnique(nextSavedIndex);
    const trackedText = tracked > 0 ? `, ${tracked} tracked ${tracked === 1 ? 'reference' : 'references'}` : '';
    showBackupNote(
      `Imported ${nextSounds.length} sounds, ${nextHistory.length} recent saves${trackedText}, ${collections.length} collections and ${Object.keys(nextTops).length} folder counters ✓`
    );
    if (Object.keys(diffSettings).length > 0) {
      pendingBackupSettings = diffSettings;
      $('backupSettingsAsk').hidden = false;
    }
  } catch (_) {
    showBackupNote("That backup file is damaged and couldn't be imported.");
  }
});

function showFolderError(text) {
  const box = $('folderError');
  box.textContent = text;
  box.hidden = !text;
}

async function refreshChosen() {
  const rawKept = await PinpickFolder.status();
  kept = rawKept;
  // The chosen folder can turn out to be the one in Downloads: one place, so show one.
  const { pinpickSame, pinpickFlat } = await chrome.storage.local.get(['pinpickSame', 'pinpickFlat']);
  if (pinpickSame && !pinpickFlat && pinpickSame === rootPath(settings.root)) kept = { has: false };
  chosen = settings.place === 'downloads' ? { has: false } : kept;
  linkedFolderName = rawKept.has ? rawKept.name : '';
  linkedFolders = rawKept.has && rawKept.permission === 'granted' ? await PinpickFolder.folders().catch(() => null) : null;
  render();
  refreshSites();
}
$('choose').addEventListener('click', async () => {
  showFolderError('');
  if (!window.showDirectoryPicker) {
    showFolderError("This browser can't let extensions pick a folder. Pinpick will keep saving to Downloads.");
    return;
  }
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'pinpick-folder', mode: 'readwrite', startIn: 'downloads' });
  } catch (err) {
    if (err && err.name === 'AbortError') return; // closed the picker
    showFolderError(`That folder can't be used (${err && err.message}). Try a folder inside it, or make a new one like “Pinterest Pins”.`);
    return;
  }
  await PinpickFolder.set(handle);
  await chrome.storage.local.remove('pinpickSame'); // learned again from the next download
  settings.place = 'chosen';
  await refreshChosen();
  save();
});
$('useDownloads').addEventListener('click', async () => {
  showFolderError('');
  settings.place = 'downloads'; // the chosen folder is kept, so going back is one click
  await refreshChosen();
  save();
});
$('useChosen').addEventListener('click', async () => {
  showFolderError('');
  settings.place = 'chosen';
  await refreshChosen();
  save();
});
$('allow').addEventListener('click', async () => {
  showFolderError('');
  const handle = await PinpickFolder.get().catch(() => null);
  if (handle) await handle.requestPermission({ mode: 'readwrite' }).catch(() => {});
  await refreshChosen();
});

// ---- Activity log & diagnostics ----
let logEntries = [];
let diagTimer = null;

function flashDiag(text) {
  const el = $('diagStatus');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(diagTimer);
  diagTimer = setTimeout(() => el.classList.remove('show'), 1600);
}

function formatLogTime(at) {
  const ms = toMs(at);
  if (!ms) return String(at || '');
  const d = new Date(ms);
  const pad = (x) => String(x).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDetail(detail) {
  if (detail == null || detail === '') return '';
  if (typeof detail === 'string') return detail;
  try {
    return JSON.stringify(detail);
  } catch (_) {
    return String(detail);
  }
}

function renderLog(raw) {
  logEntries = Array.isArray(raw) ? raw.slice(-30) : [];
  $('diagCount').textContent = logEntries.length ? `(${logEntries.length})` : '';
  const list = $('diagList');
  if (!logEntries.length) {
    const empty = document.createElement('div');
    empty.className = 'diag-empty';
    empty.textContent = 'No recent activity yet.';
    list.replaceChildren(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const entry of logEntries.slice().reverse()) {
    const row = document.createElement('div');
    row.className = 'diag-row';
    const time = document.createElement('span');
    time.className = 'diag-time';
    time.textContent = formatLogTime(entry && entry.at);
    if (entry && entry.at) time.title = String(entry.at);
    const ev = document.createElement('span');
    ev.className = 'diag-ev';
    ev.textContent = String((entry && entry.event) || 'event');
    row.append(time, ev);
    const detailText = formatDetail(entry && entry.detail);
    if (detailText) {
      const det = document.createElement('span');
      det.className = 'diag-detail';
      det.textContent = detailText;
      row.append(det);
    }
    frag.append(row);
  }
  list.replaceChildren(frag);
}

$('copyDiag').addEventListener('click', async () => {
  const sites = { pinterest: true };
  for (const { key, origins } of SITES) {
    sites[key.toLowerCase()] = await chrome.permissions.contains({ origins }).catch(() => false);
  }
  const diag = {
    version: chrome.runtime.getManifest().version,
    generatedAt: new Date().toISOString(),
    sites,
    settings: {
      layout: settings.layout,
      place: chosen.has ? 'chosen' : 'downloads',
      flat,
      soundFiles: settings.soundFiles !== false,
      skipDuplicates: settings.skipDuplicates !== false,
      ytFormat: settings.ytFormat || 'mp4',
      ytVideoQuality: settings.ytVideoQuality || 'max',
      ytCompatible: settings.ytCompatible !== false,
      ytAudioQuality: settings.ytAudioQuality || '320',
    },
    log: logEntries,
  };
  try {
    await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
    flashDiag('Copied ✓');
  } catch (_) {
    flashDiag("Couldn't copy");
  }
});

$('clearLog').addEventListener('click', async () => {
  await chrome.storage.local.set({ pinpickLog: [] });
  renderLog([]);
  flashDiag('Cleared');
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
  const { pinpickSettings, pinpickFlat, pinpickLog, pinpickSavedIndex } = await chrome.storage.local.get(['pinpickSettings', 'pinpickFlat', 'pinpickLog', 'pinpickSavedIndex']);
  settings = { ...DEFAULTS, ...(pinpickSettings || {}) };
  flat = pinpickFlat === true;
  rootInput.value = settings.root;
  for (const { key, root } of SITES) $(`root${key}`).value = settings[root];
  $('welcome').hidden = !/[?&]welcome/.test(location.search) && !!pinpickSettings;
  renderLog(pinpickLog);
  renderDedupeCount(pinpickSavedIndex);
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
