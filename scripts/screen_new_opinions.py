#!/usr/bin/env python3
"""Screen newly mined opinions for commercial real estate with in-session subagents ($0 API).

The first 35,870 opinions were screened through the API ($49). Later snapshots
only add the cases `mine_opinions.py new` finds, so subagents can read a short
excerpt of each and answer yes or no; the full read still happens afterwards
and still drops anything out of scope. Private research data (gitignored).

  python3 -I scripts/screen_new_opinions.py packets OPINIONS_DIR prepared-new.jsonl.gz screen-in [PER_PACKET]
      writes subagent/screen-in/NNN.txt, excerpts of up to 40 opinions each
  (each subagent reads one packet and writes subagent/screen-out/NNN.txt:
   one line per opinion, "<id> yes" or "<id> no")
  python3 -I scripts/screen_new_opinions.py collect OPINIONS_DIR prepared-new.jsonl.gz screen-out
      appends the answers to screen-local.jsonl, which stage_opinion_batches.py reads,
      and lists any opinion that got no answer
"""
import gzip
import json
import pathlib
import re
import sys

MAX_CHARS = 40000  # same cap as stage_opinion_batches.py
HIT = re.compile(
    r"\b(commercial lease|shopping center|office building|warehouse|hotel|motel|apartment complex|commercial property|eminent domain"
    r"|condemn\w*|just compensation|mechanic'?s lien|rezon\w*|deed of trust|foreclos\w*|landlord|tenant|premises|contractor|developer"
    r"|residence|residential|homeowner|house)\b", re.I)
RULE = """Answer for each opinion: is the DISPUTE ITSELF about commercial real estate on its face?
yes: a business lease; a loan secured by commercial property (including apartments owned by a business); construction of a commercial or public building; condemnation of land; zoning or land use of a development; environmental liability tied to business property; a REIT or real estate fund; an injury on commercial premises (store, hotel, office, apartment common area).
no: houses, home loans, residential tenants, consumers, family property, criminal cases, insurance coverage fights, ordinary debts, and business disputes that only mention a building.
If the excerpt leaves real doubt, answer yes; a full read follows.
"""


def load(path):
    with gzip.open(path, "rt") as f:
        return [json.loads(line) for line in f]


def excerpt(r: dict) -> str:
    t = re.sub(r"\s+", " ", r["text"])
    parts, end = [t[:900]], 900
    for m in HIT.finditer(t):
        if m.start() < end + 400:
            continue
        parts.append(t[max(end, m.start() - 120):m.start() + 200])
        end = m.start() + 200
        if len(parts) == 6:
            break
    return " [...] ".join(parts)


def main() -> None:
    cmd, root, src, sub = sys.argv[1:5]
    O = pathlib.Path(root)
    # Thin case types (route from mine_opinions.py) are screened at any length.
    rows = [r for r in load(O / src) if len(r["text"]) <= MAX_CHARS or r.get("route", "cre") != "cre"]
    ledger = O / "screen-local.jsonl"
    done = {json.loads(x)["id"] for x in open(ledger)} if ledger.exists() else set()
    d = O / "subagent" / sub
    if cmd == "packets":
        per = int(sys.argv[5]) if len(sys.argv) > 5 else 40
        rows = [r for r in rows if r["id"] not in done]
        d.mkdir(parents=True, exist_ok=True)
        (O / "subagent" / "screen-out").mkdir(exist_ok=True)
        n = 0
        for i in range(0, len(rows), per):
            n += 1
            body = "\n\n".join(f"### {r['id']} | {r['court']} | {r['case_name']}\n{excerpt(r)}" for r in rows[i:i + per])
            (d / f"{n:03d}.txt").write_text(RULE + "\n" + body + "\n")
        print(f"{len(rows)} opinions in {n} packets")
    elif cmd == "collect":
        ids = {r["id"]: r for r in rows}
        ans = {}
        for p in sorted(d.glob("*.txt")):
            for line in p.read_text().splitlines():
                m = re.match(r"\W*(\d+)\W+(yes|no)\b", line.strip(), re.I)
                if m and m[1] in ids:
                    ans[m[1]] = m[2].lower() == "yes"
        with open(ledger, "a") as f:
            for i, y in ans.items():
                if i not in done:
                    f.write(json.dumps({"id": i, "cre": y, "source": ids[i].get("source", "")}) + "\n")
        missing = [i for i in ids if i not in ans and i not in done]
        print(f"{len(ans)} answered, {sum(ans.values())} yes; {len(missing)} without an answer {missing[:10]}")


if __name__ == "__main__":
    main()
