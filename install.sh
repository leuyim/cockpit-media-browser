#!/usr/bin/env sh
set -eu

PLUGIN_NAME="media-browser"
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SRC_DIR="$SCRIPT_DIR/$PLUGIN_NAME"

MODE="user"
UNINSTALL=0

usage() {
  cat <<EOF
Uso: ./install.sh [opciones]

Opciones:
  --user        Instala en \${XDG_DATA_HOME:-\$HOME/.local/share}/cockpit/$PLUGIN_NAME (por defecto, sin sudo)
  --system      Instala en /usr/share/cockpit/$PLUGIN_NAME (requiere permisos de root/sudo)
  --uninstall   Elimina el plugin del destino seleccionado
  -h, --help    Muestra esta ayuda
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --user) MODE="user" ;;
    --system) MODE="system" ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opción desconocida: $1" >&2; usage >&2; exit 1 ;;
  esac
  shift
done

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
