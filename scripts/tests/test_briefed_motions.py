"""Tests for scripts/find_briefed_motions.py candidates()."""
import pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from find_briefed_motions import candidates  # noqa: E402


def doc(n, text, avail=True):
    return {"entry_number": n, "document_number": 1, "attachment_number": None, "description": text,
            "short_description": text[:40], "entry_date_filed": f"2026-11-{n:02d}", "is_available": avail,
            "filepath_local": f"recap/x/{n}.pdf" if avail else "", "absolute_url": f"/docket/1/{n}/x/"}


def test_briefed_pending_motion_found():
    c = candidates([doc(10, "MOTION to Dismiss for Failure to State a Claim filed by Acme LLC"),
                    doc(14, "RESPONSE in Opposition re 10 MOTION to Dismiss filed by Beta Corp"),
                    doc(16, "REPLY to Response to Motion re 10 MOTION to Dismiss")])
    assert len(c) == 1 and c[0]["kind"] == "dismiss" and c[0]["reply"]["entry"] == 16 and c[0]["bothPdfs"]


def test_decided_motion_skipped():
    c = candidates([doc(10, "MOTION for Summary Judgment filed by Acme LLC"),
                    doc(12, "MEMORANDUM in Opposition re 10 MOTION for Summary Judgment"),
                    doc(20, "ORDER granting 10 Motion for Summary Judgment")])
    assert c == []


def test_unopposed_motion_skipped_and_routine_motions_ignored():
    assert candidates([doc(5, "MOTION to Dismiss filed by Acme LLC")]) == []
    assert candidates([doc(5, "MOTION for Extension of Time to File Response re Motion to Dismiss"),
                       doc(6, "RESPONSE in Opposition re 5 MOTION for Extension")]) == []


def test_missing_pdf_flagged():
    c = candidates([doc(3, "MOTION for Preliminary Injunction filed by Acme LLC", avail=False),
                    doc(7, "RESPONSE in Opposition re 3 MOTION for Preliminary Injunction")])
    assert len(c) == 1 and c[0]["kind"] == "injunction" and not c[0]["bothPdfs"]


def test_notice_of_motion_and_reply_not_opposition():
    c = candidates([doc(15, "NOTICE OF MOTION AND MOTION to Dismiss Case filed by Defendants Acme Inc."),
                    doc(17, "BRIEF in Opposition filed by All Plaintiffs re 15 MOTION to Dismiss"),
                    doc(20, "REPLY BRIEF to Opposition to Motion filed by Board re 15 MOTION to Dismiss")])
    assert len(c) == 1 and c[0]["opposition"]["entry"] == 17 and c[0]["reply"]["entry"] == 20


def test_reply_alone_is_not_an_opposition():
    assert candidates([doc(15, "MOTION to Dismiss filed by Acme Inc."),
                       doc(20, "REPLY BRIEF to Opposition to Motion re 15 MOTION to Dismiss")]) == []


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn(); print("ok", name)
