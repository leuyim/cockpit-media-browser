# Cockpit Media Browser

Explorador multimedia y administrador de archivos completo para **Cockpit** (`180`–`362+`), diseñado para ser **100% independiente de `cockpit-files`**, **sin dependencias externas ni CDN**, con **endurecimiento OWASP Top 10** y un **editor de texto/código inteligente de alto buffer (hasta 50 MiB en streaming)**.

---

## Características principales

- **Previsualización multimedia real**
  - **Imágenes** (`png`, `jpg`, `jpeg`, `webp`, `gif`, `bmp`, `tif`, `svg`, `avif`, `heic`): miniaturas cacheadas en servidor con `ffmpeg` (o carga directa si no hay `ffmpeg`), visor lightbox con zoom (`Ajustar`, `100%`, `+`, `-`, `Ctrl+rueda`), doble clic y fondo ajedrezado/oscuro/claro.
  - **Videos** (`mp4`, `webm`, `mov`, `mkv`, `m4v`, `avi`, `ogv`): fotograma miniatura con duración y reproductor HTML5 `<video>` con precarga en `Blob` (hasta `60 MiB`) para avance/retroceso (*seek*) instantáneo y metadatos con `ffprobe`.
  - **Audio** (`mp3`, `wav`, `ogg`, `opus`, `m4a`, `flac`, `aac`): reproductor `<audio>` integrado con duración, códec y frecuencia de muestreo.
  - **PDF**: vista previa aislada en `Blob` dentro del visor.
- **Editor de texto y código inteligente (buffer hasta 50 MiB)**
  - Carga y guardado en **streaming por bloques de `256 KiB`** (sin congelar la pestaña ni saturar WebSockets).
  - Resaltado de sintaxis 100% local (JSON, JS/TS, Python, PHP, HTML/XML, CSS, SQL, Bash, Markdown, YAML/TOML/INI/ENV).
  - Numeración de líneas sincronizada, modo **`Buffer alto`** automático (`> 1 MiB` o `> 15,000` líneas), conteo de líneas `O(n)` y *debounce* adaptativo.
  - Buscar y reemplazar (`Ctrl+F` / `Ctrl+H`), indentación `Tab`/`Shift+Tab`, auto-indentación, formateador/validador JSON y guardado atómico (`Ctrl+S`) preservando permisos.
- **Administración completa de archivos**
  - Crear carpetas y archivos, renombrar, **Copiar / Cortar / Pegar** (`Ctrl+C`/`X`/`V`) con resolución de colisiones `(copia)`.
  - **Subida de archivos y carpetas** (botones + **Drag & Drop** recursivo, incluyendo carpetas vacías) vía canal binario nativo `fsreplace1` con *backpressure* adaptativo compatible con bridges antiguos y modernos.
  - **Descarga directa** de archivos y **descarga automática en `.zip`** para carpetas o selección múltiple (con deduplicación de nombres).
  - **Editor visual de permisos (`chmod`)**: matriz `r w x`, modo octal y opción recursiva (conservando bits especiales, bloqueando `SUID`/`SGID`).
  - **Papelera recuperable (`~/.local/share/Trash`, FreeDesktop.org)**: restaurar, eliminar definitivamente o vaciar papelera.
  - **Marcadores de ruta** (`☆`/`★` persistentes), carpetas XDG automáticas, búsqueda local y recursiva en subcarpetas, filtros por tipo, selección múltiple (`Ctrl`/`Shift`+clic, `Ctrl+A`) y **etiquetas/resaltado de color** (`Destacados ★`).
  - **Modo claro / oscuro** automático según el tema de Cockpit o del sistema.

---

## Compatibilidad

- **Cockpit**: `180` hasta `362+` (RHEL 8/9, Rocky/AlmaLinux, Debian 11+, Ubuntu 20.04/22.04/24.04+, Fedora, openSUSE, Arch, Alpine).
- **Dependencias**:
  - **Requeridas**: `cockpit`, `python3 >= 3.8` (solo biblioteca estándar).
  - **Opcionales**: `ffmpeg` y `ffprobe` (para miniaturas de video/imágenes pesadas y metadatos multimedia). Si no están instalados, el explorador sigue funcionando y muestra imágenes directamente en el navegador.

