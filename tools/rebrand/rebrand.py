#!/usr/bin/env python3
"""Plasma City rebrand: rewrite Gas City names to Plasma City names.

Idempotent: running it twice gives the same tree. Run from the repo root
after every upstream merge:

    python3 tools/rebrand/rebrand.py            # apply
    python3 tools/rebrand/rebrand.py --check    # exit 1 if anything left to rewrite

What it keeps on purpose (KEEP rules below):
  * LICENSE and NOTICE text (MIT attribution must stay intact)
  * upstream host names (gascity.com, registry/docs subdomains, gascity-packs),
    so a grep for them still finds every place that could reach the upstream
    company. Plasma City code must not call them automatically; see
    docs/plasma/upstream-endpoints.md.
  * other tools' own `gc` subcommands: `dolt gc`, `bd gc`, `git gc`, `docker gc`
    and the Dolt store-maintenance stage / route name `dolt-gc`
  * on-disk data shared with bd and existing cities: bead ids `gc-<n>`,
    `gcg-`/`gcm-`… class prefixes, `issue_prefix: gc`, Dolt probe tables
    `__gc_*`, the Go toolchain compiler name `"gc"`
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
    # Dockerfile.<role>, manifests, patches, diagrams, fixture logs
    ".agent", ".base", ".controller", ".mail", ".manifest", ".patch",
    ".excalidraw", ".svg", ".log",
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
    # Dolt garbage collection, not the CLI
    (re.compile(r"\bdolt-gc\b|\bpending-gc\b|\bpost-gc\b"), None),
    # bead ids and issue prefixes are data shared with bd
    (re.compile(r"(?<![A-Za-z0-9_./-])gc-[0-9]+\b"), None),
    (re.compile(r"issue[_-]prefix: gc\b"), None),
    (re.compile(r"__gc_[a-z_]+"), None),
    (re.compile(r"(?m)^\s*Prefix: gc$|\"prefix\":\s*\"gc\""), None),
    # Go module paths of third-party packages (modernc.org/gc/v3 etc.)
    (re.compile(r"\b[a-z0-9.-]+\.(?:org|com|io|dev|net)/(?:[A-Za-z0-9_.-]+/)*gc(?=/|\b)"), None),
    # Dolt maintenance stage list in docs/comments
    (re.compile(r'"backup" \| "gc"|  - "gc": factory error'), None),
    # code that deliberately spells the upstream CLI's on-disk markers
    (re.compile(r'"# Installed by " \+ "gc"|"# gc" \+ "-hook-stamp|"# gc"\+"-hook-stamp'), None),
    # sentences that name the upstream project on purpose
    (re.compile(r"[Uu]pstream Gas City\b|Gas City gastown|gascity planning pack|`gastown` and `gascity`"), None),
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
    # the CLI abbreviation in prose: "GC API", "GC dashboard", "GC session"
    (re.compile(r"(?<![A-Za-z_])GC (?=(?:API|dashboard|session|CLI|controller|supervisor)\b)"), "PC "),
    # environment variables and identifiers
    (re.compile(r"\bGC_"), "PC_"),
    (re.compile(r"\bgc_"), "pc_"),
    # home dir
    (re.compile(r"(?<![A-Za-z0-9_])\.gc(?=[/\"'`\s)\]}:,]|$)"), ".pc"),
    # CLI name: `gc` as a standalone word, gc- / gc. prefixes (skills, metadata keys)
    (re.compile(BARE_GC_PATTERN), "pc"),
    # same word right after an escape sequence inside a string ("\ngc start")
    (re.compile(r"(\\[ntr])gc(?= )"), r"\1pc"),
    (re.compile(r"(\\[ntr])gc\.(?=[a-z])"), r"\1pc."),
    (re.compile(r"(\\[ntr])gc-(?=[a-z])"), r"\1pc-"),
    (re.compile(r"(\\[ntr])gascity\b"), r"\1plasmacity"),
    (re.compile(r"(?<![A-Za-z0-9_$.\-])gc-(?=[a-z0-9])"), "pc-"),
    # namespaced skill names: core.gc-work -> core.pc-work
    (re.compile(r"(?<=[a-z]\.)gc-(?=(?:agents|city|dashboard|dispatch|mail|rigs|work)\b)"), "pc-"),
    (re.compile(GC_DOT_PATTERN), "pc."),
    (re.compile(r"\bcmd/gc\b"), "cmd/pc"),
    (re.compile(r"/gc\b(?=[\"' \n/<&`,)\\]|$)", re.M), "/pc"),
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


# A quoted "gc" on a line that is about a bead/issue prefix, a Dolt
# maintenance stage, or the Go compiler is data, not the CLI name.
DATA_LINE = re.compile(r"(?<![Ll]og)(?<!Log)[Pp]refix(?!Prefix)|issue_prefix|[Ss]tage\b|\.Compiler\b|Dolt|dolt|initBeadsForDir|seedDeferredManagedBeads|initAndHookDir|initDirIfReady|normalizeCanonicalBdScopeFiles|cmdRigAddRemote|assertManagedScope|assertScope\(|prefix \"gc\" so")
QUOTED_GC = re.compile(r"(?<=[\"'`])gc(?=[\"'`])")


def rewrite(text: str, code: bool = False) -> str:
    stash: list[str] = []

    def hold(m: re.Match) -> str:
        stash.append(m.group(0))
        return f"\x00K{len(stash) - 1}\x00"

    def hold_data_line(m: re.Match) -> str:
        line = m.group(0)
        if DATA_LINE.search(line):
            return QUOTED_GC.sub(hold, line)
        return line

    text = re.sub(r"[^\n]*", hold_data_line, text)
    for pat, _ in KEEP:
        text = pat.sub(hold, text)
    for pat, repl in RULES:
        if code and pat.pattern in (BARE_GC_PATTERN, GC_DOT_PATTERN):
            continue
        text = pat.sub(repl, text)
    return re.sub(r"\x00K(\d+)\x00", lambda m: stash[int(m.group(1))], text)


GO_TOKEN = re.compile(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\\n])*"|`[^`]*`', re.S)
BARE_GC = re.compile(r"(?<![A-Za-z0-9_$./])gc(?=[ \t\"'`)\]:,;\n]|$)")


DATA_GC = "\x00DATAGC\x00"
DATA_GASCITY = "\x00DATAGASCITY\x00"
# In Go *test* files, a quoted "gc-<token>" is almost always a bead id
# fixture; the store mints ids under its issue prefix, which stays "gc".
GO_TEST_BEAD_ID = re.compile(r'(?:(?<![A-Za-z0-9_$.\-\\])|(?<=\\[ntr]))gc(?=-[a-z0-9])')
# Default bead prefixes in code: tmux prefix set, store-binding fixtures.
DATA_CALL = re.compile(r'HQScope\(\), "gc"|\{"hq": true, "gc": true\}|stage=gc|" gc hq"| gc plasmacity"|\+ " gc"$|\(prefix gc,|init -p .gc.|got != "gc"|return "gc", nil|want gc\b|maintenance (?:failed|succeeded after failing): gc|(?:fail|run)\([^,]+, "gc"|^\t\t"gc",$|/tmp/gascity/phase1/kimi|-L\\ngascity', re.M)


def _protect_data_lines(text: str) -> str:
    """Mark quoted "gc" on data lines (prefix/stage/Dolt) before tokenizing,
    since a Go string token alone does not show the line's context."""
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if DATA_LINE.search(line):
            lines[i] = QUOTED_GC.sub(DATA_GC, line)
    return "\n".join(lines)


