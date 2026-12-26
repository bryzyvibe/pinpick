# Pinpick: guide for agents

Read this first. It covers what Pinpick is, how it's built, how it should look and sound, and how to add to it. [README.md](README.md) is the user's guide, and [CHANGELOG.md](CHANGELOG.md) has every version. If `notes/local.md` exists, read it too: it has details of this Mac that don't belong in a public repo.

## What it is

A Chromium extension (Manifest V3) for collecting visual and audio references. You select posts like photos on an iPhone, and Pinpick saves them in full quality into tidy, well-named folders. It works on Pinterest, and on X, Instagram and YouTube when switched on. It also keeps the sounds behind saved Instagram reels and YouTube songs, remembers what you’ve already saved to prevent duplicates, and tracks your recent saves with their original source links.

The owner is a designer who gathers inspiration across many tabs at once. So speed, polish and always knowing where something came from matter more than options.

## Where things stand (26 December 2026)

- `main` is **1.20.1**, which is also the latest GitHub release.
- **1.20.4** is on `fix/1.20.4` (branched from `fix/1.20.2`, including `1.20.3`), not merged or released yet. It adds **QuickTime-friendly (H.264)** default for YouTube MP4 downloads (preferring `avc1` via `IOS_PRODUCER` up to 1080p so Finder Quick Look & QuickTime work on all Macs, with explicit 1440p/4K AV1 opt-in), auto-steps down >550 MB streams instead of failing, fixes vertical Shorts resolution caps (`Math.min(width, height)`), rescales audio `tkhd` duration in `mux.js`, and stops the green finished sweep when a download fails.
- **1.20.3** (included in `fix/1.20.4`) blocks YouTube’s inline hover preview (`ytd-video-preview` / `#inline-preview-player`) and hover events on tiles in Select mode (plus `ytm-shorts-lockup-view-model-v2`), so hovering YouTube Shorts or feed videos no longer starts playback over the card or hijacks clicks.
- **1.20.2** is on `fix/1.20.2` (included in `fix/1.20.4`), not merged or released yet. It writes moved and deleted files to the saved index in one go (`noteFileState`), keeps `savedSlides` on a carousel pick so **Retry** only fetches the rest, keeps a failed **Save anyway** in the picks, and tells an Instagram code that ends in `-12` from slide 12.
- **1.20.1** fixes partial/stopped Instagram carousel retries, safe ownership-checked **Show in Finder** (plus **Show in Finder** on Recent saves), per-tab **Stop** cancellation, deleted/moved file detection, within-batch duplicate repins, non-destructive backup import (keeping local settings by default with an inline apply option), worker-serialized index reset/import, narrow 420px page layout, automatic test cleanup (`KEEP=1` to keep), LAME LGPL notice, and updated docs.
- **1.20.0** added Duplicate protection across Pinterest, Instagram, X and YouTube.
- **1.19.1** added **Stop & Retry**, **Recent saves** (`history.*`), the Obsidian + Luminous Cobalt studio redesign, **Paste YouTube URL**, **Vibe** presets/filters, **Collections** cleanup & live Finder sync, and diagnostics.
- **1.18.5** added the YouTube downloader (MP4/MP3 with ID3 tags), Instagram → YouTube full-song MP3 workflow, and **Backup & transfer**.

Update this section whenever a version ships or a branch changes.

## Start here

```sh
git status                  # is somebody else's work in the tree?
tests/run.sh                # every suite, about two minutes (auto-cleans on pass)
tests/run.sh sounds picks   # just the ones you need
KEEP=1 tests/run.sh sounds  # keep logs and screenshots even when passing
```

There's no build step and no `package.json`: plain JavaScript that the browser runs as it is, plus one vendored MP3 encoder in `vendor/wasm-media-encoders/` (MIT wrapper + LGPL-2.0-or-later LAME `mp3.wasm`). You need Node 22 or later and Google Chrome for the tests.

## How it fits together

```
the site's page (MAIN world)     sites/<site>-page.js   reads the site's own data
        ^ DOM events, answered synchronously
content script (isolated)        dedupe.js              shared duplicate key engine
                                 sites/<site>.js        sets globalThis.PinpickSite
                                 content.js             select mode, the bar, its menus, the picks
        ^ chrome.runtime messages ("pinpick:…")
service worker                   background.js          finds the best file, names, numbers, dedupe, downloads
        ^ chrome.runtime messages
offscreen page                   offscreen.js           joins video and sound, encodes MP3, writes to a chosen folder
extension pages                  options.*  sounds.*  history.*   Settings, Sounds, and Recent saves
```

