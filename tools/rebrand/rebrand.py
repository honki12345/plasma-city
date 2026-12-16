#!/usr/bin/env python3
"""Plasma City rebrand: rewrite Gas City names to Plasma City names.

Idempotent: running it twice gives the same tree. Run from the repo root
after every upstream merge:

    python3 tools/rebrand/rebrand.py            # apply
    python3 tools/rebrand/rebrand.py --check    # exit 1 if anything left to rewrite

What it keeps on purpose (KEEP rules below):
  * LICENSE and NOTICE text (MIT attribution must stay intact)
  * upstream URLs we still talk to: gascity.com / registry / docs, the
    upstream GitHub repo when it is named as the upstream, gascity-packs
  * other tools' own `gc` subcommands: `dolt gc`, `bd gc`, `git gc`, `docker gc`
  * built frontend bundles (rebuilt from source instead)
"""
from __future__ import annotations

import os
import re
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

OLD_MOD = "github.com/gastownhall/gascity"
NEW_MOD = "github.com/honki12345/plasma-city"

SKIP_DIRS = {".git", "node_modules", "tools/rebrand"}
SKIP_FILES = {"LICENSE", "NOTICE"}
SKIP_PREFIXES = ("internal/api/dashboardspa/dist/",)
TEXT_EXT = {
    ".go", ".md", ".mdx", ".sh", ".bash", ".ts", ".tsx", ".js", ".mjs", ".cjs",
    ".json", ".toml", ".yml", ".yaml", ".txtar", ".golden", ".py", ".tmpl",
    ".txt", ".html", ".css", ".bazel", ".bzl", ".mod", ".sum", ".service",
    ".jq", ".star", ".env", ".cfg", ".ini", ".lock", "",
}

# Placeholders protect text that must survive the rewrite.
KEEP = [
    # other tools' own gc subcommands
    (re.compile(r"\b(dolt|bd|git|docker|go) gc\b"), None),
    (re.compile(r'"(dolt|bd|git|docker|go)",(\s*)"gc"'), None),
    # upstream services and package registry we still use
    (re.compile(r"(?:https?://)?(?:[a-z0-9-]+\.)*gascity\.com\b"), None),
    (re.compile(r"gastownhall/gascity-packs\b"), None),
    (re.compile(r"\bgascity-packs\b"), None),
    (re.compile(r"\bgascitypacks\b"), None),
    (re.compile(r"\bGas City, Inc\.?"), None),
    (re.compile(r"\bGas City Contributors\b"), None),
    # wire names: JSON/YAML/TOML field tags stay stable for the embedded dashboard
    (re.compile(r'(json|yaml|toml):"gc(?=[",])'), None),
]

GC_DOT_PATTERN = r"(?<![A-Za-z0-9_$.\-])gc\.(?![0-9A-Z])"
CODE_ONLY_SKIP = set()
BARE_GC_PATTERN = r"(?<![A-Za-z0-9_$./])gc(?=[ \t\"'`)\]:,;\n]|$)"

# Ordered rewrite rules (applied after KEEP placeholders are in place).
RULES: list[tuple[re.Pattern, str]] = [
    (re.compile(re.escape(OLD_MOD)), NEW_MOD),
    (re.compile(r"gastownhall/gascity\b"), "honki12345/plasma-city"),
    (re.compile(r"\bGas City\b"), "Plasma City"),
    (re.compile(r"\bGasCity\b"), "PlasmaCity"),
    (re.compile(r"\bgascity\b"), "plasmacity"),
    (re.compile(r"\bGASCITY\b"), "PLASMACITY"),
    # environment variables and identifiers
    (re.compile(r"\bGC_"), "PC_"),
    (re.compile(r"\bgc_"), "pc_"),
    # home dir
    (re.compile(r"(?<![A-Za-z0-9_])\.gc(?=[/\"'`\s)\]}:,]|$)"), ".pc"),
    # CLI name: `gc` as a standalone word, gc- / gc. prefixes (skills, metadata keys)
    (re.compile(BARE_GC_PATTERN), "pc"),
    (re.compile(r"(?<![A-Za-z0-9_$.\-])gc-(?=[a-z0-9])"), "pc-"),
    (re.compile(GC_DOT_PATTERN), "pc."),
    (re.compile(r"\bcmd/gc\b"), "cmd/pc"),
    (re.compile(r"/gc\b(?=[\"' \n/])"), "/pc"),
    # default dashboard port, so both can run side by side
    (re.compile(r"\b8372\b"), "8373"),
]


