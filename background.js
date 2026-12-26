// Pinpick service worker: toggles select mode, finds the best media for each pick and saves it
// to Downloads/Pinterest Pins/<search> <date>/ (X Posts for X, Instagram for Instagram), or a collection folder (folder name and layout are settings).

importScripts('names.js', 'dedupe.js', 'sites/instagram-post.js', 'sites/youtube-formats.js'); // file names and numbers; duplicate index; reading Instagram posts and YouTube formats

// Where files go, inside the browser's download folder. Changed on the settings page (options.html).
const DEFAULT_SETTINGS = {
  root: 'Pinterest Pins',
  rootX: 'X Posts',
  rootInstagram: 'Instagram',
  rootYouTube: 'YouTube',
  soundFiles: true,
  skipDuplicates: true,
  layout: 'search-date',
  ytFormat: 'mp4',
  ytVideoQuality: 'max',
  ytCompatible: true,
  ytAudioQuality: '320',
};
// Sites with a folder of their own. Pinterest uses the main one.
const OWN_ROOT = { x: 'rootX', instagram: 'rootInstagram', youtube: 'rootYouTube' };
const ownRoot = (site, settings) => (OWN_ROOT[site] ? rootPath(settings[OWN_ROOT[site]], DEFAULT_SETTINGS[OWN_ROOT[site]]) : '');
const allRoots = (settings) => [rootPath(settings.root), ...Object.keys(OWN_ROOT).map((site) => ownRoot(site, settings))];
async function getSettings() {
  const { pinpickSettings } = await chrome.storage.local.get('pinpickSettings');
  return { ...DEFAULT_SETTINGS, ...(pinpickSettings || {}) };
}
// "Inspiration/Pinterest" is allowed: each part is cleaned on its own.
function rootPath(root, fallback = DEFAULT_SETTINGS.root) {
  const parts = String(root || '').split('/').filter((p) => p.replace(/[.\s]/g, '')).map((p) => sanitize(p, 60));
  return parts.length ? parts.join('/') : fallback;
}
function subfolderFor(item, layout, collection) {
  // A collection: every pick, from any search, goes into one folder the user named.
  if (layout === 'collection') return String(collection || '').trim() || 'Collection';
  const topic = item.topic || (item.folder || 'Pins').replace(/ \d{4}-\d{2}-\d{2}$/, '');
  const day = item.day || ((item.folder || '').match(/\d{4}-\d{2}-\d{2}$/) || [''])[0];
  if (layout === 'search') return topic;
  if (layout === 'date') return day;
  if (layout === 'none') return '';
  return item.folder || `${topic} ${day}`;
}
// The sites Pinpick works on. Pinterest is always on (manifest.json). The others are switched on in
// settings, which asks the browser for access to that site.
const SITES = {
  pinterest: {
    match: /^https?:\/\/([a-z0-9-]+\.)*pinterest\.[a-z.]+\//i,
    page: 'sites/pinterest-page.js',
    files: ['dedupe.js', 'sites/pinterest-boards.js', 'sites/pinterest.js', 'content.js'],
  },
  x: {
    match: /^https:\/\/x\.com\//i,
    page: 'sites/x-page.js',
    files: ['dedupe.js', 'sites/x.js', 'content.js'],
    pages: ['https://x.com/*'],
    access: ['https://x.com/*', 'https://*.twimg.com/*'], // the site, and where its photos and videos are
  },
  instagram: {
    match: /^https:\/\/www\.instagram\.com\//i,
    page: 'sites/instagram-page.js',
    files: ['dedupe.js', 'sites/instagram-post.js', 'sites/instagram.js', 'content.js'],
    pages: ['https://www.instagram.com/*'],
    access: ['https://www.instagram.com/*', 'https://*.cdninstagram.com/*', 'https://*.fbcdn.net/*'],
  },
  youtube: {
    match: /^https?:\/\/(?:[\w-]+\.)*youtube\.com\//i,
    // No page probe: sites/youtube.js reads the cards, and youtube-formats.js asks YouTube for streams.
    files: ['dedupe.js', 'sites/youtube.js', 'content.js'],
    pages: ['https://*.youtube.com/*'],
    access: ['https://*.youtube.com/*', 'https://*.googlevideo.com/*', 'https://i.ytimg.com/*'],
  },
};
const siteOf = (url) => Object.values(SITES).find((s) => s.match.test(url || ''));
const CONCURRENCY = 4;

// YouTube's player service refuses requests that come from an extension address (Origin:
// chrome-extension://… gives a 403). So the format lookup runs in an open YouTube tab, same-origin
// and without browser cookies (non-web clients reject signed-in cookies with HTTP 400). If no
// YouTube tab is open, one is opened quietly for the batch.
const YOUTUBE_TAB = /^https?:\/\/(?:[\w-]+\.)*youtube\.com\//i;
let tempYouTubeTab = null;
let tempYouTubeTabId = null;
let ytOps = 0; // active non-batch YouTube lookups (search / preview / full-song save)
async function findYouTubeTab(preferId) {
  // Skip discarded/sleeping tabs: Cra suspends inactive tabs and sendMessage can hang on them.
  const ok = (t) => t && t.id != null && !t.discarded && YOUTUBE_TAB.test(t.url || t.pendingUrl || '');
  if (preferId != null) {
    const tab = await chrome.tabs.get(preferId).catch(() => null);
    if (ok(tab)) return tab;
  }
  const tabs = (await chrome.tabs.query({ url: 'https://*.youtube.com/*' }).catch(() => [])).filter(ok);
  return tabs.find((t) => t.active && t.status === 'complete') || tabs.find((t) => t.status === 'complete') || tabs[0] || null;
}
async function waitForTab(id, ms = 20000) {
  const until = Date.now() + ms;
  for (;;) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) throw new Error('The YouTube tab closed');
    if (tab.status === 'complete') {
      await new Promise((r) => setTimeout(r, 150));
      return tab;
    }
    if (Date.now() > until) throw new Error('YouTube took too long to open');
    await new Promise((r) => setTimeout(r, 200));
  }
}
function getTempYouTubeTab() {
  if (!tempYouTubeTab) {
    tempYouTubeTab = (async () => {
      const tab = await chrome.tabs.create({ url: 'https://www.youtube.com/', active: false });
      tempYouTubeTabId = tab.id;
      return waitForTab(tab.id);
    })();
  }
  return tempYouTubeTab;
}
async function closeTempYouTubeTab() {
  const job = tempYouTubeTab;
  const knownId = tempYouTubeTabId;
  tempYouTubeTab = null;
  // Wait for a tab that is still being created too, so the last batch can't leave one behind.
  if (job) await job.catch(() => null);
  const id = tempYouTubeTabId ?? knownId;
  tempYouTubeTabId = null;
  if (id != null) await chrome.tabs.remove(id).catch(() => {});
}
async function withYouTubeOp(fn) {
  ytOps++;
  try {
    return await fn();
  } finally {
    if (!--ytOps && !batches) await closeTempYouTubeTab().catch(() => {});
  }
}
function sendTabMessage(tabId, msg, ms = 12000) {
  return Promise.race([
    chrome.tabs.sendMessage(tabId, msg).catch(() => null),
    new Promise((r) => setTimeout(() => r(null), ms)),
  ]);
}
async function sendToYouTubeTab(tabId, msg) {
  let res = await sendTabMessage(tabId, msg, 12000);
  if (!res) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab && !tab.discarded) await injectInto(tab).catch(() => {});
    res = await sendTabMessage(tabId, msg, 12000);
  }
  if (!res) throw new Error('Could not reach the YouTube tab');
  if (!res.ok) throw new Error(res.error || 'YouTube did not answer');
  return res.data;
}
async function runOnYouTubeTab(msg, preferTabId) {
  let tab = await findYouTubeTab(preferTabId);
  let made = false;
  if (!tab) {
    tab = await getTempYouTubeTab();
    made = true;
  }
  try {
    return await sendToYouTubeTab(tab.id, msg);
  } catch (err) {
    if (made) throw err;
    // The tab may have navigated away or closed: try another open one, then a quiet one.
    const other = (await chrome.tabs.query({ url: 'https://*.youtube.com/*' }).catch(() => [])).find(
      (t) => t.id !== tab.id && !t.discarded && YOUTUBE_TAB.test(t.url || t.pendingUrl || '')
    );
    if (other) {
      try {
        return await sendToYouTubeTab(other.id, msg);
      } catch (_) {}
    }
    const temp = await getTempYouTubeTab();
    return sendToYouTubeTab(temp.id, msg);
  }
}
function fetchYouTubePlayer(videoId, body, context) {
  return runOnYouTubeTab(
    {
      type: 'pinpick:yt-player',
      videoId,
      body,
      headers: context && context.headers,
      credentials: (context && context.credentials) || 'omit',
    },
    context && context.tabId
  );
}
function searchYouTubeTransport(body, context) {
  return runOnYouTubeTab(
    {
      type: 'pinpick:yt-search',
      body,
      credentials: (context && context.credentials) || 'omit',
    },
    context && context.tabId
  );
}
PinpickYouTube.setTransport(fetchYouTubePlayer);
PinpickYouTube.setSearchTransport(searchYouTubeTransport);

// ============================================================================
// Toggle select mode
// ============================================================================

async function injectInto(tab) {
  const site = siteOf(tab.url);
  const target = { tabId: tab.id };
  if (site.page) await chrome.scripting.executeScript({ target, files: [site.page], world: 'MAIN' }).catch(() => {});
  await chrome.scripting.executeScript({ target, files: site.files });
}

async function toggle(tab) {
  if (!tab || tab.id == null) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'pinpick:toggle' });
    return;
  } catch (_) {
    // No (live) content script yet, e.g. the tab was open before install or an update.
  }
  if (siteOf(tab.url)) {
    try {
      await injectInto(tab);
      await chrome.tabs.sendMessage(tab.id, { type: 'pinpick:toggle' });
    } catch (err) {
      console.warn('Pinpick: could not start on this tab', err);
    }
  } else {
    chrome.tabs.create({ url: 'https://www.pinterest.com/' });
  }
}

chrome.action.onClicked.addListener(toggle);

// Run on exactly the optional sites the browser gives access to. Browsers forget these scripts when
// an extension updates, so this also runs at every start.
let syncing = Promise.resolve();
function syncSites() {
  syncing = syncing.then(async () => {
    const registered = await chrome.scripting.getRegisteredContentScripts();
    const byId = new Map(registered.map((s) => [s.id, s]));
    for (const [id, site] of Object.entries(SITES)) {
      if (!site.access) continue;
      const allowed = await chrome.permissions.contains({ origins: site.access });
      const ids = site.page ? [`${id}-page`, `${id}-content`] : [`${id}-content`];
      const there = ids.filter((x) => byId.has(x));
      const contentScript = byId.get(`${id}-content`);
      const filesMatch = contentScript && Array.isArray(contentScript.js) && contentScript.js.join('\0') === site.files.join('\0');
      if (allowed && there.length === ids.length && filesMatch) continue;
      if (there.length) await chrome.scripting.unregisterContentScripts({ ids: there });
      if (!allowed) continue;
      const common = { matches: site.pages, runAt: 'document_idle', persistAcrossSessions: true };
      const scripts = [];
      if (site.page) scripts.push({ ...common, id: ids[0], js: [site.page], world: 'MAIN' });
      scripts.push({ ...common, id: ids[site.page ? 1 : 0], js: site.files });
      await chrome.scripting.registerContentScripts(scripts);
    }
  }).catch((err) => note('sites', `couldn't switch: ${err && err.message}`));
  return syncing;
}
syncSites();

chrome.permissions.onAdded.addListener(async () => {
  await syncSites();
  // Start in tabs that are already open, so nothing needs a reload.
  for (const tab of await chrome.tabs.query({})) {
    const site = siteOf(tab.url);
    if (site && site.access) injectInto(tab).catch(() => {});
  }
});
chrome.permissions.onRemoved.addListener(async () => {
  await syncSites();
  for (const [id, site] of Object.entries(SITES)) {
    if (!site.access || (await chrome.permissions.contains({ origins: site.access }))) continue;
    for (const tab of await chrome.tabs.query({})) chrome.tabs.sendMessage(tab.id, { type: 'pinpick:site-off', site: id }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-select') return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  toggle(tab);
});

// ============================================================================
// Badge = number of picks waiting
// ============================================================================

async function updateBadge() {
  const { pinpickTray = [] } = await chrome.storage.local.get('pinpickTray');
  const n = pinpickTray.length;
  chrome.action.setBadgeBackgroundColor({ color: '#0A84FF' });
  chrome.action.setBadgeText({ text: n ? String(n) : '' });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.pinpickTray) updateBadge();
});
chrome.runtime.onStartup.addListener(() => {
  updateBadge();
  ensureSavedIndexBackfill().catch(() => {});
});

// ============================================================================
// Self-update for an unpacked install: when the files in the extension folder change
// (new version number in manifest.json), reload and re-attach to open tabs.
// ============================================================================

const RUNNING_VERSION = chrome.runtime.getManifest().version;

async function checkForNewFiles() {
  try {
    if ('update_url' in chrome.runtime.getManifest()) return; // store installs update themselves
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const onDisk = (await res.json()).version;
    if (onDisk && onDisk !== RUNNING_VERSION) {
      console.log(`Pinpick: updating ${RUNNING_VERSION} → ${onDisk}`);
      chrome.runtime.reload();
    }
  } catch (_) {
    /* manifest mid-write or unreadable; try again next time */
  }
}

