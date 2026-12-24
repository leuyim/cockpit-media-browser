#!/usr/bin/env python3
"""Automated syntax, CSP, portability, OWASP Top 10, and high-buffer tests for cockpit-media-browser."""

from __future__ import annotations

import hashlib
import json
import os
import py_compile
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGIN = ROOT / "media-browser"
HELPER = PLUGIN / "src" / "helper.py"


def check_manifest_and_csp() -> None:
    manifest = json.loads((PLUGIN / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "media-browser"
    assert manifest["requires"]["cockpit"] == "180"
    csp = manifest["content-security-policy"]
    assert "unsafe-inline" not in csp, f"unsafe-inline in CSP: {csp}"
    for directive in ("script-src 'self'", "style-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self'"):
        assert directive in csp, f"Missing CSP directive: {directive}"

    html = (PLUGIN / "index.html").read_text(encoding="utf-8")
    assert not re.search(r"<script(?![^>]*src=)", html, re.I), "Inline <script> found in index.html"
    assert not re.search(r"\son[a-z]+=", html, re.I), "Inline event handler found in index.html"
    assert not re.search(r"\sstyle=", html, re.I), "Inline style found in index.html"

    for rel in ("index.html", "index.css", "src/app.js", "src/editor.js"):
        text = (PLUGIN / rel).read_text(encoding="utf-8")
        assert not re.search(r"https?://", text), f"External URL found in {rel}"
        if rel.endswith(".js"):
            assert not re.search(r"window\.(confirm|alert|prompt)\s*\(", text), f"Native modal call in {rel}"
            assert not re.search(r"\sstyle=", text), f"Inline style attr in {rel}"


def check_syntax() -> None:
    py_compile.compile(str(HELPER), doraise=True)
    node = shutil.which("node")
    if node:
        for js in ("src/editor.js", "src/app.js"):
            res = subprocess.run([node, "--check", str(PLUGIN / js)], capture_output=True, text=True)
            assert res.returncode == 0, f"node --check failed for {js}: {res.stderr}"


def run_helper(args: list[str], env: dict[str, str], stdin_bytes: bytes | None = None) -> dict:
    res = subprocess.run(
        [sys.executable, str(HELPER), *args],
        input=stdin_bytes,
        capture_output=True,
        env=env,
        check=False,
    )
    assert res.returncode == 0, f"helper exited {res.returncode} for {args}: {res.stderr.decode(errors='replace')}"
    return json.loads(res.stdout.decode("utf-8"))


def check_functional_and_owasp() -> None:
    tmp = Path(tempfile.mkdtemp(prefix="cmb_test_"))
    try:
        fake_home = tmp / "user"
        fake_cache = tmp / "cache"
        fake_data = tmp / "data"
        fake_config = tmp / "config"
        (fake_home / "Pictures").mkdir(parents=True)
        (fake_home / "Videos").mkdir(parents=True)
        (fake_home / "Music").mkdir(parents=True)
        (fake_home / "CustomDir").mkdir(parents=True)
        (fake_config / "cockpit-media-browser").mkdir(parents=True)
        (fake_config / "cockpit-media-browser" / "bookmarks.json").write_text(
            json.dumps([{"label": "Proyectos", "path": str(fake_home / "CustomDir"), "icon": "layers"}]),
            encoding="utf-8",
        )
        (fake_config / "user-dirs.dirs").write_text(
            'XDG_PICTURES_DIR="$HOME/Pictures"\nXDG_VIDEOS_DIR="$HOME/Videos"\n',
            encoding="utf-8",
        )

        env = dict(os.environ)
        env["HOME"] = str(fake_home)
        env["XDG_CACHE_HOME"] = str(fake_cache)
        env["XDG_DATA_HOME"] = str(fake_data)
        env["XDG_CONFIG_HOME"] = str(fake_config)

        # 1. List + dynamic XDG & custom bookmarks
        ls = run_helper(["list", "--", str(fake_home)], env)
        assert ls["ok"] and ls["home"] == str(fake_home)
        labels = [b["label"] for b in ls["bookmarks"]]
        for expected in ("Proyectos", "Imágenes", "Videos", "Música", "Home"):
            assert expected in labels, f"Missing bookmark {expected} in {labels}"

        # 2. mkdir, mkdirs (with traversal & depth guard), touch, rename
        work = fake_home / "work"
        assert run_helper(["mkdir", "--", str(fake_home), "work"], env)["ok"]
        mk = run_helper(["mkdirs", "--", str(work)], env, json.dumps(["a/b", "../escape", "/".join(["d"] * 40)]).encode())
        assert mk["ok"] and (work / "a" / "b").is_dir()
        assert len(mk["errors"]) == 2 and not (fake_home / "escape").exists()

        assert run_helper(["touch", "--", str(work), "-dash ñáé.json"], env)["ok"]
        dash_file = work / "-dash ñáé.json"

        # 3. High-buffer 12 MiB (>100k lines) streaming write-text + read-meta + mode preservation
        os.chmod(dash_file, 0o640)
        line = b"2026-12-24 INFO cockpit-media-browser high buffer streaming test line 0123456789abcdef\n"
        repeats = (12 * 1024 * 1024) // len(line)
        payload = line * repeats
        sha = hashlib.sha256(payload).hexdigest()
        wr = run_helper(["write-text", "--", str(dash_file)], env, payload)
        assert wr["ok"] and wr["size"] == len(payload)
        assert hashlib.sha256(dash_file.read_bytes()).hexdigest() == sha
        assert stat.S_IMODE(os.stat(dash_file).st_mode) == 0o640
        rm = run_helper(["read-meta", "--", str(dash_file)], env)
        assert rm["ok"] and not rm["too_large"] and rm["max_bytes"] == 50 * 1024 * 1024

        # Sparse >50 MiB marked too_large
        huge = work / "huge.log"
        with open(huge, "wb") as fh:
            fh.truncate(52 * 1024 * 1024)
        assert run_helper(["read-meta", "--", str(huge)], env)["too_large"] is True

        # 4. Symlink write-text preserves symlink
        sym = work / "link.json"
        os.symlink(dash_file, sym)
        assert run_helper(["write-text", "--", str(sym)], env, b'{"ok": true}\n')["ok"]
        assert os.path.islink(sym) and json.loads(dash_file.read_text(encoding="utf-8"))["ok"] is True

        # 5. Copy collision + ZIP basename dedup
        cp = run_helper(["copy", "--dest", str(work), "--on-conflict", "rename"], env, json.dumps([str(dash_file)]).encode())
        assert cp["ok"] and "(copia)" in cp["done"][0]["dst"]
        d1, d2 = work / "d1", work / "d2"
        d1.mkdir()
        d2.mkdir()
        (d1 / "dup.txt").write_text("1", encoding="utf-8")
        (d2 / "dup.txt").write_text("2", encoding="utf-8")
        zr = run_helper(["zip-create"], env, json.dumps([str(d1 / "dup.txt"), str(d2 / "dup.txt")]).encode())
        assert zr["ok"]
        with zipfile.ZipFile(zr["zip_path"], "r") as zf:
            names = zf.namelist()
            assert len(names) == 2 and len(set(names)) == 2 and zf.testzip() is None
        assert stat.S_IMODE(os.stat(zr["zip_path"]).st_mode) == 0o600
        assert stat.S_IMODE(os.stat(fake_cache / "cockpit-media-browser" / "zips").st_mode) == 0o700

        # 6. OWASP A01: chmod/copy/trash protections
        assert not run_helper(["chmod", "4755"], env, json.dumps([str(dash_file)]).encode())["ok"]
        assert not run_helper(["chmod", "755"], env, json.dumps([str(fake_home)]).encode())["ok"]
        assert not run_helper(["copy", "--dest", str(work)], env, json.dumps([str(fake_home)]).encode())["ok"]
        assert not run_helper(["trash"], env, json.dumps([str(fake_home)]).encode())["ok"]

        # 7. Trash symlink to HOME safely + full restore/delete cycle + malicious .trashinfo rejection
        sym_home = work / "home_link"
        os.symlink(fake_home, sym_home)
        t_sym = run_helper(["trash"], env, json.dumps([str(sym_home)]).encode())
        assert t_sym["ok"] and not os.path.lexists(sym_home) and fake_home.is_dir()
        assert run_helper(["trash-delete"], env, json.dumps([t_sym["trashed"][0]["trash_name"]]).encode())["ok"]

        t1 = run_helper(["trash"], env, json.dumps([str(dash_file)]).encode())
        assert t1["ok"] and not dash_file.exists()
        tname = t1["trashed"][0]["trash_name"]
        assert run_helper(["trash-restore"], env, json.dumps([tname]).encode())["ok"] and dash_file.exists()
        assert stat.S_IMODE(os.stat(fake_data / "Trash").st_mode) == 0o700

        evil = "evil_entry"
        (fake_data / "Trash" / "files" / evil).write_text("x", encoding="utf-8")
        (fake_data / "Trash" / "info" / f"{evil}.trashinfo").write_text(
            "[Trash Info]\nPath=../../etc/passwd\nDeletionDate=2026-12-24T10:00:00\n",
            encoding="utf-8",
        )
        tr_evil = run_helper(["trash-restore"], env, json.dumps([evil]).encode())
        assert tr_evil["errors"] and not tr_evil["restored"]
        run_helper(["trash-delete"], env, json.dumps([evil]).encode())

        # 8. OWASP A04: oversized JSON stdin rejected
        big_json = json.dumps(["x" * 1000] * 4500).encode()
        assert not run_helper(["copy", "--dest", str(work)], env, big_json)["ok"]

        # 9. OWASP A09: audit.log written with 0600 valid JSON
        audit = fake_cache / "cockpit-media-browser" / "audit.log"
        assert audit.is_file() and stat.S_IMODE(os.stat(audit).st_mode) == 0o600
        last = json.loads(audit.read_text(encoding="utf-8").strip().splitlines()[-1])
        assert "ts" in last and "action" in last

        # 10. OWASP A10: SSRF URL rejected in probe
        assert not run_helper(["probe", "--", "http://127.0.0.1:9090/"], env)["ok"]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> None:
    check_manifest_and_csp()
    check_syntax()
    check_functional_and_owasp()
    print("OK: manifest, CSP, syntax, portability, 12 MiB buffer, and OWASP tests passed.")


if __name__ == "__main__":
    main()
