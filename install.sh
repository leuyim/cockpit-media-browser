#!/usr/bin/env sh
set -eu

PLUGIN_NAME="media-browser"
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SRC_DIR="$SCRIPT_DIR/$PLUGIN_NAME"

MODE="user"
UNINSTALL=0
SKIP_DEPS=0

usage() {
  cat <<EOF
Uso: ./install.sh [opciones]

Instalador todo-en-uno (Desarrollado por Dim Works): verifica e instala
automáticamente python3 y ffmpeg cuando están disponibles en los repositorios.

Opciones:
  --user        Instala en \${XDG_DATA_HOME:-\$HOME/.local/share}/cockpit/$PLUGIN_NAME (por defecto, sin sudo)
  --system      Instala en /usr/share/cockpit/$PLUGIN_NAME (requiere permisos de root/sudo)
  --skip-deps   Omite la instalación automática de python3/ffmpeg
  --uninstall   Elimina el plugin del destino seleccionado
  -h, --help    Muestra esta ayuda
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --user) MODE="user" ;;
    --system) MODE="system" ;;
    --skip-deps) SKIP_DEPS=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opción desconocida: $1" >&2; usage >&2; exit 1 ;;
  esac
  shift
done

ensure_dependencies() {
  if [ "$SKIP_DEPS" -eq 1 ]; then
    return 0
  fi
  PREFIX=""
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    PREFIX="sudo"
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ] || [ -n "$PREFIX" ]; then
      if command -v dnf >/dev/null 2>&1; then $PREFIX dnf install -y python3 || true
      elif command -v apt-get >/dev/null 2>&1; then $PREFIX apt-get update && $PREFIX apt-get install -y python3 || true
      elif command -v zypper >/dev/null 2>&1; then $PREFIX zypper install -y python3 || true
      elif command -v pacman >/dev/null 2>&1; then $PREFIX pacman -S --noconfirm python || true
      elif command -v apk >/dev/null 2>&1; then $PREFIX apk add python3 || true
      fi
    fi
  fi
  if ! command -v ffmpeg >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ] || [ -n "$PREFIX" ]; then
      if command -v apt-get >/dev/null 2>&1; then $PREFIX apt-get install -y ffmpeg >/dev/null 2>&1 || true
      elif command -v dnf >/dev/null 2>&1; then $PREFIX dnf install -y ffmpeg >/dev/null 2>&1 || true
      elif command -v zypper >/dev/null 2>&1; then $PREFIX zypper install -y ffmpeg >/dev/null 2>&1 || true
      elif command -v pacman >/dev/null 2>&1; then $PREFIX pacman -S --noconfirm ffmpeg >/dev/null 2>&1 || true
      elif command -v apk >/dev/null 2>&1; then $PREFIX apk add ffmpeg >/dev/null 2>&1 || true
      fi
    fi
  fi
}

if [ "$MODE" = "system" ]; then
  TARGET_DIR="/usr/share/cockpit/$PLUGIN_NAME"
else
  DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
  TARGET_DIR="$DATA_HOME/cockpit/$PLUGIN_NAME"
fi

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -d "$TARGET_DIR" ]; then
    rm -rf "$TARGET_DIR"
    echo "Desinstalado: $TARGET_DIR"
  else
    echo "No estaba instalado en: $TARGET_DIR"
  fi
  exit 0
fi

if [ ! -f "$SRC_DIR/manifest.json" ]; then
  echo "Error: no se encontró $SRC_DIR/manifest.json" >&2
  exit 1
fi

ensure_dependencies

mkdir -p "$TARGET_DIR/src"
cp "$SRC_DIR/manifest.json" "$TARGET_DIR/manifest.json"
cp "$SRC_DIR/index.html" "$TARGET_DIR/index.html"
cp "$SRC_DIR/index.css" "$TARGET_DIR/index.css"
cp "$SRC_DIR/src/app.js" "$TARGET_DIR/src/app.js"
cp "$SRC_DIR/src/editor.js" "$TARGET_DIR/src/editor.js"
cp "$SRC_DIR/src/i18n.js" "$TARGET_DIR/src/i18n.js"
cp "$SRC_DIR/src/helper.py" "$TARGET_DIR/src/helper.py"
chmod 755 "$TARGET_DIR/src/helper.py"
chmod 644 "$TARGET_DIR/manifest.json" "$TARGET_DIR/index.html" "$TARGET_DIR/index.css" \
          "$TARGET_DIR/src/app.js" "$TARGET_DIR/src/editor.js" "$TARGET_DIR/src/i18n.js"

echo "Instalado correctamente en: $TARGET_DIR"

if command -v cockpit-bridge >/dev/null 2>&1; then
  if cockpit-bridge --packages 2>/dev/null | grep -q "$PLUGIN_NAME"; then
    echo "Cockpit detectó el plugin '$PLUGIN_NAME'."
  else
    echo "Aviso: verifica que la sesión de Cockpit esté recargada (Ctrl+Shift+R)."
  fi
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Nota: ffmpeg no está instalado. El plugin funcionará igual, mostrando imágenes directamente sin miniaturas de video."
fi
