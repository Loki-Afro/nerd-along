#!/usr/bin/env python3
"""Build Nerd Along's state packs from public Wikimedia CirrusSearch snapshots."""

import argparse
import bz2
from contextlib import ExitStack
import gzip
from http.client import HTTPException
import json
from pathlib import Path
import re
import sqlite3
import time
from urllib.request import Request, urlopen

STATES_PATH = Path(__file__).resolve().parents[1] / "src/data/german-states.json"
DUMPS = "https://dumps.wikimedia.org/other/cirrus_search_index"
USER_AGENT = "NerdAlongPacks/1.0 (https://github.com/Loki-Afro/nerd-along)"
INTRO_MARKERS = re.compile(r"^(?:i[0-9]{1,3}\s*)*i[0-9]{1,3}(?:\s+|$)")
COMPASS_DEGREES = r"""[0-9]{1,3}(?:[.,][0-9]+)?\s*°(?:\s*[0-9]{1,2}\s*['′](?:\s*[0-9]{1,2}(?:[.,][0-9]+)?\s*["″])?)?\s*"""
COMPASS_PAIR = rf"{COMPASS_DEGREES}[NS][\s,;]+{COMPASS_DEGREES}[EOW]"
DECIMAL = r"[+-]?[0-9]{1,3}\.[0-9]+"
SLASH = r"[\s\uFEFF]*/[\s\uFEFF]*"
INTRO_COORDINATES = re.compile(
    r"^(?:[0-9+.,;\s-]*(?:Koordinaten|Coordinates):\s*)?"
    rf"{COMPASS_PAIR}(?={SLASH}|\s|$)"
    rf"(?:{SLASH}{COMPASS_PAIR})?(?:{SLASH}{DECIMAL}\s*;\s*{DECIMAL}(?=\s|$))?\s*"
)
NOTICE = (
    "Wikipedia contributors. Text is available under CC BY-SA 4.0 "
    "(https://creativecommons.org/licenses/by-sa/4.0/). The packs contain Wikimedia's "
    "plain-text article content and a shortened introduction. Each article's title, edition and page ID identify "
    "its original source at https://{language}.wikipedia.org/?curid={page_id}. "
    "State boundaries are generalized Natural Earth data from PiSpace Maps (public domain)."
)


def open_dump(url):
    return urlopen(Request(url, headers={"User-Agent": USER_AGENT}), timeout=90)


def inside_ring(ring, lon, lat):
    inside = False
    xj, yj = ring[-1]
    for xi, yi in ring:
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        xj, yj = xi, yi
    return inside


def state_for(states, lon, lat):
    for state in states:
        west, south, east, north = state["bounds"]
        if west <= lon <= east and south <= lat <= north:
            for outer, *holes in state["polygons"]:
                if inside_ring(outer, lon, lat) and not any(inside_ring(hole, lon, lat) for hole in holes):
                    return state["code"]
    return None


def article_row(document, states):
    if document.get("namespace") != 0:
        return None
    coordinate = next((item for item in document.get("coordinates", [])
                       if item.get("primary") is True and item.get("globe", "earth") == "earth"), None)
    if not coordinate:
        return None
    coord = coordinate["coord"]
    lon, lat = coord["lon"], coord["lat"]
    if not (4 <= lon <= 17 and 46 <= lat <= 56):
        return None
    state = state_for(states, lon, lat)
    if not state:
        return None
    title = document.get("title", "").strip()
    body = INTRO_COORDINATES.sub("", INTRO_MARKERS.sub("", (document.get("text") or "").strip()))
    lead = INTRO_COORDINATES.sub("", INTRO_MARKERS.sub("", " ".join((document.get("opening_text") or "").split())))
    page_id = document.get("page_id")
    if not title or not body or not isinstance(page_id, int) or page_id <= 0:
        return None
    lead = lead or " ".join(body[:1801].split())
    if len(lead) > 1800:
        lead = lead[:1800].rsplit(" ", 1)[0] + "…"
    return state, page_id, title, lead, lat, lon, body