---

## Instalación

### Opción 1: Por usuario (recomendada — sin `sudo`)

```sh
git clone https://github.com/leuyim/cockpit-media-browser.git
cd cockpit-media-browser
./install.sh --user
```

Instala en `${XDG_DATA_HOME:-$HOME/.local/share}/cockpit/media-browser`. No modifica paquetes del sistema y sobrevive a actualizaciones de `apt`/`dnf`.

### Opción 2: Global para todos los usuarios

```sh
sudo ./install.sh --system
```

Instala en `/usr/share/cockpit/media-browser`.

### Desinstalación

```sh
./install.sh --uninstall --user
# o global:
sudo ./install.sh --uninstall --system
```

Después de instalar o actualizar, recarga Cockpit en tu navegador con `Ctrl+Shift+R`. Aparecerá como **Explorador Multimedia** en el menú lateral.

---

## Marcadores personalizados opcionales

Además de detectar automáticamente las carpetas XDG del usuario (`Imágenes`, `Videos`, `Música`, `Descargas`, `Documentos`, `Escritorio`, `Home`), puedes definir marcadores preconfigurados en:

`~/.config/cockpit-media-browser/bookmarks.json`

```json
[
  { "label": "Proyectos", "path": "/srv/proyectos", "icon": "layers" },
  { "label": "Respaldos", "path": "/mnt/backups", "icon": "home" }
]
```

También puedes fijar o quitar carpetas directamente desde la interfaz con el botón `☆` / `★` en la barra de ruta.

---

## Atajos de teclado

| Contexto | Atajo | Acción |
| :--- | :--- | :--- |
| Explorador | `Ctrl+A` | Seleccionar todos los elementos visibles |
| Explorador | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copiar / Cortar / Pegar |
| Explorador | `Delete` | Mover selección a la Papelera |
| Explorador | `Esc` | Limpiar selección / cerrar menú o modal |
| Visor multimedia | `←` / `→` | Archivo anterior / siguiente |
| Visor multimedia | `Espacio` | Reproducir / pausar video o audio |
| Visor imagen | `+` / `-` / `0` | Acercar / alejar / ajustar |
| Editor | `Ctrl+S` | Guardar archivo (atómico) |
| Editor | `Ctrl+F` / `Ctrl+H` | Buscar / Buscar y reemplazar |
| Editor | `Tab` / `Shift+Tab` | Indentar / desindentar 2 espacios |

---

## Seguridad (OWASP Top 10)

- **CSP estricta** en `manifest.json` sin `'unsafe-inline'`, con `object-src 'none'`, `base-uri 'none'`, `form-action 'self'` y `frame-ancestors 'self'`.
- **Cero XSS same-origin**: los archivos web activos (`.html`, `.htm`, `.xhtml`, `.svg`, `.xml`, `.js`, `.mjs`) se fuerzan a `text/plain; charset=utf-8` al abrirse *inline*; los `PDF` se renderizan desde `Blob` aislado.
- **Control de acceso**: bloqueo de `SUID`/`SGID` en `chmod`, protección de rutas críticas del sistema y `$HOME`, y validación estricta de `Path=` al restaurar desde Papelera.
- **Anti-SSRF**: `-protocol_whitelist file` en `ffmpeg` y `ffprobe`.
- **Límites DoS**: topes en buffer del editor (`50 MiB`), JSON por `stdin` (`4 MiB`), profundidad de carpetas (`32`) y compresión ZIP (`10,000` archivos / `2 GiB`).
- **Privacidad y auditoría**: directorios de caché, ZIPs y Papelera con permisos `0700`; archivos generados y `audit.log` (`${XDG_CACHE_HOME:-~/.cache}/cockpit-media-browser/audit.log`, rotación a `2 MiB`) con permisos `0600`.
- **Sin `shell=True`** y con separador `--` en argumentos CLI para manejar nombres con guiones, espacios y acentos.

---

## Pruebas

```sh
make test
```

Ejecuta `tests/test_suite.py` (sintaxis Python/JS, validación CSP, cero URLs externas, portabilidad XDG en un `HOME` aislado, buffer streaming de `12 MiB` y pruebas de seguridad OWASP).

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE).
