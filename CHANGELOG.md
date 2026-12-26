# Changelog

## 1.20.4

- YouTube MP4 downloads now prefer **QuickTime-friendly (H.264)** by default (up to 1080p), so saved videos and Shorts play directly in Finder Quick Look, QuickTime and editors on every Mac instead of saving AV1 files that older Macs can’t preview. You can still opt into 1440p or 4K (AV1) from the format menu or Settings.
- Very large 4K streams over 550 MB now step down automatically to the sharpest size that fits instead of failing.
- Fixed vertical YouTube Shorts quality caps (e.g. picking 1080p now keeps 1080×1920 Shorts at full 1080p instead of downgrading them), rescaled muxed audio track duration in MP4 headers, and stopped the toolbar from flashing green when a download fails.

## 1.20.3

- Fixed selecting YouTube Shorts and feed videos in Select mode: hovering over a Short no longer starts YouTube’s inline preview player over the card or opens the Short when you click to select it.

## 1.20.2

- Moving or deleting lots of saved files no longer slows Pinpick down. It notes them all at once, not one by one.
- **Retry** on a carousel never saves the same slide twice, even after **Save anyway** or with Duplicate protection off.
- If **Save anyway** fails, the pick stays in your list, so you can press **Retry**.
- The **Saved** badge now shows on every saved Instagram post. A few never got one because of how their link ends.

## 1.20.1

- Retrying a failed or stopped Instagram carousel now downloads only the slides that were missed instead of skipping the whole post. For any partial carousel already marked saved by 1.20.0, use **Save anyway** once.
- **Show in Finder** now checks that the file belongs to Pinpick and matches what you asked for, telling you where it was saved instead of opening a different file when the record is missing, and Recent saves now includes a **Show in Finder** button on each row.
- Pressing **Stop** now cancels only the tab you pressed it in, leaving downloads in other tabs and Sounds running.
- Files deleted or moved in Finder are detected when you open Select mode: their **Saved** badge looks quieter, tapping lets you pick them again with a note, and **Select all** still skips them.
- Two repins of the same picture picked in one batch are now saved only once, and Duplicate protection tracks thousands of saves reliably even if you reset memory while a save is finishing.
- Importing a backup now keeps this browser’s settings by default, offers an inline button to apply the backup’s settings too, drops download links from the other browser, and handles damaged files cleanly.
- Clearing Recent saves now notes that Duplicate protection is reset separately in Settings.
- Settings and Sounds now fit narrow 420 px windows without sideways scrolling.
- Added the LGPL notice for the bundled LAME MP3 encoder and updated documentation.

## 1.20.0

- **Duplicate protection across every site**: Pinpick now remembers thousands of photos, videos, reels and songs you’ve saved across Pinterest, Instagram, X and YouTube (including Pinterest repins of the same media, Instagram posts/reels/carousels, X per-media items, and YouTube MP4 vs MP3 separately), and seeds from your existing saves on upgrade.
- **Instant on-page awareness & overrides**: already-saved tiles show a calm **Saved** pill in select mode, **Select all** and drag-selecting skip duplicates automatically, and tapping an already-saved item tells you exactly which folder and filename it lives in — with one-click **Show in Finder** and **Pick anyway** / **Save anyway** overrides whenever you intentionally want another copy. Also warns in Sounds’ **Paste URL** drawer if a YouTube MP3 is already saved.
- **Settings & Backup sync**: new **Duplicate protection** card in Settings (on by default) showing how many saved references are tracked, an inline two-step **Reset memory** option, and full sync in **Backup & transfer**.

## 1.19.1

- **Studio UI redesign across Sounds, Recent saves, and Settings**: unified Obsidian + Luminous Cobalt 2-column app shell with a sticky left sidebar (moving Trending, Needs MP3, dynamic Vibes, Song Finder, Copy links, and Spreadsheet out of the Sounds top bar), clean underline tabs, spacious search, sculpted individual cards with subtle cobalt glow on hover/active playback, and Integration-style Site toggle rows in Settings.
- **Collections cleanup & live Finder folder sync**: manage and remove stale saved collections right from **Save picks into** (hover `×`) or the new **Collections** card in Settings; taller collection list and a one-click **Sync Finder folders** button if folder read access needs re-allowing after a browser restart.

