<div align="center">

# Cockpit Media Browser

**A standalone, zero-CDN media previewer, full file manager, and 50 MiB streaming code editor for [Cockpit](https://cockpit-project.org/) — Developed by [Dim Works](https://www.dimworks.org).**

[![CI](https://github.com/leuyim/cockpit-media-browser/actions/workflows/test.yml/badge.svg)](https://github.com/leuyim/cockpit-media-browser/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/leuyim/cockpit-media-browser?include_prereleases&sort=semver)](https://github.com/leuyim/cockpit-media-browser/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Cockpit](https://img.shields.io/badge/Cockpit-180%E2%80%93362%2B-0ea5e9.svg)](https://cockpit-project.org/)
[![Python](https://img.shields.io/badge/Python-3.8%2B-3776ab.svg)](https://www.python.org/)
[![Security](https://img.shields.io/badge/OWASP_Top_10-Hardened-22c55e.svg)](SECURITY.md)

**English** · [Español (README.es.md)](README.es.md)

<br>

![Cockpit Media Browser demo](docs/screenshots/demo.gif)

</div>

---

## Screenshots

| Dark Mode Gallery (Video + Image Thumbnails & Color Tags) | Light Mode & Multi-Selection Batch Bar |
| :---: | :---: |
| ![Dark gallery](docs/screenshots/gallery-dark.png) | ![Light gallery](docs/screenshots/gallery-light.png) |
| **Lightbox Media Viewer (Zoom & Transparency Backgrounds)** | **Smart Code Editor (50 MiB Buffer, Highlighting & Find/Replace)** |
| ![Lightbox preview](docs/screenshots/lightbox-media.png) | ![Smart editor](docs/screenshots/smart-editor.png) |

---

## Why Cockpit Media Browser?

Cockpit's official `cockpit-files` explorer is great for basic text files, but lacks **image/video thumbnail grids, zoomable lightbox previews, seekable video playback, and audio previews**.

**Cockpit Media Browser** solves that in a single **zero-dependency, zero-CDN plugin** that does **not** depend on `cockpit-files`, requires **no Node.js runtime**, and survives `apt`/`dnf` upgrades when installed per-user.

### Highlights

- **Real media previews**
  - **Images** (`png`, `jpg`, `jpeg`, `webp`, `gif`, `bmp`, `tif`, `svg`, `avif`, `heic`): cached server-side `ffmpeg` thumbnails (or direct browser fallback when `ffmpeg` is absent), lightbox with zoom (`Fit`, `100%`, `+`, `-`, `Ctrl+wheel`) and checkerboard/dark/light backgrounds.
  - **Videos** (`mp4`, `webm`, `mov`, `mkv`, `m4v`, `avi`, `ogv`): extracted video frame thumbnails with duration badges, HTML5 `<video>` player with `Blob` preload (up to `60 MiB`) for instant seeking, and `ffprobe` metadata.
  - **Audio** (`mp3`, `wav`, `ogg`, `opus`, `m4a`, `flac`, `aac`): embedded `<audio>` player with codec, duration, and sample-rate info.
  - **PDF**: isolated `Blob` preview inside the modal viewer.
- **Smart Text & Code Editor (up to 50 MiB streaming buffer)**
  - `256 KiB` chunked streaming read/write (no frozen tabs or WebSocket limits).
  - Local syntax highlighting (JSON, JS/TS, Python, PHP, HTML/XML, CSS, SQL, Bash, Markdown, YAML/TOML/INI/ENV).
  - Line numbers, automatic **High buffer** mode (`> 1 MiB` or `> 15,000` lines), `O(n)` line counting, adaptive debounce, Find & Replace (`Ctrl+F` / `Ctrl+H`), `Tab`/`Shift+Tab` indentation, JSON formatter/validator, and atomic `Ctrl+S` save preserving permissions.
- **Full file management**
  - Create folders/files, rename, **Copy / Cut / Paste** (`Ctrl+C`/`X`/`V`) with `(copy)` collision handling.
  - **Uploads** (files, folders, and recursive **Drag & Drop** including empty folders) over Cockpit's native binary `fsreplace1` channel with adaptive backpressure (compatible with legacy & modern bridges).
  - **Direct download** for single files and automatic **`.zip` archiving** (with filename deduplication) for folders or multi-selection.
  - **Visual `chmod` editor**: `r w x` matrix, octal input, recursive option, special-bit preservation, and `SUID`/`SGID` blocking.
  - **Recoverable Trash** (`~/.local/share/Trash`, FreeDesktop.org): restore, permanently delete, or empty trash.
  - **Path bookmarks**, **color highlights / Starred filter**, local & recursive subfolder search, grid/list views, S/M/L thumbnail sizes, and automatic dark/light theme.
- **6 built-in languages** (live switcher + auto-detection from Cockpit/browser)
  - 🇺🇸 **English** (`en`) · 🇪🇸 **Español** (`es`) · 🇧🇷 **Português** (`pt`) · 🇫🇷 **Français** (`fr`) · 🇩🇪 **Deutsch** (`de`) · 🇨🇳 **简体中文** (`zh`)

---

## Quick Install

### One-Liner (User Space — No `sudo` Required)

```sh
curl -fsSL https://github.com/leuyim/cockpit-media-browser/archive/refs/heads/main.tar.gz | tar -xz && ./cockpit-media-browser-main/install.sh --user && rm -rf cockpit-media-browser-main
```

Or with `wget`:

```sh
wget -qO- https://github.com/leuyim/cockpit-media-browser/archive/refs/heads/main.tar.gz | tar -xz && ./cockpit-media-browser-main/install.sh --user && rm -rf cockpit-media-browser-main
```

### Packages (`.deb` / `.rpm` / `.tar.gz`)

Download the latest release from [GitHub Releases](https://github.com/leuyim/cockpit-media-browser/releases):

```sh
# Debian / Ubuntu
sudo apt install ./cockpit-media-browser_*_all.deb

# RHEL / Fedora / Rocky / AlmaLinux
sudo dnf install ./cockpit-media-browser-*.noarch.rpm
```

### From Source

```sh
git clone https://github.com/leuyim/cockpit-media-browser.git
cd cockpit-media-browser
./install.sh --user          # or: sudo ./install.sh --system
```

Then reload Cockpit in your browser with **`Ctrl+Shift+R`** and open **Media Browser** in the sidebar.

### Uninstall

```sh
./install.sh --uninstall --user
# or:
sudo ./install.sh --uninstall --system
```

---

## Compatibility & Requirements

- **Cockpit**: `180` through `362+` (RHEL 8/9, Rocky/AlmaLinux, Debian 11+, Ubuntu 20.04/22.04/24.04+, Fedora, openSUSE, Arch, Alpine).
- **Required**: `cockpit`, `python3 >= 3.8` (standard library only).
- **Media thumbnails**: `ffmpeg` & `ffprobe` are bundled automatically as a hard dependency in `.deb` (`Depends: cockpit, python3, ffmpeg`) and best-effort auto-installed by `./install.sh` (kept as `Recommends: ffmpeg` in `.rpm` for stock AlmaLinux/Rocky/RHEL compatibility).

---

## Custom Bookmarks

Standard XDG folders (`Pictures`, `Videos`, `Music`, `Downloads`, `Documents`, `Desktop`, `Home`) are detected automatically. You can also define custom quick-access folders in `~/.config/cockpit-media-browser/bookmarks.json`:

```json
[
  { "label": "Projects", "path": "/srv/projects", "icon": "layers" },
  { "label": "Backups", "path": "/mnt/backups", "icon": "home" }
]
```

And pin/unpin any folder directly in the UI with the `☆` / `★` button in the path bar.

---

## Keyboard Shortcuts

| Context | Shortcut | Action |
| :--- | :--- | :--- |
| Explorer | `Ctrl+A` | Select all visible items |
| Explorer | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste |
| Explorer | `Delete` | Move selection to Trash |
| Explorer | `Esc` | Clear selection / close menu or modal |
| Lightbox | `←` / `→` | Previous / next item |
| Lightbox | `Space` | Play / pause video or audio |
| Image viewer | `+` / `-` / `0` | Zoom in / out / fit |
| Smart Editor | `Ctrl+S` | Atomic save |
| Smart Editor | `Ctrl+F` / `Ctrl+H` | Find / Find & replace |
| Smart Editor | `Tab` / `Shift+Tab` | Indent / outdent 2 spaces |

---

## Security (OWASP Top 10 Hardened)

See [SECURITY.md](SECURITY.md) for the full 5-cycle OWASP Top 10 matrix and vulnerability reporting instructions.

- Strict CSP (`script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`) with **no `'unsafe-inline'`** and **zero `innerHTML` markup assignments in `app.js`**.
- Same-origin XSS prevention: active web files (`.html`, `.htm`, `.xhtml`, `.svg`, `.xml`, `.js`, `.mjs`) downgrade to `text/plain; charset=utf-8` on inline open; PDFs render in isolated `Blob` URLs.
- Anti-SSRF via `-protocol_whitelist file` on `ffmpeg` and `ffprobe`, plus regular-file (`S_ISREG`) checks blocking FIFOs, sockets, and device nodes.
- Private `0700` cache/ZIP/Trash directories, `0600` artifacts, and structured JSON audit log (`audit.log`, rotated at `2 MiB`).
- No `SUID`/`SGID` in `chmod`, critical/kernel path guards (`/proc`, `/sys`, `/dev`, `$HOME`, `Trash`), anti-Zip-Slip `arcname` sanitization, and DoS caps on every batch operation.

---

## Development & Tests

```sh
make test              # Manifest, CSP, 6-lang i18n, zero-innerHTML, 12 MiB buffer & OWASP suite
make packages          # Build .tar.gz, .deb, .rpm (if rpmbuild installed), and SHA256SUMS
```

---

## License

Released under the [MIT License](LICENSE) — Built by **[Dim Works](https://www.dimworks.org)** ([www.dimworks.org](https://www.dimworks.org)).
