// Pinpick recent saves: history of downloaded pins, posts, reels and songs with source links.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) =>
  Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});

const SITE_LABELS = { pinterest: 'Pinterest', x: 'X', instagram: 'Instagram', youtube: 'YouTube' };
const SITE_MONO = { pinterest: 'P', x: 'X', instagram: 'IG', youtube: 'YT' };

let history = [];
let siteFilter = 'all'; // 'all' | 'pinterest' | 'x' | 'instagram' | 'youtube'
let kindFilter = 'all'; // 'all' | 'image' | 'video' | 'audio'
let confirmingClear = false;
let flashTimer = null;

// Cache thumbnail data URLs (or false when unavailable) across re-renders.
const thumbCache = new Map();
const thumbPending = new Map();

const toMs = (at) => {
  if (typeof at === 'number' && Number.isFinite(at)) return at;
  const n = Date.parse(at);
  return Number.isFinite(n) ? n : 0;
};
const siteKey = (s) => {
  const k = String(s || '').toLowerCase();
  return SITE_LABELS[k] ? k : '';
};
const isSafeLink = (url) => /^https:\/\//i.test(String(url || '').trim());
const isSafeThumb = (url) => /^(?:https:\/\/|data:image\/)/i.test(String(url || '').trim());
const itemKey = (it) => `${it.id || ''}|${it.at || ''}|${it.file || ''}`;

function extOf(file) {
  const m = String(file || '').match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : '';
}

function mediaGroup(it) {
  const k = String(it.kind || '').toLowerCase();
  const ext = extOf(it.file);
  if (k === 'audio' || k === 'mp3' || k === 'sound' || k === 'm4a' || /^(mp3|m4a|aac|wav|flac|ogg)$/.test(ext)) return 'audio';
  if (k === 'video' || k === 'reel' || k === 'mp4' || /^(mp4|mov|webm|mkv)$/.test(ext)) return 'video';
  if (k === 'gif') return ext === 'gif' ? 'image' : 'video';
  return 'image';
}

function kindBadge(it) {
  const k = String(it.kind || '').toLowerCase();
  const ext = extOf(it.file);
  if (k === 'mp3' || ext === 'mp3') return 'MP3';
  if (k === 'sound' || k === 'm4a' || ext === 'm4a') return 'Sound';
  if (k === 'audio') return 'Audio';
  if (k === 'gif' || ext === 'gif') return 'GIF';
  if (k === 'video' || k === 'reel' || k === 'mp4' || /^(mp4|mov|webm|mkv)$/.test(ext)) return 'Video';
  return '';
}