## 1.19.0

- **Stop & Retry downloads**: an active download now turns **Done** into a red **Stop** button that aborts in-flight fetches, muxing and MP3 encoding cleanly. Any picks that fail or were stopped stay in your tray with a **Retry** button and an error highlight in **Your picks**, instead of being cleared.
- **Recent saves (Source History)**: new **Recent saves** page (linked from the top nav of Sounds/Settings, the toolbar icon menu, and **Save picks into**) keeping the last 250 downloaded references with thumbnails, folders, filters and direct **Open source** links. **Your picks** also flags items you’ve already saved before.
- **Sounds library upgrades**: cleaner two-tier toolbar (no awkward button wrapping), live result count with `/` quick search, one-click **Vibe** tag presets (`Cinematic`, `Electronic`, `Minimal`, `Upbeat`, `Ambient`, `Voiceover`, `Hype`, `Lo-fi`) plus dynamic Vibe filter pills, filter-aware **Copy** / **Spreadsheet** export, and a **Paste YouTube URL** drawer to save any YouTube link straight as a tagged MP3.
- **UI, motion & accessibility craft**: GPU-composited progress sweep (`scaleX`), `prefers-reduced-motion` support across all pages and the toolbar, crisp selection checkmarks, narrow/split-screen viewport safety, unified `Esc` + focus restoration across all 4 toolbar popovers, larger remove hit targets, inline folder error notices in Settings (replacing browser `alert()` dialogs), and a collapsible **Activity log & diagnostics** card in Settings.
- **4K memory safety**: offscreen muxing releases source buffers immediately and guards against >550 MB 4K streams before browser memory limits are hit.

## 1.18.5

- Added **Backup & transfer** in Settings: export and import your sounds, collections, folder counters, Pinterest board choices and settings as JSON when switching browsers or Macs (merges cleanly without overwriting existing items).
- Dia optimizations: full-song MP3 saves from Sounds now suppress Dia’s download pop-up panel, opening Sounds reuses the existing Sounds tab without resetting your filters/scroll, Settings tab focus checks are faster, and **Name it** includes an **Open reel** link plus macOS Menu Bar Shazam guidance.

## 1.18.4

- Fixed: every Instagram grid tile (including cropped 9:16 and 16:9 reel covers on Saved, Explore and Profile) now gets its top-right select circle and is selectable in one tap, including as you scroll.
- Upgraded Sounds dashboard: sort by date or title, group into sections by folder/collection or source (Instagram vs YouTube), filter by source or **Needs MP3**, and tag any sound with a **Vibe** note (e.g. "electronic digital vibe") that is searchable and exported in the spreadsheet. YouTube MP3 downloads are now tracked in Sounds too.
- Fixed: full-song MP3 saves from the Sounds page now also reset Cra’s download location back to `~/Downloads`.

## 1.18.3

- Fixed: **Get MP3** on the Sounds page could hang on "Searching YouTube…" when background YouTube tabs were sleeping. YouTube search now runs directly (~1s, no YouTube tab needed), background tab messages have a strict timeout and skip discarded tabs, and the Sounds page tracks how many full MP3s are saved while preserving search input focus.
- Fixed: flickering, dropped toolbar text, and orphaned checkmarks on Instagram's scrolling grids by isolating the bar's GPU compositing layer, removing per-tile blur layers, cleaning up recycled tiles, and stopping the observer from re-triggering on Pinpick's own badges.

## 1.18.2

- Much faster YouTube downloads: parallel HTTP Range chunking speeds up MP3 audio ~35× and large MP4 videos ~5–6×, and MP3/1080p picks go straight to the fastest working client.
- Tagged MP3s: saved MP3s now include ID3v2.3 title, artist, album and cover artwork for Finder, Apple Music and video editors.
- Instagram reels → full YouTube MP3s: press **Get MP3** on the Sounds page (or **Get full song** in the bar right after saving a reel) to see ranked YouTube matches, preview them in the player, and save the full track as an MP3 into your collection or `YouTube/Songs`. Includes batch **Get missing MP3s** with a **Stop** button, and clicking **YouTube** opens search straight in MP3 Select mode.