def rewrite_go(text: str, test: bool = False) -> str:
    """In Go source, keep a bare `gc` identifier as code; rename it only inside
    strings and comments. Everything else uses the shared rules."""
    text = _protect_data_lines(text)
    text = DATA_CALL.sub(lambda m: re.sub(r"(?<![A-Za-z])gc(?![a-z])|gascity", lambda g: DATA_GC if g.group(0) == "gc" else DATA_GASCITY, m.group(0)), text)
    if test:
        text = GO_TEST_BEAD_ID.sub(DATA_GC, text)
    out, last = [], 0
    for m in GO_TOKEN.finditer(text):
        out.append(rewrite(text[last:m.start()], code=True))
        out.append(rewrite(m.group(0)))
        last = m.end()
    out.append(rewrite(text[last:], code=True))
    return "".join(out).replace(DATA_GC, "gc").replace(DATA_GASCITY, "gascity")


# Paths whose old name is the upstream artifact's real name.
KEEP_PATHS = {"internal/packman/testdata/gascity-packs-registry.toml"}


def new_path(rel: str) -> str:
    if rel in KEEP_PATHS:
        return rel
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
        dst = rewrite_go(src, test=rel.endswith("_test.go")) if rel.endswith(".go") else rewrite(src)
        if dst != src:
            changed += 1
            if not check:
                with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
                    f.write(dst)
    moves = rename_paths(check)
    if not check and changed:
        # Renames change string/comment lengths; keep Go column alignment.
        go_files = subprocess.run(["git", "ls-files", "*.go"], cwd=ROOT, capture_output=True, text=True).stdout.split()
        subprocess.run(["gofmt", "-w", *go_files], cwd=ROOT, check=False)
    print(f"files rewritten: {changed}, paths renamed: {moves}")
    return 1 if check and (changed or moves) else 0


if __name__ == "__main__":
    sys.exit(main())