| File | Job |
| --- | --- |
| `content.js` | Everything you see on a site. The same on every site: differences belong in `sites/` |
| `dedupe.js` | Canonical identity keys and saved-index helpers shared by content scripts, worker, pages and tests |
| `sites/<site>.js` | The site adapter (`pinterest`, `x`, `instagram`, `youtube`): how to find posts and describe them |
| `sites/<site>-page.js` | Runs in the page's own world, to read data it has already loaded |
| `sites/instagram-post.js` | Turns one Instagram post's data into files and a sound. Used by the content script and the worker |
| `sites/pinterest-boards.js` | Lists, makes and saves to Pinterest boards |
| `sites/youtube-formats.js` | Asks YouTube for public MP4/audio formats and ranks song search matches |
| `background.js` | Sites on and off, resolving media, downloads, per-tab cancellation, numbering, dedupe index, sounds, history, self-update |
| `offscreen.js` | Joins video and sound, encodes tagged MP3s, writes to a chosen folder (per-job cancellable) |
| `mux.js` | Joins separate picture and sound, and copies the sound out as `.m4a`. No re-encoding |
| `vendor/wasm-media-encoders/` | Vendored LAME WebAssembly MP3 encoder (MIT wrapper, LGPL-2.0-or-later LAME `mp3.wasm`) |
| `folder.js` | A folder the user chose (File System Access), and the names and numbers in it |
| `names.js` | File names, with different rules per site |
| `songs.js` | Song Finder: matches songs in Apple's catalog |
| `options.html`, `options.js` | Settings page: folders, collections, duplicate protection, sites, backup & transfer, diagnostics |
| `sounds.html`, `sounds.js` | Sounds library: player, Name it, Song Finder, Vibe tags, YouTube MP3 search & Paste URL |
| `history.html`, `history.js` | Recent saves: last 250 downloads with thumbnails, filters, Show in Finder, and source links |

### One save, start to finish

1. `content.js` finds tiles with `S.mediaSelector` and `S.tileFor`, and marks them with `data-pinpick-id`.
2. Picking a tile builds an item: `{ id, site, ...S.describe(), topic, page, day }`. Items go in `state.tray`, and into `pinpickTray` in storage, so every tab and site shares one list.
3. **Download** sends `pinpick:download`. `saveBatch` in `background.js` looks up missing details, picks the folder, and takes the next number from what's already there.
4. Each pick gets its best file: the original image, a ready MP4, or a stream that the offscreen page joins.
5. It's saved with `chrome.downloads`, or into the chosen folder. Progress goes back to the bar, and saved picks leave the list.

### The site adapter

`sites/x.js` is the simplest example.

| Field | What it is |
| --- | --- |
| `id`, `name`, `item`, `items` | `'x'`, `'X'`, and the words the bar uses |
| `mediaSelector`, `isMedia(el)` | Which images and videos count |
| `tileFor(el)`, `tileId(tile)` | The box to mark, and a stable id. Prefix it with the site, like `x-` or `ig-` |
| `describe(tile, media)` | The item: `src`, `poster`, `videoUrl`, `isVideo`, `alt`, `title`, `handle`, `text`, `link` |
| `isVideo(tile)`, `previewUrls(tile)` | For the play-on-hover preview |
| `openTarget(tile)` | What **Open** clicks |
| `topicFromUrl(href)` | The folder name for this page: a search, a profile. `null` keeps the last one |
| `pageId()` | The post whose own page this is, or `null`. Pinterest adds `inGrid` and `pageScope` |
| `skipInAll(tile)` | Optional: ads, left out of **Select all** |
| `soundOf(tile)`, `pageSound()` | Optional, Instagram only |
| `boards` | Pinterest only, else `null` |

### Adding a site

1. Write `sites/<site>.js`, and `sites/<site>-page.js` if the page's own data is needed.
2. `manifest.json`: add its addresses to `optional_host_permissions`. New sites are off until switched on.
3. `background.js`: `SITES`, `DEFAULT_SETTINGS`, `OWN_ROOT`, and the image hosts allowed by `pinpick:thumb`.
4. `content.js`: `SITE_NAMES`, `OWN_ROOT` and the default folder in `destPrefs`.
5. `options.js` and `options.html`: `SITES`, the switch and the folder-name card.
6. `names.js`: a naming rule, if the usual one doesn't suit.
7. A suite in `tests/`, plus the README's site section and Privacy section.