## 1.18.1

- Fixed: YouTube downloads could fail in signed-in browsers or hit stream 403s. Pinpick now requests public streams without sending browser cookies (`credentials: 'omit'`), falls back across YouTube player clients (`VISIONOS`, `IOS_PRODUCER`, `ANDROID_VR`) if one fails or returns 403, and logs the actual failure reason in `pinpickLog`.

## 1.18.0

- Pinpick works on YouTube: turn it on in Settings under Sites, pick videos on search results, feeds, channels, playlists, Shorts and video pages, and save them all at once.
- Choose **MP4** (the default, best quality up to 4K with picture and sound merged) or **MP3** (320 kbps by default; 256, 192 or 128 too), and a quality cap, with the chip in the bar or in Settings under YouTube.
- YouTube picks go to `Downloads/YouTube` (renameable), follow the same sorting and collections, and are named after the video.

## 1.17.0

- Every sound with a known song has a **YouTube** button on the Sounds page: it opens YouTube with the song and artist already searched. The spreadsheet has the same link for each song.

## 1.16.0

- **Your picks**: click "3 picked" in the bar to see what you've picked, from every tab, grouped by site and page. Open a pick, take it off the list, or download one group. When your picks are from another site, the bar says which.
- The Sounds page has a player: play any saved reel, with pause, position, volume and Stop. Esc stops it too, and it pauses when you go to another tab.
- **Name it** closes properly: save the song, press **No song found**, or cancel.

## 1.15.0

- **Name it**: find out which song is in an "Original audio" sound. Pinpick plays the reel on the Sounds page, you click your Shazam extension, and the song goes onto the list.
- **Song Finder**: every named song gets its full length, a preview and a link to buy it, from Apple's catalog. It's off until you turn it on, on the Sounds page.

## 1.14.0

- Instagram videos come with their sound as an audio file too: an `.m4a` next to the video, with the same name. You can switch this off in Settings.
- Save a creator's original sound in full: open it from the Sounds page and press **Save sound** in Pinpick's bar. It shows when Instagram allows that sound to be downloaded.
- Songs on the Sounds page link to the full track on Spotify, Apple Music and YouTube Music.

## 1.13.0

- Pinpick works on Instagram: turn it on in Settings, under Sites. Pick posts and reels on your feed, profiles, Reels, Explore and saved posts. A carousel saves every photo and video in it.
- Sounds: reels show the song they use while you're selecting, in orange when Instagram marks it as trending. Pinpick keeps a list of the sounds in everything you save, with a link to each one, so you can post with the same audio.

## 1.12.1

- Fixed: in browsers that reuse the last save folder, like Cra, normal downloads could follow your picks into a Pinpick folder. Pinpick now notices the first time that happens, points the browser back at your download folder, and does so after every save from then on.

## 1.12.0

- Adding to a folder carries on its numbering: after 09 comes 10, not another 01. This works for collections and for every other way of sorting.
- The folder menu lists the folders already in your chosen folder, so you can collect into any of them.
- Better file names. Pinterest names lose filler like "Image of a" and never stop on a loose word. X names use the first full line or sentence of the post.
- Progress follows the file as it arrives, with its size for big videos, instead of waiting at 0%.
- If the folder you chose is the one Pinpick already uses in Downloads, the menu shows it once, and Show in Finder works.

## 1.11.0

- Pinpick works on X: pick photos, videos and GIFs from your feed, searches, profiles and posts. It's off until you turn it on in settings, under Sites.
- X picks go to their own folder, X Posts, and are named after who posted them. Collections can hold picks from both sites.

## 1.10.0

- The folder button in the bar now opens every save option: sorting, collections and location, with the exact folder shown at the top.
- Switch between Downloads and your chosen folder in one tap. Pinpick remembers the chosen folder.
- The board list has switches for secret boards and for starting with the board named after your search.
- Settings always comes to you: Pinpick switches to the open settings tab, or opens it next to your current tab if the browser doesn't.
- Pinpick checks again whether the browser keeps download folders. Cra does since 1.0.3.

## 1.9

- Collections: gather picks from any search into one named folder.
- Cleaner file names for pins without a title.

## 1.8

- Choose any folder to save into.
- Files are named after the pin.
