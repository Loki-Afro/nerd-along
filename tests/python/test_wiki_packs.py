import gzip
import json
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest

from scripts import wiki_packs


STATES = [{
    "code": "DE-TEST", "bounds": [10, 50, 12, 52],
    "polygons": [[[[10, 50], [12, 50], [12, 52], [10, 52], [10, 50]]]],
}]


def document(**changes):
    return {
        "namespace": 0, "page_id": 1, "title": "Test station",
        "coordinates": [{"primary": True, "coord": {"lat": 51, "lon": 11}}],
        "opening_text": "i16i16i18 A local station.",
        "text": "A local station.\n\n== History ==\nIt served the surrounding villages.",
        **changes,
    }


class ArticleExtractionTests(unittest.TestCase):
    def test_extracts_clean_intro_and_preserves_full_text_formatting(self):
        row = wiki_packs.article_row(document(), STATES)
        self.assertEqual(row[:6], ("DE-TEST", 1, "Test station", "A local station.", 51, 11))
        self.assertIn("\n\n== History ==\n", row[6])

    def test_removes_coordinate_prefixes_from_intro_and_body(self):
        prefix = '51.67511.549166666667Koordinaten: 51° 40′ 30″ N, 11° 32′ 57″ O '
        row = wiki_packs.article_row(document(opening_text=prefix + "A reserve.", text=prefix + "A reserve."), STATES)
        self.assertEqual(row[3], "A reserve.")
        self.assertEqual(row[6], "A reserve.")

    def test_ignores_non_articles_non_earth_and_non_primary_coordinates(self):
        variants = [document(namespace=1), document(page_id=0), document(text=""),
                    document(coordinates=[]), document(coordinates=[{
                        "primary": True, "globe": "moon", "coord": {"lat": 51, "lon": 11}}]),
                    document(coordinates=[{"primary": False, "coord": {"lat": 51, "lon": 11}}])]
        for value in variants:
            with self.subTest(value=value):
                self.assertIsNone(wiki_packs.article_row(value, STATES))

    def test_state_boundary_holes_are_excluded(self):
        state = json.loads(json.dumps(STATES[0]))
        state["polygons"][0].append([[10.5, 50.5], [11.5, 50.5], [11.5, 51.5], [10.5, 51.5], [10.5, 50.5]])
        self.assertIsNone(wiki_packs.state_for([state], 11, 51))
        self.assertEqual(wiki_packs.state_for([state], 10.1, 50.1), "DE-TEST")


class PackMergeTests(unittest.TestCase):
    def test_builds_readable_full_text_pack_with_attribution_and_rejects_overwrite(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            rows = root / "rows"
            rows.mkdir()
            with gzip.open(rows / "enwiki_content-20270101-0.rows.gz", "wt", encoding="utf-8") as output:
                output.write(json.dumps(wiki_packs.article_row(document(), STATES)) + "\n")
            args = SimpleNamespace(input=rows, output=root / "packs", language="en", snapshot="20270101")
            wiki_packs.merge(args, STATES)
            pack = args.output / "DE-TEST-en-20270101-full.sqlite"
            with sqlite3.connect(pack) as connection:
                self.assertEqual(connection.execute("PRAGMA quick_check").fetchone()[0], "ok")
                self.assertEqual(connection.execute("SELECT format FROM pack_info").fetchone()[0], 2)
                self.assertEqual(connection.execute("SELECT title FROM articles WHERE page_id = 1").fetchone()[0], "Test station")
                self.assertIn("== History ==", connection.execute("SELECT body FROM article_text WHERE page_id = 1").fetchone()[0])
            self.assertIn("CC BY-SA 4.0", (args.output / "ATTRIBUTION-full.txt").read_text())
            with self.assertRaisesRegex(SystemExit, "empty output folder"):
                wiki_packs.merge(args, STATES)

    def test_refuses_to_publish_empty_state_packs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            with gzip.open(root / "enwiki_content-20270101-0.rows.gz", "wt", encoding="utf-8"):
                pass
            args = SimpleNamespace(input=root, output=root / "packs", language="en", snapshot="20270101")
            with self.assertRaisesRegex(SystemExit, "incomplete article data"):
                wiki_packs.merge(args, STATES)


if __name__ == "__main__":
    unittest.main()
