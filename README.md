<img src="icons/icon128.png" width="72" alt="">

# Pinpick

Select pins on Pinterest like photos on an iPhone, then save them all at once in full quality: photos, GIFs and videos with sound. Works on X too, if you switch it on.

Works in Chrome, Dia, Cra, Arc, Brave, Edge and other Chromium browsers. Not Safari or Firefox.

![Pinpick's bar with the "Save picks into" menu open](docs/save-menu.png)

## Install

1. Download `Pinpick-<version>.zip` from the [latest release](https://github.com/bryzyvibe/pinpick/releases/latest) and unzip it.
2. Move the `pinpick` folder somewhere permanent, like Documents. The browser runs Pinpick from that folder.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and choose the `pinpick` folder.
5. Open Pinterest. There's a **Select** button at the bottom of the page.

## Update

Already have Pinpick? Your settings, picks and saved files stay as they are.

1. Download `Pinpick-<version>.zip` from the [latest release](https://github.com/bryzyvibe/pinpick/releases/latest) and unzip it.
2. Copy everything inside the new `pinpick` folder into the one you already use, and replace the old files. Keep that folder where it is, with the same name.
3. Pinpick notices within about 30 seconds and reloads itself. If it doesn't, press the reload arrow on Pinpick's card at `chrome://extensions`.

The version number is on that card, and what's new is in the [changelog](CHANGELOG.md).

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

Picks are kept while you scroll, search, open pins, reload or switch tabs, until you download or clear them.

## Use it on X

X is off until you turn it on: right-click the toolbar icon → **Settings…** → **Sites** → **X**, and allow it when your browser asks.

- A pick is one photo, video or GIF, so you can take a single photo from a post with four.
- It works on your home feed, searches, profiles, Media tabs and single posts.
- **Select all** leaves ads out.
- Picks go to `Downloads/X Posts/<search or @profile> <date>/01 @handle – First line of the post.mp4`. Collections can hold picks from both sites.
- Photos are saved in their original size, and videos in the best quality X has, up to 4K. X stores GIFs as short MP4s, so that's what you get.
- Live broadcasts can't be picked.

## Where picks go

By default: `Downloads/Pinterest Pins/<search> <date>/01 <pin title>.jpg`

Numbers carry on from what's already in the folder: after 09 comes 10. Pinterest picks are named after the pin's title or description, and X picks after who posted them and the first line or sentence of the post.

Click the folder button in the bar to change it on the spot:

- **Sort by** search and day, search, day, or no folders.
- **Collect into** one named folder, whatever you search for, like an offline board. If you've chosen a folder, the list also shows the folders already in it.
- **Location:** Downloads, or any folder you choose. Browsers don't tell extensions where a chosen folder is, so **Show in Finder** only works with Downloads. If you choose the folder Pinpick already uses in Downloads, it spots that after your next save there and shows one location. After a restart, the browser may ask you to allow the chosen folder again; until you do, picks go to Downloads.

Everything else, like renaming the *Pinterest Pins* folder, is under **All settings**, or right-click the toolbar icon → **Settings…**

## Save to a Pinterest board too

When you're logged in to Pinterest, the board button next to Download can also save your picks to one of your boards, or a new one. It's off until you choose a board, and your choice is remembered for each search. Boards Pinpick makes are secret unless you change that. Pins are saved one at a time, and Pinpick stops if Pinterest refuses one.

## What you get

- **Photos:** the original upload, falling back to a smaller size if the original isn't available.
- **GIFs:** the animated original.
- **Videos:** MP4 with sound. Newer pins stream picture and sound separately; Pinpick joins them without re-encoding. If a video can't be found, you get its still image and the bar says so.

Idea pins with several pages save their cover only.

## Privacy

Pinpick has no server, account or analytics. It talks only to the sites you use it on (Pinterest, and X if you switch it on) and their image and video servers, using the tab you already have open. On X it only reads posts your tab has already loaded, and never likes, reposts, follows or posts. It never sees your password. Settings, picks and a log of the last 30 events stay in your browser.

## Development

There's no build step and there are no dependencies. Clone the repo and choose that folder with **Load unpacked**. Pinpick reloads itself when `version` in `manifest.json` changes; for anything else, press reload on the extensions page.

| File | What it does |
| --- | --- |
| `content.js` | Select mode, the bar and its menus |
| `sites/pinterest.js`, `sites/x.js` | How to find picks on each site and what to know about them |
| `sites/pinterest-page.js`, `sites/x-page.js` | Read titles and video addresses from the site's own page data |
| `sites/pinterest-boards.js` | Lists, makes and saves to Pinterest boards |
| `background.js` | Finds the best file for each pick, downloads it, opens settings |
| `offscreen.js`, `mux.js` | Joins video and sound |
| `folder.js` | Saves into a folder you chose, and reads the names and numbers already there |
| `names.js` | File names, with separate rules for Pinterest and X |
| `options.html`, `options.js` | The settings page |

To try a change in your own browsers, keep the folders they load separate from this repo, list them in `install-folders.txt` (one per line), and run `scripts/install.sh`.

To release: raise `version` in `manifest.json`, add it to `CHANGELOG.md`, and run `scripts/package.sh`. It checks the code and writes `dist/Pinpick-<version>.zip`.

## License

[MIT](LICENSE). It covers Pinpick's code, not the pins and posts you save with it.

---

Not affiliated with or endorsed by Pinterest or X. Saved pins and posts belong to the people who made them, so check their terms before reusing them.