function formatWhen(at) {
  const ms = toMs(at);
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86400000);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (diffDays === 0) return `Today · ${time}`;
  if (diffDays === 1) return `Yesterday · ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function flash(text, ms = 2200) {
  const box = $('flash');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    box.hidden = true;
  }, ms);
}

function shortFolder(folder) {
  const parts = String(folder || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return '';
  if (parts.length >= 2 && /^(?:downloads|pinterest pins|x posts|instagram|youtube)$/i.test(parts[0])) {
    return parts.slice(1).join(' / ');
  }
  return parts.slice(-2).join(' / ');
}

function whereLabel(it) {
  const folder = shortFolder(it && it.folder);
  const file = String((it && it.file) || '').trim();
  if (folder && file) return `${folder} · ${file}`;
  return folder || file || 'your Pinpick folder';
}

async function copyLink(button, url) {
  const was = button.textContent;
  try {
    await navigator.clipboard.writeText(url);
    button.textContent = 'Copied';
    flash('Source link copied');
  } catch (_) {
    button.textContent = 'Couldn’t copy';
    flash('Couldn’t copy link');
  }
  setTimeout(() => {
    button.textContent = was;
  }, 1400);
}

function showMonogram(box, site) {
  const key = siteKey(site);
  const tile = el('div', `mono${key ? ` site-${key}` : ''}`, SITE_MONO[key] || '•');
  tile.setAttribute('aria-hidden', 'true');
  box.replaceChildren(tile);
}

function fetchThumb(url) {
  if (!thumbPending.has(url)) {
    const req = chrome.runtime
      .sendMessage({ type: 'pinpick:thumb', url })
      .then((res) => (res && res.data ? res.data : false))
      .catch(() => false)
      .finally(() => thumbPending.delete(url));
    thumbPending.set(url, req);
  }
  return thumbPending.get(url);
}

function buildThumb(it) {
  const box = el('div', 'thumb');
  const url = String(it.thumb || '').trim();
  if (!isSafeThumb(url)) {
    showMonogram(box, it.site);
    return box;
  }
  if (thumbCache.has(url)) {
    const cached = thumbCache.get(url);
    if (!cached) {
      showMonogram(box, it.site);
      return box;
    }
    const img = Object.assign(document.createElement('img'), { src: cached, alt: '', loading: 'lazy' });
    img.onerror = () => {
      thumbCache.set(url, false);
      showMonogram(box, it.site);
    };
    box.append(img);
    return box;
  }

  const img = Object.assign(document.createElement('img'), { alt: '', loading: 'lazy' });
  img.onerror = async () => {
    img.onerror = () => {
      thumbCache.set(url, false);
      showMonogram(box, it.site);
    };
    // Direct URL blocked cross-origin: ask the service worker for a small copy.
    const data = await fetchThumb(url);
    thumbCache.set(url, data || false);
    if (data) img.src = data;
    else showMonogram(box, it.site);
  };
  img.src = url;
  box.append(img);
  return box;
}

function filtered() {
  const q = $('find').value.trim().toLowerCase();
  return history.filter((it) => {
    const sk = siteKey(it.site);
    if (siteFilter !== 'all' && sk !== siteFilter) return false;
    if (kindFilter !== 'all' && mediaGroup(it) !== kindFilter) return false;
    if (!q) return true;
    const hay = [it.file, it.title, it.handle, it.folder, SITE_LABELS[sk] || it.site, kindBadge(it)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

async function removeEntry(target) {
  const targetKey = itemKey(target);
  const { pinpickHistory = [] } = await chrome.storage.local.get('pinpickHistory');
  let removed = false;
  const next = pinpickHistory.filter((x) => {
    if (!removed && itemKey(x) === targetKey) {
      removed = true;
      return false;
    }
    return true;
  });
  await chrome.storage.local.set({ pinpickHistory: next });
}

function setClearConfirm(on) {
  confirmingClear = on;
  $('clearBtn').hidden = on;
  $('clearConfirm').hidden = !on;
  $('clearYes').hidden = !on;
  $('clearNo').hidden = !on;
  $('clearNote').hidden = !on;
  if (on) $('clearYes').focus();
}

function resetFilters() {
  $('find').value = '';
  siteFilter = 'all';
  kindFilter = 'all';
  paintFilters();
  paint();
}

function paintFilters() {
  document.querySelectorAll('#siteSeg button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.site === siteFilter));
  });
  document.querySelectorAll('#kindSeg button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.kind === kindFilter));
  });
}

function paintSiteCounts() {
  const counts = { all: history.length, pinterest: 0, instagram: 0, x: 0, youtube: 0 };
  for (const it of history) {
    const sk = siteKey(it.site);
    if (sk) counts[sk]++;
  }
  document.querySelectorAll('#siteSeg [data-site-count]').forEach((node) => {
    const k = node.dataset.siteCount;
    const n = counts[k] || 0;
    node.textContent = String(n);
    node.classList.toggle('zero', n === 0);
  });
}

function renderRow(it) {
  const li = el('li');
  li.append(buildThumb(it));

  const what = el('div', 'what');
  const titleLine = el('div', 'title-line');
  const primary = it.file || it.title || 'Saved pick';
  const name = el('span', 'name', primary);
  name.title = it.title && it.file && it.title !== it.file ? `${it.file}\n${it.title}` : primary;
  titleLine.append(name);

  const sk = siteKey(it.site);
  if (SITE_LABELS[sk]) titleLine.append(el('span', 'badge', SITE_LABELS[sk]));
  const kb = kindBadge(it);
  if (kb) titleLine.append(el('span', 'badge kind', kb));
  what.append(titleLine);

  const parts = [];
  if (it.folder) parts.push(String(it.folder));
  if (it.handle) parts.push(String(it.handle).startsWith('@') ? String(it.handle) : `@${it.handle}`);
  const when = formatWhen(it.at);
  if (when) parts.push(when);
  if (parts.length) {
    const meta = el('div', 'meta');
    meta.title = parts.join(' · ');
    parts.forEach((part, idx) => {
      if (idx > 0) meta.append(el('span', 'sep', '·'));
      meta.append(document.createTextNode(part));
    });
    what.append(meta);
  }
  li.append(what);

  const acts = el('div', 'acts');
  if (!it.inFolder && !it.imported && (it.downloadId != null || it.file)) {
    const show = el('button', 'btn', 'Show in Finder');
    show.type = 'button';
    show.addEventListener('click', async () => {
      const r = await chrome.runtime
        .sendMessage({
          type: 'pinpick:reveal',
          downloadId: it.downloadId ?? null,
          from: 'history',
          expect: { file: it.file || '', folder: it.folder || '' },
        })
        .catch(() => null);
      if (r && r.via === 'not found') {
        flash(`Saved in ${whereLabel(it)}`, 4000);
      }
    });
    acts.append(show);
  }
  const link = isSafeLink(it.link) ? String(it.link).trim() : '';
  if (link) {
    const copy = el('button', 'btn', 'Copy link');
    copy.type = 'button';
    copy.addEventListener('click', () => copyLink(copy, link));
    acts.append(copy);

    const open = Object.assign(el('a', 'btn primary', 'Open source'), {
      href: link,
      target: '_blank',
      rel: 'noreferrer',
    });
    acts.append(open);
  }

  const remove = el('button', 'remove', '×');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove from history');
  remove.title = 'Remove from history';
  remove.addEventListener('click', () => removeEntry(it));
  acts.append(remove);

  li.append(acts);
  return li;
}

function paint() {
  paintSiteCounts();

  const hasAny = history.length > 0;
  $('tabbar').hidden = !hasAny;
  $('clearWrap').hidden = !hasAny;
  if (!hasAny && confirmingClear) setClearConfirm(false);

  const list = $('list');
  const empty = $('empty');
  if (!hasAny) {
    list.hidden = true;
    list.replaceChildren();
    empty.hidden = false;
    empty.replaceChildren(
      el(
        'p',
        '',
        'Nothing saved yet. Download picks on Pinterest, X, Instagram or YouTube and they’ll show up here with their source links.'
      )
    );
    return;
  }

  const items = filtered();
  const isFiltered = items.length !== history.length || $('find').value.trim() || siteFilter !== 'all' || kindFilter !== 'all';
  $('countLabel').textContent = isFiltered
    ? `${items.length} of ${history.length}`
    : `${history.length} ${history.length === 1 ? 'save' : 'saves'}`;

  if (!items.length) {
    list.hidden = true;
    list.replaceChildren();
    empty.hidden = false;
    const p = el('p', '', 'No saves match your filter.');
    const btn = el('button', 'empty-act', 'Clear filters');
    btn.type = 'button';
    btn.addEventListener('click', resetFilters);
    empty.replaceChildren(p, btn);
    return;
  }

  empty.hidden = true;
  list.hidden = false;
  const frag = document.createDocumentFragment();
  for (const it of items) frag.append(renderRow(it));
  list.replaceChildren(frag);
}

function load(raw) {
  history = (Array.isArray(raw) ? raw : [])
    .filter((it) => it && typeof it === 'object')
    .slice()
    .sort((a, b) => toMs(b.at) - toMs(a.at));
  paint();
}

$('find').addEventListener('input', paint);

document.querySelectorAll('#siteSeg button').forEach((b) => {
  b.addEventListener('click', () => {
    siteFilter = b.dataset.site;
    paintFilters();
    paint();
  });
});

document.querySelectorAll('#kindSeg button').forEach((b) => {
  b.addEventListener('click', () => {
    kindFilter = b.dataset.kind;
    paintFilters();
    paint();
  });
});

$('clearBtn').addEventListener('click', () => setClearConfirm(true));
$('clearNo').addEventListener('click', () => {
  setClearConfirm(false);
  $('clearBtn').focus();
});
$('clearYes').addEventListener('click', async () => {
  setClearConfirm(false);
  await chrome.storage.local.set({ pinpickHistory: [] });
  flash('History cleared');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (confirmingClear) {
      setClearConfirm(false);
      $('clearBtn').focus();
      return;
    }
    if (document.activeElement === $('find') && $('find').value) {
      $('find').value = '';
      paint();
    }
    return;
  }
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable)) return;
    if ($('tabbar').hidden) return;
    e.preventDefault();
    $('find').focus();
  }
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !ch.pinpickHistory) return;
  load(ch.pinpickHistory.newValue);
});

(async () => {
  const { pinpickHistory = [] } = await chrome.storage.local.get('pinpickHistory');
  load(pinpickHistory);
})();
