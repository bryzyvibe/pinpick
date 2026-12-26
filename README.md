<img src="icons/icon128.png" width="72" alt="">

# Pinpick

Select pins on Pinterest like photos on an iPhone, then save them all in full quality: photos, GIFs and videos with sound. Works on X, Instagram and YouTube too, if you switch them on.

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
| Save | **Download** or <kbd>Return</kbd> (press **Stop** anytime while saving to cancel; failed picks stay in your tray with **Retry**; already-saved items are skipped automatically with **Show in Finder** and **Save anyway** overrides) |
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

## Use it on Instagram

Instagram is off until you turn it on: right-click the toolbar icon → **Settings…** → **Sites** → **Instagram**, and allow it when your browser asks.

- A pick is a whole post. A carousel saves every photo and video in it.
- It works on your home feed, profiles, Reels, Explore, saved posts and single posts. Not on Stories.
- Picks go to `Downloads/Instagram/<@profile or search> <date>/01 @handle – First line of the post.mp4`.
- Photos are the largest size Instagram has. Reels are saved as the MP4 that plays everywhere, usually 720p; Instagram's sharper versions are in a format QuickTime can't open.
- Explore and some grids only load covers. For those, Pinpick reads the post's public page without your login. If the post is from a private account, open it first and pick it there; otherwise you get the cover.

### Sounds

While you're selecting, reels show the song they use, in orange if Instagram marks it as trending. When you save a reel or a YouTube MP3, Pinpick keeps its sound: press the note button in the bar, or right-click the toolbar icon → **Sounds**. From there you can search (`/`), filter by site or **Vibe** tag presets, paste any YouTube URL to save a tagged MP3 directly, open the sound, copy filtered links, or export a spreadsheet. **Use audio** is in Instagram's phone app.

There are three ways to get the audio itself:

- **The part in the video**: every Instagram video you save gets an `.m4a` next to it, with the same name and length. Switch it off in Settings under the Instagram folder name.
- **A creator's whole original sound**: open the sound from the Sounds page and press **Save sound** in Pinpick's bar. The button shows when Instagram allows that sound to be downloaded.
- **A whole song**: when YouTube is turned on, press **Get MP3** on the Sounds page (or **Get full song** in the bar right after saving a reel) to search YouTube, preview the top ranked matches right in the player, and save the full track as a tagged `.mp3` with cover art into your current collection or `YouTube/Songs`. You can also click **Get missing MP3s** at the top of Sounds to save them all in one batch, or click **YouTube** to open YouTube search straight in MP3 Select mode. Turn on **Song Finder** for each song's exact length (used to rank YouTube matches), artwork, a preview and links to Spotify, Apple Music, YouTube Music and the iTunes Store.

Some reels have a song under a plain "Original audio" label. Press **Name it** on the Sounds page: Pinpick plays the reel, you click the Shazam extension in your toolbar, and type the song it finds, or press **No song found**.

## Use it on YouTube

YouTube is off until you turn it on: right-click the toolbar icon → **Settings…** → **Sites** → **YouTube**, and allow it when your browser asks.

- Pick videos on search results, home, subscriptions, channel pages, playlists, Shorts and a video's own page (**Add this video**). A pick is one video; ads, playlists and mixes are left out.
- Picks go to `Downloads/YouTube/<search, channel or feed> <date>/01 Title.mp4` (or `.mp3`). Collections can hold picks from every site.
- By default they are saved as **MP4** at **Max** quality with **QuickTime-friendly (H.264)** on (up to 1080p), so saved videos play in Finder Quick Look, QuickTime and editors on every Mac. Turn that off—or pick **1440p** or **4K**—to allow AV1 (plays in Quick Look on M3+ Macs, or in VLC/IINA). Very large 4K streams over 550 MB step down automatically to a size that fits.
- Use the **MP4 / MP3** chip in the bar (or Settings under YouTube) to save just the sound as **MP3** instead, at 320 kbps by default (256, 192 or 128 too), tagged with ID3 title, artist and cover art, or to cap the MP4 quality at 4K, 1440p, 1080p, 720p, 480p or 360p. The choice is kept for next time.
- Pinpick asks YouTube's player service for the video's public streams when you download (without sending your login cookies) and converts MP3 on your Mac. Made-for-kids videos save up to 1080p. Live streams and private, age-restricted or members-only videos can't be saved.

## Where picks go

By default: `Downloads/Pinterest Pins/<search> <date>/01 <pin title>.jpg`

Numbers carry on from what's already in the folder: after 09 comes 10. Pinterest picks are named after the pin's title or description, and X picks after who posted them and the first line or sentence of the post.

Click the folder button in the bar to change it on the spot:

