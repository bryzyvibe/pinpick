// The Sounds page: every sound used by the Instagram posts Pinpick has saved.
const $ = (id) => document.getElementById(id);
let sounds = [];
let onlyHot = false;

const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function shown() {
  const q = $('find').value.trim().toLowerCase();
  return sounds.filter((s) => (!onlyHot || s.trending) && (!q || [s.title, s.artist, ...s.from.map((f) => `${f.file} ${f.handle}`)].join(' ').toLowerCase().includes(q)));
}

async function copy(button, text) {
  const was = button.textContent;
  let said = 'Copied';
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    said = "Couldn't copy";
  }
  button.textContent = said;
  setTimeout(() => (button.textContent = was), 1400);
}

function row(s) {
  const li = el('li');
  const what = el('div', 'what');
  const title = el('div', 'title');
  title.append(el('span', '', s.title || 'Original audio'));
  if (s.trending) Object.assign(title.appendChild(el('span', 'hot', 'Trending')), { title: `Instagram marked it as trending when you saved it, ${day(s.savedAt)}` });
  what.append(title, el('div', 'by', [s.kind === 'original' && s.artist ? `@${s.artist}` : s.artist, s.kind === 'original' ? 'original audio' : ''].filter(Boolean).join(' · ')));
  const [last] = s.from;
  if (last) {
    const whole = last.link === s.url; // saved from the sound's own page
    const from = el('div', 'from', whole ? 'Saved in full as ' : 'Used in ');
    from.append(Object.assign(el('a', '', last.file), { href: last.link, target: '_blank', rel: 'noreferrer', title: whole ? 'Open the sound on Instagram' : 'Open the post on Instagram' }));
    from.append(s.from.length > 1 ? ` and ${s.from.length - 1} more` : '', ` · ${day(s.savedAt)}`);
    what.append(from);
  }
  if (s.kind === 'song' && s.title) {
    // Reels hold part of a song. These open a search for all of it, only when clicked.
    const q = encodeURIComponent([s.title, s.artist].filter(Boolean).join(' '));
    const full = el('div', 'from', 'Full song: ');
    [['Spotify', `https://open.spotify.com/search/${q}`], ['Apple Music', `https://music.apple.com/us/search?term=${q}`], ['YouTube Music', `https://music.youtube.com/search?q=${q}`]].forEach(([name, href], i) =>
      full.append(i ? ' · ' : '', Object.assign(el('a', '', name), { href, target: '_blank', rel: 'noreferrer', title: `Look for it on ${name}` })));
    what.append(full);
  }
  const acts = el('div', 'acts');
  const copyBtn = el('button', '', 'Copy link');
  copyBtn.onclick = () => copy(copyBtn, s.url);
  const remove = Object.assign(el('button', 'remove', '✕'), { title: 'Remove from this list' });
  remove.setAttribute('aria-label', `Remove ${s.title}`);
  remove.onclick = async () => {
    const { pinpickSounds = [] } = await chrome.storage.local.get('pinpickSounds');
    await chrome.storage.local.set({ pinpickSounds: pinpickSounds.filter((x) => x.id !== s.id) });
  };
  acts.append(copyBtn, Object.assign(el('a', 'btn primary', 'Open'), { href: s.url, target: '_blank', rel: 'noreferrer' }), remove);
  li.append(what, acts);
  return li;
}

function paint() {
  const now = shown();
  $('tools').hidden = !sounds.length;
  $('list').hidden = !now.length;
  $('list').replaceChildren(...now.map(row));
  $('empty').hidden = !!now.length;
  $('empty').textContent = sounds.length ? 'No sounds match.' : 'Nothing here yet. Save a reel from Instagram, and the sound it uses shows up here with a link.';
}

async function load() {
  sounds = (await chrome.storage.local.get('pinpickSounds')).pinpickSounds || [];
  paint();
}
$('find').addEventListener('input', paint);
$('hot').addEventListener('click', () => {
  onlyHot = !onlyHot;
  $('hot').setAttribute('aria-pressed', String(onlyHot));
  paint();
});
$('copyAll').addEventListener('click', () => copy($('copyAll'), shown().map((s) => `${[s.title, s.artist].filter(Boolean).join(' – ')}\n${s.url}`).join('\n\n')));
$('csv').addEventListener('click', () => {
  // A leading = + - or @ would run as a formula in a spreadsheet.
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const lines = [['Sound', 'Artist', 'Trending', 'Audio link', 'File', 'Post', 'Saved'], ...shown().flatMap((s) => s.from.map((f) => [s.title, s.artist, s.trending ? 'yes' : '', s.url, f.file, f.link, new Date(f.at).toISOString().slice(0, 10)]))];
  const a = Object.assign(document.createElement('a'), { download: 'Instagram sounds.csv', href: URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
chrome.storage.onChanged.addListener((c, area) => area === 'local' && c.pinpickSounds && load());
load();
