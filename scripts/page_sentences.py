#!/usr/bin/env python3
"""Print the passages of a saved web page that contain given words.

  python3 scripts/page_sentences.py <saved page> "first words" "second words" ...

For the newsroom editor, who saves a source page with `curl -s -o` and then
needs the sentences that carry a matter's key facts. The page's HTML is cut
into passages at every tag, brace and double quote (so text held in the
page's embedded JSON is found too), and each passage containing any of the
words is printed once, in page order. Matching ignores case. The page's
datePublished and dateModified values are printed first.

Why a script: a scheduled run has nobody to approve anything, and a shell
`grep` whose pattern holds $ \\ < > { } or quote marks waits for approval
(the 2026-12-24 run sat four days on four of them). Arguments here are plain
words. Search for a dollar figure by its digits ("136 million"); a leading
"$" in an argument is dropped.
"""
import html
import pathlib
import re
import sys

MAX_PASSAGES = 120
MAX_CHARS = 1500


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    path = pathlib.Path(sys.argv[1])
    if not path.is_file():
        sys.exit(f"no such file: {path}")
    words = [w.strip().lstrip("$").lower() for w in sys.argv[2:]]
    words = [w for w in words if w]
    if not words:
        sys.exit("give at least one word or phrase to look for")
    raw = path.read_text(encoding="utf-8", errors="replace")
    for key, value in dict.fromkeys(re.findall(r'"(datePublished|dateModified)"\s*:\s*"([^"]+)"', raw)):
        print(f"{key}: {value}")
    seen, shown, counts = set(), 0, {w: 0 for w in words}
    for piece in re.split(r'[<>{}"]', raw):
        # Embedded JSON escapes its text (\u2019, \n, \/): undo the common forms.
        text = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), piece)
        text = text.replace("\\n", " ").replace("\\/", "/")
        text = re.sub(r"\s+", " ", html.unescape(text)).strip()
        if len(text) < 12 or text in seen:
            continue
        low = text.lower()
        hit = [w for w in words if w in low]
        if not hit:
            continue
        seen.add(text)
        for w in hit:
            counts[w] += 1
        if shown < MAX_PASSAGES:
            print("- " + (text if len(text) <= MAX_CHARS else text[:MAX_CHARS] + " [cut]"))
            shown += 1
    print("---")
    for w, n in counts.items():
        print(f"{n} passage(s) contain: {w}")
    if shown == MAX_PASSAGES and sum(1 for _ in seen) > MAX_PASSAGES:
        print(f"only the first {MAX_PASSAGES} passages are shown; use narrower words")


if __name__ == "__main__":
    main()
