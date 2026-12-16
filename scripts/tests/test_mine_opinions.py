"""python3 scripts/tests/test_mine_opinions.py -- mining filter reads scanned opinions; "new" drops known rulings."""
import csv
import gzip
import json
import pathlib
import subprocess
import sys
import tempfile

SCRIPT = str(pathlib.Path(__file__).resolve().parents[1] / "mine_opinions.py")
BODY = ("The shopping center landlord sued under the commercial lease. The jury awarded $1,250,000 in damages "
        "on March 3, 2023, and the trial court entered judgment. ") * 12
SCAN = ('<?xml version="1.0" encoding="utf-8"?><casebody firstpage="142" schema="2"><court>District Court of Appeal</court>'
        f'<opinion type="majority"><p>{BODY}</p><figure><img src="data:image/jpeg;base64,{"QUJD" * 500}"/></figure></opinion></casebody>')


def run(*args, stdin=None):
    r = subprocess.run([sys.executable, SCRIPT, *args], input=stdin, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return r.stderr


def read(p):
    with gzip.open(p, "rt") as f:
        return [json.loads(x) for x in f]


def test_filter(tmp, with_scan_column):
    cols = ["id", "cluster_id", "download_url", "plain_text", "html", "html_lawbox", "html_columbia", "html_anon_2020", "xml_harvard"]
    cols += (["xml_scan"] if with_scan_column else []) + ["html_with_citations"]
    src = tmp / "in.csv"
    with open(src, "w") as f:
        w = csv.writer(f, quoting=csv.QUOTE_ALL, escapechar="\\", doublequote=False)
        w.writerow(cols)
        w.writerow([{"id": "1", "cluster_id": "10", "plain_text": BODY}.get(c, "") for c in cols])
        if with_scan_column:
            w.writerow([{"id": "2", "cluster_id": "20", "xml_scan": SCAN}.get(c, "") for c in cols])
    run("filter", str(tmp / "c.jsonl.gz"), stdin=src.read_text())
    got = {r["id"]: r["text"] for r in read(tmp / "c.jsonl.gz")}
    assert set(got) == ({"1", "2"} if with_scan_column else {"1"}), got.keys()
    if with_scan_column:
        assert "base64" not in got["2"] and "<p>" not in got["2"] and "$1,250,000" in got["2"]


def test_new(tmp):
    def row(i, cl, name, docket, day="2021-05-04", court="texapp", source="C"):
        return {"id": i, "cluster_id": cl, "case_name": name, "docket_number": docket, "date_filed": day, "court_id": court, "source": source, "text": "x"}
    old = [row("1", "10", "Acme Realty, LLC v. Big Box Stores, Inc.", "05-20-00123-CV")]
    new = [old[0],
           row("2", "20", "Acme Realty v. Big Box Stores", "", source="S"),                # same ruling, scanned copy
           row("3", "30", "ACME REALTY v. B.B.S.", "No. 05-20-00123-CV", source="S"),      # same docket and day
           row("4", "40", "Acme Realty, LLC v. Big Box Stores, Inc.", "05-20-00123-CV", day="2022-01-10", source="S"),  # later ruling
           row("5", "50", "Harbor Warehouse v. City of Mobile", "1190001", court="ala", source="S"),
           row("6", "60", "Harbor Warehouse v. City of Mobile", "", court="ala", source="C")]  # second copy
    for name, rows in (("old", old), ("new", new)):
        with gzip.open(tmp / f"{name}.gz", "wt") as f:
            f.writelines(json.dumps(r) + "\n" for r in rows)
    run("new", str(tmp / "old.gz"), str(tmp / "new.gz"), str(tmp / "out.gz"))
    assert [r["id"] for r in read(tmp / "out.gz")] == ["4", "5"]


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as d:
        t = pathlib.Path(d)
        test_filter(t, True)
        test_filter(t, False)
        test_new(t)
    print("ok")