### Storage (`chrome.storage.local`)

| Key | Holds |
| --- | --- |
| `pinpickSettings` | Settings. Defaults are in `DEFAULT_SETTINGS` |
| `pinpickTray` | The picks waiting to be saved |
| `pinpickSounds` | Saved Instagram and YouTube sounds: `{ id, source, kind, title, artist, url, trending, vibe, from[], named, noSong, match, savedMp3 }` |
| `pinpickHistory` | The last 250 saved references with thumbnails, folders, download IDs and source links |
| `pinpickSavedIndex` | Duplicate-protection index mapping canonical platform keys to `{ file, folder, at, site, kind, downloadId, missing }` (thousands of saves) |
| `pinpickSavedIndexBackfilled` | One-time flag marking that existing history/sounds/downloads were seeded into `pinpickSavedIndex` |
| `pinpickYtHandoff` | Short-lived handoff marker when opening YouTube search in MP3 Select mode from Sounds |
| `pinpickBoardChoice` | The Pinterest board for each search |
| `pinpickTops` | The highest number used in each folder |
| `pinpickFlat`, `pinpickFollows`, `pinpickSame` | What Pinpick has learned about this browser's downloads |
| `pinpickLog` | The last 30 events. Read this before guessing at a bug |

The chosen folder's handle is in IndexedDB (`folder.js`).

## Design

Think iOS Photos: calm, quick and native-looking. Reuse what's here before inventing anything.