def extract_shard(url, destination, states):
    partial = destination.with_suffix(".part")
    for attempt in range(3):
        try:
            count = 0
            with open_dump(url) as stream, bz2.BZ2File(stream) as dump, gzip.open(partial, "wt", encoding="utf-8") as output:
                for line in dump:
                    if b'"coordinates"' not in line:
                        continue
                    row = article_row(json.loads(line), states)
                    if row:
                        output.write(json.dumps(row, ensure_ascii=False) + "\n")
                        count += 1
            partial.replace(destination)
            return count
        except (OSError, EOFError, HTTPException):
            if attempt == 2:
                raise
            time.sleep(10 * (attempt + 1))


def extract(args, states):
    index = f"{args.language}wiki_content"
    url = f"{DUMPS}/{args.snapshot}/index_name%3D{index}/"
    with open_dump(url) as response:
        listing = response.read().decode("utf-8")
    shards = sorted(set(re.findall(rf'href="({index}-{args.snapshot}-\d+\.json\.bz2)"', listing)))
    if not shards or not 0 <= args.part < args.parts:
        raise SystemExit("No snapshot shards found or invalid part.")
    args.output.mkdir(parents=True, exist_ok=True)
    for name in shards[args.part::args.parts]:
        file = args.output / f"{name}.rows.gz"
        print(f"{name}: {extract_shard(url + name, file, states)} German articles", flush=True)


def merge(args, states):
    args.output.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        databases = {}
        for state in states:
            code = state["code"]
            file = args.output / f"{code}-{args.language}-{args.snapshot}-full.sqlite"
            if file.exists():
                raise SystemExit(f"Use an empty output folder. {file.name} already exists.")
            connection = sqlite3.connect(file)
            stack.callback(connection.close)
            connection.executescript("""
                CREATE TABLE pack_info (state TEXT, language TEXT, version TEXT, format INTEGER, attribution TEXT, source TEXT);
                CREATE TABLE articles (page_id INTEGER PRIMARY KEY, title TEXT NOT NULL, lead TEXT NOT NULL,
                                       lat REAL NOT NULL, lon REAL NOT NULL);
                CREATE TABLE article_text (page_id INTEGER PRIMARY KEY, body TEXT NOT NULL);
            """)
            connection.execute("INSERT INTO pack_info VALUES (?, ?, ?, 2, ?, ?)",
                               (code, args.language, args.snapshot, NOTICE, f"{DUMPS}/{args.snapshot}/"))
            databases[code] = connection
        rows = sorted(args.input.rglob(f"{args.language}wiki_content-{args.snapshot}-*.rows.gz"))
        if not rows:
            raise SystemExit("No input rows found.")
        for file in rows:
            with gzip.open(file, "rt", encoding="utf-8") as source:
                for line in source:
                    state, page_id, title, lead, lat, lon, body = json.loads(line)
                    connection = databases[state]
                    connection.execute("INSERT OR REPLACE INTO articles VALUES (?, ?, ?, ?, ?)", (page_id, title, lead, lat, lon))
                    connection.execute("INSERT OR REPLACE INTO article_text VALUES (?, ?)", (page_id, body))
        for state, connection in databases.items():
            count, = connection.execute("SELECT COUNT(*) FROM articles").fetchone()
            if not count or count != connection.execute("SELECT COUNT(*) FROM article_text").fetchone()[0]:
                raise SystemExit(f"{state} {args.language} has incomplete article data.")
            connection.execute("CREATE INDEX nearby ON articles(lat, lon)")
            connection.commit()
            if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise SystemExit(f"{state} {args.language} failed SQLite integrity checks.")
            print(f"{state} {args.language}: {count} articles")
    (args.output / "ATTRIBUTION-full.txt").write_text(NOTICE + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["extract", "merge"])
    parser.add_argument("--snapshot", required=True, help="CirrusSearch snapshot date (YYYYMMDD)")
    parser.add_argument("--language", choices=["de", "en"], required=True)
    parser.add_argument("--part", type=int, default=0)
    parser.add_argument("--parts", type=int, default=1)
    parser.add_argument("--input", type=Path, default=Path("rows"))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"\d{8}", args.snapshot):
        parser.error("Use YYYYMMDD for --snapshot.")
    states = json.loads(STATES_PATH.read_text(encoding="utf-8"))
    {"extract": extract, "merge": merge}[args.command](args, states)


if __name__ == "__main__":
    main()