chrome.alarms.create('pinpick-update-check', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'pinpick-update-check') checkForNewFiles();
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  updateBadge();
  ensureSavedIndexBackfill().catch(() => {});
  // Learn again whether this browser keeps folders: Cra dropped them until 1.0.3.
  if (reason === 'update') chrome.storage.local.remove('pinpickFlat').catch(() => {});
  // Is the browser still pointed at a Pinpick folder from before?
  if (reason === 'update') {
    chrome.downloads.search({ orderBy: ['-startTime'], limit: 20 }).then((ds) => learnFollows(ds.find((d) => !d.byExtensionId))).catch(() => {});
  }
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'pinpick-folder', title: 'Open your picks folder', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'pinpick-history', title: 'Recent saves', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'pinpick-sounds', title: 'Sounds', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'pinpick-settings', title: 'Settings…', contexts: ['action'] });
  });
  // New users start on the settings page, which shows where files will go.
  if (reason === 'install') openSettings();
  // Re-attach to tabs that were already open, so nothing needs a manual reload.
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (siteOf(tab.url)) injectInto(tab).catch(() => {});
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'pinpick-folder') {
    folderStatus().then((f) =>
      f.has
        ? openSettings('folder', tab)
        : reveal(null).then((via) => note('folder (icon menu)', via))
    );
  }
  if (info.menuItemId === 'pinpick-history') openHistory(tab);
  if (info.menuItemId === 'pinpick-sounds') openSounds(tab);
  if (info.menuItemId === 'pinpick-settings') openSettings('', tab);
});

// ============================================================================
// The settings page: one tab, always brought to you
// ============================================================================

const SETTINGS_URL = chrome.runtime.getURL('options.html');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Is a settings page really on screen? It answers only while visible.
async function settingsVisible(section) {
  for (let i = 0; i < 6; i++) {
    await wait(i === 0 ? 40 : 100);
    const res = await chrome.runtime.sendMessage({ type: 'pinpick:settings-visible', section }).catch(() => null);
    if (res && res.visible) return true;
  }
  return false;
}

