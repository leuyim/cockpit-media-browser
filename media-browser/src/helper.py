#!/usr/bin/env python3
"""Filesystem, media thumbnail/probe, Trash, ZIP, chmod, and text editor helper for Cockpit media-browser v2.0."""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import urllib.parse
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

try:
    import pwd
except ImportError:  # pragma: no cover
    pwd = None  # type: ignore[assignment]

try:
    import grp
except ImportError:  # pragma: no cover
    grp = None  # type: ignore[assignment]

HOME_DIR = Path.home()
XDG_CACHE_HOME = Path(os.environ.get("XDG_CACHE_HOME") or (HOME_DIR / ".cache"))
XDG_DATA_HOME = Path(os.environ.get("XDG_DATA_HOME") or (HOME_DIR / ".local" / "share"))
XDG_CONFIG_HOME = Path(os.environ.get("XDG_CONFIG_HOME") or (HOME_DIR / ".config"))

CACHE_ROOT = XDG_CACHE_HOME / "cockpit-media-browser"
CACHE_DIR = CACHE_ROOT / "thumbs"
ZIP_CACHE_DIR = CACHE_ROOT / "zips"
AUDIT_LOG_PATH = CACHE_ROOT / "audit.log"
TRASH_ROOT = XDG_DATA_HOME / "Trash"
TRASH_FILES_DIR = TRASH_ROOT / "files"
TRASH_INFO_DIR = TRASH_ROOT / "info"

MAX_TEXT_BYTES = 50 * 1024 * 1024          # 50 MiB editor buffer
MAX_STDIN_JSON_BYTES = 4 * 1024 * 1024     # 4 MiB JSON list cap
MAX_JSON_LIST_ITEMS = 10_000
MAX_MKDIRS_BATCH = 2_000
MAX_MKDIRS_DEPTH = 32
MAX_ZIP_FILES = 10_000
MAX_ZIP_RAW_BYTES = 2 * 1024 * 1024 * 1024 # 2 GiB
MAX_DIR_ENTRIES = 20_000
MAX_TRASH_LIST = 5_000
MAX_SEARCH_SECONDS = 10.0
AUDIT_MAX_BYTES = 2 * 1024 * 1024          # 2 MiB rotation threshold
STREAM_CHUNK_BYTES = 256 * 1024            # 256 KiB

KERNEL_PSEUDO_ROOTS = ("/proc", "/sys", "/dev")


def find_media_bin(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    for candidate in (f"/usr/bin/{name}", f"/usr/local/bin/{name}", f"/opt/homebrew/bin/{name}"):
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return ""


FFMPEG_BIN = find_media_bin("ffmpeg")
FFPROBE_BIN = find_media_bin("ffprobe")

XDG_FALLBACK_BOOKMARKS = [
    ("Pictures", ("Pictures", "Imágenes", "Imagenes", "Imagens", "Images", "Bilder", "图片"), "image", "bm_pictures"),
    ("Videos", ("Videos", "Vídeos", "Vidéos", "视频"), "video", "bm_videos"),
    ("Music", ("Music", "Música", "Musica", "Musique", "Musik", "音乐"), "sparkles", "bm_music"),
    ("Downloads", ("Downloads", "Descargas", "Téléchargements", "下载"), "layers", "bm_downloads"),
    ("Documents", ("Documents", "Documentos", "Dokumente", "文档"), "sparkles", "bm_documents"),
    ("Desktop", ("Desktop", "Escritorio", "Área de trabalho", "Bureau", "Schreibtisch", "桌面"), "layers", "bm_desktop"),
]

CUSTOM_BOOKMARKS_FILE = XDG_CONFIG_HOME / "cockpit-media-browser" / "bookmarks.json"

IMAGE_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp",
    ".tif", ".tiff", ".svg", ".avif", ".heic", ".ico",
}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi", ".ogv", ".flv", ".wmv"}
AUDIO_EXTS = {".mp3", ".wav", ".ogg", ".opus", ".m4a", ".flac", ".aac"}
PDF_EXTS = {".pdf"}
TEXT_EXTS = {
    ".txt", ".md", ".markdown", ".json", ".yaml", ".yml", ".toml", ".ini",
    ".cfg", ".conf", ".log", ".csv", ".tsv", ".xml", ".html", ".htm", ".css",
    ".scss", ".less", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py",
    ".sh", ".bash", ".zsh", ".php", ".sql", ".env", ".gitignore",
    ".dockerfile", ".service", ".nginx", ".htaccess", ".svg",
}

IGNORE_SEARCH_DIRS = {
    ".git", "node_modules", "__pycache__", ".cache", ".venv", "venv",
    ".pytest_cache", ".mypy_cache",
}
IGNORE_SEARCH_SUFFIXES = (".local/share/Trash",)

EXTRA_MIMES = {
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".heic": "image/heic",
    ".svg": "image/svg+xml",
    ".mkv": "video/x-matroska",
    ".mov": "video/quicktime",
    ".m4v": "video/mp4",
    ".ogv": "video/ogg",
    ".opus": "audio/opus",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".md": "text/markdown",
    ".yaml": "text/yaml",
    ".yml": "text/yaml",
    ".json": "application/json",
}

_PROTECTED_CANDIDATES = [
    "/", "/home", "/Users", "/etc", "/usr", "/var", "/bin", "/sbin",
    "/lib", "/lib64", "/boot", "/dev", "/proc", "/sys", "/opt", "/root",
    str(HOME_DIR),
    str(XDG_DATA_HOME),
    str(TRASH_ROOT),
    str(TRASH_FILES_DIR),
    str(TRASH_INFO_DIR),
]
PROTECTED_REALPATHS = {
    os.path.realpath(p) for p in _PROTECTED_CANDIDATES if p == "/" or os.path.exists(p)
} | {"/", "/home", os.path.realpath(str(HOME_DIR)), os.path.realpath(str(XDG_DATA_HOME)), os.path.realpath(str(TRASH_ROOT))}

_UID_CACHE: dict[int, str] = {}
_GID_CACHE: dict[int, str] = {}


def emit(obj: dict[str, Any], code: int = 0) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))
    sys.stdout.write("\n")
    sys.exit(code)


