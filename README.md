# gotcha!

A personal assistant that keeps your tasks and reminders in one place. Built with Electron and plain HTML/CSS/JavaScript — no framework or account required.

## Run it

```bash
npm install
npm start
```

The app opens as a desktop window. Data is saved in your browser's local storage on this device.

## Build the Windows installer

```bash
npm install
npm run dist
```

The NSIS installer (`gotcha! Setup 1.0.0.exe`) is written to `dist/`. It lets you choose the install folder and creates desktop and Start menu shortcuts. `npm run pack` builds an unpacked folder in `dist/win-unpacked` instead of an installer.

The installer is unsigned, so Windows SmartScreen may warn on first run. Choose **More info → Run anyway** if that appears.

## Features

### Tasks
- **Quick add** with natural language: `Pay bills tomorrow 5pm #errands !high` parses dates, times, categories and priorities.
- Full editor with notes, tags, checklist steps, category, priority, due date/time, repeat rule and reminder lead time.
- Views: Today, Upcoming, All tasks, Completed. Search includes titles, notes, tags and checklist steps.
- Checklists with progress; expand a task's steps directly in the list.
- Optional **custom drag-to-reorder** mode for manual task ordering.

### Reminders
- Native Windows notifications plus in-app alerts with **10m / 1h / tomorrow** snooze presets and a Done shortcut.
- **Quiet hours** hold reminders during a chosen window and deliver them when it ends.
- Three sound presets (soft chime, bell, pop) with an optional sound preview in Settings.
- **Reminder history** with an unread badge, available from the bell icon in the top bar.

### Recurrence
- Daily, weekdays, weekly or monthly. Completing an occurrence advances the due date and records a completion count.
- **Skip** a single occurrence without counting it as done.

### Organization
- Five built-in categories, custom categories with colors, and clickable tag filters.
- Five themes (dark, light, midnight, forest, solar) and comfortable/compact density. The bell-and-smiley logo recolors with the active theme.
- "Next up" and daily progress widgets.

### Menu & shortcuts
The desktop app has a custom menu: **gotcha!** (Settings, Quit), **Task** (New task, export/import), **View** (Today/Upcoming/All/Completed, search, history, reload), **Window**, and **Help** (shortcut list, About). Shortcuts include `Ctrl+N` new task, `Ctrl+1`–`Ctrl+4` views, `Ctrl+F` search, `Ctrl+,` settings, `Ctrl+H` history, and `/` quick add.

### Backup & sync
- Export/import JSON backups.
- **Automatic daily backup** into a folder you choose.
- **Folder sync**: put `gotcha-sync.json` in a OneDrive/Dropbox folder and point other devices at it. Changes use last-write-wins. Folder features require the desktop app.

### Android APK
A signed APK is available on the [v1.0.0 release page](https://github.com/swarnim-hupagi/gotcha-app/releases/tag/v1.0.0): **[gotcha-v1.0.0.apk](https://github.com/swarnim-hupagi/gotcha-app/releases/download/v1.0.0/gotcha-v1.0.0.apk)**.

- Requires Android 8.0 or newer (API 24).
- Download the APK, open it, and allow installation from your browser/file manager when prompted.
- The app is a Trusted Web Activity wrapper around the hosted PWA. Digital Asset Links are configured so it launches full-screen without a browser address bar.
- It needs an internet connection for the live app; the web app shell is cached for offline use after the first load.
- Reminders fire while the app is open. True background push notifications are not included.
- Keep the release keystore if you plan to publish future updates with the same package identity.

### Mobile / PWA
The web app is hosted at **https://swarnim-hupagi.github.io/gotcha-app/** — open it on a phone and install it:

- **Android / Chrome:** menu → **Install app**, or use the Install button in Settings.
- **iPhone / Safari:** Share → **Add to Home Screen**. The Install button is not available in iOS Safari.

The mobile layout has a slide-out menu for categories/settings and a bottom tab bar for Today, Upcoming, All and Done. Task actions are always visible on touch screens, dialogs open as bottom sheets, and the app shell works offline after the first load. Quick add has an **Add** button so you don't need to press Enter.

Reminders fire while the page is open. Browser notifications need permission; Android Chrome can show notification actions, while iPhone web apps cannot deliver background alerts. Folder backup/sync is desktop-only — use **Export JSON / Import JSON** to move tasks between devices. Tasks stay local to each device/browser.

## Tests

```bash
npm test
```

Tests cover date math, recurrence, quick-add parsing, quiet hours, normalization, tags and sync conflict rules.

## Regenerate icons

```bash
npm run icons
```

## Files

- `main.js` — Electron window, notifications and folder sync IPC
- `preload.js` — safe bridge between the page and Electron
- `index.html` / `styles.css` — interface and themes
- `renderer.js` — task logic, reminders, persistence and sync
- `date-utils.js` — date helpers
- `logic-utils.js` — pure normalization/quiet-hours/sync helpers
- `manifest.json` / `sw.js` / `icons/` — PWA support
- `tools/generate-icons.js` — dependency-free PNG icon generator