// Go to the settings tab if it's open, else open it right next to the current tab. Some browsers
// (Cra, when that tab is in another space) accept "switch to this tab" and show nothing, so check,
// and if it didn't come up, move it here: open a new one and close the old. Settings save as you go,
// so nothing is lost.
async function openSettings(section = '', fromTab = null) {
  const open = (await chrome.tabs.query({}).catch(() => [])).filter((t) => (t.url || t.pendingUrl || '').startsWith(SETTINGS_URL));
  if (open.length) {
    const [tab] = open;
    try {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch (_) {}
    if (await settingsVisible(section)) return;
  }
  let near = fromTab;
  if (!near || near.id == null) [near] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  const url = SETTINGS_URL + (section ? `#${section}` : '');
  const beside = near && near.index >= 0 ? { windowId: near.windowId, index: near.index + 1 } : {};
  await chrome.tabs.create({ url, active: true, ...beside }).catch(() => chrome.tabs.create({ url }));
  if (open.length) chrome.tabs.remove(open.map((t) => t.id)).catch(() => {});
}

// ============================================================================
// Messages from the page
// ============================================================================

let lastDownloadId = null;
const activeBatches = new Map(); // tabKey -> Set<{ controller, downloads: Set<number>, jobs: Set<string> }>
const batchOfSignal = new WeakMap(); // AbortSignal -> batch

function abortError() {
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  return err;
}
const isAbortError = (err) => !!(err && (err.name === 'AbortError' || /^Cancelled$/i.test(err.message || '')));
function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}
const isSizeLimit = (err) => /over 550 MB/i.test(String((err && err.message) || err || ''));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || msg.target === 'pinpick-offscreen') return;

  if (msg.type === 'pinpick:download') {
    saveAll(msg, sender.tab && sender.tab.id).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  if (msg.type === 'pinpick:cancel') {
    (async () => {
      const key = sender.tab && sender.tab.id != null ? String(sender.tab.id) : null;
      const tabBatches = key ? activeBatches.get(key) : null;
      const toStop = tabBatches ? [...tabBatches] : [];
      const downloadIds = [];
      const jobs = [];
      for (const b of toStop) {
        for (const id of b.downloads) downloadIds.push(id);
        for (const job of b.jobs) jobs.push(job);
      }
      for (const b of toStop) b.controller.abort();
      if (jobs.length) {
        chrome.runtime.sendMessage({ target: 'pinpick-offscreen', type: 'cancel-jobs', jobs }).catch(() => {});
      }
      await Promise.all(downloadIds.map((id) => chrome.downloads.cancel(id).catch(() => {})));
      const inFlight = downloadIds.length + jobs.length;
      await note('cancelled', inFlight ? `stopped (${inFlight} in flight)` : 'stopped');
      return { ok: true };
    })().then(sendResponse, () => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'pinpick:preview') {
    resolveVideo(msg.item, { preview: true }).then(
      (r) => sendResponse({ url: r ? r.url : null }),
      () => sendResponse({ url: null })
    );
    return true;
  }

  if (msg.type === 'pinpick:reveal' && msg.from === 'folder') {
    // A folder chosen on the settings page: browsers never tell extensions where it is, so it
    // can't be opened in Finder. The page says which folder it is instead.
    folderStatus().then((f) => {
      if (!f.has) return false;
      note('folder button', 'chosen folder');
      sendResponse({ via: 'chosen folder', name: f.name, permission: f.permission });
      return true;
    }).then((handled) => {
      if (handled) return;
      reveal(null).then(
        (via) => (note(`folder button (${msg.how || 'click'})`, via), sendResponse({ via })),
        () => sendResponse({ via: 'failed' })
      );
    });
    return true;
  }

  if (msg.type === 'pinpick:settings') {
    openSettings(/^[a-z]+$/.test(msg.section || '') ? msg.section : '', sender.tab);
    return;
  }

  // A small copy of a pick's picture, for the list of picks on another site.
  if (msg.type === 'pinpick:thumb') {
    (async () => {
      if (!/^https:\/\/(?:[\w-]+\.)+(?:pinimg\.com|twimg\.com|cdninstagram\.com|fbcdn\.net|ytimg\.com)\//.test(msg.url || '')) return {};
      const res = await fetch(msg.url, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !/^image\//.test(type)) return {};
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > 3e6) return {};
      let bin = '';
      for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return { data: `data:${type};base64,${btoa(bin)}` };
    })().then(sendResponse, () => sendResponse({}));
    return true;
  }

  // The Sounds page plays a reel so Shazam can listen: its video, from the post's public page.
  if (msg.type === 'pinpick:hear') {
    publicPost(((msg.link || '').match(/\/p\/([\w-]+)/) || [])[1]).then(
      (post) => sendResponse({ url: ((post && post.slides.find((s) => s.videoUrl)) || {}).videoUrl || null }),
      () => sendResponse({ url: null })
    );
    return true;
  }

  if (msg.type === 'pinpick:sounds') {
    openSounds(sender.tab, msg.soundId || '');
    return;
  }

  if (msg.type === 'pinpick:open-history') {
    openHistory(sender.tab);
    return;
  }

  // Full-song YouTube search, preview, save and guided handoff from the Sounds page or Instagram bar.
  if (msg.type === 'pinpick:yt-song-search') {
    withYouTubeOp(async () => {
      const q = String(msg.query || [msg.title, msg.artist, 'official audio'].filter(Boolean).join(' ')).trim();
      const raw = await PinpickYouTube.search(q, { tabId: sender.tab && sender.tab.id });
      const results = PinpickYouTube.rankSongMatches(raw, { title: msg.title, artist: msg.artist, ms: msg.ms }, 5);
      return { ok: true, query: q, results };
    }).then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  }

  if (msg.type === 'pinpick:yt-song-preview') {
    withYouTubeOp(async () => {
      const info = await PinpickYouTube.player(msg.videoId, { tabId: sender.tab && sender.tab.id, prefer: 'IOS_PRODUCER' });
      const audio = PinpickYouTube.pickAudio(info);
      if (!audio) throw new Error('No audio stream found for this video');
      return { ok: true, url: audio.url };
    }).then(sendResponse, (err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  }

  if (msg.type === 'pinpick:yt-song-save') {
    saveSongFromYouTube(msg, sender.tab && sender.tab.id).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  if (msg.type === 'pinpick:yt-url-mp3') {
    saveUrlFromYouTube(msg, sender.tab && sender.tab.id).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  if (msg.type === 'pinpick:yt-handoff') {
    openYouTubeHandoff(msg, sender.tab).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  // For the bar's menu: the folder the user chose, even while Downloads is in use.
  if (msg.type === 'pinpick:chosen-folder') {
    folderForMenu().then(sendResponse);
    return true;
  }

  // From the offscreen page, while it fetches a pick.
  if (msg.type === 'pinpick:bytes') {
    const onBytes = byteJobs.get(msg.job);
    if (onBytes) onBytes(msg.got, msg.size);
    return;
  }

  if (msg.type === 'pinpick:reveal') {
    const isBatchReveal = msg.from === 'reveal';
    const targetId = isBatchReveal ? (msg.downloadId ?? lastDownloadId) : (msg.downloadId ?? null);
    const fromLabel = msg.from === 'folder' ? 'folder button' : msg.from || 'show-in-finder';
    const label = `${fromLabel} (${msg.how || 'click'}${msg.pageFocused === false ? ', page unfocused' : ''})`;
    reveal(targetId, {
      again: msg.how === 'focus click',
      expect: msg.expect || null,
      allowFallback: isBatchReveal,
    }).then(
      (via) => {
        note(label, via);
        sendResponse({ via });
      },
      (err) => {
        note('show-in-finder', 'failed: ' + err);
        sendResponse({ via: 'failed' });
      }
    );
    return true;
  }

  if (msg.type === 'pinpick:check-files') {
    checkSavedFiles().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: true })
    );
    return true;
  }

  if (msg.type === 'pinpick:dedupe-reset') {
    resetSavedIndex().then(sendResponse, (err) =>
      sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  if (msg.type === 'pinpick:dedupe-import') {
    importSavedIndex(msg.index).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  if (msg.type === 'pinpick:note') note(String(msg.event || 'page').slice(0, 60), String(msg.detail || '').slice(0, 300));

  if (msg.type === 'pinpick:hello') checkForNewFiles();
});

// ============================================================================
// Helpers
// ============================================================================

// A short local log (last 30 events) so a problem report can be checked instead of guessed.
async function note(event, detail) {
  try {
    const { pinpickLog = [] } = await chrome.storage.local.get('pinpickLog');
    pinpickLog.push({ at: new Date().toISOString(), event, detail });
    await chrome.storage.local.set({ pinpickLog: pinpickLog.slice(-30) });
  } catch (_) {}
}

const INVISIBLE = /[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g; // Chrome refuses file names with these
function sanitize(name, max = 80) {
  return (
    String(name || '')
      .replace(INVISIBLE, '')
      .replace(/[\\/:*?"<>|~\x00-\x1f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, max)
      .replace(/[\uD800-\uDBFF]$/, '') // half an emoji
      .trim() || 'Pins'
  );
}

async function headOk(url, signal) {
  throwIfAborted(signal);
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store', ...(signal ? { signal } : {}) });
    return res.ok;
  } catch (err) {
    if (isAbortError(err) || (signal && signal.aborted)) throw abortError();
    return false;
  }
}

async function getText(url, opts) {
  const signal = opts && opts.signal;
  throwIfAborted(signal);
  try {
    const res = await fetch(url, opts);
    return res.ok ? await res.text() : null;
  } catch (err) {
    if (isAbortError(err) || (signal && signal.aborted)) throw abortError();
    return null;
  }
}

const INSTAGRAM_FILE = /^https:\/\/[^/]+\.(?:cdninstagram\.com|fbcdn\.net)\//;
function extOf(url) {
  // Instagram converts on the way: …_n.webp?stp=dst-jpg_e35 is a JPEG.
  if (INSTAGRAM_FILE.test(url) && /[?&]stp=[^&]*dst-jpg/.test(url)) return 'jpg';
  // X puts the format in the address instead: /media/<key>?format=png&name=orig
  const m = url.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i) || url.match(/[?&]format=(\w+)/i);
  const ext = m ? m[1].toLowerCase() : 'jpg';
  if (ext === 'cmfv') return 'mp4';
  return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'mp4', 'mov', 'webm'].includes(ext) ? ext : 'jpg';
}

// ============================================================================
// Images: /236x/, /474x/, /736x/ … → /originals/
// ============================================================================

const SIZE_RE = /^(https?:\/\/i\.pinimg\.com\/)(\d+x\d*(?:_RS)?|originals)\/(.+)$/i;

function imageCandidates(src) {
  if (INSTAGRAM_FILE.test(src)) return [src]; // already the largest; its address is signed, so it can't be changed
  // X: the original upload, then the largest sizes it makes.
  if (/^https:\/\/pbs\.twimg\.com\/.*[?&]name=orig$/.test(src)) return ['orig', '4096x4096', 'large'].map((n) => src.replace(/orig$/, n));
  const m = src.match(SIZE_RE);
  if (!m) return [src];
  const [, base, , rest] = m;
  const extMatch = rest.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const stem = extMatch ? rest.slice(0, -extMatch[0].length) : rest;
  const exts = [ext, ...['jpg', 'png', 'webp', 'gif'].filter((e) => e !== ext)];
  return [...exts.map((e) => `${base}originals/${stem}.${e}`), `${base}736x/${rest}`, src];
}

async function resolveImage(src, signal) {
  throwIfAborted(signal);
  const urls = [...new Set(imageCandidates(src))];
  if (urls.length === 1) return src;
  for (const url of urls) {
    if (await headOk(url, signal)) return url;
  }
  return src;
}

// ============================================================================
// Videos
//   poster  i.pinimg.com/videos/thumbnails/originals/aa/bb/cc/<hash>.0000000.jpg
//   mp4     v1.pinimg.com/videos/{mc,iht}/{720p,expMp4}/aa/bb/cc/<hash>.mp4   older pins, sound included
//   stream  v1.pinimg.com/videos/{iht,mc}/hls/aa/bb/cc/<hash>.m3u8            newer pins: picture and sound
//           are separate single-file fragmented MP4s (…_720w.cmfv + …_audio.cmfa) that we merge.
// ============================================================================

function videoPathFrom(url) {
  if (!url) return null;
  const m = url.match(/\/([0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{16,})/i);
  return m ? m[1] : null;
}

// The one file a media playlist points at (null if it is split over many files).
async function singleFileOf(playlistUrl) {
  const text = await getText(playlistUrl);
  if (!text) return null;
  const files = new Set();
  for (const line of text.split(/\r?\n/)) {
    const map = line.match(/^#EXT-X-MAP:.*URI="([^"]+)"/);
    if (map) files.add(new URL(map[1], playlistUrl).href);
    else if (line && !line.startsWith('#')) files.add(new URL(line.trim(), playlistUrl).href);
  }
  if (files.size !== 1) return null;
  const [file] = files;
  return /\.(cmfv|cmfa|mp4|m4v|m4a)$/i.test(file) ? file : null;
}

async function fromHls(masterUrl, { preview = false } = {}) {
  const master = await getText(masterUrl);
  if (!master || !master.startsWith('#EXTM3U')) return null;
  const lines = master.split(/\r?\n/);

  // Video variants, best (or for previews: around 540px) first.
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const uri = (lines.slice(i + 1).find((l) => l && !l.startsWith('#')) || '').trim();
    if (!uri) continue;
    const res = lines[i].match(/RESOLUTION=(\d+)x(\d+)/);
    const pixels = res ? +res[1] * +res[2] : 0;
    const bw = +(lines[i].match(/BANDWIDTH=(\d+)/) || [0, 0])[1];
    const group = (lines[i].match(/AUDIO="([^"]+)"/) || [])[1];
    variants.push({ uri, pixels, bw, group, short: res ? Math.min(+res[1], +res[2]) : 0 });
  }
  if (!variants.length) return null;
  if (preview) variants.sort((a, b) => Math.abs(a.short - 540) - Math.abs(b.short - 540));
  else variants.sort((a, b) => b.pixels - a.pixels || b.bw - a.bw);

  let video = null;
  let chosen = null;
  for (const v of variants) {
    video = await singleFileOf(new URL(v.uri, masterUrl).href);
    if (video) {
      chosen = v;
      break;
    }
  }
  if (!video) return null;
  if (preview) return { url: video, kind: 'videoSilent' };

  // Matching audio track.
  const audioLines = lines.filter((l) => l.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/.test(l));
  const audioLine =
    audioLines.find((l) => chosen.group && l.includes(`GROUP-ID="${chosen.group}"`)) || audioLines[0];
  const audioUri = audioLine && (audioLine.match(/URI="([^"]+)"/) || [])[1];
  const audio = audioUri ? await singleFileOf(new URL(audioUri, masterUrl).href) : null;

  return audio ? { url: video, audioUrl: audio, kind: 'videoMux' } : { url: video, kind: 'videoSilent' };
}

async function videoFromPath(path, opts) {
  for (const p of ['mc/720p', 'iht/720p', 'mc/expMp4', 'iht/expMp4', '720p']) {
    const url = `https://v1.pinimg.com/videos/${p}/${path}.mp4`;
    if (await headOk(url)) return { url, kind: 'video' };
  }
  for (const p of ['iht/hls', 'mc/hls']) {
    const found = await fromHls(`https://v1.pinimg.com/videos/${p}/${path}.m3u8`, opts);
    if (found) return found;
  }
  return null;
}

const videoCache = new Map(); // key -> Promise<result|null>

function resolveVideo(item, opts = {}) {
  const path =
    videoPathFrom(item.videoUrl) ||
    videoPathFrom(item.poster) ||
    (/\/videos\//.test(item.src || '') && videoPathFrom(item.src));
  const key = `${opts.preview ? 'p' : 'd'}:${path || item.videoUrl || item.pinId || item.id}`;
  if (!videoCache.has(key)) {
    const job = findVideo(item, path, opts);
    videoCache.set(key, job);
    job.then(
      (r) => {
        if (!r) videoCache.delete(key);
      },
      () => videoCache.delete(key)
    );
  }
  return videoCache.get(key);
}

async function findVideo(item, path, opts) {
  // The site's own link is a ready-made MP4: use it as is (always so on X).
  if (item.videoUrl && /\.mp4(\?|$)/i.test(item.videoUrl) && (await headOk(item.videoUrl))) {
    return { url: item.videoUrl, kind: 'video' };
  }
  if (path) {
    const found = await videoFromPath(path, opts);
    if (found) return found;
  }
  // No poster to go on: read the pin's own page for its video address.
  if (item.pinId && /^\d+$/.test(item.pinId)) {
    const html = await getText(`https://www.pinterest.com/pin/${item.pinId}/`, { credentials: 'include' });
    if (html) {
      const clean = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
      const urls = clean.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\s\\<>]+?\.(?:mp4|m3u8)/gi) || [];
      const direct = urls.find((u) => /\.mp4$/i.test(u));
      if (direct && (await headOk(direct))) return { url: direct, kind: 'video' };
      const p = videoPathFrom(urls[0]);
      if (p) {
        const found = await videoFromPath(p, opts);
        if (found) return found;
      }
    }
  }
  return null;
}

// ============================================================================
// Merging picture + sound (in the offscreen helper page)
// ============================================================================

let offscreenReady = null;
function ensureOffscreen() {
  if (!chrome.offscreen) return Promise.reject(new Error('offscreen API unavailable'));
  if (!offscreenReady) {
    offscreenReady = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: ['BLOBS'],
        justification: 'Merge the video and audio of a video into one MP4, encode a video’s sound as MP3, and save picks into the folder chosen in settings.',
      })
      .catch((err) => {
        if (!/single offscreen/i.test(String(err && err.message))) {
          offscreenReady = null;
          throw err;
        }
      });
  }
  return offscreenReady;
}

// Fetches running in the offscreen page: job -> onBytes(got, size).
const byteJobs = new Map();
let lastJob = 0;
async function askWithProgress(msg, onBytes, signal) {
  throwIfAborted(signal);
  const job = `${Date.now()}-${++lastJob}`;
  const batch = signal ? batchOfSignal.get(signal) : null;
  if (batch) batch.jobs.add(job);
  if (onBytes) byteJobs.set(job, onBytes);
  try {
    const res = await chrome.runtime.sendMessage({ target: 'pinpick-offscreen', job, ...msg });
    if ((res && res.aborted) || (signal && signal.aborted)) throw abortError();
    return res;
  } finally {
    byteJobs.delete(job);
    if (batch) batch.jobs.delete(job);
  }
}

async function muxToBlobUrl(videoUrl, audioUrl, onBytes, signal) {
  await ensureOffscreen();
  const res = await askWithProgress({ type: 'mux', videoUrl, audioUrl }, onBytes, signal);
  if (!res || !res.ok) throw new Error((res && res.error) || 'merge failed');
  return res.url;
}

async function mp3ToBlobUrl(url, bitrate, onBytes, meta, signal) {
  await ensureOffscreen();
  const res = await askWithProgress({ type: 'mp3', url, bitrate, meta }, onBytes, signal);
  if (!res || !res.ok) throw new Error((res && res.error) || 'could not make the MP3');
  return res.url;
}

// Where picks go right now: the chosen folder if there is one and it's in use, else { has: false }
// for Downloads. Switching to Downloads keeps the chosen folder, so switching back is one tap.
async function folderStatus() {
  const { place } = await getSettings();
  return place === 'downloads' || (await chosenIsDownloads()) ? { has: false } : chosenFolder();
}

// Somebody can choose the very folder Pinpick already makes in Downloads. Then both locations are one
// place, and Downloads is the better way in: Show in Finder works. Browsers don't say where a chosen
// folder is, so Pinpick finds out by looking for a file it has just downloaded (learnIfSame).
async function chosenIsDownloads() {
  const { pinpickSame, pinpickFlat } = await chrome.storage.local.get(['pinpickSame', 'pinpickFlat']);
  return !!pinpickSame && !pinpickFlat && pinpickSame === rootPath((await getSettings()).root);
}
async function look(ask) {
  try {
    await ensureOffscreen();
    return (await chrome.runtime.sendMessage({ target: 'pinpick-offscreen', type: 'folder-look', ...ask })) || {};
  } catch (_) {
    return {};
  }
}
const lastPart = (path) => path.split('/').pop();
const sameName = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

async function learnIfSame(id, root, parts) {
  const chosen = await chosenFolder();
  if (!chosen.has || !sameName(chosen.name, lastPart(root)) || (await chosenIsDownloads())) return;
  const [d] = await chrome.downloads.search({ id });
  if (!d || !d.filename) return;
  const { same } = await look({ parts, holds: { name: d.filename.split(/[\\/]/).pop(), size: d.fileSize } });
  if (!same) return;
  await chrome.storage.local.set({ pinpickSame: root });
  note('location', 'the chosen folder is the one in Downloads');
}

// For the bar's menu: the chosen folder, and the folders already there to collect into.
async function folderForMenu() {
  const chosen = await chosenFolder();
  if (!chosen.has) return chosen;
  const settings = await getSettings();
  const { root, place } = settings;
  const same = await chosenIsDownloads();
  const twin = sameName(chosen.name, lastPart(rootPath(root)));
  const needsFolderSync = !!(chosen.has && same && chosen.permission !== 'granted');
  if (chosen.permission !== 'granted' || (place === 'downloads' && !twin)) return { ...chosen, same, needsFolderSync };
  const { folders } = await look({});
  if (!folders) return { ...chosen, same, needsFolderSync };
  if (twin) await rememberTops(Object.fromEntries(folders.map((f) => [`${rootPath(root)}/${f.name}`, f.top])));
  const skip = Object.keys(OWN_ROOT).map((site) => ownRoot(site, settings).split('/')[0]);
  return { ...chosen, same, needsFolderSync, folders: folders.map((f) => f.name).filter((n) => !skip.some((x) => sameName(n, x)) && !/\d{4}-\d{2}-\d{2}$/.test(n)) };
}

// ============================================================================
// Numbers: new picks carry on from the highest number already in their folder
// ============================================================================

// The highest number Pinpick knows of in each Downloads folder, for when it can't look inside.
async function rememberTops(tops) {
  const { pinpickTops = {} } = await chrome.storage.local.get('pinpickTops');
  for (const [dir, top] of Object.entries(tops)) pinpickTops[dir.toLowerCase()] = top;
  await chrome.storage.local.set({ pinpickTops });
}

async function highestInDownloads(dir, label, flat) {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const place = flat ? `${esc(label)} – ` : `${dir.split('/').map(esc).join('[/\\\\]')}[/\\\\]`;
  const found = await chrome.downloads.search({ filenameRegex: `(?i)[/\\\\]${place}\\d+[ _][^/\\\\]*$`, state: 'complete', limit: 0 }).catch(() => []);
  const names = found.filter((d) => d.exists !== false).map((d) => d.filename.split(/[\\/]/).pop());
  return PinpickNames.highest(flat ? names.map((n) => n.slice(label.length + 3)) : names);
}

// Numbers handed to batches still being saved (two tabs can save into one folder at once).
const handedOut = new Map(); // dir -> highest number
let batches = 0;
let numbering = Promise.resolve();
function takeNumbers(dir, count, opts) {
  const job = numbering.then(async () => {
    const top = Math.max(await highestIn(dir, opts), handedOut.get(dir.toLowerCase()) || 0);
    handedOut.set(dir.toLowerCase(), top + count);
    if (!opts.useFolder) await rememberTops({ [dir]: top + count });
    return top;
  });
  numbering = job.catch(() => {});
  return job;
}
async function highestIn(dir, { parts, label, flat, useFolder, twin }) {
  const seen = useFolder || twin ? (await look({ parts })).top : null;
  if (useFolder) return seen || 0;
  if (seen != null && (await chosenIsDownloads())) return seen;
  const saved = await highestInDownloads(dir, label, flat);
  if (seen != null) return Math.max(seen, saved);
  const { pinpickTops = {} } = await chrome.storage.local.get('pinpickTops');
  return Math.max(saved, pinpickTops[dir.toLowerCase()] || 0);
}

// The folder chosen on the settings page, if any: { has, name, permission }.
async function chosenFolder() {
  try {
    await ensureOffscreen();
    const res = await chrome.runtime.sendMessage({ target: 'pinpick-offscreen', type: 'folder-status' });
    return res && typeof res.has === 'boolean' ? res : { has: false };
  } catch (_) {
    return { has: false };
  }
}

const isStreamRefused = (err) => /HTTP 40[13]\b|SERVER_FORBIDDEN|download interrupted/i.test(String((err && err.message) || err || ''));

async function saveToFolder(item, media, { retryClient = false, signal } = {}) {
  throwIfAborted(signal);
  await ensureOffscreen();
  const merge = media.kind === 'videoMux';
  const mp3 = media.kind === 'audioMp3';
  const ext = merge ? 'mp4' : mp3 ? 'mp3' : media.ext || extOf(media.url);
  const file = `${item.leaf}.${ext}`;
  const ask = (audioUrl, url = media.url) =>
    askWithProgress(
      {
        type: 'folder-save',
        parts: item.parts,
        name: file,
        url,
        audioUrl,
        ...(mp3 ? { mp3Bitrate: media.bitrate, meta: media.meta } : {}),
      },
      item.onBytes,
      signal
    );
  let res = await ask(merge ? media.audioUrl : undefined);
  let kind = merge ? 'video' : mp3 ? 'mp3' : media.kind;
  if (res && !res.ok && isSizeLimit(res.error)) {
    throw Object.assign(new Error(res.error), { code: res.code });
  }
  if (retryClient && res && !res.ok && isStreamRefused(res.error)) {
    throw Object.assign(new Error(res.error), { code: res.code });
  }
  if (merge && res && !res.ok && res.code !== 'permission') {
    if (media.fallback && media.fallback.url) {
      console.warn('Pinpick: could not add sound, saving the video with sound it came with', res.error);
      res = await ask(undefined, media.fallback.url);
      kind = 'video';
    }
    if (res && !res.ok && res.code !== 'permission') {
      console.warn('Pinpick: could not add sound, saving picture only', res.error);
      res = await ask(undefined);
      kind = 'videoSilent';
    }
  }
  if (!res || !res.ok) throw Object.assign(new Error((res && res.error) || 'could not save into the folder'), { code: res && res.code });
  return { kind, id: null, inFolder: null, path: res.path, file };
}

const blobDownloads = new Map(); // downloadId -> blob URL

async function startTrackedDownload(opts, signal) {
  throwIfAborted(signal);
  const id = await chrome.downloads.download(opts);
  const batch = signal ? batchOfSignal.get(signal) : null;
  if (batch) batch.downloads.add(id);
  if (signal && signal.aborted) {
    chrome.downloads.cancel(id).catch(() => {});
    if (batch) batch.downloads.delete(id);
    throw abortError();
  }
  return id;
}

// chrome.downloads.download() resolves when a download *starts*. Wait until it is on disk,
// so progress is honest and "Show in Finder" has a finished file to point at.
// Gives up only when nothing has arrived for ten minutes.
function waitForDownload(id, onBytes, stallMs = 10 * 60 * 1000, signal = null) {
  return new Promise((resolve, reject) => {
    let timer = null;
    let got = -1;
    let movedAt = Date.now();
    let settled = false;
    const onAbort = () => {
      chrome.downloads.cancel(id).catch(() => {});
      finish('aborted');
    };
    const finish = (state, detail) => {
      if (settled) return;
      settled = true;
      chrome.downloads.onChanged.removeListener(onChanged);
      if (signal) signal.removeEventListener('abort', onAbort);
      const batch = signal ? batchOfSignal.get(signal) : null;
      if (batch) batch.downloads.delete(id);
      clearInterval(timer);
      if (state === 'complete') return resolve(id);
      if (state === 'aborted' || (signal && signal.aborted)) return reject(abortError());
      if (detail) return reject(new Error(`download ${state} (${detail})`));
      chrome.downloads.search({ id }).then(
        ([d]) => reject(new Error(`download ${state}${d && d.error ? ` (${d.error})` : ''}`)),
        () => reject(new Error(`download ${state}`))
      );
    };
    if (signal && signal.aborted) {
      onAbort();
      return;
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const onChanged = (delta) => {
      if (delta.id === id && delta.state && delta.state.current !== 'in_progress') {
        finish(delta.state.current, delta.error && delta.error.current);
      }
    };
    chrome.downloads.onChanged.addListener(onChanged);
    const check = async () => {
      const [d] = await chrome.downloads.search({ id }).catch(() => []);
      if (d && d.state !== 'in_progress') return finish(d.state, d.error);
      if (d && d.bytesReceived !== got) {
        got = d.bytesReceived;
        movedAt = Date.now();
        if (onBytes) onBytes(got, Math.max(0, d.totalBytes));
      } else if (Date.now() - movedAt > stallMs) finish('timed out');
    };
    timer = setInterval(check, 250);
    check();
  });
}

const isOwnCompleteDownload = (d) =>
  !!(d && d.byExtensionId === chrome.runtime.id && d.state === 'complete' && d.exists !== false);

function matchesFileName(baseLow, wantFile) {
  const wantLow = wantFile.toLowerCase();
  if (baseLow === wantLow) return true;
  const dot = wantLow.lastIndexOf('.');
  const stem = dot > 0 ? wantLow.slice(0, dot) : wantLow;
  const ext = dot > 0 ? wantLow.slice(dot) : '';
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${esc(stem)} \\(\\d+\\)${esc(ext)}$`, 'i').test(baseLow);
}

function matchesExpectedFile(filename, expect) {
  if (!expect || typeof expect !== 'object') return true;
  const wantFile = String(expect.file || '').trim();
  const wantFolderRaw = String(expect.folder || '').trim();
  if (!wantFile && !wantFolderRaw) return true;
  const norm = String(filename || '').replace(/\\/g, '/');
  const parts = norm.split('/').filter(Boolean);
  if (!parts.length) return false;
  const baseLow = parts.pop().toLowerCase();
  const parentParts = parts.map((p) => p.toLowerCase());
  const folderParts = wantFolderRaw
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const wantLeaf = folderParts.length ? folderParts[folderParts.length - 1] : '';
  const wantLeafClean = wantLeaf ? sanitize(wantLeaf, 60).toLowerCase() : '';

  const fileOk = !wantFile || matchesFileName(baseLow, wantFile);
  const folderOk = !wantLeaf || parentParts.includes(wantLeaf) || (wantLeafClean && parentParts.includes(wantLeafClean));
  if (fileOk && folderOk) return true;
  // Browsers that drop subfolders prefix the file name with "<folder> – ".
  if (wantLeaf && wantFile) {
    for (const prefix of [wantLeaf, wantLeafClean]) {
      if (prefix && baseLow.startsWith(`${prefix} – `) && matchesFileName(baseLow.slice(prefix.length + 3), wantFile)) {
        return true;
      }
    }
  }
  return false;
}

async function findOwnDownloadByExpect(expect) {
  if (!expect || (!expect.file && !expect.folder)) return null;
  const all = await chrome.downloads
    .search({ state: 'complete', exists: true, orderBy: ['-endTime'], limit: 2000 })
    .catch(() => []);
  return all.find((d) => isOwnCompleteDownload(d) && d.filename && matchesExpectedFile(d.filename, expect)) || null;
}

// Show a saved file in Finder. When a specific file is asked for (an id or expected name/folder),
// verify it belongs to Pinpick and never fall back to an unrelated pick unless allowFallback is set.
async function reveal(id, { again = false, expect = null, allowFallback = false } = {}) {
  const doShow = (target) => {
    const show = () => (target ? chrome.downloads.show(target.id) : chrome.downloads.showDefaultFolder());
    try {
      show();
      // After a focus-returning click, Dia can still cover Finder as it finishes the click.
      // Asking once more brings the same Finder window forward; it doesn't open a second one.
      if (again) setTimeout(() => { try { show(); } catch (_) {} }, 700);
    } catch (_) {
      return 'failed';
    }
    return target ? 'file' : 'download folder';
  };

  const hasExpect = !!(expect && (expect.file || expect.folder));

  if (id != null) {
    const [target] = await chrome.downloads.search({ id }).catch(() => []);
    if (isOwnCompleteDownload(target) && (!hasExpect || matchesExpectedFile(target.filename, expect))) {
      return doShow(target);
    }
    if (hasExpect) {
      const matched = await findOwnDownloadByExpect(expect);
      if (matched) return doShow(matched);
    }
    if (allowFallback) return doShow(await latestPinpickFile());
    return 'not found';
  }

  if (hasExpect) {
    const matched = await findOwnDownloadByExpect(expect);
    if (matched) return doShow(matched);
    if (allowFallback) return doShow(await latestPinpickFile());
    return 'not found';
  }

  return doShow(await latestPinpickFile());
}

async function latestPinpickFile() {
  const escaped = allRoots(await getSettings()).map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const found = await chrome.downloads
    .search({
      filenameRegex: `[/\\\\](?:${escaped})[/\\\\]`,
      state: 'complete',
      exists: true,
      orderBy: ['-endTime'],
      limit: 50,
    })
    .catch(() => []);
  const latest = found.find(isOwnCompleteDownload);
  if (latest) return latest;
  // Browsers that drop folders: the last file Pinpick saved.
  const { pinpickLastFile } = await chrome.storage.local.get('pinpickLastFile');
  if (pinpickLastFile == null) return null;
  const [last] = await chrome.downloads.search({ id: pinpickLastFile }).catch(() => []);
  return isOwnCompleteDownload(last) ? last : null;
}

// For the settings page: where the newest Pinpick file was saved.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'pinpick:latest') return;
  latestPinpickFile().then((d) => sendResponse({ path: d ? d.filename : null }), () => sendResponse({ path: null }));
  return true;
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!blobDownloads.has(delta.id) || !delta.state) return;
  if (delta.state.current === 'complete' || delta.state.current === 'interrupted') {
    chrome.runtime
      .sendMessage({ target: 'pinpick-offscreen', type: 'revoke', url: blobDownloads.get(delta.id) })
      .catch(() => {});
    blobDownloads.delete(delta.id);
  }
});

// ============================================================================
// Instagram: get picks ready, and keep the sounds they use
// ============================================================================

// Explore, Saved and some grids only load covers, and file addresses expire. For those picks, read the
// post's public page: without your login, so it isn't tied to your account, and one at a time.
const FRESH_FOR = 12 * 60 * 60 * 1000;
async function publicPost(code, signal) {
  throwIfAborted(signal);
  if (!/^[\w-]{6,40}$/.test(code || '')) return null;
  const timeout = AbortSignal.timeout(20000);
  const sig = signal && AbortSignal.any ? AbortSignal.any([timeout, signal]) : timeout;
  const html = await getText(`https://www.instagram.com/p/${code}/`, { credentials: 'omit', cache: 'no-store', headers: { accept: 'text/html' }, signal: sig });
  return html ? PinpickInstagram.fromHtml(html, code) : null;
}
async function readyInstagram(items, signal) {
  const out = [];
  let asked = 0;
  let missed = 0;
  for (const it of items) {
    if (signal && signal.aborted) break;
    if (it.site !== 'instagram' || it.soundUrl) {
      out.push(it);
      continue;
    }
    let item = it;
    const stale = !it.complete || Date.now() - (it.pickedAt || 0) > FRESH_FOR;
    if (stale || (it.isVideo && !it.sound)) {
      if (asked++) await wait(400);
      if (signal && signal.aborted) break;
      const post = await publicPost(it.code, signal).catch((err) => {
        if (isAbortError(err) || (signal && signal.aborted)) return null;
        return null;
      });
      if (signal && signal.aborted) break;
      if (post && post.complete) {
        const [first] = post.slides;
        item = { ...it, ...first, slides: post.slides.length > 1 ? post.slides : null, handle: post.handle || it.handle, text: post.text || it.text, sound: post.sound || it.sound };
      } else if (stale) missed++;
    }
    const { slides, ...rest } = item;
    // A carousel is one pick and several files.
    if (slides) slides.forEach((s, i) => out.push({ ...rest, ...s, id: `${it.id}-${i + 1}`, parentId: it.id, part: [i + 1, slides.length] }));
    else out.push(rest);
  }
  if (asked) note('instagram', `${asked} read from their public page${missed ? `, ${missed} couldn't be` : ''}`);
  return out;
}

// IOS_PRODUCER already serves itag 140 M4A and 1080p H.264 MP4 without hitting VISIONOS 403s.
const preferYouTubeClient = (settings) => {
  if (settings.ytFormat === 'mp3') return 'IOS_PRODUCER';
  if (settings.ytCompatible !== false) return 'IOS_PRODUCER';
  const q = parseInt(settings.ytVideoQuality, 10);
  return q && q <= 1080 ? 'IOS_PRODUCER' : '';
};

// YouTube picks: ask for each video's formats now, so missing names get filled before numbering
// and the batch downloads from the warm cache.
async function readyYouTube(items, tabId, signal) {
  const videos = items.filter((it) => it.site === 'youtube');
  if (!videos.length || (signal && signal.aborted)) return;
  const prefer = preferYouTubeClient(await getSettings());
  let ready = 0;
  let missed = 0;
  let firstErr = '';
  const queue = videos.slice();
  const worker = async () => {
    while (queue.length && !(signal && signal.aborted)) {
      const it = queue.shift();
      const id = PinpickYouTube.videoIdOf(it);
      if (!id) {
        missed++;
        if (!firstErr) firstErr = 'Not a YouTube video';
        continue;
      }
      try {
        const info = await PinpickYouTube.player(id, { tabId, prefer });
        if (signal && signal.aborted) break;
        ready++;
        const d = PinpickYouTube.details(info);
        if (d.title && !it.title) it.title = d.title;
        if (d.author) {
          if (!it.channel) it.channel = d.author;
          if (!it.handle) it.handle = d.author;
        }
        it.videoId = id;
      } catch (err) {
        if (signal && signal.aborted) break;
        missed++;
        if (!firstErr) firstErr = String((err && err.message) || err).slice(0, 140);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  note('youtube', `${ready} ready${missed ? `, ${missed} unavailable${firstErr ? ` (${firstErr})` : ''}` : ''}`);
}

// The Sounds page (sounds.html) lists these, newest first.
let keeping = Promise.resolve();
function keepSounds(saved) {
  const job = keeping.then(async () => {
    if (!saved.length) return 0;
    const { pinpickSounds: list = [] } = await chrome.storage.local.get('pinpickSounds');
    const byId = new Map(list.map((s) => [s.id, s]));
    const now = Date.now();
    const seen = new Set();
    for (const item of saved) {
      const { sound, link, handle, savedAs, folder, site, savedMp3 } = item;
      const old = byId.get(sound.id);
      const from = ((old && old.from) || []).filter((f) => f.link !== link);
      const entry = { link, handle, file: savedAs, folder: folder || '', at: now };
      byId.delete(sound.id);
      byId.set(sound.id, {
        ...sound,
        source: sound.source || (old && old.source) || site || 'instagram',
        named: old && old.named,
        vibe: old && old.vibe,
        noSong: old && old.noSong,
        match: old && old.match,
        savedMp3: savedMp3 || (old && old.savedMp3) || null,
        savedAt: now,
        from: [entry, ...from].slice(0, 20),
      });
      seen.add(sound.id);
    }
    const next = [...byId.values()].sort((a, b) => b.savedAt - a.savedAt).slice(0, 1000);
    await chrome.storage.local.set({ pinpickSounds: next });
    return seen.size;
  });
  keeping = job.catch(() => {});
  return job;
}

const HISTORY_LIMIT = 250;
let keepingHistory = Promise.resolve();
function keepHistory(entries) {
  const job = keepingHistory.then(async () => {
    const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean);
    if (!list.length) return 0;
    const { pinpickHistory = [] } = await chrome.storage.local.get('pinpickHistory');
    const next = [...list, ...pinpickHistory].slice(0, HISTORY_LIMIT);
    await chrome.storage.local.set({ pinpickHistory: next });
    return list.length;
  });
  keepingHistory = job.catch(() => {});
  return job;
}

// Persistent duplicate-protection index (pinpickSavedIndex) + one-time automatic backfill.
let savedIndexQueue = Promise.resolve();

function mergeBackfillEntry(idx, entry) {
  if (!entry || !Array.isArray(entry.keys) || !entry.record) return;
  for (const k of entry.keys) {
    const old = idx[k];
    if (!old || (Number(entry.record.at) || 0) >= (Number(old.at) || 0)) {
      idx[k] =
        old && old.downloadId != null && entry.record.downloadId == null
          ? { ...entry.record, downloadId: old.downloadId }
          : entry.record;
    } else if (old.downloadId == null && entry.record.downloadId != null) {
      idx[k] = { ...old, downloadId: entry.record.downloadId };
    }
  }
}

function ensureSavedIndexBackfill() {
  const job = savedIndexQueue.then(async () => {
    const stored = await chrome.storage.local.get([
      PinpickDedupe.STORAGE_KEY,
      'pinpickSavedIndexBackfilled',
      'pinpickHistory',
      'pinpickSounds',
    ]);
    if (stored.pinpickSavedIndexBackfilled) return;
    const existing =
      stored[PinpickDedupe.STORAGE_KEY] && typeof stored[PinpickDedupe.STORAGE_KEY] === 'object'
        ? stored[PinpickDedupe.STORAGE_KEY]
        : {};
    const incoming = {};
    const history = Array.isArray(stored.pinpickHistory) ? stored.pinpickHistory : [];
    for (const h of history) {
      mergeBackfillEntry(incoming, PinpickDedupe.fromHistory(h));
    }
    const sounds = Array.isArray(stored.pinpickSounds) ? stored.pinpickSounds : [];
    for (const s of sounds) {
      for (const entry of PinpickDedupe.fromSound(s)) {
        mergeBackfillEntry(incoming, entry);
      }
    }
    const downloads = await chrome.downloads.search({ state: 'complete', limit: 2000 }).catch(() => []);
    for (const d of downloads) {
      if (d && d.byExtensionId === chrome.runtime.id) {
        mergeBackfillEntry(incoming, PinpickDedupe.fromDownload(d));
      }
    }
    const idx = PinpickDedupe.prune(PinpickDedupe.merge(incoming, existing));
    await chrome.storage.local.set({
      [PinpickDedupe.STORAGE_KEY]: idx,
      pinpickSavedIndexBackfilled: 1,
    });
  });
  savedIndexQueue = job.catch(() => {});
  return job;
}

async function getSavedIndex() {
  await ensureSavedIndexBackfill();
  const stored = await chrome.storage.local.get(PinpickDedupe.STORAGE_KEY);
  const idx = stored[PinpickDedupe.STORAGE_KEY];
  return idx && typeof idx === 'object' ? idx : {};
}

function keepSavedIndex(entries) {
  const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean);
  if (!list.length) return Promise.resolve(0);
  const job = savedIndexQueue.then(async () => {
    const stored = await chrome.storage.local.get(PinpickDedupe.STORAGE_KEY);
    const raw = stored[PinpickDedupe.STORAGE_KEY];
    let idx = raw && typeof raw === 'object' ? { ...raw } : {};
    for (const entry of list) {
      if (!entry || !entry.item) continue;
      PinpickDedupe.recordInto(idx, entry.item, entry.info || {}, entry.opts || {});
    }
    idx = PinpickDedupe.prune(idx);
    await chrome.storage.local.set({ [PinpickDedupe.STORAGE_KEY]: idx });
    return list.length;
  });
  savedIndexQueue = job.catch(() => {});
  return job;
}

function resetSavedIndex() {
  const job = savedIndexQueue.then(async () => {
    await chrome.storage.local.set({
      [PinpickDedupe.STORAGE_KEY]: {},
      pinpickSavedIndexBackfilled: 1,
    });
    return { ok: true };
  });
  savedIndexQueue = job.catch(() => {});
  return job;
}

function importSavedIndex(incoming) {
  const job = savedIndexQueue.then(async () => {
    const stored = await chrome.storage.local.get(PinpickDedupe.STORAGE_KEY);
    const cur =
      stored[PinpickDedupe.STORAGE_KEY] && typeof stored[PinpickDedupe.STORAGE_KEY] === 'object'
        ? stored[PinpickDedupe.STORAGE_KEY]
        : {};
    const next = PinpickDedupe.merge(cur, incoming && typeof incoming === 'object' ? incoming : {}, {
      stripIncomingDownloadIds: true,
    });
    await chrome.storage.local.set({ [PinpickDedupe.STORAGE_KEY]: next });
    return { ok: true, index: next };
  });
  savedIndexQueue = job.catch(() => {});
  return job;
}

// Notes which saved files are gone, or back: downloadId -> exists. One write, however many files.
function applyFileStates(states) {
  if (!states.size) return Promise.resolve();
  const job = savedIndexQueue.then(async () => {
    const stored = await chrome.storage.local.get(PinpickDedupe.STORAGE_KEY);
    const raw = stored[PinpickDedupe.STORAGE_KEY];
    if (!raw || typeof raw !== 'object') return;
    let changed = false;
    const idx = { ...raw };
    for (const [k, rec] of Object.entries(idx)) {
      if (!rec || rec.downloadId == null || !states.has(rec.downloadId)) continue;
      const missing = !states.get(rec.downloadId);
      if (missing === (rec.missing === true)) continue;
      const { missing: _was, ...rest } = rec;
      idx[k] = missing ? { ...rest, missing: true } : rest;
      changed = true;
    }
    if (changed) await chrome.storage.local.set({ [PinpickDedupe.STORAGE_KEY]: idx });
  });
  savedIndexQueue = job.catch(() => {});
  return job;
}

// When you move a folder, the browser reports every file in it one by one. Gather those for a moment:
// each write rewrites the whole memory, sends it to every open tab, and holds up a save that's finishing.
const fileStates = new Map();
let fileStatesTimer = null;
let fileStatesSince = 0;
function noteFileState(downloadId, exists) {
  if (!fileStates.size) fileStatesSince = Date.now();
  fileStates.set(downloadId, exists);
  clearTimeout(fileStatesTimer);
  fileStatesTimer = setTimeout(() => {
    const states = new Map(fileStates);
    fileStates.clear();
    applyFileStates(states).catch(() => {});
  }, Date.now() - fileStatesSince > 2000 ? 0 : 300);
}

chrome.downloads.onChanged.addListener((delta) => {
  if (delta && delta.exists && typeof delta.exists.current === 'boolean') noteFileState(delta.id, delta.exists.current);
});

async function checkSavedFiles() {
  const downloads = await chrome.downloads.search({ state: 'complete', limit: 2000 }).catch(() => []);
  const mine = downloads.filter((d) => d && d.byExtensionId === chrome.runtime.id && typeof d.exists === 'boolean');
  await applyFileStates(new Map(mine.map((d) => [d.id, d.exists])));
}

async function isMissingRecord(dup) {
  if (!dup || typeof dup !== 'object') return false;
  if (dup.missing === true) return true;
  if (dup.downloadId != null) {
    const [d] = await chrome.downloads.search({ id: dup.downloadId }).catch(() => []);
    if (d && d.exists === false) {
      noteFileState(dup.downloadId, false);
      return true;
    }
  }
  return false;
}

function compactThumb(item) {
  const vid = item.site === 'youtube' ? PinpickYouTube.videoIdOf(item) : '';
  const urls = [item.smallSrc, item.poster, vid ? `https://i.ytimg.com/vi/${vid}/mqdefault.jpg` : '', item.src];
  for (const u of urls) {
    if (typeof u === 'string' && /^https:\/\//i.test(u)) return u;
  }
  return '';
}

function sourceLinkOf(item) {
  if (item.link) return item.link;
  if (item.pinId && /^\d+$/.test(String(item.pinId))) return `https://www.pinterest.com/pin/${item.pinId}/`;
  if (item.site === 'youtube') {
    const vid = PinpickYouTube.videoIdOf(item);
    if (vid) return `https://www.youtube.com/watch?v=${vid}`;
  }
  return item.page || '';
}

const SOUNDS_URL = chrome.runtime.getURL('sounds.html');
async function openSounds(near, soundId = '') {
  const hash = soundId ? `#get=${encodeURIComponent(soundId)}` : '';
  const url = SOUNDS_URL + hash;
  const old = (await chrome.tabs.query({}).catch(() => [])).filter((t) => (t.url || t.pendingUrl || '').startsWith(SOUNDS_URL));
  if (old.length) {
    const [tab] = old;
    try {
      await chrome.tabs.update(tab.id, { ...(soundId ? { url } : {}), active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    } catch (_) {}
  }
  const beside = near && near.index >= 0 ? { windowId: near.windowId, index: near.index + 1 } : {};
  await chrome.tabs.create({ url, active: true, ...beside }).catch(() => chrome.tabs.create({ url }));
  if (old.length) chrome.tabs.remove(old.map((t) => t.id)).catch(() => {});
}

const HISTORY_URL = chrome.runtime.getURL('history.html');
async function openHistory(near) {
  const old = (await chrome.tabs.query({}).catch(() => [])).filter((t) => (t.url || t.pendingUrl || '').startsWith(HISTORY_URL));
  if (old.length) {
    const [tab] = old;
    try {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    } catch (_) {}
  }
  const beside = near && near.index >= 0 ? { windowId: near.windowId, index: near.index + 1 } : {};
  await chrome.tabs.create({ url: HISTORY_URL, active: true, ...beside }).catch(() => chrome.tabs.create({ url: HISTORY_URL }));
  if (old.length) chrome.tabs.remove(old.map((t) => t.id)).catch(() => {});
}

// Open YouTube search in MP3 Select mode, keeping the same folder/collection the user was using.
async function openYouTubeHandoff({ url, format = 'mp3' }, near) {
  if (!/^https:\/\/www\.youtube\.com\//.test(url || '')) throw new Error('Not a YouTube link');
  if (format === 'mp3') {
    const settings = await getSettings();
    if (settings.ytFormat !== 'mp3') await chrome.storage.local.set({ pinpickSettings: { ...settings, ytFormat: 'mp3' } });
  }
  await chrome.storage.local.set({ pinpickYtHandoff: { url, at: Date.now() } });
  const beside = near && near.index >= 0 ? { windowId: near.windowId, index: near.index + 1 } : {};
  await chrome.tabs.create({ url, active: true, ...beside }).catch(() => chrome.tabs.create({ url }));
  return { ok: true };
}

function extractYouTubeId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^[\w-]{11}$/.test(s)) return s;
  if (!/(?:^|\/\/)(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\//i.test(s)) return '';
  return PinpickYouTube.videoIdOf(s);
}

function resolveMp3Dest(settings, { where, folder } = {}) {
  const ytRoot = ownRoot('youtube', settings) || DEFAULT_SETTINGS.rootYouTube;
  const ytParts = ytRoot.split('/').filter(Boolean);
  const custom = String(folder || '').trim();
  if (custom) {
    const cleaned = custom
      .split('/')
      .filter((p) => p.replace(/[.\s]/g, ''))
      .map((p) => sanitize(p, 60));
    if (cleaned.length) {
      const parts = cleaned.length === 1 ? [...ytParts, cleaned[0]] : cleaned;
      return { dir: parts.join('/'), sub: parts[parts.length - 1], parts, folderLabel: cleaned.join('/') };
    }
  }
  const sameCollection = where === 'collection' && settings.layout === 'collection' && String(settings.collection || '').trim();
  const baseRoot = sameCollection ? rootPath(settings.root) : ytRoot;
  const sub = sameCollection ? sanitize(settings.collection) : 'Songs';
  return {
    dir: `${baseRoot}/${sub}`,
    sub,
    parts: sameCollection ? [sub] : [...ytParts, sub],
    folderLabel: sameCollection ? String(settings.collection || '').trim() : 'YouTube / Songs',
  };
}

// Shared YouTube -> tagged MP3 download pipeline (used by Sounds inline Get MP3 & Paste URL).
async function downloadYouTubeMp3(
  { videoId, title: givenTitle = '', artist: givenArtist = '', album = '', coverUrl: givenCover = '', bitrate: givenBitrate, where = '', folder: givenFolder = '', soundId = '', recordSound = false },
  tabId
) {
  quietDownloadUi(true);
  try {
    return await withYouTubeOp(async () => {
      const settings = await getSettings();
      const bitrate = Math.max(64, Math.min(320, parseInt(givenBitrate || settings.ytAudioQuality, 10) || 320));
      const cleanCover = (u) => (/^https:\/\//.test(u || '') && !/[?&]sqp=/.test(u) ? u : '');
      const coverUrl = cleanCover(givenCover) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      const folder = await folderStatus();
      const useFolder = folder.has && folder.permission === 'granted';
      const { pinpickFlat: flat = false } = await chrome.storage.local.get('pinpickFlat');
      const dest = resolveMp3Dest(settings, { where, folder: givenFolder });

      const tried = [];
      let saved = null;
      let resolvedTitle = String(givenTitle || '').trim();
      let resolvedArtist = String(givenArtist || '').trim();
      for (;;) {
        const info = await PinpickYouTube.player(videoId, { tabId, skipClients: tried, prefer: 'IOS_PRODUCER' });
        const client = PinpickYouTube.clientOf(info);
        const audio = PinpickYouTube.pickAudio(info);
        if (!audio) throw new Error('This video has no sound to save');
        const d = PinpickYouTube.details(info);
        if (!resolvedTitle && d.title) resolvedTitle = d.title;
        if (!resolvedArtist && d.author) resolvedArtist = d.author;
        const meta = { title: resolvedTitle || `Video ${videoId}`, artist: resolvedArtist, album: String(album || '').trim(), coverUrl };
        const hasArtist = resolvedArtist && resolvedTitle.toLowerCase().includes(resolvedArtist.toLowerCase());
        const cleanName = sanitize(hasArtist ? resolvedTitle : [resolvedArtist, resolvedTitle].filter(Boolean).join(' – ') || `Video ${videoId}`, 90);
        const retryClient = !!(client && PinpickYouTube.CLIENTS.some((c) => c.name !== client && !tried.includes(c.name)));
        try {
          if (useFolder) {
            await ensureOffscreen();
            const res = await askWithProgress({
              type: 'folder-save',
              parts: dest.parts,
              name: `${cleanName}.mp3`,
              url: audio.url,
              mp3Bitrate: bitrate,
              meta,
            });
            if (!res || !res.ok) throw new Error((res && res.error) || 'could not save into the folder');
            saved = { downloadId: null, path: res.path, file: `${cleanName}.mp3` };
          } else {
            const blobUrl = await mp3ToBlobUrl(audio.url, bitrate, null, meta);
            const filename = flat ? `${dest.dir}/${sanitize(`${dest.sub} – ${cleanName}`, 120)}.mp3` : `${dest.dir}/${cleanName}.mp3`;
            const id = await chrome.downloads.download({ url: blobUrl, filename, conflictAction: 'uniquify', saveAs: false });
            blobDownloads.set(id, blobUrl);
            await waitForDownload(id);
            lastDownloadId = id;
            chrome.storage.local.set({ pinpickLastFile: id }).catch(() => {});
            saved = { downloadId: id, path: filename, file: `${cleanName}.mp3` };
          }
          break;
        } catch (err) {
          if (!retryClient || !isStreamRefused(err)) throw err;
          tried.push(client);
          PinpickYouTube.markRefused(client);
          PinpickYouTube.invalidate(videoId);
        }
      }

      const now = Date.now();
      const finalTitle = resolvedTitle || `Video ${videoId}`;
      const ytLink = `https://www.youtube.com/watch?v=${videoId}`;
      const savedMp3 = { videoId, file: saved.file, downloadId: saved.downloadId, folder: dest.folderLabel, at: now };

      if (soundId) {
        const { pinpickSounds = [] } = await chrome.storage.local.get('pinpickSounds');
        const next = pinpickSounds.map((s) => (s.id === soundId ? { ...s, savedMp3 } : s));
        await chrome.storage.local.set({ pinpickSounds: next });
      } else if (recordSound) {
        await keepSounds([
          {
            site: 'youtube',
            link: ytLink,
            handle: resolvedArtist,
            savedAs: saved.file,
            folder: dest.folderLabel,
            savedMp3,
            sound: {
              id: `yt-${videoId}`,
              source: 'youtube',
              kind: 'song',
              title: finalTitle,
              artist: resolvedArtist,
              url: ytLink,
              trending: false,
            },
          },
        ]).catch(() => {});
      }

      await keepHistory([
        {
          id: `yt-${videoId}`,
          site: 'youtube',
          kind: 'mp3',
          title: finalTitle,
          handle: resolvedArtist,
          thumb: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
          link: ytLink,
          file: saved.file,
          folder: dest.dir,
          downloadId: saved.downloadId ?? null,
          inFolder: !!useFolder,
          at: now,
        },
      ]).catch(() => {});

      await keepSavedIndex([
        {
          item: { site: 'youtube', videoId, link: ytLink },
          info: {
            file: saved.file,
            folder: dest.dir,
            at: now,
            site: 'youtube',
            kind: 'mp3',
            downloadId: saved.downloadId ?? null,
          },
          opts: { ytFormat: 'mp3' },
        },
      ]).catch(() => {});

      // Same Cra safeguard as saveAll(): keep the browser pointed back at Downloads after subfolder saves.
      if (!useFolder) {
        const { pinpickFollows } = await chrome.storage.local.get('pinpickFollows');
        if (pinpickFollows) await pointBack().catch((err) => note('point back', String((err && err.message) || err)));
      }
      note('youtube song', `saved ${saved.file}`);
      return {
        ok: true,
        videoId,
        title: finalTitle,
        artist: resolvedArtist,
        file: saved.file,
        folder: dest.dir,
        downloadId: saved.downloadId,
        path: saved.path,
        soundId: soundId || `yt-${videoId}`,
      };
    });
  } finally {
    setTimeout(() => quietDownloadUi(false), 1500);
  }
}

// Save one full song from YouTube (picked on the Sounds page) as a tagged MP3 with cover art.
async function saveSongFromYouTube(msg, tabId) {
  const videoId = PinpickYouTube.videoIdOf(msg.videoId);
  if (!videoId) throw new Error('Not a YouTube video');
  return downloadYouTubeMp3(
    {
      videoId,
      title: msg.title,
      artist: msg.artist,
      album: msg.album,
      coverUrl: msg.coverUrl,
      bitrate: msg.bitrate,
      where: msg.where,
      soundId: msg.soundId,
    },
    tabId
  );
}

// Direct Paste YouTube URL -> MP3 (from Sounds page).
async function saveUrlFromYouTube(msg, tabId) {
  const videoId = extractYouTubeId(msg && msg.url);
  if (!videoId) return { ok: false, error: 'Paste a YouTube video link (youtube.com or youtu.be).' };
  const settings = await getSettings();
  if (settings.skipDuplicates !== false && !(msg && msg.force)) {
    const dup = PinpickDedupe.find(await getSavedIndex(), { site: 'youtube', videoId }, { ytFormat: 'mp3' });
    if (dup) {
      const missing = await isMissingRecord(dup);
      const where = PinpickDedupe.whereLabel(dup);
      return {
        ok: false,
        duplicate: true,
        videoId,
        where,
        folder: dup.folder,
        file: dup.file,
        downloadId: dup.downloadId ?? null,
        ...(missing ? { missing: true } : {}),
        error: `Already saved in ${where}`,
      };
    }
  }
  const allowed = await chrome.permissions.contains({ origins: SITES.youtube.access }).catch(() => false);
  if (!allowed) return { ok: false, error: 'Turn on YouTube in Pinpick settings first.' };
  return downloadYouTubeMp3({ videoId, folder: (msg && msg.folder) || '', recordSound: true }, tabId);
}

// ============================================================================
// Saving a batch
// ============================================================================

async function resolveMedia(item, signal) {
  throwIfAborted(signal);
  const isGif = /\.gif(\?|$)/i.test(item.src || '');
  if (item.isVideo && !isGif) {
    const video = await resolveVideo(item);
    throwIfAborted(signal);
    if (video) return item.isGif ? { ...video, kind: 'gif' } : video; // X stores GIFs as short MP4s
    return { url: await resolveImage(item.src || item.poster, signal), kind: 'still' };
  }
  const url = await resolveImage(item.src || item.poster, signal);
  return { url, kind: /\.gif(\?|$)/i.test(url) ? 'gif' : 'image' };
}

// A YouTube pick as the media Pinpick will save: MP4 (adaptive picture + sound to merge, or the
// progressive MP4 when there is no separate sound track), or the sound alone for MP3.
async function resolveYouTube(item, skipClients) {
  const settings = await getSettings();
  const prefer = preferYouTubeClient(settings);
  const videoId = PinpickYouTube.videoIdOf(item);
  const info = await PinpickYouTube.player(videoId, { tabId: item.saveTabId, skipClients, prefer });
  const client = PinpickYouTube.clientOf(info);
  if (settings.ytFormat === 'mp3') {
    const audio = PinpickYouTube.pickAudio(info);
    if (!audio) throw new Error('This video has no sound to save');
    const bitrate = Math.max(64, Math.min(320, parseInt(settings.ytAudioQuality, 10) || 320));
    const d = PinpickYouTube.details(info);
    const meta = {
      title: item.title || d.title || `Video ${videoId}`,
      artist: item.channel || d.author || item.handle || '',
      coverUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : item.src || '',
    };
    return { kind: 'audioMp3', url: audio.url, bitrate, meta, client };
  }
  const pick = PinpickYouTube.pickMp4(info, settings.ytVideoQuality || 'max', {
    compatible: settings.ytCompatible !== false,
    maxBytes: 550 * 1024 * 1024,
  });
  if (!pick) throw new Error('This video has no MP4 stream to save');
  if (pick.kind === 'mux') return { kind: 'videoMux', url: pick.url, audioUrl: pick.audioUrl, fallback: pick.fallback || null, client };
  if (pick.kind === 'video') return { kind: 'video', url: pick.url, ext: 'mp4', client };
  return { kind: 'videoSilent', url: pick.url, ext: 'mp4', client };
}

// Some browsers (Cra before 1.0.3) keep only the file name and drop the folders an extension asks for. Once
// Pinpick sees that, it names files after their folder too ("ui animation 2026-12-18 – 01_….jpg")
// so a batch stays together in Downloads. The folders are still asked for, so a browser that
// honours them puts the files in the right place, and Pinpick notices and goes back to plain names.
async function landedInFolder(id, dir) {
  const [d] = await chrome.downloads.search({ id });
  if (!d || !d.filename) return null;
  const want = dir.split('/').pop();
  return d.filename.replace(/\\/g, '/').includes(`/${want}/`);
}

// The sound of a video, or a whole original sound, as its own M4A file next to the picks.
async function saveSound(item, url, onBytes, signal) {
  throwIfAborted(signal);
  const { leaf } = item;
  const file = `${leaf}.m4a`;
  await ensureOffscreen();
  if (item.useFolder && !item.missedFolder) {
    const res = await askWithProgress({ type: 'folder-save', soundOnly: true, parts: item.parts, name: file, url }, onBytes, signal);
    if (!res || !res.ok) throw new Error((res && res.error) || 'could not save the sound');
    return { kind: 'sound', id: null, inFolder: null, path: res.path, file };
  }
  const res = await askWithProgress({ type: 'sound', url }, onBytes, signal);
  if (!res || !res.ok) throw new Error((res && res.error) || 'could not read the sound');
  const base = item.flat ? `${item.dir}/${sanitize(`${item.label} – ${leaf}`, 120)}` : `${item.dir}/${leaf}`;
  const id = await startTrackedDownload({ url: res.url, filename: `${base}.m4a`, conflictAction: 'uniquify', saveAs: false }, signal);
  blobDownloads.set(id, res.url);
  await waitForDownload(id, null, undefined, signal);
  return { kind: 'sound', id, inFolder: await landedInFolder(id, item.dir).catch(() => null), file };
}

async function saveMedia(item, media, { retryClient = false, signal } = {}) {
  throwIfAborted(signal);
  if (media && media.url) item.resolvedUrl = media.url;
  // "01 Minimal Opal Logo on Black Background", or "01 ui animation" for a pin with no name at all.
  const num = String(item.n).padStart(item.width, '0');
  const named = PinpickNames.nameFor(item);
  // Without folders the search is already at the front ("ui animation 2026-12-18 – 02"), so don't repeat it.
  const leaf = named ? `${num} ${named}` : item.flat && !item.useFolder ? num : `${num} ${sanitize(item.topic || item.label, 60)}`;
  item.savedAs = item.leaf = leaf;
  if (media.kind === 'video' && item.site === 'instagram') item.videoFile = media.url;
  if (item.useFolder) {
    try {
      return await saveToFolder({ ...item, leaf }, media, { retryClient, signal });
    } catch (err) {
      if (isAbortError(err) || (signal && signal.aborted)) throw abortError();
      if (isSizeLimit(err)) throw err;
      if (retryClient && isStreamRefused(err)) throw err;
      // Lost access, or the folder is gone: this one goes to Downloads instead, so nothing is lost.
      if (err && err.code === 'permission') item.lostFolder = true;
      else console.warn('Pinpick: could not save into the chosen folder', err);
      item.missedFolder = true;
    }
  }
  const base = item.flat ? `${item.dir}/${sanitize(`${item.label} – ${leaf}`, 120)}` : `${item.dir}/${leaf}`;

  if (media.kind === 'audioMp3') {
    const blobUrl = await mp3ToBlobUrl(media.url, media.bitrate, item.onBytes, media.meta, signal);
    const id = await startTrackedDownload({ url: blobUrl, filename: `${base}.mp3`, conflictAction: 'uniquify', saveAs: false }, signal);
    blobDownloads.set(id, blobUrl);
    await waitForDownload(id, null, undefined, signal);
    lastDownloadId = id;
    return { kind: 'mp3', id, inFolder: await landedInFolder(id, item.dir).catch(() => null), file: `${leaf}.mp3` };
  }

  if (media.kind === 'videoMux') {
    try {
      const blobUrl = await muxToBlobUrl(media.url, media.audioUrl, item.onBytes, signal);
      const id = await startTrackedDownload({ url: blobUrl, filename: `${base}.mp4`, conflictAction: 'uniquify', saveAs: false }, signal);
      blobDownloads.set(id, blobUrl);
      await waitForDownload(id, null, undefined, signal);
      lastDownloadId = id;
      return { kind: 'video', id, inFolder: await landedInFolder(id, item.dir).catch(() => null), file: `${leaf}.mp4` };
    } catch (err) {
      if (isAbortError(err) || (signal && signal.aborted)) throw abortError();
      if (isSizeLimit(err)) throw err;
      if (retryClient && isStreamRefused(err)) throw err;
      if (media.fallback && media.fallback.url) {
        // Merging failed: try YouTube's progressive MP4 (picture + sound) before giving up the sound.
        try {
          const id = await startTrackedDownload({ url: media.fallback.url, filename: `${base}.mp4`, conflictAction: 'uniquify', saveAs: false }, signal);
          await waitForDownload(id, item.onBytes, undefined, signal);
          lastDownloadId = id;
          return { kind: 'video', id, inFolder: await landedInFolder(id, item.dir).catch(() => null), file: `${leaf}.mp4` };
        } catch (fallbackErr) {
          if (isAbortError(fallbackErr) || (signal && signal.aborted)) throw abortError();
          console.warn('Pinpick: progressive MP4 failed too, saving picture only', fallbackErr);
        }
      } else {
        console.warn('Pinpick: could not add sound, saving picture only', err);
      }
      media.ext = 'mp4';
      media.kind = 'videoSilent';
    }
  }

  const ext = media.ext || extOf(media.url);
  const id = await startTrackedDownload(
    {
      url: media.url,
      filename: `${base}.${ext}`,
      conflictAction: 'uniquify',
      saveAs: false,
    },
    signal
  );
  await waitForDownload(id, item.onBytes, undefined, signal);
  lastDownloadId = id;
  return { kind: media.kind, id, inFolder: await landedInFolder(id, item.dir).catch(() => null), file: `${leaf}.${ext}` };
}

async function saveOne(item, signal) {
  throwIfAborted(signal);
  if (item.soundUrl) {
    item.leaf = item.savedAs = `${String(item.n).padStart(item.width, '0')} ${PinpickNames.nameFor(item)}`;
    const saved = await saveSound(item, item.soundUrl, item.onBytes, signal);
    if (saved.id != null) lastDownloadId = saved.id;
    return saved;
  }
  if (item.site !== 'youtube') return saveMedia(item, await resolveMedia(item, signal), { signal });
  const tried = [];
  for (;;) {
    throwIfAborted(signal);
    const media = await resolveYouTube(item, tried);
    throwIfAborted(signal);
    const retryClient = !!(media.client && PinpickYouTube.CLIENTS.some((c) => c.name !== media.client && !tried.includes(c.name)));
    try {
      return await saveMedia(item, media, { retryClient, signal });
    } catch (err) {
      if (isAbortError(err) || (signal && signal.aborted)) throw abortError();
      if (isSizeLimit(err)) throw err;
      if (!retryClient || !isStreamRefused(err)) throw err;
      tried.push(media.client);
      PinpickYouTube.markRefused(media.client);
      PinpickYouTube.invalidate(PinpickYouTube.videoIdOf(item));
      note('youtube', `${media.client} stream refused (${String((err && err.message) || err).slice(0, 80)}); trying next client`);
    }
  }
}

// Some browsers (Cra) put each download into the last folder anything was saved to, so your next normal
// download followed your picks into their folder. When Pinpick sees that happen, it remembers, and from
// then on ends every save with a one-byte file in the download folder itself, deleted right away. That
// makes the download folder the last one again. (Steering the download instead would need a listener
// that makes Chrome drop the folders and names every extension asks for.)
const folderOf = (path) => path.replace(/[\\/][^\\/]*$/, '');
async function pointBack() {
  if (batches) return; // the last batch does it
  const id = await chrome.downloads.download({ url: 'data:text/plain,-', filename: 'pinpick-done.txt', conflictAction: 'uniquify', saveAs: false });
  try {
    await waitForDownload(id);
    await chrome.downloads.removeFile(id);
  } finally {
    await chrome.downloads.erase({ id });
  }
}
// Did a normal download land in the folder Pinpick saved to just before it?
async function followedPinpick(d) {
  if (!d || d.byExtensionId || !d.filename) return false;
  const [mine] = (await chrome.downloads.search({ startedBefore: d.startTime, orderBy: ['-startTime'], limit: 50 })).filter((x) => x.byExtensionId === chrome.runtime.id);
  if (!mine || !mine.filename || !sameName(folderOf(mine.filename), folderOf(d.filename))) return false;
  const roots = allRoots(await getSettings());
  const inside = `${folderOf(d.filename).replace(/\\/g, '/')}/`.toLowerCase();
  return roots.some((x) => inside.includes(`/${x.toLowerCase()}/`));
}
async function learnFollows(d) {
  if (!(await followedPinpick(d))) return;
  await chrome.storage.local.set({ pinpickFollows: true });
  await note('normal download', 'followed Pinpick into its folder; pointed the browser back');
  await pointBack();
}
chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state || delta.state.current !== 'complete') return;
  chrome.downloads.search({ id: delta.id }).then(([d]) => learnFollows(d)).catch(() => {});
});

// While Pinpick saves a batch, hide the browser's own download pop-ups. In Dia, a panel opens
// when downloads finish, and the next click only closes it, so "Show in Finder" took two clicks.
let quietBatches = 0;
function quietDownloadUi(quiet) {
  quietBatches = Math.max(0, quietBatches + (quiet ? 1 : -1));
  if (!chrome.downloads.setUiOptions) return;
  chrome.downloads.setUiOptions({ enabled: quietBatches === 0 }).catch(() => {});
}
chrome.runtime.onStartup.addListener(() => quietDownloadUi(false));

async function saveAll(msg, tabId) {
  quietDownloadUi(true);
  batches++;
  try {
    return await saveBatch(msg, tabId);
  } finally {
    if (!--batches) {
      handedOut.clear();
      if (!ytOps) await closeTempYouTubeTab().catch(() => {});
    }
    const { pinpickFollows } = await chrome.storage.local.get('pinpickFollows');
    if (pinpickFollows) await pointBack().catch((err) => note('point back', String((err && err.message) || err)));
    // Let the last download's own UI events settle before the browser may show pop-ups again.
    setTimeout(() => quietDownloadUi(false), 1500);
  }
}

async function saveBatch({ items, forceDuplicate = false }, tabId) {
  if (!Array.isArray(items) || !items.length) {
    return { ok: true, saved: 0, failed: 0, skipped: 0, skippedIds: [], skippedInfo: [], savedIds: [], failedIds: [], errors: {}, cancelled: false };
  }
  const controller = new AbortController();
  const { signal } = controller;
  const tabKey = tabId != null ? String(tabId) : 'bg';
  const batch = { controller, downloads: new Set(), jobs: new Set() };
  batchOfSignal.set(signal, batch);
  let tabBatches = activeBatches.get(tabKey);
  if (!tabBatches) {
    tabBatches = new Set();
    activeBatches.set(tabKey, tabBatches);
  }
  tabBatches.add(batch);
  try {
    const settings = await getSettings();
    const savedIndex = await getSavedIndex();
    const checkDups = settings.skipDuplicates !== false && !forceDuplicate;
    const skippedIds = [];
    const skippedInfo = [];
    const recordSkip = (id, dup, { missing = false } = {}) => {
      if (skippedIds.includes(id)) return;
      skippedIds.push(id);
      const info = {
        id,
        file: dup.file,
        folder: dup.folder,
        downloadId: dup.downloadId ?? null,
        at: dup.at,
        where: PinpickDedupe.whereLabel(dup),
      };
      if (missing || dup.missing === true) info.missing = true;
      skippedInfo.push(info);
    };
    const allSkippedResult = () => {
      note('duplicates', `skipped ${skippedIds.length} already saved`);
      return {
        ok: true,
        saved: 0,
        failed: 0,
        skipped: skippedIds.length,
        skippedIds,
        skippedInfo,
        savedIds: [],
        failedIds: [],
        errors: {},
        cancelled: false,
        error: null,
        kinds: { image: 0, gif: 0, video: 0, videoSilent: 0, mp3: 0, still: 0, sound: 0 },
        silent: 0,
        lastDownloadId: null,
        folders: [],
        sounds: 0,
        ytOn: false,
        fullSong: null,
      };
    };

    if (checkDups) {
      const fresh = [];
      for (const item of items) {
        if (!item.forceDuplicate) {
          const dup = PinpickDedupe.find(savedIndex, item, { ytFormat: settings.ytFormat });
          if (dup) {
            const missing = await isMissingRecord(dup);
            recordSkip(item.id, dup, { missing });
            continue;
          }
        }
        fresh.push(item);
      }
      items = fresh;
      if (!items.length) return allSkippedResult();
    }

    items = await readyInstagram(items, signal);

    // Track expanded Instagram carousels before slide filtering so Retry fetches only missing
    // slides and the whole-post key is written only once every slide is saved.
    const carouselMeta = new Map(); // parentId -> { total, count, postItem, skippedCount, skippedDup, missing, lastSavedInfo }
    for (const it of items) {
      if (!it.parentId) continue;
      let meta = carouselMeta.get(it.parentId);
      if (!meta) {
        const postItem = { ...it, id: it.parentId, part: null };
        delete postItem.parentId;
        const total = Array.isArray(it.part) && Number(it.part[1]) > 0 ? Number(it.part[1]) : 0;
        meta = { total, count: 0, postItem, skippedCount: 0, skippedDup: null, missing: false, lastSavedInfo: null };
        carouselMeta.set(it.parentId, meta);
      }
      meta.count++;
      if (meta.count > meta.total) meta.total = meta.count;
    }
    // A Retry leaves out the slides that were saved the first time, even for a pick saved on purpose
    // a second time, or with Duplicate protection off.
    items = items.filter((it) => {
      if (!it.parentId || !Array.isArray(it.savedSlides) || !it.savedSlides.includes(it.part[0])) return true;
      carouselMeta.get(it.parentId).skippedCount++;
      return false;
    });

    if (checkDups && !signal.aborted) {
      const batchSeen = new Map(); // key -> { file, folder, at, site, kind }
      const fresh = [];
      for (const item of items) {
        if (!item.forceDuplicate) {
          const dup = PinpickDedupe.find(savedIndex, item, { ytFormat: settings.ytFormat });
          if (dup) {
            const missing = await isMissingRecord(dup);
            if (item.parentId && carouselMeta.has(item.parentId)) {
              const meta = carouselMeta.get(item.parentId);
              meta.skippedCount++;
              meta.skippedDup = meta.skippedDup || dup;
              if (missing) meta.missing = true;
            } else {
              recordSkip(item.id, dup, { missing });
            }
            continue;
          }
          const keys = PinpickDedupe.keysFor(item, { ytFormat: settings.ytFormat });
          const seenKey = keys.find((k) => batchSeen.has(k));
          if (seenKey) {
            const seenDup = batchSeen.get(seenKey);
            if (item.parentId && carouselMeta.has(item.parentId)) {
              const meta = carouselMeta.get(item.parentId);
              meta.skippedCount++;
              meta.skippedDup = meta.skippedDup || seenDup;
            } else {
              recordSkip(item.id, seenDup);
            }
            continue;
          }
          const batchRec = {
            file: String(item.title || '').slice(0, 120),
            folder: 'this batch',
            at: Date.now(),
            site: item.site || 'pinterest',
            kind: item.isVideo ? 'video' : 'image',
          };
          for (const k of keys) batchSeen.set(k, batchRec);
        }
        fresh.push(item);
      }
      for (const [parentId, meta] of carouselMeta) {
        if (meta.total > 0 && meta.skippedCount === meta.total) {
          recordSkip(parentId, meta.skippedDup || { folder: '', file: '' }, { missing: meta.missing });
        }
      }
      items = fresh;
      if (!items.length) return allSkippedResult();
    }
    if (!signal.aborted) await readyYouTube(items, tabId, signal);

    // Number files per folder, in pick order, carrying on from what's already there.
    const counters = {};
    const { root, layout, collection, soundFiles } = settings;
    const { pinpickFlat: flat = false } = await chrome.storage.local.get('pinpickFlat');
    // A folder chosen in settings takes the place of Downloads/Pinterest Pins.
    const folder = await folderStatus();
    const useFolder = folder.has && folder.permission === 'granted';
    const kept = useFolder ? folder : await chosenFolder();
    const twin = kept.has && kept.permission === 'granted' && sameName(kept.name, lastPart(rootPath(root)));
    const queue = signal.aborted
      ? []
      : items.map((item) => {
          // X, Instagram and YouTube picks get their own folder, except in a collection, which holds picks from every site.
          const ownFolder = layout !== 'collection' ? ownRoot(item.site, settings) : '';
          const base = ownFolder || rootPath(root);
          const raw = subfolderFor(item, layout, collection);
          const sub = raw ? sanitize(raw) : '';
          const dir = sub ? `${base}/${sub}` : base;
          counters[dir] = (counters[dir] || 0) + 1;
          return { ...item, dir, n: counters[dir], flat, label: sub || base.split('/').pop(), useFolder, saveTabId: tabId, parts: [...ownFolder.split('/').filter(Boolean), ...(sub ? [sub] : [])] };
        });
    if (!signal.aborted) {
      for (const [dir, count] of Object.entries(counters)) {
        const mine = queue.filter((q) => q.dir === dir);
        const { parts, label } = mine[0];
        // Pinpick's own folder in Downloads can be looked into when it's also the chosen folder.
        const mirrored = twin && dir.startsWith(rootPath(root));
        const top = await takeNumbers(dir, count, { parts, label, flat, useFolder, twin: mirrored });
        mine.forEach((q) => {
          q.n += top;
          q.width = Math.max(2, String(top + count).length);
        });
      }
    }

    const total = items.length;
    let done = 0;
    let savedCount = 0;
    let failed = 0;
    let lastId = null;
    const errors = [];
    const savedIds = [];
    const failedIds = [];
    const itemErrors = {};
    const historyEntries = [];
    const savedIndexEntries = [];
    const kinds = { image: 0, gif: 0, video: 0, videoSilent: 0, mp3: 0, still: 0, sound: 0 };
    const placed = { folder: 0, flat: 0 };
    let inChosen = 0;
    let missedChosen = 0;
    let lostChosen = false;
    let chosenPath = null;
    const sounds = []; // saved picks that use a sound
    let soundsSaved = 0; // sounds saved as files of their own
    let learned = null; // one file that landed in Pinpick's folder in Downloads

    // Files on their way count for the part that has arrived, so one big video doesn't sit at 0%.
    const arriving = new Map(); // item -> { got, size }
    const report = () => {
      if (tabId == null) return;
      let part = 0;
      let got = 0;
      let size = 0;
      for (const a of arriving.values()) {
        if (a.size) part += Math.min(0.99, a.got / a.size);
        got += a.got;
        size += a.size || a.got;
      }
      chrome.tabs.sendMessage(tabId, { type: 'pinpick:progress', done, failed, total, part, got, size }).catch(() => {});
    };
    report();

    async function worker() {
      while (queue.length && !signal.aborted) {
        const item = queue.shift();
        if (signal.aborted) break;
        item.onBytes = (got, size) => {
          arriving.set(item, { got, size });
          report();
        };
        try {
          const { kind, id, inFolder, path, file } = await saveOne(item, signal);
          kinds[kind]++;
          savedCount++;
          savedIds.push(item.id);
          historyEntries.push({
            id: item.id,
            site: item.site || 'pinterest',
            kind: kind === 'videoSilent' ? 'video' : kind,
            title: String(item.title || item.alt || item.text || '').trim().slice(0, 160),
            handle: item.handle || item.channel || '',
            thumb: compactThumb(item),
            link: sourceLinkOf(item),
            file: file || item.savedAs || item.leaf || '',
            folder: item.dir || item.label || '',
            downloadId: id ?? null,
            inFolder: !!path,
            at: Date.now(),
          });
          const indexItem = item.resolvedUrl
            ? {
                ...item,
                src: item.src || item.resolvedUrl,
                videoUrl:
                  item.videoUrl ||
                  (item.site === 'pinterest' || kind === 'video' || kind === 'videoSilent' || kind === 'gif'
                    ? item.resolvedUrl
                    : item.videoUrl),
              }
            : item;
          const savedInfo = {
            file: file || item.savedAs || item.leaf || '',
            folder: (path && path.split('/').slice(0, -1).join('/')) || (path && folder.name) || item.dir || item.label || '',
            at: Date.now(),
            site: item.site || 'pinterest',
            kind: kind === 'videoSilent' ? 'video' : kind,
            downloadId: id ?? null,
          };
          savedIndexEntries.push({
            item: indexItem,
            info: savedInfo,
            opts: { ytFormat: kind === 'mp3' ? 'mp3' : 'mp4' },
          });
          if (item.parentId && carouselMeta.has(item.parentId)) {
            carouselMeta.get(item.parentId).lastSavedInfo = savedInfo;
          }
          if (kind === 'sound') soundsSaved++;
          else if (soundFiles && item.videoFile && !signal.aborted) {
            // The video is safe already. Some have no sound at all, so this one may come up empty.
            await saveSound(item, item.videoFile, null, signal).then(
              () => soundsSaved++,
              (err) => isAbortError(err) || /No sound/.test(String(err)) || note('sound', `not saved for one video: ${String((err && err.message) || err).slice(0, 80)}`)
            );
          }
          if (item.sound) sounds.push({ ...item, folder: item.label || item.dir || '' });
          else if (kind === 'mp3' && item.site === 'youtube') {
            const vid = PinpickYouTube.videoIdOf(item);
            if (vid) {
              const folderLabel = item.label || item.dir || 'YouTube';
              sounds.push({
                site: 'youtube',
                link: item.link || `https://www.youtube.com/watch?v=${vid}`,
                handle: item.channel || item.handle || '',
                savedAs: `${item.savedAs || item.leaf}.mp3`,
                folder: folderLabel,
                savedMp3: { videoId: vid, file: `${item.savedAs || item.leaf}.mp3`, downloadId: id, folder: folderLabel, at: Date.now() },
                sound: {
                  id: `yt-${vid}`,
                  source: 'youtube',
                  kind: 'song',
                  title: item.title || `Video ${vid}`,
                  artist: item.channel || item.handle || '',
                  url: item.link || `https://www.youtube.com/watch?v=${vid}`,
                  trending: false,
                },
              });
            }
          }
          if (path) {
            inChosen++;
            chosenPath = path.split('/').slice(0, -1).join('/');
          } else {
            lastId = id;
            if (inFolder && item.dir.startsWith(rootPath(root)) && !learned) learned = { id, parts: item.parts };
          }
          if (item.missedFolder) missedChosen++;
          if (item.lostFolder) lostChosen = true;
          if (inFolder === true) placed.folder++;
          if (inFolder === false) placed.flat++;
        } catch (err) {
          if (isAbortError(err) || signal.aborted) {
            arriving.delete(item);
            break;
          }
          failed++;
          const shortMsg = String((err && err.message) || err).slice(0, 160);
          errors.push(shortMsg);
          failedIds.push(item.id);
          itemErrors[item.id] = shortMsg;
          console.warn('Pinpick: failed to save', item, err);
        }
        arriving.delete(item);
        done++;
        report();
      }
    }

    if (!signal.aborted && queue.length) {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    }

    // Roll up expanded Instagram carousel slides to their parent tray item id.
    const savedSet = new Set(savedIds);
    const failedSet = new Set(failedIds);
    const byParent = new Map();
    for (const it of items) {
      if (!it.parentId) continue;
      if (!byParent.has(it.parentId)) byParent.set(it.parentId, []);
      byParent.get(it.parentId).push(it.id);
    }
    const savedSlides = {}; // parentId -> slide numbers saved so far, for posts that still need a Retry
    for (const [parentId, meta] of carouselMeta) {
      const slideIds = byParent.get(parentId) || [];
      const anyFailed = slideIds.find((id) => failedSet.has(id));
      const savedInBatchCount = slideIds.filter((id) => savedSet.has(id)).length;
      if (anyFailed) {
        failedIds.push(parentId);
        itemErrors[parentId] = itemErrors[anyFailed];
      } else if (meta.skippedCount + savedInBatchCount === meta.total && !skippedIds.includes(parentId)) {
        savedIds.push(parentId);
        savedIndexEntries.push({
          item: meta.postItem,
          info: meta.lastSavedInfo || {},
          opts: { wholePost: true },
        });
        continue;
      }
      const slides = items.filter((it) => it.parentId === parentId && savedSet.has(it.id)).map((it) => it.part[0]);
      if (slides.length) savedSlides[parentId] = slides;
    }

    const soundCount = await keepSounds(sounds).catch(() => 0);
    if (historyEntries.length) await keepHistory(historyEntries.reverse()).catch(() => 0);
    if (savedIndexEntries.length) await keepSavedIndex(savedIndexEntries).catch(() => {});
    if (skippedIds.length) note('duplicates', `skipped ${skippedIds.length} already saved`);
    // Did the browser keep the folders this time?
    let flatNow = flat;
    if (placed.flat && !placed.folder) flatNow = true;
    if (placed.folder && !placed.flat) flatNow = false;
    if (flatNow !== flat) {
      await chrome.storage.local.set({ pinpickFlat: flatNow });
      await note('folders', flatNow ? 'this browser saved straight into its download folder (no subfolders)' : 'subfolders work again');
    }
    if (learned && twin) await learnIfSame(learned.id, rootPath(root), learned.parts).catch(() => {});
    if (lastId != null) chrome.storage.local.set({ pinpickLastFile: lastId }).catch(() => {});
    const why = failed && errors[0] ? ` (${errors[0]})` : '';
    const cancelNote = signal.aborted ? ' (cancelled)' : '';
    if (useFolder || folder.has) {
      note('saved', `${savedCount} of ${total}: ${inChosen} in chosen folder${missedChosen ? `, ${missedChosen} to Downloads instead` : ''}${folder.has && !useFolder ? ' (folder needs OK)' : ''}${why}${cancelNote}`);
    } else note('saved', `${savedCount} of ${total}${flatNow ? ' (no folders)' : ''}${why}${cancelNote}`);
    const ytOn = await chrome.permissions.contains({ origins: SITES.youtube.access }).catch(() => false);
    const namedSound = sounds.map((it) => it.sound).find((s) => s && s.kind === 'song' && s.title) || null;
    return {
      folder: folder.has ? folder.name : null,
      inFolder: inChosen,
      folderPath: chosenPath,
      folderNeedsOk: (folder.has && !useFolder) || lostChosen,
      folderMissed: missedChosen,
      flat: flatNow,
      flatNew: flatNow && !flat,
      ok: true,
      sounds: Math.max(soundCount, soundsSaved),
      ytOn,
      fullSong: ytOn && namedSound ? { id: namedSound.id, title: namedSound.title, artist: namedSound.artist || '' } : null,
      saved: savedCount,
      failed,
      skipped: skippedIds.length,
      skippedIds,
      skippedInfo,
      savedIds,
      failedIds,
      savedSlides,
      errors: itemErrors,
      cancelled: !!signal.aborted,
      error: errors[0] || null,
      kinds: { ...kinds, video: kinds.video + kinds.videoSilent },
      silent: kinds.videoSilent,
      lastDownloadId: lastId,
      folders: Object.keys(counters),
    };
  } finally {
    const set = activeBatches.get(tabKey);
    if (set) {
      set.delete(batch);
      if (!set.size) activeBatches.delete(tabKey);
    }
  }
}