- **Sort by** search and day, search, day, or no folders.
- **Collect into** one named folder, whatever you search for, like an offline board. If you've chosen a folder, the list also shows the folders already in it.
- **Location:** Downloads, or any folder you choose. Browsers don't tell extensions where a chosen folder is, so **Show in Finder** only works with Downloads. If you choose the folder Pinpick already uses in Downloads, it spots that after your next save there and shows one location. After a restart, the browser may ask you to allow the chosen folder again; until you do, picks go to Downloads.

Everything else, like renaming the *Pinterest Pins* folder, **Backup & transfer**, and the **Activity log & diagnostics** drawer, is under **All settings**, or right-click the toolbar icon → **Settings…**. Open **Recent saves** from the icon menu, **Save picks into**, or the top navigation bar to search your last 250 saved references and jump back to their original post, pin or video.

## Save to a Pinterest board too

When you're logged in to Pinterest, the board button next to Download can also save your picks to one of your boards, or a new one. It's off until you choose a board, and your choice is remembered for each search. Boards Pinpick makes are secret unless you change that. Pins are saved one at a time, and Pinpick stops if Pinterest refuses one.

## What you get

- **Photos:** the original upload, falling back to a smaller size if the original isn't available.
- **GIFs:** the animated original.
- **Videos:** MP4 with sound. Newer pins stream picture and sound separately; Pinpick joins them without re-encoding. If a video can't be found, you get its still image and the bar says so.

Idea pins with several pages save their cover only.

## Privacy

Pinpick has no server, account or analytics. It talks only to the sites you use it on (Pinterest, and X, Instagram and YouTube if you switch them on) and their image and video servers, using the tab you already have open. On X and Instagram it reads posts your tab has already loaded, and never likes, shares, follows or posts. When Instagram has only loaded a cover, Pinpick reads that post's public page without your login. On YouTube it asks YouTube's player service for the video's public formats **from an open YouTube tab** without your login (`credentials: 'omit'`), and downloads from Google's video servers without cookies. If no YouTube tab is open, it opens one quietly for the batch and closes it afterwards. MP3 conversion happens in your browser. It never sees your password. If you turn on Song Finder, Pinpick sends the titles and artists of your saved songs, and what you type under **Name it**, to Apple's public song search. Settings, picks, sounds and a log of the last 30 events stay in your browser.

## Development

There's no build step. Everything is plain JavaScript, plus one small vendored MP3 encoder in `vendor/wasm-media-encoders/` (an MIT-licensed wrapper around the LGPL-2.0-or-later LAME encoder compiled to WebAssembly; see `vendor/wasm-media-encoders/LICENSE`). Clone the repo and choose that folder with **Load unpacked**. Pinpick reloads itself when `version` in `manifest.json` changes; for anything else, press reload on the extensions page.

| File | What it does |
| --- | --- |
| `content.js` | Select mode, the bar and its menus |
| `sites/pinterest.js`, `sites/x.js`, `sites/instagram.js`, `sites/youtube.js` | How to find picks on each site and what to know about them |
| `sites/pinterest-page.js`, `sites/x-page.js`, `sites/instagram-page.js` | Read titles and video addresses from the site's own page data |
| `sites/instagram-post.js` | Reads one Instagram post: its files and its sound |
| `sites/youtube-formats.js` | Asks YouTube for a video's MP4 picture and M4A/WebM sound, and picks the best quality |
| `sounds.html`, `sounds.js` | The list of saved sounds |
| `songs.js` | Song Finder: looks songs up in Apple's catalog |
| `sites/pinterest-boards.js` | Lists, makes and saves to Pinterest boards |
| `background.js` | Finds the best file for each pick, downloads it, opens settings |
| `offscreen.js`, `mux.js`, `vendor/wasm-media-encoders/` | Joins video and sound, copies the sound out of a video, and encodes MP3 |
| `folder.js` | Saves into a folder you chose, and reads the names and numbers already there |
| `names.js` | File names, with separate rules for Pinterest, for X and Instagram, and for YouTube |
| `options.html`, `options.js` | The settings page |
| `tests/` | Browser tests: `tests/run.sh` runs them all |

To try a change in your own browsers, keep the folders they load separate from this repo, list them in `install-folders.txt` (one per line), and run `scripts/install.sh`.

[AGENTS.md](AGENTS.md) is the full guide to the code, the design and the rules, for people and coding agents.

To release: raise `version` in `manifest.json`, add it to `CHANGELOG.md`, and run `scripts/package.sh`. It checks the code and writes `dist/Pinpick-<version>.zip`.

## License

[MIT](LICENSE) for Pinpick's code. `vendor/wasm-media-encoders/` contains an MIT-licensed wrapper and a WebAssembly build of [LAME](https://lame.sourceforge.io/), which is licensed under the LGPL-2.0-or-later (see [vendor/wasm-media-encoders/LICENSE](vendor/wasm-media-encoders/LICENSE)). Neither license covers the pins, posts or videos you save with Pinpick.

---

Not affiliated with or endorsed by Pinterest, X, Instagram or YouTube. Saved pins and posts belong to the people who made them, so check their terms before reusing them.