def is_text(path: str) -> bool:
    _, ext = os.path.splitext(path)
    if ext not in TEXT_EXT:
        return False
    try:
        with open(path, "rb") as f:
            return b"\0" not in f.read(8192)
    except OSError:
        return False


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    return [p for p in out.decode().split("\0") if p]


def skip(rel: str) -> bool:
    if os.path.basename(rel) in SKIP_FILES:
        return True
    if rel.startswith(SKIP_PREFIXES):
        return True
    parts = rel.split("/")
    for i in range(1, len(parts)):
        if "/".join(parts[:i]) in SKIP_DIRS or parts[i - 1] in SKIP_DIRS:
            return True
    return False


def rewrite(text: str, code: bool = False) -> str:
    stash: list[str] = []

    def hold(m: re.Match) -> str:
        stash.append(m.group(0))
        return f"\x00K{len(stash) - 1}\x00"

    for pat, _ in KEEP:
        text = pat.sub(hold, text)
    for pat, repl in RULES:
        if code and pat.pattern in (BARE_GC_PATTERN, GC_DOT_PATTERN):
            continue
        text = pat.sub(repl, text)
    return re.sub(r"\x00K(\d+)\x00", lambda m: stash[int(m.group(1))], text)


GO_TOKEN = re.compile(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\\n])*"|`[^`]*`', re.S)
BARE_GC = re.compile(r"(?<![A-Za-z0-9_$./])gc(?=[ \t\"'`)\]:,;\n]|$)")


def rewrite_go(text: str) -> str:
    """In Go source, keep a bare `gc` identifier as code; rename it only inside
    strings and comments. Everything else uses the shared rules."""
    out, last = [], 0
    for m in GO_TOKEN.finditer(text):
        out.append(rewrite(text[last:m.start()], code=True))
        out.append(rewrite(m.group(0)))
        last = m.end()
    out.append(rewrite(text[last:], code=True))
    return "".join(out)


def new_path(rel: str) -> str:
    parts = rel.split("/")
    out = []
    for seg in parts:
        if seg == "gc":
            seg = "pc"
        elif re.match(r"^gc[_-][a-z]", seg):
            seg = "pc" + seg[2:]
        seg = seg.replace("gascity", "plasmacity")
        out.append(seg)
    return "/".join(out)


def rename_paths(check: bool) -> int:
    """Rename files/dirs whose path segments carry the old name."""
    moves = 0
    for rel in tracked_files():
        if skip(rel):
            continue
        new = new_path(rel)
        if new == rel:
            continue
        moves += 1
        if not check:
            dst = os.path.join(ROOT, new)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            subprocess.run(["git", "mv", rel, new], cwd=ROOT, check=True)
    return moves


def main() -> int:
    check = "--check" in sys.argv
    changed = 0
    for rel in tracked_files():
        if skip(rel):
            continue
        path = os.path.join(ROOT, rel)
        if not os.path.isfile(path) or not is_text(path):
            continue
        with open(path, encoding="utf-8", errors="surrogateescape") as f:
            src = f.read()
        dst = rewrite_go(src) if rel.endswith(".go") else rewrite(src)
        if dst != src:
            changed += 1
            if not check:
                with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
                    f.write(dst)
    moves = rename_paths(check)
    print(f"files rewritten: {changed}, paths renamed: {moves}")
    return 1 if check and (changed or moves) else 0


if __name__ == "__main__":
    sys.exit(main())
