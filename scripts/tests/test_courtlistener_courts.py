"""Only federal trial, bankruptcy and appeals court results are kept when
CourtListener adds other courts to its docket search (Supreme Court from
2026-12-23). Run: python3 scripts/tests/test_courtlistener_courts.py"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
import ingest_court_filings as icf  # noqa: E402


def result(court_id, **extra):
    return {"docket_id": 123, "court_id": court_id, "court": "Court", "caseName": "Acme Hotels LLC v. Widget Realty LLC",
            "dateFiled": "2026-12-23", "docket_absolute_url": "/docket/123/acme/", "docketNumber": "26-1",
            "party": ["Acme Hotels LLC"], **extra}


class Courts(unittest.TestCase):
    def keep(self, court_id, **extra):
        return icf.to_filing(result(court_id, **extra), "civil", "2026-12-20", "2026-12-24")

    def test_federal_courts_kept(self):
        for c in ("nysd", "mdd", "ndd", "innd", "txnb", "deb", "nebraskab", "dcd", "ca5", "ca11", "cadc", "cafc", "uscfc"):
            self.assertIsNotNone(self.keep(c), c)

    def test_other_courts_dropped(self):
        for c in ("scotus", "tex", "texapp", "md", "nd", "ind", "", None):
            self.assertIsNone(self.keep(c, recap_documents=[{"id": None, "uid": "scotus_1"}], capital_case=False), c)
            self.assertFalse(icf.is_cre_suit("Acme Hotels LLC v. Widget Realty LLC", "", c or ""), c)

    def test_suit_list_still_takes_district_courts(self):
        self.assertTrue(icf.is_cre_suit("Acme Hotels LLC v. Widget Realty LLC", "", "nysd"))


if __name__ == "__main__":
    unittest.main()
