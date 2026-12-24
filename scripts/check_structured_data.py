#!/usr/bin/env python3
"""Check every JSON-LD block on the site for things Google reports as
"Unparsable structured data": invalid JSON, and JSON-LD keywords holding the
wrong kind of value (the "Incorrect value type" error).

Usage: python3 scripts/check_structured_data.py [--limit N]
Prints one line per problem and a summary; exits 1 if any problem is found.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP_DIRS = {".git", ".claude", "node_modules", ".task-tmp", "ops", "case_valuation_project"}
BLOCK = re.compile(
    r"<script[^>]*type=[\"']application/ld\+json[\"'][^>]*>(.*?)</script>",
    re.S | re.I,
)


def is_str_or_strs(v):
    return isinstance(v, str) or (
        isinstance(v, list) and v and all(isinstance(x, str) for x in v)
    )


def walk(node, path, out):
    if isinstance(node, dict):
        for k, v in node.items():
            p = path + "." + k
            if k == "@type":
                if not is_str_or_strs(v) or v == "":
                    out.append((p, "@type must be text or a list of text", v))
            elif k == "@id":
                if not isinstance(v, str):
                    out.append((p, "@id must be text", v))
            elif k == "@context":
                if not isinstance(v, (str, dict, list)):
                    out.append((p, "@context has the wrong kind of value", v))
                continue
            elif k == "@graph":
                if not isinstance(v, (list, dict)):
                    out.append((p, "@graph must be a list", v))
            elif k.startswith("@") and k not in (
                "@value", "@language", "@list", "@set", "@reverse", "@index",
            ):
                out.append((p, "unknown @ keyword", v))
            if v is None:
                out.append((p, "null value", v))
            if isinstance(v, float) and (v != v or v in (float("inf"), float("-inf"))):
                out.append((p, "not a finite number", v))
            walk(v, p, out)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            p = "%s[%d]" % (path, i)
            if isinstance(v, list):
                out.append((p, "a list directly inside a list", v))
            if v is None:
                out.append((p, "null value in a list", v))
            walk(v, p, out)


def main():
    limit = 60
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])
    files = blocks = 0
    problems = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if not name.endswith(".html"):
                continue
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, ROOT)
            try:
                with open(full, encoding="utf-8") as f:
                    text = f.read()
            except (OSError, UnicodeDecodeError) as e:
                problems.append((rel, "", "cannot read file: %s" % e, ""))
                continue
            files += 1
            for n, m in enumerate(BLOCK.finditer(text), 1):
                blocks += 1
                raw = m.group(1).strip()
                where = "block %d" % n
                if not raw:
                    problems.append((rel, where, "empty block", ""))
                    continue
                try:
                    data = json.loads(raw, parse_constant=lambda c: float("nan"))
                except ValueError as e:
                    problems.append((rel, where, "invalid JSON: %s" % e, raw[:120]))
                    continue
                if not isinstance(data, (dict, list)):
                    problems.append((rel, where, "top level is not an object or list", raw[:120]))
                    continue
                found = []
                walk(data, "$", found)
                for p, why, v in found:
                    problems.append((rel, where + " " + p, why, json.dumps(v)[:120]))
    for rel, where, why, v in problems[:limit]:
        print("%s | %s | %s | %s" % (rel, where, why, v))
    if len(problems) > limit:
        print("... and %d more" % (len(problems) - limit))
    by_file = len({p[0] for p in problems})
    print("%d files, %d JSON-LD blocks, %d problems in %d files" % (files, blocks, len(problems), by_file))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
