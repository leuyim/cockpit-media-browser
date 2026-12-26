<div align="center">

# Cockpit Media Browser

**Explorador multimedia, administrador de archivos completo y editor de código streaming (hasta 50 MiB) para [Cockpit](https://cockpit-project.org/), sin CDN ni dependencias — desarrollado por [Dim Works](https://www.dimworks.org) ([www.dimworks.org](https://www.dimworks.org)).**

[![CI](https://github.com/leuyim/cockpit-media-browser/actions/workflows/test.yml/badge.svg)](https://github.com/leuyim/cockpit-media-browser/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/leuyim/cockpit-media-browser?include_prereleases&sort=semver)](https://github.com/leuyim/cockpit-media-browser/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Cockpit](https://img.shields.io/badge/Cockpit-180%E2%80%93362%2B-0ea5e9.svg)](https://cockpit-project.org/)
[![Python](https://img.shields.io/badge/Python-3.8%2B-3776ab.svg)](https://www.python.org/)
[![Security](https://img.shields.io/badge/OWASP_Top_10-Hardened-22c55e.svg)](SECURITY.md)

[English (README.md)](README.md) · **Español**

<br>

![Demo de Cockpit Media Browser](docs/screenshots/demo.gif)

</div>

---

## Capturas de pantalla

| Galería en Modo Oscuro (Video + Imágenes y Etiquetas) | Modo Claro y Barra de Selección Múltiple |
| :---: | :---: |
| ![Galería oscura](docs/screenshots/gallery-dark.png) | ![Galería clara](docs/screenshots/gallery-light.png) |
| **Visor Lightbox (Zoom y Fondos de Transparencia)** | **Editor Inteligente (Buffer 50 MiB, Sintaxis y Buscar/Reemplazar)** |
| ![Visor lightbox](docs/screenshots/lightbox-media.png) | ![Editor inteligente](docs/screenshots/smart-editor.png) |

---

## Características principales

- **Previsualización multimedia real**
  - **Imágenes** (`png`, `jpg`, `jpeg`, `webp`, `gif`, `bmp`, `tif`, `svg`, `avif`, `heic`): miniaturas cacheadas en servidor con `ffmpeg` (o carga directa si no está instalado), visor lightbox con zoom (`Ajustar`, `100%`, `+`, `-`, `Ctrl+rueda`) y fondo ajedrezado/oscuro/claro.
  - **Videos** (`mp4`, `webm`, `mov`, `mkv`, `m4v`, `avi`, `ogv`): fotograma miniatura con duración, reproductor HTML5 `<video>` con precarga `Blob` (hasta `60 MiB`) para *seek* instantáneo y metadatos `ffprobe`.
  - **Audio** (`mp3`, `wav`, `ogg`, `opus`, `m4a`, `flac`, `aac`): reproductor `<audio>` integrado con duración, códec y kHz.
  - **PDF**: vista previa aislada desde `Blob`.
- **Editor de texto y código inteligente (buffer hasta 50 MiB en streaming)**
  - Lectura y escritura por bloques de `256 KiB` (sin congelar el navegador).
  - Resaltado local (JSON, JS/TS, Python, PHP, HTML/XML, CSS, SQL, Bash, Markdown, YAML/TOML/INI/ENV).
  - Numeración de líneas sincronizada, modo **`Buffer alto`** automático (`> 1 MiB` o `> 15,000` líneas), conteo `O(n)`, *debounce* adaptativo, Buscar/Reemplazar (`Ctrl+F` / `Ctrl+H`), indentación `Tab`/`Shift+Tab`, formateador JSON y guardado atómico (`Ctrl+S`).
- **Gestión completa de archivos (independiente de `cockpit-files`)**
  - Crear carpetas/archivos, renombrar, **Copiar / Cortar / Pegar** (`Ctrl+C`/`X`/`V`) con manejo de colisiones `(copia)`.
  - **Subidas** (archivos, carpetas y **Drag & Drop** recursivo incluyendo carpetas vacías) vía canal binario `fsreplace1` con *backpressure* adaptativo.
  - **Descarga directa** y **compresión `.zip` automática** (con deduplicación de nombres) para carpetas o selección múltiple.
  - **Editor visual de permisos (`chmod`)**: matriz `r w x`, octal, opción recursiva, preservación de bits especiales y bloqueo de `SUID`/`SGID`.
  - **Papelera recuperable** (`~/.local/share/Trash`, FreeDesktop.org): restaurar, eliminar definitivo o vaciar.
  - **Marcadores de ruta**, **etiquetas de color / Destacados ★**, búsqueda local y recursiva, vistas cuadrícula/lista y tema claro/oscuro.
- **6 idiomas integrados** (auto-detección y selector en vivo):
  - 🇺🇸 **English** (`en`) · 🇪🇸 **Español** (`es`) · 🇧🇷 **Português** (`pt`) · 🇫🇷 **Français** (`fr`) · 🇩🇪 **Deutsch** (`de`) · 🇨🇳 **简体中文** (`zh`)

---

## Instalación rápida

### Un solo comando (por usuario, sin `sudo`)

```sh
curl -fsSL https://github.com/leuyim/cockpit-media-browser/archive/refs/heads/main.tar.gz | tar -xz && ./cockpit-media-browser-main/install.sh --user && rm -rf cockpit-media-browser-main
```

Con `wget`:

```sh
wget -qO- https://github.com/leuyim/cockpit-media-browser/archive/refs/heads/main.tar.gz | tar -xz && ./cockpit-media-browser-main/install.sh --user && rm -rf cockpit-media-browser-main
```

### Paquetes (`.deb` / `.rpm` / `.tar.gz`)

Descarga la última versión desde [GitHub Releases](https://github.com/leuyim/cockpit-media-browser/releases):

```sh
# Debian / Ubuntu
sudo apt install ./cockpit-media-browser_*_all.deb

# RHEL / Fedora / Rocky / AlmaLinux
sudo dnf install ./cockpit-media-browser-*.noarch.rpm
```

### Desde el repositorio

```sh
git clone https://github.com/leuyim/cockpit-media-browser.git
cd cockpit-media-browser
./install.sh --user          # o global: sudo ./install.sh --system
```

Recarga Cockpit con **`Ctrl+Shift+R`** y verás **Media Browser** en el menú lateral.

---

## Seguridad (OWASP Top 10)

Consulta la matriz completa de 5 ciclos de endurecimiento en [SECURITY.md](SECURITY.md): CSP estricta sin `'unsafe-inline'`, cero `innerHTML` en `app.js`, degradación de archivos web activos a `text/plain`, PDF en `Blob` aislado, bloqueo de `SUID`/`SGID` y rutas de kernel (`/proc`, `/sys`, `/dev`), verificación `S_ISREG` contra FIFOs, anti-Zip-Slip, anti-SSRF (`-protocol_whitelist file`), permisos `0700`/`0600` y `audit.log` JSON con rotación.

---

## Pruebas y empaquetado

```sh
make test              # Valida manifest, CSP, 6 idiomas, buffer 12 MiB y controles OWASP
make packages          # Genera .tar.gz, .deb, .rpm (si rpmbuild existe) y SHA256SUMS
```

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE) — Desarrollado por **[Dim Works](https://www.dimworks.org)** ([www.dimworks.org](https://www.dimworks.org)).
