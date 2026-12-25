# Pinpick: guide for agents

Read this first. It covers what Pinpick is, how it's built, how it should look and sound, and how to add to it. [README.md](README.md) is the user's guide, and [CHANGELOG.md](CHANGELOG.md) has every version. If `notes/local.md` exists, read it too: it has details of this Mac that don't belong in a public repo.

## What it is

A Chromium extension (Manifest V3) for collecting visual references. You select posts like photos on an iPhone, and Pinpick saves them in full quality into tidy, well-named folders. It works on Pinterest, and on X and Instagram when switched on. It also keeps the sounds behind saved Instagram reels.

The owner is a designer who gathers inspiration across many tabs at once. So speed, polish and always knowing where something came from matter more than options.

## Where things stand (25 December 2026)

- `main` is **1.20.0**, which is also the latest GitHub release.
- It adds **Duplicate protection** across Pinterest, Instagram, X and YouTube (`dedupe.js` shared key engine + `pinpickSavedIndex` up to 10,000 references with automatic backfill from existing Recent saves, Sounds and Chrome downloads; matches Pinterest `pinId` + repin `pinimg` content hashes, Instagram post/reel/carousel codes, X per-media keys, and YouTube `videoId` per format; shows on-page `Saved` tile badges, skips duplicates on tap/drag/`Select all`/backend download with exact folder + filename notice, **Show in Finder**, and **Pick anyway** / **Save anyway** overrides, plus Settings toggle, 2-step reset and Backup & transfer sync).
- Previous release **1.19.1** added **Stop & Retry** cancellable downloads, **Recent saves** source history (`history.html`/`history.js`), the **Obsidian + Luminous Cobalt** studio redesign across Sounds, Recent saves, and Settings, **Paste YouTube URL** MP3 drawer, **Vibe** tag presets and filter pills, **Collections** cleanup and live Finder folder sync, inline folder error notices, collapsible **Activity log & diagnostics**, GPU-composited `scaleX` progress fill, `prefers-reduced-motion` support, unified `Esc`/focus popover handling, and a 550 MB 4K offscreen mux guard.
- Release **1.18.5** added the YouTube downloader (MP4 up to 4K or MP3 up to 320 kbps with ID3 tags and cover art), Instagram → YouTube full-song MP3 workflow, **Backup & transfer**, and Dia/Instagram UI fixes.
- The rest of this guide describes 1.17.0.

Update this section whenever a version ships or a branch changes.

## Start here

```sh
git status                  # is somebody else's work in the tree?
tests/run.sh                # every suite, about two minutes
tests/run.sh sounds picks   # just the ones you need
```

There's no build step, no package.json and no dependencies in 1.17.0: plain JavaScript that the browser runs as it is. You need Node 22 or later and Google Chrome for the tests.

## How it fits together

```
the site's page (MAIN world)     sites/<site>-page.js   reads the site's own data
        ^ DOM events, answered synchronously
content script (isolated)        sites/<site>.js        sets globalThis.PinpickSite
                                 content.js             select mode, the bar, its menus, the picks
        ^ chrome.runtime messages ("pinpick:…")
service worker                   background.js          finds the best file, names, numbers, downloads
        ^ chrome.runtime messages
offscreen page                   offscreen.js           joins video and sound, writes to a chosen folder
extension pages                  options.*  sounds.*    settings, and the Sounds page
```

| File | Job |
| --- | --- |
| `content.js` | Everything you see on a site. The same on every site: differences belong in `sites/` |
| `sites/<site>.js` | The site adapter: how to find posts and describe them |
| `sites/<site>-page.js` | Runs in the page's own world, to read data it has already loaded |
| `sites/instagram-post.js` | Turns one Instagram post's data into files and a sound. Used by the content script and the worker |
| `sites/pinterest-boards.js` | Lists, makes and saves to Pinterest boards |
| `background.js` | Sites on and off, resolving media, downloads, numbering, sounds, self-update |
| `mux.js` | Joins separate picture and sound, and copies the sound out as `.m4a`. No re-encoding |
| `folder.js` | A folder the user chose (File System Access), and the names and numbers in it |
| `names.js` | File names, with different rules per site |
| `songs.js` | Song Finder: matches songs in Apple's catalog |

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
| `pinpickSounds` | Saved Instagram sounds: `{ id, kind, title, artist, url, trending, from[], named, noSong, match }` |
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

**Settings and Sounds pages**

- Light and dark through the CSS variables at the top of each file (`--bg`, `--card`, `--ink`, `--dim`, `--line`, `--blue`, `--field`).
- White cards with 16px corners, round buttons, one blue button per row.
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

`tests/run.sh` starts a separate headless Chrome for each suite, on real public pages. Everything goes in a temporary folder, including screenshots: look at them after a visual change. Test another copy with `SRC=/path tests/run.sh`.

| Suite | Covers |
| --- | --- |
| `pinterest`, `menu-a`, `menu-b` | Names, numbering, sorting, collections, chosen folder |
| `x` | X, on `tests/fake-x.html` |
| `instagram-grid`, `-reel`, `-car`, `-reels` | Instagram, signed out |
| `sound-files` | `.m4a` files and **Save sound** |
| `sounds` | The Sounds page: player, **Name it**, Song Finder, YouTube search |
| `picks` | The **Your picks** panel |
| `settings` | The settings page |
| `songs`, `names` | Song matching, and file names (printed for you to read) |

They use live sites, so a failure can be a slow page or a removed post. Run that suite again by itself before you believe it. Not covered: signed-in pages, the browser's permission prompt, and saving to a real board. Ask the owner to check those.

## Shipping a change

1. Work on a branch, `feat/<name>` or `fix/<name>`.
2. Run the suites you touched while you work, and all of them at the end.
3. Raise `version` in `manifest.json`, and add it to the top of `CHANGELOG.md`, written for users. Update the README if something they see changed.
4. `scripts/install.sh` copies it into the browsers listed in `install-folders.txt`. They pick it up in about 30 seconds.
5. Commit with a plain sentence that says what the user gets. Use the repo's git identity, not a personal email.
6. When the owner says so: push, merge into `main`, run `scripts/package.sh`, and publish `dist/Pinpick-<version>.zip` as release `v<version>`. Follow the last release's notes for the shape.
7. Update "Where things stand" above.

Code style: small functions, early returns, two-space indents, single quotes. Comments say why, in plain words. Match the file you're in.
