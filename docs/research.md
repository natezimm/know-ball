# Data source research

A log of what was looked at, what was actually tested, and what was decided. Last updated 2026-10-13, end of day.

Each finding is marked by how it is known:

- **Tested**: I called it from this machine on the date shown and saw the result.
- **Docs**: read on the provider's own page.
- **Reported**: a third-party page or forum said so; not confirmed.

## Decisions

| League | Player history (bulk) | Nightly refresh | Id links and hometowns | Hand-entered |
| --- | --- | --- | --- | --- |
| NBA | Basketball-Reference CSV mirror | ESPN roster feed, on either of its two hosts (balldontlie as a later fallback, not built) | Wikidata | Champions by season (not entered yet) |
| NFL | nflverse | nflverse (it updates daily); ESPN roster feed as a cross-check | nflverse's own id columns, plus Wikidata for birthplaces | MVPs, Super Bowl winners before 1999, stadium coordinates |
| MLB | MLB Stats API | MLB Stats API 40-man rosters | Not needed: one id (MLBAM) everywhere, birthplaces included | World Series teams for Team Photo |
| NHL | The NHL's public stats and site APIs (`api.nhle.com`, `api-web.nhle.com`) | The same site's team rosters | The NHL's own player ids; birth country is on each player | Team names, divisions and franchise moves (`nhl-teams.json`) |

No paid API is needed for any league. No API key is needed either.

## NBA

### Sources tested

