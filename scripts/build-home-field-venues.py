#!/usr/bin/env python3
"""Builds Home Field's venue list from scripts/home-field-venues.txt.

Each line names a venue's Wikipedia article; this looks up the article's coordinates (Wikipedia's API, prop=coordinates)
and writes src/KnowBall.Application/Games/HomeField/Data/venues.json. Run it again after editing the list:

    python3 scripts/build-home-field-venues.py

It stops if an article is missing, has no coordinates, or puts a venue outside the lower 48, so a typo cannot slip in.
"""
import json
import pathlib
import sys
import urllib.parse
import urllib.error
import urllib.request
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "scripts" / "home-field-venues.txt"
TARGET = ROOT / "src" / "KnowBall.Application" / "Games" / "HomeField" / "Data" / "venues.json"
API = "https://en.wikipedia.org/w/api.php"
LEAGUES = {"NBA": "nba", "NFL": "nfl", "MLB": "mlb", "NHL": "nhl"}


def read_list():
    rows = []
    for number, line in enumerate(SOURCE.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        cells = [c.strip() for c in line.split("|")]
        if len(cells) != 7 or cells[0] not in LEAGUES:
            sys.exit(f"{SOURCE.name}:{number}: expected 7 cells starting with a league: {line}")
        league, article, name, teams, place, first, last = cells
        city, _, state = place.rpartition(", ")
        rows.append({
            "league": LEAGUES[league], "article": article, "name": name,
            "teams": [t.strip() for t in teams.split(",")], "city": city, "state": state,
            "from": int(first), "to": int(last) if last else None,
        })
    return rows


def fetch(request):
    """Wikipedia asks bots to slow down with 429; wait as long as it says and try again, a few times."""
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code != 429 or attempt == 5:
                raise
            time.sleep(int(error.headers.get("Retry-After") or 10 * (attempt + 1)))


def coordinates(titles):
    found = {}
    missing = []
    titles = sorted(set(titles))
    for start in range(0, len(titles), 50):
        batch = titles[start:start + 50]
        if start:
            time.sleep(2)
        query = urllib.parse.urlencode({
            "action": "query", "format": "json", "formatversion": 2, "redirects": 1,
            "prop": "coordinates", "coprimary": "primary", "colimit": "max", "titles": "|".join(batch),
        })
        request = urllib.request.Request(f"{API}?{query}", headers={"User-Agent": "KnowBallVenueBuilder/1.0 (https://github.com/natezimm/know-ball)"})
        data = fetch(request)["query"]
        alias = {}
        for step in data.get("normalized", []) + data.get("redirects", []):
            alias[step["from"]] = step["to"]
        pages = {p["title"]: p for p in data["pages"]}
        for title in batch:
            target = title
            while target in alias:
                target = alias[target]
            page = pages.get(target)
            if not page or page.get("missing") or not page.get("coordinates"):
                missing.append(f"{title!r} (resolved to {target!r})")
                continue
            point = page["coordinates"][0]
            found[title] = (round(point["lat"], 4), round(point["lon"], 4), target)
    if missing:
        sys.exit("No coordinates for these articles:\n  " + "\n  ".join(missing))
    return found


def main():
    rows = read_list()
    points = coordinates(r["article"] for r in rows)
    venues = []
    for row in rows:
        lat, lon, title = points[row["article"]]
        if not (24 <= lat <= 50 and -125 <= lon <= -66):
            sys.exit(f"{row['name']} is outside the lower 48: {lat}, {lon}")
        if title != row["article"]:
            print(f"note: {row['article']!r} is now titled {title!r}")
        venues.append({
            "league": row["league"], "name": row["name"], "teams": row["teams"], "city": row["city"],
            "state": row["state"], "from": row["from"], "to": row["to"], "latitude": lat, "longitude": lon,
        })
    seen = set()
    for v in venues:
        key = (v["league"], v["name"], v["from"])
        if key in seen:
            sys.exit(f"Listed twice: {key}")
        seen.add(key)
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(json.dumps(venues, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    counts = {code: sum(v["league"] == code for v in venues) for code in LEAGUES.values()}
    print(f"Wrote {len(venues)} venues to {TARGET.relative_to(ROOT)}: {counts}")


if __name__ == "__main__":
    main()
