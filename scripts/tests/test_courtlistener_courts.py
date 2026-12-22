"""Only federal trial, bankruptcy and appeals court results are kept as
federal filings when CourtListener adds other courts to its docket search
(Supreme Court from 2026-12-23). Supreme Court dockets have their own
handling and label. Run: python3 scripts/tests/test_courtlistener_courts.py"""
import datetime as dt
import json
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


# Captions exactly as CourtListener showed them for Supreme Court dockets on
# 2026-12-22 (search: court_id:scotus plus the Federal Lawsuit Watch words).
CRE_AT_SCOTUS = [
    "NexPoint Real Estate Partners, L.L.C., fka HCRE Partners, L.L.C. v. Highland Capital Management, L.P.",
    "Rubicon Real Estate Holdings, LLC, et al., Petitioners v. City of Pontiac, Michigan, et al.",
    "Indian Harbor Insurance Company, et al., Petitioners v. One Lakeside Plaza, L.L.C.",
]
BUSINESSES_BUT_NOT_CRE = [
    "Zante, Inc., dba Marlena's Bistro and Pizzeria, et al., Petitioners v. Michigan Department of Agriculture and Rural Development",
    "Poppleton Now Community Association, Inc., et al., Petitioners v. La Cite Development, LLC, et al.",
]
NEVER_KEPT = [
    "Frank Vega, Petitioner v. Amurcon Realty Company",  # an individual
    "Reginald Evans v. Jaylin Properties, LLC",
    "Alaa Elkharwily, Applicant v. Wall Street Apartments LLC, a Washington Limited Liability Company, et al.",
    "Amanda Norris, et vir v. Safeguard Properties",
    "Clemente Properties, Inc. v. Pedro R. Pierluisi-Urrutia",
    "Legend Lake Property Owners Association, Inc., Applicant v. Guy Keshena, et al.",
    "Whispering Oaks Residential Care Facility LLC, et al., Petitioners v. Travelers Property Casualty Company of America, et al.",
    "Peyman Roshan, Applicant v. Chika Sunquist, Commissioner, California Department of Real Estate, et al.",  # an office holder
    "Intel Corporation v. John A. Squires, Under Secretary of Commerce for Intellectual Property and Director, United States Patent and Trademark Office",
    "Acme Realty LLC v. Jane Roe, Commissioner, Department of Buildings",
    "The Retail Property Trust v. Nassau County Department of Assessment",
    "William Keith Speer, Petitioner v. Texas",
    "In re Acme Realty LLC",
]


def scotus(case_name, number="26-662", **extra):
    # Supreme Court filings carry a null id and a uid; the party list also
    # names friend-of-the-court filers and individuals.
    return {"docket_id": 75152193, "court_id": "scotus", "court": "Supreme Court of the United States", "caseName": case_name,
            "dateFiled": "2026-12-21", "docket_absolute_url": "/docket/75152193/nexpoint/", "docketNumber": number,
            "party": ["Professor Maureen E. Brady", "Mountain States Legal Foundation"], "capital_case": False,
            "recap_documents": [{"id": None, "docket_entry_id": None, "uid": "scotus_1255630", "docket_entry_uid": "scotus_99"}],
            **extra}


