#!/usr/bin/env sh
set -eu

VERSION="${1:-2.3.2}"
VERSION="${VERSION#v}"
case "$VERSION" in
  ""|*[!0-9A-Za-z._+-]*)
    echo "Invalid version string: $VERSION" >&2
    exit 1
    ;;
esac

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
DIST_DIR="$REPO_ROOT/dist"
PKG_NAME="cockpit-media-browser"

rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR"

# 1. Source tarball (.tar.gz)
STAGE_TAR="$DIST_DIR/${PKG_NAME}-${VERSION}"
mkdir -p "$STAGE_TAR/media-browser/src"
cp "$REPO_ROOT/install.sh" "$STAGE_TAR/"
cp "$REPO_ROOT/Makefile" "$STAGE_TAR/"
cp "$REPO_ROOT/README.md" "$STAGE_TAR/"
cp "$REPO_ROOT/README.es.md" "$STAGE_TAR/"
cp "$REPO_ROOT/LICENSE" "$STAGE_TAR/"
cp "$REPO_ROOT/SECURITY.md" "$STAGE_TAR/"
cp "$REPO_ROOT/media-browser/manifest.json" "$STAGE_TAR/media-browser/"
cp "$REPO_ROOT/media-browser/index.html" "$STAGE_TAR/media-browser/"
cp "$REPO_ROOT/media-browser/index.css" "$STAGE_TAR/media-browser/"
cp "$REPO_ROOT/media-browser/src/app.js" "$STAGE_TAR/media-browser/src/"
cp "$REPO_ROOT/media-browser/src/editor.js" "$STAGE_TAR/media-browser/src/"
cp "$REPO_ROOT/media-browser/src/i18n.js" "$STAGE_TAR/media-browser/src/"
cp "$REPO_ROOT/media-browser/src/helper.py" "$STAGE_TAR/media-browser/src/"
chmod 755 "$STAGE_TAR/install.sh" "$STAGE_TAR/media-browser/src/helper.py"
chmod 644 "$STAGE_TAR/media-browser/manifest.json" "$STAGE_TAR/media-browser/index.html" \
          "$STAGE_TAR/media-browser/index.css" "$STAGE_TAR/media-browser/src/app.js" \
          "$STAGE_TAR/media-browser/src/editor.js" "$STAGE_TAR/media-browser/src/i18n.js"

tar -C "$DIST_DIR" -czf "$DIST_DIR/${PKG_NAME}-${VERSION}.tar.gz" "${PKG_NAME}-${VERSION}"
rm -rf "$STAGE_TAR"
echo "Built: $DIST_DIR/${PKG_NAME}-${VERSION}.tar.gz"

# 2. Debian/Ubuntu package (.deb)
if command -v dpkg-deb >/dev/null 2>&1; then
  STAGE_DEB="$DIST_DIR/deb_stage"
  mkdir -p "$STAGE_DEB/DEBIAN" "$STAGE_DEB/usr/share/cockpit/media-browser/src"
  cat > "$STAGE_DEB/DEBIAN/control" <<EOF
Package: ${PKG_NAME}
Version: ${VERSION}
Section: web
Priority: optional
Architecture: all
Depends: cockpit, python3 (>= 3.8), ffmpeg
Maintainer: Dim Works <https://www.dimworks.org>
Homepage: https://leuyim.github.io/cockpit-media-browser/
Description: Standalone media browser, file manager, and smart editor for Cockpit
 Zero-CDN, zero-dependency Cockpit plugin developed by Dim Works with
 image/video/audio/PDF previews, bundled ffmpeg thumbnails, 50 MiB streaming
 code editor, recoverable Trash, 6 languages, and OWASP Top 10 hardening.
EOF
  cp "$REPO_ROOT/media-browser/manifest.json" "$STAGE_DEB/usr/share/cockpit/media-browser/"
  cp "$REPO_ROOT/media-browser/index.html" "$STAGE_DEB/usr/share/cockpit/media-browser/"
  cp "$REPO_ROOT/media-browser/index.css" "$STAGE_DEB/usr/share/cockpit/media-browser/"
  cp "$REPO_ROOT/media-browser/src/app.js" "$STAGE_DEB/usr/share/cockpit/media-browser/src/"
  cp "$REPO_ROOT/media-browser/src/editor.js" "$STAGE_DEB/usr/share/cockpit/media-browser/src/"
  cp "$REPO_ROOT/media-browser/src/i18n.js" "$STAGE_DEB/usr/share/cockpit/media-browser/src/"
  cp "$REPO_ROOT/media-browser/src/helper.py" "$STAGE_DEB/usr/share/cockpit/media-browser/src/"
  chmod 755 "$STAGE_DEB/usr/share/cockpit/media-browser/src/helper.py"
  chmod 644 "$STAGE_DEB/usr/share/cockpit/media-browser/manifest.json" \
            "$STAGE_DEB/usr/share/cockpit/media-browser/index.html" \
            "$STAGE_DEB/usr/share/cockpit/media-browser/index.css" \
            "$STAGE_DEB/usr/share/cockpit/media-browser/src/app.js" \
            "$STAGE_DEB/usr/share/cockpit/media-browser/src/editor.js" \
            "$STAGE_DEB/usr/share/cockpit/media-browser/src/i18n.js"
  dpkg-deb --root-owner-group --build "$STAGE_DEB" "$DIST_DIR/${PKG_NAME}_${VERSION}_all.deb" >/dev/null
  rm -rf "$STAGE_DEB"
  echo "Built: $DIST_DIR/${PKG_NAME}_${VERSION}_all.deb"
else
  echo "Note: dpkg-deb not found; skipping .deb package."
fi

# 3. RPM package (.rpm)
if command -v rpmbuild >/dev/null 2>&1; then
  RPM_TOP="$DIST_DIR/rpmbuild"
  mkdir -p "$RPM_TOP/BUILD" "$RPM_TOP/RPMS" "$RPM_TOP/SOURCES" "$RPM_TOP/SPECS" "$RPM_TOP/SRPMS"
  cp "$DIST_DIR/${PKG_NAME}-${VERSION}.tar.gz" "$RPM_TOP/SOURCES/"
  rpmbuild --define "_topdir $RPM_TOP" --define "pkg_version $VERSION" -bb "$REPO_ROOT/packaging/cockpit-media-browser.spec" >/dev/null
  find "$RPM_TOP/RPMS" -name '*.rpm' -exec cp {} "$DIST_DIR/" \;
  rm -rf "$RPM_TOP"
  echo "Built RPM in: $DIST_DIR/"
else
  echo "Note: rpmbuild not found; skipping .rpm package."
fi

# 4. SHA-256 checksums
cd "$DIST_DIR"
: > SHA256SUMS
for f in *.tar.gz *.deb *.rpm; do
  if [ -f "$f" ]; then
    sha256sum -- "$f" >> SHA256SUMS
  fi
done
echo "Built: $DIST_DIR/SHA256SUMS"