def ensure_private_dir(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass


def chmod_private_file(path: Path | str) -> None:
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def audit_log(action: str, detail: dict[str, Any]) -> None:
    try:
        ensure_private_dir(CACHE_ROOT)
        if AUDIT_LOG_PATH.is_file() and AUDIT_LOG_PATH.stat().st_size > AUDIT_MAX_BYTES:
            rotated = CACHE_ROOT / "audit.log.1"
            os.replace(AUDIT_LOG_PATH, rotated)
            chmod_private_file(rotated)
        record = {
            "ts": datetime.now().isoformat(timespec="seconds"),
            "action": action,
            "detail": detail,
        }
        line = json.dumps(record, ensure_ascii=False) + "\n"
        fd = os.open(str(AUDIT_LOG_PATH), os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as fh:
            fh.write(line)
        chmod_private_file(AUDIT_LOG_PATH)
    except OSError:
        pass


def read_stdin_json_list() -> list[str]:
    raw_bytes = sys.stdin.buffer.read(MAX_STDIN_JSON_BYTES + 1)
    if len(raw_bytes) > MAX_STDIN_JSON_BYTES:
        raise ValueError("Lista JSON excede el límite permitido (4 MiB).")
    raw = raw_bytes.decode("utf-8", errors="strict")
    if not raw.strip():
        return []
    data = json.loads(raw)
    if not isinstance(data, list):
        raise ValueError("Se esperaba una lista JSON por stdin")
    if len(data) > MAX_JSON_LIST_ITEMS:
        raise ValueError(f"Demasiados elementos (máximo {MAX_JSON_LIST_ITEMS}).")
    return [str(x) for x in data]


def uid_name(uid: int) -> str:
    if uid not in _UID_CACHE:
        if pwd is None:
            _UID_CACHE[uid] = str(uid)
        else:
            try:
                _UID_CACHE[uid] = pwd.getpwuid(uid).pw_name
            except KeyError:
                _UID_CACHE[uid] = str(uid)
    return _UID_CACHE[uid]


def gid_name(gid: int) -> str:
    if gid not in _GID_CACHE:
        if grp is None:
            _GID_CACHE[gid] = str(gid)
        else:
            try:
                _GID_CACHE[gid] = grp.getgrgid(gid).gr_name
            except KeyError:
                _GID_CACHE[gid] = str(gid)
    return _GID_CACHE[gid]


def classify_ext(ext: str) -> str:
    ext = ext.lower()
    if ext in IMAGE_EXTS:
        return "image"
    if ext in VIDEO_EXTS:
        return "video"
    if ext in AUDIO_EXTS:
        return "audio"
    if ext in PDF_EXTS:
        return "pdf"
    if ext in TEXT_EXTS:
        return "text"
    return "other"


def guess_mime(path: str, ext: str, kind: str) -> str:
    ext_l = ext.lower()
    if ext_l in EXTRA_MIMES:
        return EXTRA_MIMES[ext_l]
    mime, _ = mimetypes.guess_type(path)
    if mime:
        return mime
    if kind == "text":
        return "text/plain"
    return "application/octet-stream"


def parse_xdg_user_dirs() -> dict[str, str]:
    mapping: dict[str, str] = {}
    cfg = XDG_CONFIG_HOME / "user-dirs.dirs"
    if not cfg.is_file():
        return mapping
    try:
        text = cfg.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return mapping
    home_str = str(HOME_DIR)
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        v = v.replace("$HOME", home_str)
        if os.path.isabs(v):
            mapping[k] = os.path.normpath(v)
    return mapping


def load_custom_bookmarks() -> list[dict[str, str]]:
    if not CUSTOM_BOOKMARKS_FILE.is_file():
        return []
    try:
        raw = json.loads(CUSTOM_BOOKMARKS_FILE.read_text(encoding="utf-8", errors="replace"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(raw, list):
        return []
    out: list[dict[str, str]] = []
    for item in raw[:50]:
        if not isinstance(item, dict):
            continue
        label = str(item.get("label") or "").strip()[:60]
        path = str(item.get("path") or "").strip()
        icon = str(item.get("icon") or "folder").strip()
        if not label or not path:
            continue
        expanded = os.path.expanduser(path)
        if os.path.isabs(expanded):
            out.append({"label": label, "path": os.path.normpath(expanded), "icon": icon})
    return out


def is_under_kernel_root(path: str) -> bool:
    real = os.path.realpath(path)
    return any(real == r or real.startswith(r + os.sep) for r in KERNEL_PSEUDO_ROOTS)


def is_regular_file(path: str) -> bool:
    try:
        st = os.stat(path)
        return stat.S_ISREG(st.st_mode)
    except OSError:
        return False


def get_bookmarks() -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    seen: set[str] = set()

    def add_bm(label: str, path: str, icon: str, i18n_key: str = "") -> None:
        try:
            if not os.path.isdir(path):
                return
            real = os.path.realpath(path)
            if real in seen:
                return
            seen.add(real)
            entry = {"label": label, "path": path, "icon": icon}
            if i18n_key:
                entry["i18n_key"] = i18n_key
            out.append(entry)
        except OSError:
            return

    for bm in load_custom_bookmarks():
        add_bm(bm["label"], bm["path"], bm["icon"])

    xdg_dirs = parse_xdg_user_dirs()
    xdg_defs = [
        ("Pictures", "XDG_PICTURES_DIR", "image", "bm_pictures"),
        ("Videos", "XDG_VIDEOS_DIR", "video", "bm_videos"),
        ("Music", "XDG_MUSIC_DIR", "sparkles", "bm_music"),
        ("Downloads", "XDG_DOWNLOAD_DIR", "layers", "bm_downloads"),
        ("Documents", "XDG_DOCUMENTS_DIR", "sparkles", "bm_documents"),
        ("Desktop", "XDG_DESKTOP_DIR", "layers", "bm_desktop"),
    ]
    home_real = os.path.realpath(str(HOME_DIR))
    for label, key, icon, i18n_key in xdg_defs:
        p = xdg_dirs.get(key)
        if p and os.path.realpath(p) != home_real:
            add_bm(label, p, icon, i18n_key)

    for label, names, icon, i18n_key in XDG_FALLBACK_BOOKMARKS:
        for nm in names:
            cand = str(HOME_DIR / nm)
            if os.path.isdir(cand):
                add_bm(label, cand, icon, i18n_key)
                break

    add_bm("Home", str(HOME_DIR), "home", "bm_home")
    return out


def validate_entry_name(name: str) -> str | None:
    if not name or name in (".", ".."):
        return "Invalid name."
    if "/" in name or "\\" in name or re.search(r"[\x00-\x1f\x7f]", name):
        return "Name cannot contain '/', '\\' or control characters."
    return None


def validate_trash_name(name: str) -> str | None:
    return validate_entry_name(name)


def write_text_file_atomic(dest: Path, content: str) -> None:
    ensure_private_dir(dest.parent)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", dir=str(dest.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        chmod_private_file(tmp_path)
        os.replace(tmp_path, dest)
    except OSError:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def cleanup_thumb_cache(max_files: int = 1200) -> None:
    if not CACHE_DIR.is_dir():
        return
    try:
        jpgs: list[tuple[float, str]] = []
        with os.scandir(CACHE_DIR) as it:
            for de in it:
                if de.name.endswith(".jpg") and not de.name.startswith(".tmp_"):
                    try:
                        jpgs.append((de.stat().st_mtime, de.path))
                    except OSError:
                        continue
        if len(jpgs) <= max_files:
            return
        jpgs.sort(key=lambda x: x[0])
        for _, jpg_path in jpgs[: len(jpgs) - max_files]:
            try:
                os.unlink(jpg_path)
            except OSError:
                pass
            meta_path = jpg_path[:-4] + ".json"
            if os.path.exists(meta_path):
                try:
                    os.unlink(meta_path)
                except OSError:
                    pass
    except OSError:
        pass


def resolve_dir(raw_path: str) -> str:
    expanded = os.path.expanduser(raw_path.strip() or str(Path.home()))
    if not os.path.isabs(expanded):
        expanded = os.path.abspath(expanded)
    return os.path.normpath(expanded)


def count_trash() -> int:
    if not TRASH_INFO_DIR.is_dir():
        return 0
    cnt = 0
    try:
        with os.scandir(TRASH_INFO_DIR) as it:
            for de in it:
                if de.name.endswith(".trashinfo") and de.is_file():
                    cnt += 1
    except OSError:
        return 0
    return cnt


def entry_info(name: str, full_path: str, is_dir: bool, is_symlink: bool, stat_res: os.stat_result) -> dict[str, Any]:
    ext = "" if is_dir else os.path.splitext(name)[1].lower()
    kind = "dir" if is_dir else classify_ext(ext)
    mime = "inode/directory" if is_dir else guess_mime(full_path, ext, kind)
    mode_bits = stat.S_IMODE(stat_res.st_mode)
    return {
        "name": name,
        "path": full_path,
        "is_dir": is_dir,
        "is_symlink": is_symlink,
        "size": 0 if is_dir else int(stat_res.st_size),
        "mtime": float(stat_res.st_mtime),
        "ext": ext,
        "kind": kind,
        "mime": mime,
        "mode": f"{mode_bits:04o}",
        "mode_rwx": stat.filemode(stat_res.st_mode),
        "owner": uid_name(stat_res.st_uid),
        "group": gid_name(stat_res.st_gid),
        "writable": os.access(full_path, os.W_OK),
    }


def unique_dest_path(dest_dir: str, name: str, suffix_word: str = "copia") -> str:
    candidate = os.path.join(dest_dir, name)
    if not os.path.lexists(candidate):
        return candidate
    if os.path.isdir(candidate) and not os.path.islink(candidate):
        stem, ext = name, ""
    else:
        stem, ext = os.path.splitext(name)
        if name.startswith(".") and name.count(".") == 1:
            stem, ext = name, ""
    idx = 1
    while True:
        label = f" ({suffix_word})" if idx == 1 else f" ({suffix_word} {idx})"
        cand = os.path.join(dest_dir, f"{stem}{label}{ext}")
        if not os.path.lexists(cand):
            return cand
        idx += 1


def unique_trash_name(base_name: str) -> str:
    stem, ext = os.path.splitext(base_name)
    if base_name.startswith(".") and base_name.count(".") == 1:
        stem, ext = base_name, ""
    cand = base_name
    idx = 1
    while (
        os.path.lexists(TRASH_FILES_DIR / cand)
        or os.path.lexists(TRASH_INFO_DIR / f"{cand}.trashinfo")
    ):
        cand = f"{stem}_{idx}{ext}"
        idx += 1
    return cand


def is_subpath_or_same(child: str, parent: str) -> bool:
    c = os.path.realpath(child)
    p = os.path.realpath(parent)
    if c == p:
        return True
    p_pref = p if p.endswith(os.sep) else p + os.sep
    return c.startswith(p_pref)


def dir_size_bytes(path: str, max_items: int = 10000) -> int:
    total = 0
    seen = 0
    for root, dirs, files in os.walk(path, followlinks=False):
        for fname in files:
            seen += 1
            if seen > max_items:
                return total
            fp = os.path.join(root, fname)
            try:
                total += os.lstat(fp).st_size
            except OSError:
                continue
    return total


def cmd_list(args: argparse.Namespace) -> None:
    target = resolve_dir(args.dir)
    if not os.path.exists(target):
        emit({"ok": False, "error": f"La ruta no existe: {target}"})
    if not os.path.isdir(target):
        emit({"ok": False, "error": f"No es un directorio: {target}"})

    entries: list[dict[str, Any]] = []
    skipped = 0
    truncated = False
    try:
        with os.scandir(target) as it:
            for de in it:
                name = de.name
                if not args.show_hidden and name.startswith("."):
                    continue
                if len(entries) >= MAX_DIR_ENTRIES:
                    truncated = True
                    break
                try:
                    is_sym = de.is_symlink()
                    is_dir = de.is_dir(follow_symlinks=True)
                    st = de.stat(follow_symlinks=True)
                    entries.append(entry_info(name, os.path.join(target, name), is_dir, is_sym, st))
                except OSError:
                    try:
                        lst = de.stat(follow_symlinks=False)
                        mode_bits = stat.S_IMODE(lst.st_mode)
                        entries.append({
                            "name": name,
                            "path": os.path.join(target, name),
                            "is_dir": False,
                            "is_symlink": de.is_symlink(),
                            "broken": True,
                            "size": int(lst.st_size),
                            "mtime": float(lst.st_mtime),
                            "ext": os.path.splitext(name)[1].lower(),
                            "kind": "other",
                            "mime": "application/octet-stream",
                            "mode": f"{mode_bits:04o}",
                            "mode_rwx": stat.filemode(lst.st_mode),
                            "owner": uid_name(lst.st_uid),
                            "group": gid_name(lst.st_gid),
                            "writable": False,
                        })
                    except OSError:
                        skipped += 1
    except PermissionError:
        emit({"ok": False, "error": f"Permiso denegado al leer: {target}"})
    except OSError as exc:
        emit({"ok": False, "error": f"Error al leer directorio: {exc}"})

    entries.sort(key=lambda e: (0 if e["is_dir"] else 1, e["name"].lower()))
    parent = os.path.dirname(target) if target != "/" else None
    emit({
        "ok": True,
        "home": str(HOME_DIR),
        "current": target,
        "parent": parent,
        "bookmarks": get_bookmarks(),
        "entries": entries,
        "skipped": skipped,
        "truncated": truncated,
        "trash_count": count_trash(),
        "capabilities": {
            "ffmpeg": bool(FFMPEG_BIN),
            "ffprobe": bool(FFPROBE_BIN),
        },
    })


def parse_fps(rate_str: str | None) -> float | None:
    if not rate_str or rate_str in ("0/0", "0"):
        return None
    if "/" in rate_str:
        num, den = rate_str.split("/", 1)
        try:
            n, d = float(num), float(den)
            return round(n / d, 2) if d > 0 else None
        except ValueError:
            return None
    try:
        return round(float(rate_str), 2)
    except ValueError:
        return None


def run_ffprobe(file_path: str) -> dict[str, Any]:
    if not FFPROBE_BIN or not os.path.exists(FFPROBE_BIN):
        return {"ok": False, "missing_ffprobe": True, "error": "ffprobe no encontrado"}
    if not os.path.isabs(file_path) or not is_regular_file(file_path):
        return {"ok": False, "error": "Ruta multimedia local inválida o archivo especial"}
    cmd = [
        FFPROBE_BIN, "-v", "quiet", "-print_format", "json",
        "-protocol_whitelist", "file",
        "-show_format", "-show_streams", "-i", file_path,
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=8, check=False)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "ffprobe excedió el tiempo límite (8s)"}
    except OSError as exc:
        return {"ok": False, "error": str(exc)}

    if res.returncode != 0 or not res.stdout.strip():
        return {"ok": False, "error": (res.stderr or "ffprobe no pudo leer el archivo").strip()[:240]}

    try:
        raw = json.loads(res.stdout)
    except json.JSONDecodeError:
        return {"ok": False, "error": "Respuesta JSON inválida de ffprobe"}

    fmt = raw.get("format") or {}
    streams = raw.get("streams") or []
    vstream = next((s for s in streams if s.get("codec_type") == "video" and s.get("disposition", {}).get("attached_pic") != 1), None)
    if vstream is None:
        vstream = next((s for s in streams if s.get("codec_type") == "video"), None)
    astream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = None
    if fmt.get("duration") is not None:
        try:
            duration = round(float(fmt["duration"]), 3)
        except (TypeError, ValueError):
            duration = None

    bitrate = None
    if fmt.get("bit_rate") is not None:
        try:
            bitrate = int(fmt["bit_rate"])
        except (TypeError, ValueError):
            bitrate = None

    size = None
    if fmt.get("size") is not None:
        try:
            size = int(fmt["size"])
        except (TypeError, ValueError):
            size = None

    return {
        "ok": True,
        "format": fmt.get("format_name"),
        "duration": duration,
        "bitrate": bitrate,
        "size": size,
        "width": vstream.get("width") if vstream else None,
        "height": vstream.get("height") if vstream else None,
        "fps": parse_fps(vstream.get("avg_frame_rate") or vstream.get("r_frame_rate")) if vstream else None,
        "vcodec": vstream.get("codec_name") if vstream else None,
        "pix_fmt": vstream.get("pix_fmt") if vstream else None,
        "acodec": astream.get("codec_name") if astream else None,
        "sample_rate": int(astream["sample_rate"]) if astream and str(astream.get("sample_rate", "")).isdigit() else None,
        "channels": astream.get("channels") if astream else None,
    }


def atomic_ffmpeg_jpg(cmd: list[str], dest: Path, timeout: int = 20) -> bool:
    ensure_private_dir(CACHE_DIR)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".jpg", dir=str(CACHE_DIR))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        res = subprocess.run(cmd + [str(tmp_path)], capture_output=True, text=True, timeout=timeout, check=False)
        if res.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 0:
            chmod_private_file(tmp_path)
            os.replace(tmp_path, dest)
            return True
        return False
    except (subprocess.TimeoutExpired, OSError):
        return False
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def write_json_atomic(dest: Path, data: dict[str, Any]) -> None:
    ensure_private_dir(CACHE_DIR)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(CACHE_DIR))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
        chmod_private_file(tmp_path)
        os.replace(tmp_path, dest)
    except OSError:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def cmd_thumb(args: argparse.Namespace) -> None:
    raw_path = os.path.expanduser(args.file)
    width = max(120, min(1024, int(args.width)))
    if not is_regular_file(raw_path):
        emit({"ok": False, "error": f"Archivo regular no encontrado: {raw_path}"})

    ext = os.path.splitext(raw_path)[1].lower()
    kind = classify_ext(ext)
    if ext == ".svg":
        emit({"ok": True, "thumb_path": raw_path, "cached": True, "direct": True, "meta": {}})

    if kind not in ("image", "video"):
        emit({"ok": False, "error": f"Tipo no soportado para miniatura: {ext or kind}"})

    if not FFMPEG_BIN or not os.path.exists(FFMPEG_BIN):
        emit({"ok": False, "missing_ffmpeg": True, "error": "ffmpeg no disponible en este sistema"})

    try:
        real = os.path.realpath(raw_path)
        st = os.stat(real)
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo acceder al archivo: {exc}"})

    key_src = f"{real}|{st.st_mtime_ns}|{st.st_size}|{width}|v1".encode("utf-8", errors="replace")
    key = hashlib.sha256(key_src).hexdigest()
    thumb_path = CACHE_DIR / f"{key}.jpg"
    meta_path = CACHE_DIR / f"{key}.json"

    if thumb_path.is_file() and thumb_path.stat().st_size > 0:
        meta: dict[str, Any] = {}
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                meta = {}
        emit({"ok": True, "thumb_path": str(thumb_path), "cached": True, "meta": meta})

    scale_filter = f"scale='min({width},iw)':-2"
    meta = {}
    ok = False

    if kind == "video":
        meta = run_ffprobe(real)
        dur = meta.get("duration") if meta.get("ok") else None
        seek = min(1.5, float(dur) * 0.15) if isinstance(dur, (int, float)) and dur > 0.2 else 0.0
        base_cmd = [FFMPEG_BIN, "-y", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file"]
        if seek > 0:
            ok = atomic_ffmpeg_jpg(
                base_cmd + ["-ss", f"{seek:.3f}", "-i", real, "-frames:v", "1", "-vf", scale_filter, "-q:v", "4"],
                thumb_path, timeout=20,
            )
        if not ok:
            ok = atomic_ffmpeg_jpg(
                base_cmd + ["-ss", "0", "-i", real, "-frames:v", "1", "-vf", scale_filter, "-q:v", "4"],
                thumb_path, timeout=20,
            )
        if ok and meta:
            write_json_atomic(meta_path, meta)
    else:
        cmd = [
            FFMPEG_BIN, "-y", "-hide_banner", "-loglevel", "error",
            "-protocol_whitelist", "file",
            "-i", real, "-frames:v", "1", "-vf", scale_filter, "-q:v", "4",
        ]
        ok = atomic_ffmpeg_jpg(cmd, thumb_path, timeout=15)

    if not ok:
        emit({"ok": False, "error": f"No se pudo generar miniatura para: {os.path.basename(raw_path)}"})

    cleanup_thumb_cache(max_files=1200)
    emit({"ok": True, "thumb_path": str(thumb_path), "cached": False, "meta": meta})


def cmd_probe(args: argparse.Namespace) -> None:
    raw_path = os.path.expanduser(args.file)
    if not is_regular_file(raw_path):
        emit({"ok": False, "error": f"Archivo regular no encontrado: {raw_path}"})
    emit(run_ffprobe(raw_path))


def should_skip_dir(path: str, name: str, show_hidden: bool) -> bool:
    if name in IGNORE_SEARCH_DIRS:
        return True
    if not show_hidden and name.startswith("."):
        return True
    for suffix in IGNORE_SEARCH_SUFFIXES:
        if path.endswith(suffix):
            return True
    return False


def cmd_search(args: argparse.Namespace) -> None:
    base_dir = resolve_dir(args.dir)
    query = args.query.strip().lower()
    max_results = max(1, min(500, int(args.max)))
    media_only = bool(args.media_only)
    show_hidden = bool(args.show_hidden)

    if not os.path.isdir(base_dir):
        emit({"ok": False, "error": f"Directorio inválido: {base_dir}"})
    if not query and not media_only:
        emit({"ok": False, "error": "Indica un texto de búsqueda"})

    results: list[dict[str, Any]] = []
    visited_dirs = 0
    truncated = False
    max_dirs = 5000
    deadline = time.monotonic() + MAX_SEARCH_SECONDS

    for root, dirs, files in os.walk(base_dir, followlinks=False):
        visited_dirs += 1
        if visited_dirs > max_dirs or time.monotonic() > deadline:
            truncated = True
            break
        dirs[:] = [d for d in sorted(dirs) if not should_skip_dir(os.path.join(root, d), d, show_hidden)]

        for fname in files:
            if not show_hidden and fname.startswith("."):
                continue
            ext = os.path.splitext(fname)[1].lower()
            kind = classify_ext(ext)
            if media_only and kind not in ("image", "video", "audio"):
                continue
            if query and query not in fname.lower():
                continue
            full_path = os.path.join(root, fname)
            try:
                st = os.stat(full_path)
                is_sym = os.path.islink(full_path)
                results.append(entry_info(fname, full_path, False, is_sym, st))
            except OSError:
                continue
            if len(results) >= max_results * 3:
                truncated = True
                break
        if len(results) >= max_results * 3:
            break

    results.sort(key=lambda e: e["mtime"], reverse=True)
    if len(results) > max_results:
        truncated = True
        results = results[:max_results]

    emit({
        "ok": True,
        "base": base_dir,
        "query": args.query,
        "media_only": media_only,
        "truncated": truncated,
        "entries": results,
    })


def cmd_mkdir(args: argparse.Namespace) -> None:
    parent = resolve_dir(args.dir)
    name = args.name.strip()
    err = validate_entry_name(name)
    if err:
        emit({"ok": False, "error": err})
    if not os.path.isdir(parent):
        emit({"ok": False, "error": f"El directorio base no existe: {parent}"})
    if is_under_kernel_root(parent) or is_subpath_or_same(parent, str(TRASH_ROOT)):
        emit({"ok": False, "error": "No se permite crear carpetas dentro de rutas protegidas o Papelera."})
    target = os.path.join(parent, name)
    if os.path.lexists(target):
        emit({"ok": False, "error": f"Ya existe un elemento llamado '{name}'."})
    try:
        os.mkdir(target)
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo crear la carpeta: {exc}"})
    audit_log("mkdir", {"path": target})
    emit({"ok": True, "path": target})


def cmd_mkdirs(args: argparse.Namespace) -> None:
    base = resolve_dir(args.base_dir)
    if not os.path.isdir(base):
        emit({"ok": False, "error": f"El directorio base no existe: {base}"})
    base_real = os.path.realpath(base)
    base_pref = base_real if base_real.endswith(os.sep) else base_real + os.sep
    try:
        rel_paths = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    if len(rel_paths) > MAX_MKDIRS_BATCH:
        emit({"ok": False, "error": f"Demasiadas carpetas en un lote (máximo {MAX_MKDIRS_BATCH})."})

    created: list[str] = []
    errors: list[str] = []
    for rel in rel_paths:
        clean = rel.strip().strip("/")
        if not clean:
            continue
        parts = [p for p in clean.split("/") if p]
        if len(parts) > MAX_MKDIRS_DEPTH:
            errors.append(f"Profundidad máxima ({MAX_MKDIRS_DEPTH}) excedida: {rel}")
            continue
        if any(p in (".", "..") or "\\" in p or "\x00" in p for p in parts):
            errors.append(f"Ruta rechazada por seguridad: {rel}")
            continue
        cand = os.path.normpath(os.path.join(base_real, *parts))
        cand_real = os.path.realpath(cand)
        if cand_real != base_real and not cand_real.startswith(base_pref):
            errors.append(f"Ruta fuera del directorio destino: {rel}")
            continue
        try:
            os.makedirs(cand_real, exist_ok=True)
            created.append(cand_real)
        except OSError as exc:
            errors.append(f"{rel}: {exc}")

    if created:
        audit_log("mkdirs", {"base": base_real, "count": len(created)})
    if errors and not created:
        emit({"ok": False, "error": errors[0], "errors": errors, "created": created})
    emit({"ok": True, "created": created, "errors": errors})


def cmd_touch(args: argparse.Namespace) -> None:
    parent = resolve_dir(args.dir)
    name = args.name.strip()
    err = validate_entry_name(name)
    if err:
        emit({"ok": False, "error": err})
    if not os.path.isdir(parent):
        emit({"ok": False, "error": f"El directorio base no existe: {parent}"})
    if is_under_kernel_root(parent) or is_subpath_or_same(parent, str(TRASH_ROOT)):
        emit({"ok": False, "error": "No se permite crear archivos dentro de rutas protegidas o Papelera."})
    target = os.path.join(parent, name)
    if os.path.lexists(target):
        emit({"ok": False, "error": f"Ya existe un elemento llamado '{name}'."})
    try:
        fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
        os.close(fd)
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo crear el archivo: {exc}"})
    audit_log("touch", {"path": target})
    emit({"ok": True, "path": target})


def cmd_rename(args: argparse.Namespace) -> None:
    src = resolve_dir(args.path)
    new_name = args.new_name.strip()
    err = validate_entry_name(new_name)
    if err:
        emit({"ok": False, "error": err})
    if not os.path.lexists(src):
        emit({"ok": False, "error": f"No existe: {src}"})
    if (os.path.realpath(src) in PROTECTED_REALPATHS and not os.path.islink(src)) or is_under_kernel_root(src):
        emit({"ok": False, "error": "No se puede renombrar una ruta protegida del sistema."})
    if not os.path.islink(src) and is_subpath_or_same(src, str(TRASH_ROOT)):
        emit({"ok": False, "error": "No se puede renombrar elementos dentro de la Papelera."})
    parent = os.path.dirname(src)
    dst = os.path.join(parent, new_name)
    if src == dst:
        emit({"ok": True, "path": dst})
    if os.path.lexists(dst):
        emit({"ok": False, "error": f"Ya existe un elemento llamado '{new_name}'."})
    try:
        os.rename(src, dst)
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo renombrar: {exc}"})
    audit_log("rename", {"src": src, "dst": dst})
    emit({"ok": True, "path": dst})


def transfer_items(mode: str, dest_dir: str, on_conflict: str, sources: list[str]) -> dict[str, Any]:
    dest = resolve_dir(dest_dir)
    if not os.path.isdir(dest):
        return {"ok": False, "error": f"El destino no es un directorio válido: {dest}"}

    done: list[dict[str, str]] = []
    skipped: list[str] = []
    errors: list[str] = []

    for raw_src in sources:
        src = resolve_dir(raw_src)
        if not os.path.lexists(src):
            errors.append(f"No existe: {src}")
            continue
        if not os.path.islink(src) and os.path.realpath(src) in PROTECTED_REALPATHS:
            errors.append(f"Ruta protegida: {src}")
            continue

        is_dir = os.path.isdir(src) and not os.path.islink(src)
        if is_dir and is_subpath_or_same(dest, src):
            errors.append(f"No puedes {('copiar' if mode == 'copy' else 'mover')} '{os.path.basename(src)}' dentro de sí misma.")
            continue

        name = os.path.basename(src)
        dst = os.path.join(dest, name)

        if mode == "move" and os.path.realpath(src) == os.path.realpath(dst):
            skipped.append(src)
            continue

        if os.path.lexists(dst):
            if on_conflict == "skip":
                skipped.append(src)
                continue
            if on_conflict == "rename" or (mode == "copy" and os.path.realpath(src) == os.path.realpath(dst)):
                dst = unique_dest_path(dest, name, suffix_word="copia")
            elif on_conflict == "overwrite":
                if os.path.realpath(src) == os.path.realpath(dst):
                    dst = unique_dest_path(dest, name, suffix_word="copia")
                else:
                    try:
                        if os.path.isdir(dst) and not os.path.islink(dst):
                            shutil.rmtree(dst)
                        else:
                            os.unlink(dst)
                    except OSError as exc:
                        errors.append(f"No se pudo reemplazar '{name}': {exc}")
                        continue

        try:
            if mode == "copy":
                if is_dir:
                    shutil.copytree(src, dst, symlinks=True)
                elif os.path.islink(src):
                    os.symlink(os.readlink(src), dst)
                else:
                    shutil.copy2(src, dst)
            else:
                shutil.move(src, dst)
            done.append({"src": src, "dst": dst})
        except OSError as exc:
            errors.append(f"{name}: {exc}")

    if done:
        audit_log(mode, {"dest": dest, "count": len(done)})
    return {
        "ok": len(errors) == 0 or len(done) > 0,
        "done": done,
        "skipped": skipped,
        "errors": errors,
    }


def cmd_copy(args: argparse.Namespace) -> None:
    try:
        sources = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    emit(transfer_items("copy", args.dest, args.on_conflict, sources))


def cmd_move(args: argparse.Namespace) -> None:
    try:
        sources = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    emit(transfer_items("move", args.dest, args.on_conflict, sources))


def cmd_chmod(args: argparse.Namespace) -> None:
    mode_str = args.mode.strip()
    if not re.fullmatch(r"[0-7]{3,4}", mode_str):
        emit({"ok": False, "error": "Modo octal inválido (usa 3 o 4 dígitos entre 0 y 7, ej. 644 o 0755)."})
    mode_val = int(mode_str, 8)
    if (mode_val & 0o6000) != 0:
        emit({"ok": False, "error": "Por seguridad OWASP no se permiten bits SUID/SGID (solo 0000–1777)."})
    try:
        paths = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    if not paths:
        emit({"ok": False, "error": "No se indicaron rutas."})

    changed = 0
    errors: list[str] = []
    for raw_p in paths:
        p = resolve_dir(raw_p)
        if not os.path.lexists(p):
            errors.append(f"No existe: {p}")
            continue
        if is_under_kernel_root(p) or (not os.path.islink(p) and os.path.realpath(p) in PROTECTED_REALPATHS):
            errors.append(f"No se permite cambiar permisos de ruta protegida: {p}")
            continue
        try:
            if not os.path.islink(p):
                os.chmod(p, mode_val)
                changed += 1
            if args.recursive and os.path.isdir(p) and not os.path.islink(p):
                for root, dirs, files in os.walk(p, followlinks=False):
                    for d in dirs:
                        dp = os.path.join(root, d)
                        if not os.path.islink(dp):
                            try:
                                os.chmod(dp, mode_val)
                                changed += 1
                            except OSError as exc:
                                errors.append(f"{dp}: {exc}")
                    for f in files:
                        fp = os.path.join(root, f)
                        if not os.path.islink(fp):
                            try:
                                os.chmod(fp, mode_val)
                                changed += 1
                            except OSError as exc:
                                errors.append(f"{fp}: {exc}")
        except OSError as exc:
            errors.append(f"{p}: {exc}")

    if changed > 0:
        audit_log("chmod", {"mode": f"{mode_val:04o}", "recursive": bool(args.recursive), "changed": changed})
    emit({
        "ok": len(errors) == 0 or changed > 0,
        "mode": f"{mode_val:04o}",
        "changed": changed,
        "errors": errors,
    })


def ensure_trash_dirs() -> None:
    ensure_private_dir(TRASH_ROOT)
    ensure_private_dir(TRASH_FILES_DIR)
    ensure_private_dir(TRASH_INFO_DIR)


def parse_trashinfo(info_path: Path) -> tuple[str | None, str | None]:
    orig = None
    del_date = None
    try:
        text = info_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None, None
    for line in text.splitlines():
        if line.startswith("Path="):
            orig = urllib.parse.unquote(line[5:].strip())
        elif line.startswith("DeletionDate="):
            del_date = line[13:].strip()
    return orig, del_date


def cmd_trash(_args: argparse.Namespace) -> None:
    try:
        paths = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    if not paths:
        emit({"ok": False, "error": "No se indicaron elementos."})

    ensure_trash_dirs()
    trashed: list[dict[str, str]] = []
    errors: list[str] = []
    now_iso = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")

    for raw_p in paths:
        src = resolve_dir(raw_p)
        if not os.path.lexists(src):
            errors.append(f"No existe: {src}")
            continue
        is_sym = os.path.islink(src)
        check_path = os.path.normpath(os.path.abspath(src)) if is_sym else os.path.realpath(src)
        if check_path in PROTECTED_REALPATHS:
            errors.append(f"No se permite eliminar la ruta protegida: {src}")
            continue
        if not is_sym and is_subpath_or_same(src, str(TRASH_ROOT)):
            errors.append(f"'{os.path.basename(src)}' ya está dentro de la papelera.")
            continue
        if is_sym and check_path.startswith(os.path.realpath(str(TRASH_ROOT)) + os.sep):
            errors.append(f"'{os.path.basename(src)}' ya está dentro de la papelera.")
            continue

        tname = unique_trash_name(os.path.basename(src))
        dst_file = TRASH_FILES_DIR / tname
        info_file = TRASH_INFO_DIR / f"{tname}.trashinfo"
        encoded_path = urllib.parse.quote(src, safe="/")
        info_content = f"[Trash Info]\nPath={encoded_path}\nDeletionDate={now_iso}\n"

        try:
            write_text_file_atomic(info_file, info_content)
            shutil.move(src, str(dst_file))
            trashed.append({"src": src, "trash_name": tname})
        except OSError as exc:
            if info_file.exists():
                try:
                    info_file.unlink()
                except OSError:
                    pass
            errors.append(f"{os.path.basename(src)}: {exc}")

    if trashed:
        audit_log("trash", {"count": len(trashed), "items": [t["src"] for t in trashed[:20]]})
    emit({
        "ok": len(trashed) > 0 and len(errors) == 0 if len(paths) == 1 else (len(trashed) > 0 or len(errors) == 0),
        "trashed": trashed,
        "errors": errors,
        "trash_count": count_trash(),
    })


def cmd_trash_list(_args: argparse.Namespace) -> None:
    ensure_trash_dirs()
    items: list[dict[str, Any]] = []
    try:
        with os.scandir(TRASH_INFO_DIR) as it:
            for de in it:
                if len(items) >= MAX_TRASH_LIST:
                    break
                if not de.name.endswith(".trashinfo"):
                    continue
                tname = de.name[:-10]
                if validate_trash_name(tname):
                    continue
                info_path = TRASH_INFO_DIR / de.name
                file_path = TRASH_FILES_DIR / tname
                orig_path, del_date = parse_trashinfo(info_path)
                if not orig_path:
                    orig_path = str(Path.home() / tname)
                display_name = os.path.basename(orig_path) or tname
                is_dir = False
                is_sym = False
                size = 0
                exists = os.path.lexists(file_path)
                if exists:
                    try:
                        lst = os.lstat(file_path)
                        is_sym = stat.S_ISLNK(lst.st_mode)
                        is_dir = stat.S_ISDIR(lst.st_mode)
                        size = dir_size_bytes(str(file_path), max_items=1000) if is_dir else int(lst.st_size)
                    except OSError:
                        pass
                ext = "" if is_dir else os.path.splitext(display_name)[1].lower()
                kind = "dir" if is_dir else classify_ext(ext)
                mime = "inode/directory" if is_dir else guess_mime(str(file_path), ext, kind)
                items.append({
                    "trash_name": tname,
                    "name": display_name,
                    "path": str(file_path),
                    "original_path": orig_path,
                    "deletion_date": del_date or "",
                    "exists": exists,
                    "is_dir": is_dir,
                    "is_symlink": is_sym,
                    "size": size,
                    "ext": ext,
                    "kind": kind,
                    "mime": mime,
                })
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo leer la papelera: {exc}"})

    items.sort(key=lambda x: x.get("deletion_date", ""), reverse=True)
    emit({"ok": True, "entries": items, "trash_count": len(items)})


def cmd_trash_restore(_args: argparse.Namespace) -> None:
    try:
        names = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    ensure_trash_dirs()
    restored: list[dict[str, str]] = []
    errors: list[str] = []

    for tname in names:
        err = validate_trash_name(tname)
        if err:
            errors.append(f"Nombre de papelera inválido: {tname}")
            continue
        info_path = TRASH_INFO_DIR / f"{tname}.trashinfo"
        file_path = TRASH_FILES_DIR / tname
        if not info_path.is_file():
            errors.append(f"Metadatos no encontrados para: {tname}")
            continue
        orig_path, _ = parse_trashinfo(info_path)
        if not orig_path or "\x00" in orig_path or not os.path.isabs(orig_path):
            errors.append(f"Ruta original inválida para: {tname}")
            continue
        raw_parts = orig_path.split("/")
        if any(p == ".." for p in raw_parts):
            errors.append(f"Ruta original rechazada por seguridad ('..'): {orig_path}")
            continue
        norm_orig = os.path.normpath(orig_path)
        if norm_orig in PROTECTED_REALPATHS or norm_orig.startswith(os.path.realpath(str(TRASH_ROOT)) + os.sep):
            errors.append(f"Ruta original protegida rechazada: {norm_orig}")
            continue
        if not os.path.lexists(file_path):
            try:
                info_path.unlink()
            except OSError:
                pass
            errors.append(f"El archivo ya no existe en la papelera: {tname}")
            continue

        parent = os.path.dirname(norm_orig) or str(Path.home())
        base = os.path.basename(norm_orig) or tname
        try:
            os.makedirs(parent, exist_ok=True)
            dst = os.path.join(parent, base)
            if os.path.lexists(dst):
                dst = unique_dest_path(parent, base, suffix_word="restaurado")
            shutil.move(str(file_path), dst)
            info_path.unlink(missing_ok=True)
            restored.append({"trash_name": tname, "dst": dst})
        except OSError as exc:
            errors.append(f"{base}: {exc}")

    if restored:
        audit_log("trash-restore", {"count": len(restored)})
    emit({
        "ok": len(restored) > 0 or len(errors) == 0,
        "restored": restored,
        "errors": errors,
        "trash_count": count_trash(),
    })


def cmd_trash_delete(_args: argparse.Namespace) -> None:
    try:
        names = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    ensure_trash_dirs()
    deleted: list[str] = []
    errors: list[str] = []

    for tname in names:
        err = validate_trash_name(tname)
        if err:
            errors.append(f"Nombre de papelera inválido: {tname}")
            continue
        info_path = TRASH_INFO_DIR / f"{tname}.trashinfo"
        file_path = TRASH_FILES_DIR / tname
        try:
            if os.path.lexists(file_path):
                if os.path.isdir(file_path) and not os.path.islink(file_path):
                    shutil.rmtree(file_path)
                else:
                    os.unlink(file_path)
            info_path.unlink(missing_ok=True)
            deleted.append(tname)
        except OSError as exc:
            errors.append(f"{tname}: {exc}")

    if deleted:
        audit_log("trash-delete", {"count": len(deleted)})
    emit({
        "ok": len(deleted) > 0 or len(errors) == 0,
        "deleted": deleted,
        "errors": errors,
        "trash_count": count_trash(),
    })


def cmd_trash_empty(_args: argparse.Namespace) -> None:
    ensure_trash_dirs()
    removed = 0
    errors: list[str] = []
    for folder in (TRASH_FILES_DIR, TRASH_INFO_DIR):
        try:
            with os.scandir(folder) as it:
                for de in it:
                    fp = de.path
                    try:
                        if os.path.isdir(fp) and not os.path.islink(fp):
                            shutil.rmtree(fp)
                        else:
                            os.unlink(fp)
                        removed += 1
                    except OSError as exc:
                        errors.append(f"{de.name}: {exc}")
        except OSError as exc:
            errors.append(str(exc))

    audit_log("trash-empty", {"removed": removed})
    emit({"ok": len(errors) == 0, "removed": removed, "errors": errors, "trash_count": count_trash()})


def cleanup_old_zips(max_age_sec: int = 7200) -> None:
    if not ZIP_CACHE_DIR.is_dir():
        return
    now = time.time()
    try:
        with os.scandir(ZIP_CACHE_DIR) as it:
            for de in it:
                if not de.name.endswith(".zip"):
                    continue
                try:
                    if now - de.stat().st_mtime > max_age_sec:
                        os.unlink(de.path)
                except OSError:
                    continue
    except OSError:
        pass


def cmd_zip_create(_args: argparse.Namespace) -> None:
    try:
        paths = read_stdin_json_list()
    except (json.JSONDecodeError, ValueError) as exc:
        emit({"ok": False, "error": f"JSON inválido: {exc}"})
    valid = [resolve_dir(p) for p in paths if os.path.lexists(resolve_dir(p))]
    if not valid:
        emit({"ok": False, "error": "No hay archivos válidos para comprimir."})

    cleanup_old_zips()
    ensure_private_dir(ZIP_CACHE_DIR)
    if len(valid) == 1:
        base_name = re.sub(r"[^A-Za-z0-9._-]+", "_", os.path.basename(valid[0])).strip("_") or "descarga"
        dl_name = f"{base_name}.zip"
    else:
        dl_name = f"seleccion_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"

    fd, tmp_zip = tempfile.mkstemp(prefix=".zip_", suffix=".zip", dir=str(ZIP_CACHE_DIR))
    os.close(fd)
    final_zip = ZIP_CACHE_DIR / f"{hashlib.sha256(f'{time.time_ns()}|{dl_name}'.encode()).hexdigest()[:16]}_{dl_name}"

    added = 0
    raw_total = 0
    seen_arcnames: set[str] = set()

    def unique_arcname(candidate: str) -> str:
        norm = candidate.replace("\\", "/")
        parts = [p for p in norm.split("/") if p and p not in (".", "..") and not re.search(r"[\x00-\x1f\x7f]", p)]
        clean = "/".join(parts) or "item"
        is_dir_entry = norm.endswith("/")
        if is_dir_entry:
            base = clean
            if base + "/" not in seen_arcnames:
                seen_arcnames.add(base + "/")
                return base + "/"
            idx = 2
            while f"{base} ({idx})/" in seen_arcnames:
                idx += 1
            res = f"{base} ({idx})/"
            seen_arcnames.add(res)
            return res
        if clean not in seen_arcnames:
            seen_arcnames.add(clean)
            return clean
        folder, fname = os.path.split(clean)
        stem, ext = os.path.splitext(fname)
        if fname.startswith(".") and fname.count(".") == 1:
            stem, ext = fname, ""
        idx = 2
        while True:
            cand = os.path.join(folder, f"{stem} ({idx}){ext}").replace("\\", "/") if folder else f"{stem} ({idx}){ext}"
            if cand not in seen_arcnames:
                seen_arcnames.add(cand)
                return cand
            idx += 1

    try:
        with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
            for src in valid:
                if not os.path.islink(src) and (os.path.realpath(src) in PROTECTED_REALPATHS or is_under_kernel_root(src)):
                    raise ValueError(f"Protected path cannot be archived: {src}")
                top_name = os.path.basename(src) or "item"
                if os.path.isdir(src) and not os.path.islink(src):
                    dir_arc = unique_arcname(top_name + "/").rstrip("/")
                    for root, dirs, files in os.walk(src, followlinks=False):
                        rel_root = os.path.relpath(root, src)
                        arc_root = dir_arc if rel_root == "." else os.path.join(dir_arc, rel_root)
                        if not dirs and not files:
                            zf.writestr(unique_arcname(arc_root.rstrip("/") + "/"), b"")
                        for fname in files:
                            fp = os.path.join(root, fname)
                            if os.path.islink(fp) or not is_regular_file(fp):
                                continue
                            try:
                                fsize = os.lstat(fp).st_size
                                if added >= MAX_ZIP_FILES or raw_total + fsize > MAX_ZIP_RAW_BYTES:
                                    raise ValueError("Límite de seguridad ZIP excedido (máx. 10,000 archivos / 2 GiB).")
                                zf.write(fp, arcname=unique_arcname(os.path.join(arc_root, fname)))
                                added += 1
                                raw_total += fsize
                            except OSError:
                                continue
                elif not os.path.islink(src) and is_regular_file(src):
                    fsize = os.lstat(src).st_size
                    if added >= MAX_ZIP_FILES or raw_total + fsize > MAX_ZIP_RAW_BYTES:
                        raise ValueError("Límite de seguridad ZIP excedido (máx. 10,000 archivos / 2 GiB).")
                    zf.write(src, arcname=unique_arcname(top_name))
                    added += 1
                    raw_total += fsize
        chmod_private_file(tmp_zip)
        os.replace(tmp_zip, final_zip)
        size = final_zip.stat().st_size
    except (OSError, ValueError) as exc:
        if os.path.exists(tmp_zip):
            try:
                os.unlink(tmp_zip)
            except OSError:
                pass
        emit({"ok": False, "error": f"No se pudo crear el archivo ZIP: {exc}"})

    audit_log("zip-create", {"filename": dl_name, "files_added": added, "size": size})
    emit({"ok": True, "zip_path": str(final_zip), "filename": dl_name, "size": size, "files_added": added})


def cmd_read_meta(args: argparse.Namespace) -> None:
    path = resolve_dir(args.path)
    if not is_regular_file(path):
        emit({"ok": False, "error": f"Archivo regular no encontrado: {path}"})
    try:
        real = os.path.realpath(path)
        st = os.stat(real)
        with open(real, "rb") as fh:
            head = fh.read(8192)
    except PermissionError:
        emit({"ok": False, "error": f"Permiso denegado al leer: {path}"})
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo leer el archivo: {exc}"})
    emit({
        "ok": True,
        "path": path,
        "real_path": real,
        "size": int(st.st_size),
        "mtime": float(st.st_mtime),
        "writable": os.access(real, os.W_OK),
        "binary_warning": b"\x00" in head,
        "max_bytes": MAX_TEXT_BYTES,
        "too_large": int(st.st_size) > MAX_TEXT_BYTES,
    })


def cmd_read_text(args: argparse.Namespace) -> None:
    path = resolve_dir(args.path)
    max_bytes = max(1024, min(MAX_TEXT_BYTES, int(args.max_bytes)))
    if not is_regular_file(path):
        emit({"ok": False, "error": f"Archivo regular no encontrado: {path}"})
    try:
        st = os.stat(path)
        with open(path, "rb") as fh:
            data = fh.read(max_bytes + 1)
    except PermissionError:
        emit({"ok": False, "error": f"Permiso denegado al leer: {path}"})
    except OSError as exc:
        emit({"ok": False, "error": f"No se pudo leer el archivo: {exc}"})

    truncated = len(data) > max_bytes
    if truncated:
        data = data[:max_bytes]
    binary_warning = b"\x00" in data[:8192]
    content = data.decode("utf-8", errors="replace")
    emit({
        "ok": True,
        "path": path,
        "content": content,
        "size": int(st.st_size),
        "mtime": float(st.st_mtime),
        "truncated": truncated,
        "binary_warning": binary_warning,
        "writable": os.access(path, os.W_OK),
    })


def cmd_write_text(args: argparse.Namespace) -> None:
    path = resolve_dir(args.path)
    target = os.path.realpath(path) if os.path.islink(path) else path
    if target in PROTECTED_REALPATHS:
        emit({"ok": False, "error": "No se permite sobrescribir una ruta protegida."})
    parent = os.path.dirname(target)
    if not os.path.isdir(parent):
        emit({"ok": False, "error": f"El directorio padre no existe: {parent}"})

    orig_mode = None
    if os.path.exists(target):
        try:
            orig_mode = stat.S_IMODE(os.stat(target).st_mode)
        except OSError:
            orig_mode = None

    fd, tmp_name = tempfile.mkstemp(prefix=".mb_save_", dir=parent)
    total = 0
    try:
        with os.fdopen(fd, "wb") as fh:
            while True:
                chunk = sys.stdin.buffer.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_TEXT_BYTES:
                    raise ValueError(f"El contenido supera el límite máximo del editor ({MAX_TEXT_BYTES // (1024 * 1024)} MiB).")
                fh.write(chunk)
            fh.flush()
            os.fsync(fh.fileno())
        if orig_mode is not None:
            try:
                os.chmod(tmp_name, orig_mode)
            except OSError:
                pass
        os.replace(tmp_name, target)
        st = os.stat(target)
    except ValueError as exc:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
        emit({"ok": False, "error": str(exc)})
    except PermissionError:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
        emit({"ok": False, "error": f"Permiso denegado al guardar: {path}"})
    except OSError as exc:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
        emit({"ok": False, "error": f"Error al guardar archivo: {exc}"})

    audit_log("write-text", {"path": path, "size": int(st.st_size)})
    emit({"ok": True, "path": path, "size": int(st.st_size), "mtime": float(st.st_mtime)})


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Cockpit media-browser v2.0 helper")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_list = sub.add_parser("list")
    p_list.add_argument("dir")
    p_list.add_argument("--show-hidden", action="store_true")
    p_list.set_defaults(func=cmd_list)

    p_thumb = sub.add_parser("thumb")
    p_thumb.add_argument("file")
    p_thumb.add_argument("--width", type=int, default=420)
    p_thumb.set_defaults(func=cmd_thumb)

    p_probe = sub.add_parser("probe")
    p_probe.add_argument("file")
    p_probe.set_defaults(func=cmd_probe)

    p_search = sub.add_parser("search")
    p_search.add_argument("dir")
    p_search.add_argument("query")
    p_search.add_argument("--max", type=int, default=200)
    p_search.add_argument("--media-only", action="store_true")
    p_search.add_argument("--show-hidden", action="store_true")
    p_search.set_defaults(func=cmd_search)

    p_mkdir = sub.add_parser("mkdir")
    p_mkdir.add_argument("dir")
    p_mkdir.add_argument("name")
    p_mkdir.set_defaults(func=cmd_mkdir)

    p_mkdirs = sub.add_parser("mkdirs")
    p_mkdirs.add_argument("base_dir")
    p_mkdirs.set_defaults(func=cmd_mkdirs)

    p_touch = sub.add_parser("touch")
    p_touch.add_argument("dir")
    p_touch.add_argument("name")
    p_touch.set_defaults(func=cmd_touch)

    p_rename = sub.add_parser("rename")
    p_rename.add_argument("path")
    p_rename.add_argument("new_name")
    p_rename.set_defaults(func=cmd_rename)

    p_copy = sub.add_parser("copy")
    p_copy.add_argument("--dest", required=True)
    p_copy.add_argument("--on-conflict", choices=("rename", "overwrite", "skip"), default="rename")
    p_copy.set_defaults(func=cmd_copy)

    p_move = sub.add_parser("move")
    p_move.add_argument("--dest", required=True)
    p_move.add_argument("--on-conflict", choices=("rename", "overwrite", "skip"), default="rename")
    p_move.set_defaults(func=cmd_move)

    p_chmod = sub.add_parser("chmod")
    p_chmod.add_argument("mode")
    p_chmod.add_argument("--recursive", action="store_true")
    p_chmod.set_defaults(func=cmd_chmod)

    p_trash = sub.add_parser("trash")
    p_trash.set_defaults(func=cmd_trash)

    p_tlist = sub.add_parser("trash-list")
    p_tlist.set_defaults(func=cmd_trash_list)

    p_trest = sub.add_parser("trash-restore")
    p_trest.set_defaults(func=cmd_trash_restore)

    p_tdel = sub.add_parser("trash-delete")
    p_tdel.set_defaults(func=cmd_trash_delete)

    p_tempty = sub.add_parser("trash-empty")
    p_tempty.set_defaults(func=cmd_trash_empty)

    p_zip = sub.add_parser("zip-create")
    p_zip.set_defaults(func=cmd_zip_create)

    p_rmeta = sub.add_parser("read-meta")
    p_rmeta.add_argument("path")
    p_rmeta.set_defaults(func=cmd_read_meta)

    p_read = sub.add_parser("read-text")
    p_read.add_argument("path")
    p_read.add_argument("--max-bytes", type=int, default=2097152)
    p_read.set_defaults(func=cmd_read_text)

    p_write = sub.add_parser("write-text")
    p_write.add_argument("path")
    p_write.set_defaults(func=cmd_write_text)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    try:
        args.func(args)
    except Exception as exc:  # pragma: no cover
        emit({"ok": False, "error": f"Error interno: {exc}"})


if __name__ == "__main__":
    main()
