# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `2.3.x` | Yes |
| `< 2.3.0` | Upgrade recommended |

## Reporting a Vulnerability

Please report security issues privately via **GitHub Security Advisories** (`Security → Report a vulnerability`) or privately via https://www.dimworks.org rather than opening a public issue. We aim to acknowledge reports within 48 hours.

## OWASP Top 10 (2021) Controls

This plugin underwent 5 consecutive OWASP Top 10 review and hardening cycles:

| Category | Control |
| :--- | :--- |
| **A01 — Broken Access Control** | `chmod` blocks protected system paths, `/proc`, `/sys`, `/dev`, and `SUID`/`SGID` bits (`0o6000`). `mkdir`/`touch`/`rename`/`copy`/`trash`/`zip-create` guard critical roots and Trash. `trash-restore` rejects `..`, control characters, relative paths, and protected destinations. Regular-file checks (`S_ISREG`) reject FIFOs, sockets, and device nodes in `read-meta`, `read-text`, `probe`, `thumb`, and `zip-create`. |
| **A02 — Cryptographic & Privacy Failures** | Private `0700` permissions on cache, thumbnails, ZIP staging, and Trash directories; `0600` on generated thumbnails, metadata JSON, `.trashinfo`, `.zip` archives, and `audit.log`. External links use `rel="noopener noreferrer"`. Zero credentials stored. |
| **A03 — Injection (XSS / CLI / Prototype Pollution)** | Zero `shell=True`, `--` delimiter before positional CLI arguments, ASCII control character rejection in names, **zero markup `innerHTML` assignments in `app.js`**, `highlightCode` HTML-escapes all tokens (capped at `512 KiB` against ReDoS). Active web files (`.html`, `.htm`, `.xhtml`, `.svg`, `.xml`, `.js`, `.mjs`) forced to `text/plain; charset=utf-8` on inline open. PDFs rendered via isolated `Blob`. `state.highlights` uses `Object.create(null)` with strict allow-lists. |
| **A04 — Insecure Design (DoS)** | Hard limits on editor buffer (`50 MiB` streaming), stdin JSON (`4 MiB` / `10,000` items), `mkdirs` (`2,000` / depth `32`), directory listing (`20,000`), Trash listing (`5,000`), recursive search (`5,000` dirs / `10s`), upload batch (`2,000` files), and ZIP archiving (`10,000` files / `2 GiB`). |
| **A05 — Security Misconfiguration** | Strict CSP in `manifest.json` with no `'unsafe-inline'`, `script-src 'self'`, `style-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'self'`. Zero inline scripts, inline styles, or event handler attributes. |
| **A06 — Vulnerable & Outdated Components** | Zero third-party JS/CSS/Python dependencies and zero CDN assets. Uses only Python 3 stdlib, native browser APIs, and Cockpit's built-in bridge. |
| **A07 — Identification & Authentication Failures** | Delegates 100% of authentication and privilege boundaries to Cockpit's native authenticated session (`csrf_token` + no `superuser` escalation). |
| **A08 — Software & Data Integrity Failures** | Anti-Zip-Slip `arcname` sanitization (strips leading `/`, `..`, backslashes, and control characters). Atomic writes via temp file + `fsync` + `os.replace`. Release packages include `SHA256SUMS`. |
| **A09 — Security Logging & Monitoring Failures** | Structured JSON-line audit log at `${XDG_CACHE_HOME:-~/.cache}/cockpit-media-browser/audit.log` (`0600`, auto-rotated at `2 MiB`) for all mutating operations. |
| **A10 — Server-Side Request Forgery (SSRF)** | `-protocol_whitelist file` passed to both `ffmpeg` and `ffprobe` before `-i`, paired with absolute local path and `S_ISREG` checks. |