**The bar and its menus** (in `content.js`, inside a shadow root so sites can't restyle them)

- A dark, blurred pill at the bottom centre: `rgba(24,24,27,.74)`, a 28px blur, a hairline border and a soft shadow. It's dark on every site, in both themes.
- System font, 500 weight, 13px. Buttons are 34px high and fully round.
- One blue button at a time: **Download**. Blue `#0A84FF`, green `#30D158` for done, orange `#FF9F0A` for warnings, red `#FF453A` for Pinterest boards, light blue `#64D2FF` for places and sites.
- Menus are `.pop`: 18px corners, opening upwards. Use `.pop-head`, `.pop-label`, `.seg` (segmented control), `.row`, `.tog` (switch) and `.cnote` (small print).
- Only one menu is open at a time. Clicking outside or pressing Esc closes it. A new menu must close the others, and they must close it.
- Progress fills the pill itself, with a ring in the button. The result shows where the count was. No toasts or dialogs on the site's page.
- Motion is short (120–240 ms) and only confirms what you did.

**Settings, Sounds, and Recent saves pages**

- Unified Obsidian + Luminous Cobalt 2-column studio shell (`236px` sticky left sidebar + centered main canvas, collapsing cleanly below `820px` and fitting down to `420px` with zero horizontal scroll).
- Light and dark mode through shared CSS variables (`--bg`, `--rail`, `--card`, `--ink`, `--dim`, `--line`, `--blue`, `--blue-hi`, `--field`).
- Sculpted `14px` individual cards with hairline borders and subtle cobalt hover/active glow, underline tabs with a `2px` cobalt indicator, pill toggle switches, and one blue primary button per row.
- `prefers-reduced-motion` respected across all pages and the toolbar.
- Changes save as you make them. There's no Save button on the settings page.

**Rules learned from the owner's feedback**

- Anything that starts must have a visible way to stop.
- Every form must finish cleanly, including when it's left empty.
- Anything shared between tabs must say which site and page it came from.
- Don't show the same place or option twice.
- Don't cut off file names when there's room to show them.

**Words**: plain, short and friendly. Say what happened and what to do next. Buttons name the action (**No song found**, not "OK"). Use sentence case and curly apostrophes in the bar.

## Things that will bite you

**Browsers**

- Chrome ignores new code until the extension reloads. Pinpick reloads itself only when `version` changes, so every install needs a new version.
- Don't use `downloads.onDeterminingFilename`. Just listening to it made Chrome drop the folders and names Pinpick asks for.
- Chrome renames files by type. An `.m4a` blob must be `audio/x-m4a`, or it's saved as `.mp4`.
- Invisible characters in a file name make Chrome refuse the download. `sanitize` strips them.
- Some browsers drop subfolders (Cra before 1.0.3) or save the next normal download into the last folder used. `pinpickFlat` and `pinpickFollows` handle those.
- Browsers forget scripts for optional sites when an extension updates. `syncSites` puts them back at each start.
- Dia swallows the click that brings focus back, so `content.js` catches it for **Show in Finder**.
- Extensions can't find out where a chosen folder is, so **Show in Finder** only works for Downloads.

**Sites**

- Pinterest: hand-built `/resource/` requests get a 403. Boards use the page's own request client.
- X: post data is in a store reached through React's fibers. X answers 403 to headless browsers, so tests use a stand-in page.
- Instagram: same idea. Some grids only load covers, so the post's public page is read with `credentials: 'omit'` and `accept: text/html`. Without that header the page comes back empty.
- Instagram's web player only gets a 30-second preview of licensed songs.
- Shazam's extension takes no messages from others. **Name it** plays the reel, and the user clicks Shazam and types the result.
- Class names change all the time on these sites. Match on addresses, roles and data instead.

## Rules

- **Only act on what the user picks.** No crawling or auto-scrolling. On X and Instagram, use what the open tab has loaded or a public page. Never like, repost, follow, bookmark or post. Saving to a Pinterest board the user chose is the one exception.
- **Never handle passwords, cookies or tokens**, and never sign in for the user.
- **No server, analytics or tracking.** If a feature contacts a new address, make it optional and update Privacy in the README.
- **Never disguise a test browser**, and never test in the user's own browsers.
- **This repo is public.** No personal details, local paths or account names in code, tests, commits or screenshots.
- **Ask before** pushing, merging, publishing a release or adding a dependency.

## Tests

`tests/run.sh` starts a separate headless Chrome for each suite in a temporary folder (`${TMPDIR:-/tmp}/pinpick-tests.XXXXXX`). Each suite deletes its browser profile and unpacked extension copy as it finishes; if every suite passes, the whole run folder is removed automatically (set `KEEP=1` to keep screenshots and logs, or inspect them whenever a suite fails). Ctrl-C closes spawned Chromes and cleans up. Test another copy with `SRC=/path tests/run.sh`.

| Suite | Covers |
| --- | --- |
| `pinterest`, `menu-a`, `menu-b` | Names, numbering, sorting, collections, chosen folder |
| `x` | X, on `tests/fake-x.html` |
| `youtube` | YouTube MP4/MP3 quality, muxing, ID3 tags, formats (on `tests/fake-youtube.html`) |
| `instagram-grid`, `-reel`, `-car`, `-reels` | Instagram, signed out (`-reels` skips cleanly if redirected to login) |
| `sound-files` | `.m4a` files and **Save sound** |
| `sounds` | The Sounds page: player, **Name it**, Song Finder, YouTube search |
| `picks` | The **Your picks** panel |
| `settings` | The settings page |
| `v119` | Studio pages, GPU `scaleX` fill, reduced motion, popover Esc, Stop/Retry, Recent saves, Vibe filters, Paste URL, diagnostics |
| `dedupe`, `dedupe-unit` | Duplicate protection across platforms, tile badges, overrides, Settings toggle & backup sync |
| `audit` | Carousel partial/stopped retry, safe Show in Finder, per-tab Stop, deleted files, backup settings preservation, within-batch dedupe, many files moved at once, 420px layout |
| `songs`, `names` | Song matching, and file names (printed for you to read) |

They use live sites, so a failure can be a slow page or a removed post. Pinterest sends signed-out visitors empty pages when it's asked too often: wait a few minutes, then run `pinterest`, `menu-a` and `menu-b` one at a time. Run that suite again by itself before you believe it. Not covered: signed-in pages, the browser's permission prompt, and saving to a real board. Ask the owner to check those.

## Shipping a change

1. Work on a branch, `feat/<name>` or `fix/<name>`.
2. Run the suites you touched while you work, and all of them at the end.
3. Raise `version` in `manifest.json`, and add it to the top of `CHANGELOG.md`, written for users. Update the README if something they see changed.
4. `scripts/install.sh` copies it into the browsers listed in `install-folders.txt`. They pick it up in about 30 seconds.
5. Commit with a plain sentence that says what the user gets. Use the repo's git identity, not a personal email.
6. When the owner says so: push, merge into `main`, run `scripts/package.sh`, and publish `dist/Pinpick-<version>.zip` as release `v<version>`. Follow the last release's notes for the shape.
7. Update "Where things stand" above.

Code style: small functions, early returns, two-space indents, single quotes. Comments say why, in plain words. Match the file you're in.