| Source | Result | How known |
| --- | --- | --- |
| stats.nba.com (the importer's original source) | No response: 60s timeout in the importer, 25s and 20s with curl | Tested 10-10 and 10-12 |
| stats.nba.com | Every request has returned an Akamai error page since about 2026-10-07, on any IP | Reported ([nba_api issue 696](https://github.com/swar/nba_api/issues/696)) |
| nba.com player pages and `cdn.nba.com/static/json` feeds | 403 | Tested 10-10 |
| NBA headshot CDN, `cdn.nba.com/headshots/nba/latest/{size}/{nbaId}.png` | Works, including retired players (Jordan 893, Bryant 977, Abdul-Jabbar 76003) | Tested 10-10 and 10-13 |
| NBA logo CDN, `cdn.nba.com/logos/nba/{teamId}/primary/L/logo.svg` | Works for the 30 current teams | Tested 10-12 |
| ESPN roster feed, `site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{id}/roster` | 30 teams, 625 players, no key. Birth date 100%, height 100%, position 100%, jersey 97%, headshot 96%, birthplace 96% | Tested 10-13 |
| ESPN alternate host `site.web.api.espn.com` | Same data, 200 | Tested 10-13 |
| balldontlie | API is up; returns 401 without a key | Tested 10-10 |

### Basketball-Reference CSV mirror (the NBA backbone)

[sumitrodatta/bball-reference-datasets](https://github.com/sumitrodatta/bball-reference-datasets), folder `Data/`, also published as
[NBA Stats (1947-present)](https://www.kaggle.com/datasets/sumitrodatta/nba-aba-baa-stats) on Kaggle. Tested 10-12: files download
directly from GitHub with no account. Last push 2026-04-13; includes the 2025-26 season. The repo has no licence file.

| File | Columns that matter |
| --- | --- |
| `Player Career Info.csv` | `player_id` (the Basketball-Reference slug), position, height in inches, weight, `birth_date`, colleges, first and last season, Hall of Fame flag |
| `Player Per Game.csv`, `Player Totals.csv` | One row per player, season and team: games, minutes, points, rebounds, assists and the rest |
| `Player Season Info.csv` | Age, team, position, years of experience by season |
| `All-Star Selections.csv` | Player, season, team |
| `End of Season Teams.csv` | All-NBA, All-Defense, All-Rookie, with first, second or third team |
| `Player Award Shares.csv` | MVP, DPOY, ROY and other votes, with a `winner` flag |
| `Draft Pick History.csv`, `Team Summaries.csv`, `Team Abbrev.csv` | Draft slots; arenas and playoff flags; team code mapping |

Quirks: seasons are named by end year (2026 means 2025-26); team codes differ from the NBA's (BRK, CHO, PHO); a traded player
has several team rows per season.

### Wikidata (the NBA crosswalk)

Tested 10-12 and 10-13 with SPARQL against `query.wikidata.org`.

- 5,518 people have an NBA.com player id (property P3647). Of those, 5,517 also have a Basketball-Reference id (P2685), all
  have a birth date, and 5,321 have a birthplace with coordinates.
- 9,718 people have a Basketball-Reference id; 5,384 of them have an ESPN NBA id (P3685).
- Spot check: LeBron James returns NBA id 2544, Basketball-Reference id `j/jamesle01`, born 1984-12-30 in Akron with coordinates.

### balldontlie NBA

Docs, read 10-12 at [nba.balldontlie.io](https://nba.balldontlie.io/); prices Reported on 10-10.

| Tier | Price | Rate | NBA endpoints |
| --- | --- | --- | --- |
| Free | $0 | 5 requests/min | Teams, players, games |
| ALL-STAR | $9.99/month per sport | 60/min | Adds active players, per-game player stats, injuries |
| GOAT | $39.99/month per sport | 600/min | Adds season averages, standings, leaders, box scores and more |
| All-Access | $299.99/month | 600/min | Everything, all sports |

- Player fields: id, names, position, height, weight, jersey number, college, country, draft year, round and number, team.
  No birth date, no NBA.com id, no headshot.
- No endpoints for awards, team history or images.
- Terms summary says the data may be used for any lawful personal or commercial purpose
  ([terms](https://www.balldontlie.io/terms.html)).

Why it is now only a fallback: ESPN's feed gives the same roster facts plus birth date, headshot and birthplace, with no key.

### Paid providers considered and set aside

All Reported, from searches on 10-10.

| Provider | Cost | Notes |
| --- | --- | --- |
| API-Sports | Free at 100 requests/day; players appear to need a paid plan at roughly $15 to $35/month | Sources disagree on the prices |
| SportsDataIO | Not public; sales process | Its own docs say the free trial covers only one soccer competition; the cheap Discovery Lab tier is not licensed for commercial use |
| Sportradar | Not public; estimates of $10,000+/month | Trial is non-commercial. Its terms say it does not own headshots or logos and cannot grant rights to them |

### NBA gaps

| Missing | Workaround |
| --- | --- |
| Championship rings per player | Hand list of champions by season, joined to that season's roster |
| Jersey number for each past team | None found; Career Path uses other hints |
| Logos for former team names (Sonics, New Jersey Nets) | The logo of the team each became; a text badge only for teams that folded with no successor (`TeamLogoTests`) |
| Current-season stats during the season | The mirror updates a few times a year; fine for history, not for "this week" questions |

## NFL

### nflverse (the NFL backbone)

[nflverse/nflverse-data](https://github.com/nflverse/nflverse-data/releases), published as release files. Tested 10-12 and 10-13.
The repo's licence is CC-BY 4.0. Most files were updated on 2026-10-12 or 10-13, so it works as the nightly source too.

| File | Coverage | What it holds |
| --- | --- | --- |
| `players/players.csv` | 24,853 players, rookie seasons 1974 to 2026 | Names, position, height, weight, birth date (99%), college (99%), jersey number (95%), headshot URL (99%), first and last season, latest team, draft slot. Ids: NFL `gsis_id` (100%), Pro-Football-Reference `pfr_id` (91%), ESPN `espn_id` (66%) |
| `rosters/roster_{year}.csv` | 1920 to 2026 | Every team's roster by season: the source for Career Path. Rows before 1974 have name, birth date, height, weight and headshot but no ids (Jim Brown and Johnny Unitas checked in 1960) |
| `stats_player/stats_player_reg_{year}.csv` and `_post_` | 1999 to 2026 | Season totals: passing, rushing, receiving and defensive stats, with team and position |
| `draft_picks/draft_picks.csv` | Drafts from 1980 | Draft slot plus career summary: Hall of Fame flag, All-Pro count, Pro Bowl count, Approximate Value, career passing, rushing and receiving totals |
| `teams/teams_colors_logos.csv` | Current teams | Conference, division, colours, logo URLs |
| `schedules/games.csv` | 1999 to 2025 seasons | Every game with stadium name; Super Bowl rows give champions from the 1999 season on |
| Others | Varies | Trades, contracts, combine results, depth charts, injuries, snap counts |

Counts: 2,621 players have 2026 as their last season, and 2,601 of them have a headshot.

Checked again on 2026-11-08 while building the importer: roster rows carry `gsis_id` reliably from about 1990
(1,255 of 1,585 rows in 1990, all of them by 1995). From 2016 the season roster files list each player once, with
his last team, so mid-season trades are only in `weekly_rosters/roster_weekly_{year}.csv` (about 15 MB a season).
Team codes vary between files and eras (`ARZ`/`ARI`, `BLT`/`BAL`, `SL`/`STL`, `LA`/`LAR`, `HOU` for the Oilers
until 1996), and `WAS` covers Washington under three names (Redskins through 2019, Football Team 2020-21,
Commanders from 2022); `src/KnowBall.Infrastructure/Data/nfl-teams.json` maps them, each name its own team. `player_stats/player_stats_season.csv`
stops at 2024; later seasons are in the `stats_player` files.

### Other NFL sources tested

| Source | Result | How known |
| --- | --- | --- |
| ESPN roster feed, `.../sports/football/nfl/teams/{id}/roster` | 32 teams, 2,552 players, no key. Height 100%, position 100%, birth date 99%, headshot 99%, birthplace 99%, jersey 94% | Tested 10-13 |
| Wikidata | 28,904 people have a Pro-Football-Reference id (P3561): 28,429 with a birth date, 24,009 with birthplace coordinates. Only 2,849 have an ESPN NFL id | Tested 10-13 |

### NFL APIs considered and set aside

| Provider | Notes | How known |
| --- | --- | --- |
| balldontlie NFL | Free: teams, players, games. $9.99/month adds active players and season stats; $39.99 adds rosters and advanced stats. Data from 2002. Player object has an integer age but no birth date, headshot or outside ids | Docs, 10-13 ([nfl.balldontlie.io](https://nfl.balldontlie.io/)) |
| MySportsFeeds | Describes itself as free for non-commercial use, but its pricing page lists NFL from $5/month for personal use | Reported |
| API-Sports American football | Free at 100 requests/day | Reported |
| TheSportsDB | Free key, crowd-sourced artwork; whether it has NFL player cut-outs was not confirmed | Reported |
| ESPN feed reliability | In August 2026 some users got 403s on `site.api.espn.com` and switched to `site.web.api.espn.com`. Both worked here on 10-13 | Reported, then Tested |

nflverse covers more than any of these, for free, so none is needed.

### NFL gaps

| Missing | Workaround |
| --- | --- |
| Awards (MVP, Offensive and Defensive Player of the Year, Super Bowl MVP) | ESPN's core API has them by season (`seasons/{y}/awards/{id}`) with ESPN athlete ids, which nflverse's `espn_id` links; every winner since 1999 matched (tested 11-08) |
| All-Pro teams and Pro Bowl rosters by season (nflverse and Wikidata only have career counts, or almost nothing) | Wikipedia's yearly "All-Pro Team" and "Pro Bowl" pages, read into a bundled file by `scripts/nfl-honors.py` (text CC BY-SA 4.0) |
| All-Pro and Pro Bowl counts for undrafted players and anyone drafted before 1980 | Not available; affects GOAT and popularity for older players |
| Season stats before 1999 | Not available; Stat Quiz and Back of the Card start at 1999 |
| Ids for players before 1974 | Match on name plus birth date |
| Super Bowl winners before the 1999 season | Hand list, 33 rows |
| Stadium coordinates | Hand list, 30 stadiums |

### What each game needs for the NFL

| Game | Ready from nflverse? | Design change from the NBA version |
| --- | --- | --- |
| Scouting Report | Yes | Conference is AFC or NFC; position has ten values. The answer pool should be limited to well-known players, since rosters hold about 1,700 |
| Who's That Sportsman? | Yes; legends before 1974 come from season rosters | None |
| Career Path | Yes, back to 1920 | None |
| Stat Quiz | Yes, from 1999 | Question templates per stat family (passing, rushing, receiving, defence) |
| Geo Sports | After the stadium list is entered; hometowns from Wikidata | None |
| Back of the Card | Yes, from 1999 | A different stat line per position group |
| Sound It Out, Letter Jacket | No player stats needed | None |
| Who's the GOAT? | Partly | Comparing a quarterback with a linebacker needs a position-neutral number. Approximate Value is the only one available, and only for players drafted since 1980. Likely a per-position ranking instead |

## MLB

### MLB Stats API (the MLB backbone)

`statsapi.mlb.com/api/v1/`, MLB's own JSON API, the one MLB.com uses. No key. Every response carries MLB Advanced
Media's copyright line, and its terms allow individual, non-commercial use, the same footing as ESPN's feed. Checked
on 2026-11-26 (Tested through a web fetch; the cloud sandbox cannot reach it, the production VM can).

| Request | What it gives |
| --- | --- |
| `teams?sportId=1&season=Y` | The teams of a season under their names then ("MON" Expos, "CAL" Angels). A franchise keeps one id for life: the Expos and the Nationals are both 120 |
| `sports/1/players?season=Y` | Everyone who played that season: name, position, height, weight, birth date and place, number, debut, draft year, current team |
| `stats?stats=season&group=hitting\|pitching\|fielding&season=Y&sportId=1&playerPool=ALL` | Every player's season line; fielding comes per position. Old seasons (1965 checked) work. A traded player has one line with his whole season under the team he ended with (`numTeams: 2`) |
| `people?personIds=…&hydrate=stats(type=[yearByYear],…)` | Year-by-year lines, which split a traded season into a line per team, in the order played, plus a line with no team for the whole season (Nomar Garciaparra's 2004 checked) |
| `standings?leagueId=103,104&season=Y` | Wins, losses, and `clinched` / `divisionChamp` / `clinchIndicator` for a playoff berth (set for 1965 too) |
| `awards/{id}/recipients?sportId=1` | Every winner of an award with MLBAM ids: ALMVP/NLMVP (from 1931), ALCY/NLCY, ALROY/NLROY, ALAS/NLAS, ALGG/NLGG (from 1958), ALSS/NLSS, WSMVP, MLBHOF (from 1936) |
| `draft/{year}` | Every pick since 1965 with the overall number, the player's id and his school |
| `teams/{id}/roster?rosterType=40Man&hydrate=person` | Today's 40-man roster with numbers, positions and full bios |

Headshots come from `img.mlbstatic.com` and logos from `mlbstatic.com/team-logos/{id}.svg`, both by id, and are
linked, not stored.

The Lahman database (CC BY-SA, on SABR's site) was set aside, because it is a year behind and its download links change with
every release.

## NHL

### The NHL's own APIs (the NHL backbone)

The league's website reads two public JSON APIs that need no key. Neither is documented by the NHL, so the importer
reads only fields it checks and fails loudly on a bad answer. Tested 2026-11-26.

| Endpoint | What it gives |
| --- | --- |
| `api.nhle.com/stats/rest/en/skater/summary`, `goalie/summary` | Every player's games and totals, for one season or (with `isAggregate=true`) a range. Filtered with `cayenneExp` and `factCayenneExp`; at most 100 rows a page, so read with `start` and a fixed sort. 4,439 players have 50 or more games since 1979-80 or a game this season |
| `api.nhle.com/stats/rest/en/team/summary` | Each team's wins, losses, ties and overtime losses by season (`gameTypeId=2`), and who reached the playoffs (`gameTypeId=3`) |
| `api-web.nhle.com/v1/player/{id}/landing` | One player: bio, birth country, draft, sweater number, Hall of Fame flag, headshot URL, every season line by league with the order of a traded season's teams (`sequence`), trophies by season and career totals |
| `api-web.nhle.com/v1/roster/{team}/current` | Today's forwards, defencemen and goalies for one of the 32 teams (804 players on 2026-11-26) |

In December 2026 the stats API began to answer 400 "Unsupported request" to a report asked for in any other form than
this one (checked 2026-12-24): the parameters in the order `isAggregate`, `isGame`, `sort`, `start`, `limit`,
`factCayenneExp`, `cayenneExp`, and the seasons as a range even for one, `gameTypeId=2 and seasonId<=20262027 and
seasonId>=20262027`.

The site answers 429 to a client that asks too fast (it began after about 2,000 requests in a minute or two), so
the importer reads at five requests a second and asks again later for the few that still fail. It is far stricter
with a client that sends no `User-Agent`: at five requests a second it turned one away after 83 player records, with
`Retry-After: 60`, and served all 400 to the same client once it gave a name (measured 2026-12-27). The stats API names
a team by its full name, with the year for a reused one ("Winnipeg Jets (1979)"); `nhl-teams.json` maps those names
to our team keys and each former team to the franchise it became.

Hockey-Reference has the same history but its terms bar automated downloads (Reported), and no open data set has
the NHL's trophies and rosters together, so none other was needed.

### What each game needs for the NHL

| Game | Ready from the NHL API? | Design change from the NBA version |
| --- | --- | --- |
| Scouting Report | Yes | Divisions are Atlantic, Metropolitan, Central and Pacific; forwards (C, LW, RW) are close to each other |
| Career Path | Yes, from 1979-80 (the WHA merger) | Country of birth is the hint, since most players never played college hockey |
| Back of the Card | Yes | A skater's line (goals, assists, points, plus-minus) or a goalie's (wins, goals-against average, save percentage) |
| Team Photo | Needs the Stanley Cup Final teams by season | A lineup of three forwards, two defencemen and a goalie |

## Images

- **Who's That photo catalog**: [selected photos, attribution text and iconic-moment search backlog](archive/whos-that-photo-catalog.md),
  researched 2026-10-18. Prepare LeBron's chalk toss first, then Dirk's fadeaway; other exact moments remain sourcing leads.
- **Headshots**: NBA CDN by NBA id (current and retired), ESPN by ESPN id (current), NFL.com URLs in nflverse (99% of players).
- **Logos**: NBA CDN for the 30 current teams; ESPN logo URLs for NFL teams are listed in nflverse; the NHL's
  `assets.nhle.com/logos/nhl/svg/{team}_light.svg` for its 32 teams. NHL headshots are the URLs on each player's landing.
- **Logos for former names** (checked 2026-12-18): the NHL keeps every former team's logo by era (each season's
  `api-web.nhle.com/v1/standings/{date}` names them, such as `PHX_20032004-20132014_light.svg`), so each entry in
  `nhl-teams.json` carries its own. No NBA, NFL or MLB source does: ESPN's season team records link "historic" logos
  that are today's logos (the 2008 SuperSonics show the Thunder's), and Wikipedia's files refuse automated checks and
  are mostly non-free. A former NBA, NFL or MLB name therefore shows the logo of the team it became.
- **Iconic photos**: no feed exists; they are collected and cut out by hand. Licensed photo libraries (AP, Getty, Imagn) are the
  commercial route, per Sportradar's own terms.
- For curated Who's That photos, track each file's license and attribution in the catalog above; the selected
  LeBron and Dirk sources have explicit adaptation licenses. Other image sources have separate terms.

## Letter Jacket word lists

Built 2026-10-13.

- **Answers**: 555 sports words written by hand in 26 categories: 152 of four letters, 207 of five and 196 of six.
  The categories double as the game's category clue, so they are deliberately broad ("Golf", "NFL team",
  "Scores, results & standings"). File: `src/KnowBall.Application/Games/LetterJacket/Data/sports-words.json`.
- **Allowed guesses**: the 40,389 words of four to six letters from the `word-list` npm package, version 4.1.0
  (MIT licence), the same dictionary Nerdle validates against. Copied from Nerdle's installed copy into
  `guess-words.txt` beside the answers.
- 13 answers are not in that dictionary (armbar, astros, bucs, cavs, habs, mavs, nascar, niners, padel, popup,
  preds, tapout, texans). They are still accepted as guesses, because every answer is.
- Nerdle itself (`../NathanZimmerman.com/nerdle`) was the reference for rules and API shape: 81, 99 and 85 tech
  words of four, five and six letters, six attempts, in-memory games with a six-hour lifetime.

## Theme references

Looked at on 2026-10-13 for the theme comparison at `/mockups/themes`. Values read from each page's computed styles.

| Site | Page and ink | Accents | Type | Shape language |
| --- | --- | --- | --- | --- |
| boringcashcow.com | Teal page `#43c1b3`, ink `#221e26`, white cards | Yellow `#ffd43c`, pastel pink and yellow badges | Baloo 2 (800) for headings, DM Sans for text | Rounded corners, pills, 2px dark outlines, small hard offset shadows, tilted sticker cards |
| sudoku.nathanzimmerman.com | Paper `#efefe6`, black ink, white panels | Yellow `#ffdb3b`, mint `#3bff9d`, lime `#c2ff66`, error red `#ff3333` | Space Grotesk, with IBM Plex Mono for labels | Square corners, 2px black rules, hard black offset shadows; has a dark mode that inverts paper and ink |

Outcome: Trading Card (I) was chosen on 2026-10-13 and applied.

Both sit in the same family (flat colour, dark outlines, hard shadows); one is playful and round, the other strict
and square. Themes B (Sticker Pop) and C (Paper Grid) follow them. The other candidates were chosen to be as far
from those two, and from each other, as possible: Scoreboard, Chalk Talk, Back Page, Arcade, Broadcast, Trading Card.

## Naming the site

On 2026-10-13 the project's working name went to the word game, so the site needed its own name. **Decided 2026-10-13: Know
Ball.** The shortlist below was checked 10-13 by searching for existing sports trivia products and by DNS lookup. A search finding
nothing is not proof a name is free, and "no record" means the registry returned no such domain.

| Name | Idea | Existing sports trivia product | `.com` | `.app` | `.gg` |
| --- | --- | --- | --- | --- | --- |
| Know Ball | "You know ball"; already the home page headline | None found. One 2018 trademark filing, "KnowBall.us Sports Trivia League", with no live product found | Taken | No record | Taken |
| Full Slate | "A full slate of games": many games, every day | None found | Taken | Taken | No record |
| Triviathlon | Trivia plus triathlon: several events | None found | Taken | Taken | No record |
| Deep Bench | A deep bench of games | None found | Taken | No record | No record |
| Daily Reps | Getting your reps in | None found | Taken | Taken | No record |
| Beat the Buzzer | Trivia buzzer plus buzzer-beater | No daily game; "Buzzer Beater Trivia" is a corporate team-event product | Taken | No record | No record |
| The Back Page | Sports on the back page, beside the puzzles | None found | Taken | No record | No record |
| On the Clock | The draft phrase; a daily timed puzzle | None found | Taken | Taken | No record |

Ruled out because the name is in use for sports trivia:

- **Ball Knowledge**: two NBA trivia apps and a soccer one.
- **Ball IQ**: a soccer trivia site at balliq.app, and the subtitle of an NBA app.
- **Film Room**: "The Film Room: NFL Trivia".
- **Heat Check**: a 2026 sports trivia show from Whistle.

## Naming the games

Checked 2026-11-06 (Trophy Room and Wrong Locker on 2026-12-04, Who Had More and Both Benches on 2026-12-20) by web search for existing games and apps, and for US trademark records on public trademark
mirrors (Justia, Markinton), which index USPTO filings. This is a practical check, not legal advice; a short review
with a lawyer is worth it before any paid or ad-supported launch. Domains were not checked this time, because each game
is a path on the Know Ball domain.

| Name | For | Existing game or app | Trademark records | Result |
| --- | --- | --- | --- | --- |
| The word game's first name | The word game, until November 2026 | A "-dle" name beside the "Sportle" and "Sportsdle" sports games, and beside WORDLE, a New York Times mark | Not searched | Renamed |
| Sportle | Working name of the stat-line game | "Sportle Games" on the App Store; "Sportle vs Sportsdle" comparison pages | Not searched | Retired |
| Letter Jacket | The word game | None found | None found for games | **Chosen** |
| Box Score | The word game | Many stat sites and apps use the phrase | Several BOX SCORE and BOXSCORE filings, including Boxscore Gaming LLC and Box Score Sports | Ruled out |
| Letterman | The word game | An old LaunchBox game entry | LETTERMAN (serial 76227266), and the name is David Letterman's | Ruled out |
| Pass It On | The teammate-chain game | Checked 2026-12-04: no app or web game by that name; a 1978 Selchow & Righter mancala board game, long out of print. Teammate-link games exist under other names, so the rules are a genre | PASS IT ON (73236065, the board game's, cancelled 1988) and PASS IT ON! (85402398, an online game, cancelled 2018); PASS ON (85004917, tabletop games) abandoned 2011. No live mark found | **Chosen** |
| Back of the Card | The stat-line game | None found (searched again 2026-11-08) | None found for "BACK OF THE CARD"; nearest are unrelated card marks such as BAC-A-CARD and GIVE BACK CARD | **Chosen** |
| Trophy Room | The award-winners game | None found as a game or app (searched 2026-12-04); "trophy room" is a common phrase for a team's display case | TROPHY ROOM 5607381 (clothing, lighters, retail, live), 3983096 (hunting-data software, live), 98464189 (bar services, pending), 86568329 (nightclub and games venue, abandoned 2015); none live for games or entertainment | **Chosen** |
| Wrong Locker | The odd-one-out game | None found (searched 2026-12-04, including app stores); the only use of the phrase found is a novel by Mallory Grant | None found for "WRONG LOCKER"; nearest are unrelated LOCKER marks such as LOCKER ROCKERS and LOCKER LINGO | **Chosen** |
| On the Clock | The draft-order game | The OnTheClock NBA and NFL draft app, which has daily games such as "Who Went First"; Fanspeak's "On The Clock" draft simulator | ON THE CLOCK for a card game (serial 98813140, pending) | Ruled out (2026-12-04) |
| Draft Class | The draft-order game | None found as a game or app (searched 2026-12-04) | None found for DRAFT CLASS | **Chosen** |
| Hometown | The birthplace map game | Generic word; no sports trivia game found | HOMETOWN (reg. 6722133, RSI IP Holding, the Rush Street sportsbook), class 41, covering online games of chance | Ruled out (checked 2026-12-04) |
| Born and Raised | The birthplace map game | Songs and shows, no game found | BORN & RAISED (reg. 6563469, AEG) covers live concerts and festivals, not games | **Chosen** (2026-12-04) |
| Who Had More | The higher-or-lower stat game | None found as a game or app (searched 2026-12-20); "who has more" appears as the title of single user-made quizzes. Higher-or-lower games exist under other names, so the rules are a genre | None found for WHO HAD MORE; the nearest is WHO HAS...? (serial 97063030), a different phrase | **Chosen** (2026-12-20) |
| Home Field | The venue map game | Checked 2026-12-20: no trivia game or app by that name; stadium quizzes exist under other names | HOMEFIELD GAMES (serial 99173087, Home Field Games Inc., class 42, fantasy sports contest software) and HOMEFIELD (99521769, class 9/28 coaching apps and sports gear), both pending; none for trivia games | **Chosen** (2026-12-20) |
| Ballpark Figure | The venue map game | "Ballpark" guessing apps exist; the name leaves out arenas | Many BALLPARK marks | Considered |
| Jersey Swap | The two-team grid game | A "Jersey Swaps" app on the App Store (checked 2026-12-20) | Not searched | Ruled out |
| Double Duty | The two-team grid game | No game found | Several DOUBLE DUTY filings (for example serials 71354588, 88138479, 77261293) | Ruled out (2026-12-20) |
| Both Benches | The two-team grid game | None found as a game or app (searched 2026-12-20); team-grid games exist under other names, so the rules are a genre | None found for BOTH BENCHES; nearest are unrelated BENCH marks | **Chosen** (2026-12-20) |

Rules that came out of this, for every game:

- Never name the game a Know Ball game resembles in its name, copy, share text or code.
- A genre or rule set is free to use; a specific game's name, colour scheme, layout or share grid is not. Letter
  Jacket shares with its own dot marks (filled, half, empty), not coloured squares.
- League names and logos stay out of game names and the site icon; the footer says Know Ball is not affiliated with
  or endorsed by the NBA, NFL, MLB or NHL.

## Findings while building version 1

All Tested on 2026-10-13 unless marked otherwise.

### Live import, end to end

- A fresh SQLite database filled in 30 to 48 seconds. The Basketball-Reference mirror gave 5,416 players and 99
  team identities; Wikidata updated 5,397 of them; ESPN gave 629 current players, of whom 511 matched a player
  in the history, 117 were new (mostly rookies and two-way players) and 97 history players were marked inactive.
  A second run changed nothing.
- Only 6 ESPN players with NBA experience failed to match the history, all G League and two-way types.
- Matching order: a known source id, then the Basketball-Reference id, then name plus birth date (tolerating
  suffixes like "Jr." and initials), then a unique name when a birth date is missing.

### Wikidata

- One query for ids, birth dates and birthplace names together ran past the 60-second limit. The service still
  answered HTTP 200, with about 7,400 of 9,700 rows followed by a Java stack trace, so a CSV reader would have
  taken the truncated list as complete.
- Fix: two queries, ids (about 5 seconds) and birthplaces (about 28 seconds), both read as JSON so a cut-off reply
  fails to parse instead of loading silently. A failed birthplace query does not fail the import.

### Basketball-Reference team codes

- Former team identities (Seattle SuperSonics, New Jersey Nets, ABA teams and so on) are kept as their own teams,
  69 of them, each linked to the franchise that exists today or existed last. The list is
  `src/KnowBall.Infrastructure/Data/nba-team-history.json`.
- Some franchises changed code without changing identity; these are treated as one: INA and IND, DNA and DEN,
  SAA and SAS, NYN and NYA, CHH and CHO.
- Codes that differ from the NBA's: BRK is BKN, CHO is CHA, PHO is PHX.

### ESPN

- The roster feed's season type tells whether the season is on (2 regular season, 3 playoffs). Out of season,
  when a player changes team, the old stint ends with the previous season rather than the current one.
- A player who sits out a season and comes back to the same team gets the old stint reopened, not a second one.

### Image library for Who's That Sportsman?

- ImageSharp 3.1.12 showed high-severity vulnerability warnings from NuGet at restore (Tested). Its version 3
  licence, the Six Labors Split License, also puts conditions on commercial use (from memory, not re-checked).
- SkiaSharp 3.119 (MIT) is used instead, with `SkiaSharp.NativeAssets.Linux.NoDependencies` for the Linux image.
  It loads on macOS; on Linux it is not yet tested (see the plan's section 8).
- The silhouette keeps the cut-out's transparency and paints every visible pixel black. The blurred version
  shrinks the photo to a 20-pixel grid and stretches it back, which hides the face but keeps colours and shapes.

### Service worker

- In the Claude desktop app's built-in browser, the Angular service worker failed to register (error NG05604,
  "An unknown error occurred when fetching the script") even though `ngsw-worker.js` itself loads with status 200
  and a JavaScript content type, and manual registration failed the same way. This looks like a limit of the
  embedded browser; whether the site installs as an app is unconfirmed until it is tried in Safari or Chrome.

## Re-running the checks

```bash
# ESPN rosters (swap football/nfl for the NFL)
curl -s "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/1/roster" | head -c 400

# nflverse file list and one file's columns
curl -s "https://api.github.com/repos/nflverse/nflverse-data/releases?per_page=100" | grep '"tag_name"'
curl -sL "https://github.com/nflverse/nflverse-data/releases/download/players/players.csv" | head -1

# Basketball-Reference mirror columns
curl -s "https://raw.githubusercontent.com/sumitrodatta/bball-reference-datasets/master/Data/Player%20Career%20Info.csv" | head -2

# Wikidata: how many NBA players have ids, birth dates and birthplaces
curl -s -G "https://query.wikidata.org/sparql" -H "Accept: text/csv" \
  --data-urlencode 'query=SELECT (COUNT(DISTINCT ?p) AS ?n) WHERE { ?p wdt:P3647 ?nba ; wdt:P2685 ?bref ; wdt:P569 ?dob . }'

# Is stats.nba.com back?
curl -s -m 20 -o /dev/null -w "%{http_code}\n" -H "Referer: https://www.nba.com/" \
  "https://stats.nba.com/stats/playerindex?LeagueID=00&Season=2026-27"
```

## Sources

- [sumitrodatta/bball-reference-datasets](https://github.com/sumitrodatta/bball-reference-datasets) and its [Kaggle page](https://www.kaggle.com/datasets/sumitrodatta/nba-aba-baa-stats)
- [nflverse-data releases](https://github.com/nflverse/nflverse-data/releases), [nflreadr docs](https://nflreadr.nflverse.com/), [nflverse-players](https://github.com/nflverse/nflverse-players)
- [balldontlie NBA docs](https://nba.balldontlie.io/), [NFL docs](https://nfl.balldontlie.io/), [terms](https://www.balldontlie.io/terms.html)
- [nba_api issue 696](https://github.com/swar/nba_api/issues/696), [issue 498](https://github.com/swar/nba_api/issues/498), [static players docs](https://github.com/swar/nba_api/blob/master/docs/nba_api/stats/static/players.md)
- [ESPN hidden API notes](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b), [2026 guide](https://sportsapis.dev/espn-api)
- [API-Basketball pricing](https://www.api-basketball.com/pricing), [API-Sports](https://api-sports.io/)
- [SportsDataIO NBA docs](https://sportsdata.io/developers/api-documentation/nba), [Discovery Lab](https://discoverylab.sportsdata.io/personal-use-apis/nba)
- [Sportradar terms](https://developer.sportradar.com/sportradar-updates/page/terms-and-conditions), [NBA addendum](https://developer.sportradar.com/sportradar-updates/page/nba-addendum), [images FAQ](https://developer.sportradar.com/images-and-editorials/reference/images-faqs)
- [MySportsFeeds pricing](https://www.mysportsfeeds.com/feed-pricing/), [TheSportsDB API](https://www.thesportsdb.com/free_sports_api)