class SupremeCourt(unittest.TestCase):
    def filing(self, case_name, number="26-662", **extra):
        return icf.to_scotus_filing(scotus(case_name, number, **extra), "2026-12-01", "2026-12-22")

    def test_caption_sides_lose_role_words(self):
        self.assertEqual(icf.scotus_sides(CRE_AT_SCOTUS[1]), ("Rubicon Real Estate Holdings, LLC", "City of Pontiac, Michigan"))
        self.assertEqual(icf.scotus_sides("Amanda Norris, et vir v. Safeguard Properties"), ("Amanda Norris", "Safeguard Properties"))
        self.assertEqual(icf.scotus_sides("Acme LLC, Applicant v. Widget Realty LLC, Respondent"), ("Acme LLC", "Widget Realty LLC"))
        self.assertIsNone(icf.scotus_sides("In re Acme Realty LLC"))

    def test_public_list_uses_the_lawsuit_watch_test(self):
        for name in CRE_AT_SCOTUS:
            self.assertTrue(icf.is_cre_scotus_case(name), name)
        for name in BUSINESSES_BUT_NOT_CRE + NEVER_KEPT:
            self.assertFalse(icf.is_cre_scotus_case(name), name)

    def test_private_rows_need_a_business_or_government_on_both_sides(self):
        for name in CRE_AT_SCOTUS + BUSINESSES_BUT_NOT_CRE:
            self.assertIsNotNone(self.filing(name), name)
        for name in NEVER_KEPT:
            self.assertIsNone(self.filing(name), name)

    def test_private_row_is_labeled_and_never_carries_the_party_list(self):
        f = self.filing(CRE_AT_SCOTUS[0])
        self.assertEqual((f["source"], f["court_id"], f["court_name"], f["filing_type"]),
                         ("courtlistener_scotus", "scotus", "Supreme Court of the United States", "civil"))
        self.assertEqual((f["source_docket_id"], f["docket_number"], f["date_filed"]), (75152193, "26-662", "2026-12-21"))
        self.assertEqual(f["docket_url"], "https://www.courtlistener.com/docket/75152193/nexpoint/")
        self.assertEqual(f["parties"], ["NexPoint Real Estate Partners, L.L.C.", "HCRE Partners, L.L.C.", "Highland Capital Management, L.P."])
        self.assertNotIn("Brady", json.dumps(f))
        self.assertEqual(self.filing(CRE_AT_SCOTUS[2])["parties"], ["Indian Harbor Insurance Company", "One Lakeside Plaza, L.L.C."])

    def test_cases_and_applications_are_labeled_other_dockets_dropped(self):
        rec = lambda number: icf.scotus_record(scotus(CRE_AT_SCOTUS[0], number), "2026-12-01", "2026-12-22")
        self.assertEqual(rec("26-662")["type"], "Supreme Court case")
        self.assertEqual(rec("26-6476")["type"], "Supreme Court case")
        self.assertEqual(rec("26A756")["type"], "Supreme Court application")
        for number in ("26M12", "22O141", "", "1:26-cv-01958"):
            self.assertIsNone(rec(number), number)

    def test_malformed_or_out_of_window_results_are_dropped(self):
        for bad in ({"docket_id": None}, {"docket_id": "scotus_1"}, {"docket_absolute_url": ""}, {"dateFiled": "2026-11-01"},
                    {"dateFiled": "2079-01-01"}, {"caseName": ""}, {"court_id": "tex"}, {"court_id": "nysd"}):
            self.assertIsNone(self.filing(CRE_AT_SCOTUS[0], **bad), bad)

    def test_supreme_court_stays_out_of_everything_labeled_a_federal_lawsuit(self):
        for name in CRE_AT_SCOTUS:
            self.assertIsNone(icf.to_filing(scotus(name), "civil", "2026-12-01", "2026-12-22"), name)
            self.assertFalse(icf.is_cre_suit(name, "", "scotus"), name)
            self.assertFalse(icf.is_federal_court("scotus"))

    def test_saved_party_search_routes_by_court(self):
        class Search:
            def search(self, query):
                return {"results": [scotus(CRE_AT_SCOTUS[0]), scotus(NEVER_KEPT[0], docket_id=2),
                                    result("nysd", docket_id=3, dateFiled="2026-12-21"), result("tex", docket_id=4, dateFiled="2026-12-21")]}
        got = icf.pull_entity(Search(), "Highland Capital Management, L.P.", "2026-12-01", "2026-12-22")
        self.assertEqual([(f["court_id"], f.get("source"), f["filing_type"]) for f in got],
                         [("scotus", "courtlistener_scotus", "civil"), ("nysd", None, "civil")])

    def test_public_pull_counts_what_came_back(self):
        class Search:
            def search(self, query):
                assert "court_id:scotus" in query and "caseName:(" in query, query
                return {"results": [scotus(n, dateFiled="2026-12-18") for n in CRE_AT_SCOTUS + NEVER_KEPT[:2]] + [scotus(CRE_AT_SCOTUS[0], docket_id=None)]}
        rows, pull = icf.pull_scotus_cases(Search(), dt.date(2026, 12, 22))
        self.assertEqual([r["caseName"] for r in rows], CRE_AT_SCOTUS)
        self.assertEqual((pull["returned"], pull["wellFormed"], pull["kept"]), (6, 5, 3))
        self.assertEqual(set(rows[0]), {"caseName", "court", "courtId", "docketNumber", "dateFiled", "docketUrl", "docketId", "type"})


if __name__ == "__main__":
    unittest.main()
