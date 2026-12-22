<img src="icons/icon128.png" width="72" alt="">

# Pinpick

Select pins on Pinterest like photos on an iPhone, then save them all at once in full quality: photos, GIFs and videos with sound.

Works in Chrome, Dia, Cra, Arc, Brave, Edge and other Chromium browsers. Not Safari or Firefox.

![Pinpick's bar with the "Save picks into" menu open](docs/save-menu.png)

## Install

1. Download `Pinpick-<version>.zip` from the [latest release](https://github.com/bryzyvibe/pinpick/releases/latest) and unzip it.
2. Move the `pinpick` folder somewhere permanent, like Documents. The browser runs Pinpick from that folder.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and choose the `pinpick` folder.
5. Open Pinterest. There's a **Select** button at the bottom of the page.

**Update:** replace the files in your `pinpick` folder with the new ones. Pinpick notices within about 30 seconds and reloads itself.

## Use

| To | Do this |
| --- | --- |
| Start selecting | **Select**, the toolbar icon, or <kbd>⌥</kbd><kbd>⇧</kbd><kbd>S</kbd> |
| Pick pins | Tap one, or press and drag across several |
| Pick everything loaded | **Select all** or <kbd>⌘</kbd><kbd>A</kbd> |
| Go deeper into a pin | Hover, then **Open**, or <kbd>⌘</kbd>-click |
| Add the pin you're viewing | **Add this pin** |
| Save | **Download** or <kbd>Return</kbd> |
| Stop selecting | **Done** or <kbd>Esc</kbd> |

Picks are kept while you scroll, search, open pins, reload or switch Pinterest tabs, until you download or clear them.

## Where picks go

By default: `Downloads/Pinterest Pins/<search> <date>/01 <pin title>.jpg`

Click the folder button in the bar to change it on the spot:

- **Sort by** search and day, search, day, or no folders.
- **Collect into** one named folder, whatever you search for, like an offline board.
- **Location:** Downloads, or any folder you choose. Browsers don't tell extensions where a chosen folder is, so **Show in Finder** only works with Downloads. After a restart, the browser may ask you to allow the chosen folder again; until you do, picks go to Downloads.

Everything else, like renaming the *Pinterest Pins* folder, is under **All settings**, or right-click the toolbar icon → **Settings…**

## Save to a Pinterest board too

When you're logged in to Pinterest, the board button next to Download can also save your picks to one of your boards, or a new one. It's off until you choose a board, and your choice is remembered for each search. Boards Pinpick makes are secret unless you change that. Pins are saved one at a time, and Pinpick stops if Pinterest refuses one.

## What you get

- **Photos:** the original upload, falling back to a smaller size if the original isn't available.
- **GIFs:** the animated original.
- **Videos:** MP4 with sound. Newer pins stream picture and sound separately; Pinpick joins them without re-encoding. If a video can't be found, you get its still image and the bar says so.

Idea pins with several pages save their cover only.

## Privacy

Pinpick has no server, account or analytics. It talks only to Pinterest and Pinterest's image and video servers, using the Pinterest tab you already have open. It never sees your password. Settings, picks and a log of the last 30 events stay in your browser.

## Development

There's no build step and there are no dependencies. Clone the repo and choose that folder with **Load unpacked**. Pinpick reloads itself when `version` in `manifest.json` changes; for anything else, press reload on the extensions page.

| File | What it does |
| --- | --- |
| `content.js` | Select mode, the bar and its menus |
| `page-probe.js` | Reads titles and video addresses from Pinterest's own page data |
| `boards.js` | Lists, makes and saves to Pinterest boards |
| `background.js` | Finds the best file for each pick, downloads it, opens settings |
| `offscreen.js`, `mux.js` | Joins video and sound |
| `folder.js` | Saves into a folder you chose |
| `options.html`, `options.js` | The settings page |

To try a change in your own browsers, keep the folders they load separate from this repo, list them in `install-folders.txt` (one per line), and run `scripts/install.sh`.

To release: raise `version` in `manifest.json`, add it to `CHANGELOG.md`, and run `scripts/package.sh`. It checks the code and writes `dist/Pinpick-<version>.zip`.

## License

[MIT](LICENSE). It covers Pinpick's code, not the pins you save with it.

---

Not affiliated with or endorsed by Pinterest. Saved pins belong to the people who made them, so check their terms before reusing them.
