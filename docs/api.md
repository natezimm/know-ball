# API reference

All endpoints live under `/api` in `src/KnowBall.Api/Endpoints/`. The game endpoints need an `X-Anon-Id` header:
the browser makes up an id on its first visit (`web/know-ball/src/app/core/anon-id.ts`) and sends it on every call.
It identifies a browser, not an account. Errors the API reports itself have the shape `{ "error": "..." }`.

## Player games (Scouting Report, Career Path, Back of the Card, Team Photo, Pass It On, Trophy Room, Wrong Locker, Draft Class)

`{game}` is `scouting-report`, `career-path`, `back-of-the-card`, `team-photo`, `pass-it-on`, `trophy-room`, `wrong-locker` or `draft-class`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/{game}/daily` | Today's puzzle (Eastern date) and this player's progress |
| `GET /api/{game}/puzzles/{id}` | A past daily or a practice round |
| `POST /api/{game}/{id}/guess` | `{ "playerId": 123, "requestId": "<uuid>" }`; `requestId` is optional. Both Benches adds `"square": 0`-`8` |
| `POST /api/{game}/{id}/order` | Draft Class only: `{ "order": [12, 7, 3, 40, 9], "requestId": "<uuid>" }`, the board's five player ids, earliest pick first |
| `POST /api/{game}/{id}/hint` | Career Path, Back of the Card, Trophy Room and Team Photo: `{ "requestId": "<uuid>" }` spends one guess (a miss in Trophy Room and Team Photo) on a hint. Refused with 400 on the last guess or when nothing is left to open |
| `POST /api/{game}/{id}/give-up` | Ends the round as a loss and attaches the answer, with `"gaveUp": true`. Not in Wrong Locker, Draft Class, Born and Raised, Who Had More or Home Field (400). In Both Benches it stops the grid early and keeps the squares filled (see below). Asking again returns the same state; a puzzle already won or lost returns 409 |
| `POST /api/{game}/practice` | A new practice round |
| `GET /api/{game}/archive` | Past dailies, newest first, with this player's result on each |
| `GET /api/me/stats` | Played, win rate, streaks and guess distribution per game, from dailies only. A past daily played from the archive counts toward played and wins; only dailies started on their own Eastern day count toward streaks |
| `GET /api/me/history` | This player's latest 30 finished dailies across every game and league, newest first, for the stats page |
| `GET /api/both-benches/{id}/crowd` | Both Benches only, once this player has finished that grid (409 before): what every other finished grid named in each square and this player's deep cuts score |
| `GET /api/me/today` | Where this player stands on each of today's puzzles, for the home page |
| `GET /api/players/search?q=&league=&includeInactive=` | Autocomplete for the guess box (`league` defaults to `nba`) |

A puzzle's answer is attached to the response only once the game is won or lost. A guess with a `requestId`
that was already recorded returns the original result instead of spending another guess; the same id with a
different player returns 409.

A hint is saved as a guess that names no one: `playerId` 0, an empty `name`, `correct` false, and feedback
`{ "hint": ... }`. In Career Path, Back of the Card and Trophy Room the hint is the label of the clue it opened
(`"Position"`) and the clue itself arrives in `clues`, as after a miss; in Team Photo it is
`{ "slot": 2, "initials": "S. C." }` for the first blank spot without initials. Giving up is a loss everywhere a loss
counts: it ends a streak, counts as played but not won in `me/stats`, and shows as `lost` in the archive and history.

The daily games have editions beyond the NBA: Scouting Report, Career Path, Back of the Card, Team Photo, Pass It On and
Trophy Room in the NFL, MLB and NHL; Wrong Locker, Draft Class, Born and Raised, Who Had More, Home Field and Both Benches in the NFL, MLB and NHL.
`daily`, `practice` and `archive` take `?league=nba`, `nfl`, `mlb` or `nhl` (`nba` when left out); each league has its
own daily, numbered from one, with its own archive,
streak and stats. Every puzzle response carries `league`, and so does each entry from `me/stats` and `me/today`.
A guess at a player from another league is refused with 400, and a league a game has no edition in returns 404.
The NFL editions are live only when `Games:Leagues` lists `nfl` (`nba,nfl,mlb,nhl` in appsettings); the importer reads
the same setting to decide which queues to fill. The site's NFL pages are `/scouting-report/nfl`, `/career-path/nfl`, `/back-of-the-card/nfl` and `/team-photo/nfl`.

Every player game also has an MLB edition (`?league=mlb`, live when `Games:Leagues` lists `mlb`), at
`/scouting-report/mlb`, `/career-path/mlb`, `/back-of-the-card/mlb` and `/team-photo/mlb`. In MLB Scouting Report the conference is the league (`AL` or `NL`), the
division is named with it (`AL East`), and a position is close when it is in the same part of the field (pitchers,
infielders, outfielders; a two-way player is close to a pitcher and to a designated hitter). An MLB Career Path stop is
named for its seasons' years (`2019–2023`), like the NFL's, and a player drafted out of high school has a `High school` hint in place of `College`. One with
no school on record has a `Born` hint with his birthplace in place of `From`.

Every player game also has an NHL edition (`?league=nhl`), live when `Games:Leagues` lists `nhl`. Its pages are
`/scouting-report/nhl`, `/career-path/nhl`, `/back-of-the-card/nhl` and `/team-photo/nhl`. NHL Career Path answers began their careers in 1979-80 or
later, and their country of birth is the hint in place of a college. In NHL Scouting Report the position is close
when both players are forwards (C, LW, RW); defence and goal match only exactly.

An NFL Back of the Card payload has `columns` (`label` and `decimals`) for the player's position group (passing,
rushing, receiving or defence), each season's `games` and `values` as season totals, and a career line of totals;
seasons are by their own year. An MLB payload has the same shape: `H`, `HR`, `RBI` and `AVG` (three decimals) for a
hitter, or `W`, `L`, `ERA` (two decimals) and `SO` for a starter, with `SV` in place of `L` for a reliever; the career
rates come from the career totals. The NBA payload keeps `points`, `rebounds` and `assists` per game. An NHL payload has the
same shape with `splitYears: true` (seasons span two years, 2023 being 2023-24): goals, assists, points and plus-minus
for a skater, or wins, goals-against average, save percentage and shutouts for a goalie, whose career rates are
weighted by games started. Its stamps are the NHL trophies and the Stanley Cup, and its last clue is the country of
birth rather than a college.

Team Photo has five answers instead of one. Its payload is a Finals team (`team`, `season`, `wins`, `losses`,
`finals` of `won` or `lost`) and five `slots`, each with a `position`, a `row` (`back` or `front`) and that
player's games, points, rebounds and assists that season. A guess at a starter is correct with feedback
`{ "slot": 2 }`; a guess at one of the team's bench players is wrong but sends `"miss": false` and feedback
`{ "bench": true }`; anyone else is a miss. `maxGuesses` (4) is a limit on misses, not guesses, and the game is
won once every slot is named. The answer is `{ "slots": [{ "playerId", "name", "headshotUrl" }] }` in slot order.
In `me/stats` its distribution counts solves by misses (0 to 3), and in `me/today` and `me/history` its `guesses` are misses.

The NFL Team Photo is one of the two Super Bowl teams of a season since 1999 (`finals` is the Super Bowl result,
`season` the season's own year, and the record adds `ties`). Its five `slots` are, in order, a wide receiver, the
tight end and the other wide receiver in the `back` row, then the quarterback and running back in `front`: each the
player with the most pass attempts, carries or receiving yards at his position for that team. A slot has `games`
and `stats`, the season totals by card key (`pyd`, `ptd`, `int` for the quarterback; `car`, `ryd`, `rtd` for the
running back; `rec`, `wyd`, `wtd` for a receiver). Anyone else on that team's roster that season, linemen and
kickers included, is a free bench guess. Practice rounds are other playoff teams since 1999 whose five are clear.

The MLB Team Photo is one of the two World Series teams of a season since 1960 (`finals` is the World Series
result, `season` the season's own year). It has nine `slots`: the outfield (`LF`, `CF`, `RF`) in the `back` row, the
infield (`3B`, `SS`, `2B`, `1B`) in a `middle` row, then the starting pitcher (`SP`) and catcher (`C`) in `front`.
Each fielder is the player with the most games at that position for the team, one place to a player, and the
pitcher the one with the most starts; there is no designated hitter. A fielder's `stats` are `avg`, `hr` and `rbi`;
the pitcher's are `w`, `l`, `era` and `k`. Anyone else who played for the team that season is a free bench guess.
Practice rounds are other playoff teams since 1960 whose nine are clear.

The NHL Team Photo is one of the two Stanley Cup Final teams of a season since 1979-80 (`season` is the start year,
`finals` the Final's result, and the record adds `ties` and `overtimeLosses`). It has six `slots`: a left wing, centre
and right wing in the `back` row, the team's three top-scoring forwards each at his own position where it is free,
then its top-scoring defenceman, the goalie who started the most games and the next defenceman in `front`. A skater's
`stats` are `g`, `a` and `pts`; the goalie's `w`, `gaa` and `svp`. The game is won once all six are named. Practice
uses other playoff teams since 1979-80 whose skaters each played 50 games and whose goalie started half as often again
as his backup.

Pass It On has no hidden player. Its payload shows both ends, `start` and `end`, each `{ "playerId", "name",
"headshotUrl", "from", "to", "teams" }` (`from` and `to` the first and last season on record, `teams` the player's
stints as `{ "abbreviation", "team", "from", "to", "logoUrl" }`), and `maxLinks` (6). Two players are teammates when they share a
team-season, from per-team season lines or from stints, which also cover players with no line (NFL linemen). A guess
that shared a team-season with the last player in the chain links: it is wrong with `"miss": false` and feedback
`{ "link": 2, "via": { "abbreviation", "team", "season", "logoUrl" }, "teams": [...] }`, and the end player's link is the correct
guess that wins. The sixth link that is not the end player loses. Anyone else is a miss with feedback
`{ "notTeammate": true, "hint": { "abbreviation", "team", "season", "logoUrl" } }`, the hint a team-season the last player shared
with someone a link nearer the end (the answer chain's next player when the last player is on it); from the second miss on
it also has `"initials"` (`"K. G."`), that teammate's initials. A player missed earlier may be named again; the same miss for the same player
costs nothing (`{ "again": true }`), nor does a player already in the chain (`{ "inChain": true }`). `maxGuesses` (3)
limits misses. The answer is `{ "par", "path": [{ "playerId", "name", "headshotUrl", "via" }] }`, one shortest chain from
start to end: of the shortest chains, the one whose least-known middle player is best known, then the best known in total. Dailies join two of the league's 250 best-known players whose shortest chain is 3 or 4 links and whose
careers are centred at least 8 seasons apart, loosening those rules only when no pair fits. Stats, `me/today` and
`me/history` count misses, as for Team Photo.

Trophy Room also has several answers. Its payload is a `season` and its `trophies` in shelf order, each with an
`award` code, a `short` and a full `name`, and for a baseball award that has a winner in each league a `group` of
`AL` or `NL`. The shelves are MVP, DPOY, ROY, 6MOY, MIP and Clutch for the NBA; MVP, OPOY, DPOY, OROY, DROY and CPOY
for the NFL (the AP awards, 1999 on); each league's MVP, Cy Young and Rookie of the Year for MLB; and the Hart, Art
Ross, Vezina, Norris, Calder and Conn Smythe for the NHL. A season is in the pool once all its awards are given out
and its shelf holds at least four winners; the dailies go round the pool without a repeat until it is used up, and
practice picks any season. A right guess has feedback `{ "slots": [3, 4] }`, every trophy that player won that season,
and the game is won once every winner is named. Anyone else is a miss; `maxGuesses` (4) limits misses. `clues` is
`{ "open": n, "hints": [...] }` with one hint object per trophy: `team` (`city`, `name`, `abbreviation`, `logoUrl`)
after the first miss, `position` after the second and `line`, the season's stat line as text, after the third. The
answer is `{ "winners": [{ "playerId", "name", "headshotUrl" }] }` in shelf order. Stats, today and history count
misses as Team Photo's do.
Wrong Locker has five answers too, one a room. Its payload is five `rounds`, each with four `players`
(`id`, `name`, `headshotUrl`) in the order they stand; nothing in it says what any of them share. Three in each room
share one link (the same school, draft class, team in one season or award) and one does not. Tapping him is correct
with feedback `{ "round": 0, "link": "All three went to Duke." }`, plus `logo` (the team's logo) for a team link; tapping one of the other three is a miss with
feedback `{ "round": 0, "hint": "Three of them went to the same school." }`, which names the kind of link but not
the link. A player is in only one room a day, so the tap names its room. `maxGuesses` (3) is a limit on misses, and
the game is won once all five odd ones are found. The answer is `{ "rounds": [{ "odd": { "id", "name", "headshotUrl" },
"link", "logo" }] }` in room order. It has NBA, NFL, MLB and NHL editions. The generator builds a room only when it can prove the link. All of these must hold: the
odd player's school or draft year is on record and differs, for a team link he never played for that franchise, and
no other three of the four share any link it has on record (including softer ones: a franchise, an All-Star, All-League or
Pro Bowl pick, a Gold Glove or Silver Slugger, a title, the Hall of Fame). A link rests for 30 puzzles before it comes back.

Draft Class is played by order, not by name: `guess` answers 400 for it, and `order` answers 400 for every other game.
Its payload is a draft `year` and five `players` (`playerId`, `name`, `headshotUrl`, `position`, `college`, `team`), shuffled so
they are never in pick order. `team` is his first team (`name`, `abbreviation`, `logoUrl`), nearly always the one that
drafted him, or null when no stint is known. Each try is one guess, saved with `playerId` 0 and feedback
`{ "order": [...], "marks": ["exact", "near", "far", ...] }`: a player is `exact` in his real place, `near` one place
off and `far` further away. An order must hold the board's five once each, and the same order twice is refused with
400; a `requestId` works as for a guess. `maxGuesses` is 3 tries. The answer is `{ "picks": [{ "playerId", "name",
"headshotUrl", "pick", "career", "team" }] }` in pick order, where `career` is a line such as `22 seasons · 4× MVP · 20× All-Star`.
NBA classes run from 1980, NFL classes from 1999 (kickers, punters and long snappers left out), MLB classes from the
first draft in 1965 and NHL classes from the first Entry Draft in 1979, all to last year. In MLB and the NHL the career
line names that sport's honors (`16 seasons · MVP · 2× Cy Young`, `19 seasons · Hart Trophy · Conn Smythe`). Each board's five
are drawn by fame from a class's twelve best-known players who played, at least three picks apart where the class allows.
A class is not used again while another is fresh, and a player is kept off a board while others in his class are left.
The site's pages are `/draft-class`, `/draft-class/nfl`, `/draft-class/mlb` and `/draft-class/nhl`.

## Born and Raised

Born and Raised (`born-and-raised`, NBA, NFL, MLB and NHL editions) runs on the same endpoints as the player games, but a guess is a state:
`POST /api/born-and-raised/{puzzleId}/guess` takes `{ "place": "IL", "requestId": "<uuid>" }`, a postal code with
DC counted as one, instead of `playerId` (`"state"` is still read for older pages). The NHL edition also takes Canada's provinces and territories by their
postal codes (`"ON"`, `"QC"`), and the US editions answer 400 for them. The payload is five players (`players`: `playerId`, `name`, `headshotUrl`,
`position`, `fromYear`, `toYear`, `college`) in the order they are played; their birthplaces stay in the secret.
Each round allows two tries. A guess's `feedback` carries `round` and `state`, then `points` (2 on the first try, 1
on the second) for a hit, or `miles` from the guessed state's middle to the birthplace, `direction` (one of eight
compass points) and `nextDoor` (when the guess borders the right state) for a miss. The guess that ends a round adds
`answer` (`state`, `stateName`, `place`, and `latitude` and `longitude` when known), so the page can pin the town
where that player was born before the next one; the
others stay hidden until the day is over. A result's `score` is points out of 10, and six or more is a win.
In `me/stats` its `distribution` counts wins by points (index 0 is 1 point), and `totalPoints` adds up the points of
every finished daily, losses included, for the average; other games leave `totalPoints` null.

Birthplaces are Wikidata's coordinates, placed in a state by the Census Bureau's cartographic boundaries (public
domain, simplified by `web/know-ball/scripts/build-born-and-raised-map.mjs` into
`src/KnowBall.Application/Games/BornAndRaised/Data/states.json`). A coastal birthplace within 15 miles of a state's
outline counts as in it. `place` is the town alone (MLB and NHL records add the state or province). Dailies draw from the 300
best-known players with a US birthplace in the edition's league, practice from 1,200, and a day takes at most two
states from each Census region, so the five spread over at least three regions.

The NHL edition draws players born in Canada or the US, and places a birthplace only among its own country's
provinces or states, as the NHL's record names the country. The provinces are Natural Earth's 1:50m boundaries
(public domain), turned by `web/know-ball/scripts/build-born-and-raised-nhl-map.mjs` into `Data/provinces.json` and
the page's `na-map.ts`. A province borders the states its outline comes within 12 miles of, so Montana is next door to
Alberta. Canada counts as three regions (Western Canada, Ontario, Eastern Canada) under the same two-a-region rule,
and a day takes at most three players from either country, so every day has both.

## Both Benches

Both Benches (`both-benches`, NBA, NFL, MLB and NHL editions) is a 3 by 3 grid. The payload has three `rows` and three
`columns` (`teamId`, `name`, `abbreviation`, `logoUrl`: each franchise under its name today) and `maxMisses` (3).
Square `r * 3 + c` joins row `r` and column `c`. `POST /api/both-benches/{puzzleId}/guess` takes
`{ "square": 4, "playerId": 123, "requestId": "<uuid>" }`; a guess without `square` is refused. A player fits when he
played for both franchises at any time, by stints or season lines, read when the guess is made, and a team's former
names count for it (the SuperSonics for the Thunder). A guess is saved with `place` set to the square ("4"); a miss's
`feedback` adds `row` and `column`, whether he played for each. A filled square takes no more names, a player fills
one square at most, and the same name in the same square twice is refused (400), so none of these spends a miss.
Names that fit are free; the third miss ends the grid. `score` is squares filled out of 9 and six or more is a win,
counted in `me/stats` by points as Born and Raised is. `give-up` stops the grid early: it keeps `gaveUp: true` but
scores the squares filled, so six or more still wins. The answer lists each square's `count` of players who fit and the
five best known (`best`).

`GET /api/both-benches/{puzzleId}/crowd` counts the right names in every other player's finished result for the puzzle: `plays`, and
for each square `filled`, this player's pick (`mine`) and the share of those grids that named the same player there
(`percent`), and the three most named (`popular`). `deepCuts` adds 100 less `percent` for each square this player
filled, out of 900. The first to finish gets `plays` 0 with every share and the score at 0, and the page shows neither. Once 100 grids are finished the totals are added up at most once a minute, so
they can be a minute behind. Dailies need every square to have at least three answers, one of them among the league's 800
best-known players, and all nine squares fillable at once with a different player in each; a grid with the same six teams does not come round again within the scheduler's window while
another can be made.

## Who Had More

Who Had More (`who-had-more`, NBA, NFL, MLB and NHL editions) runs on the same endpoints, but a guess is a side of the
matchup: `POST /api/who-had-more/{puzzleId}/guess` takes `{ "pick": "A", "requestId": "<uuid>" }`, `A` for the left
player and `B` for the right, and answers the matchup the earlier picks have reached. The payload is ten matchups
(`rounds`: `stat`, such as `"Career points"`, and `players`, left then right, each with `playerId`, `name`,
`headshotUrl`, `position`, `fromYear` and `toYear`); the numbers stay in the secret. A pick's `feedback` carries
`round`, `pick` (0 or 1), `winner` (the side with more), both `values` as the page prints them (`"38,400"`) and
`approximate`, true when the numbers were worked out from per-game averages and are shown as "about". The guess's
`place` is the side and its `playerId` the player picked. A right pick scores a point and the second wrong one ends the
day; five or more wins, and ten is perfect. Once the day is over, `answer.rounds` has every matchup's `winner`,
`values` and `approximate`. As in Born and Raised, `score` is points, `distribution` counts wins by points and
`totalPoints` adds up every finished daily.

The numbers are regular-season careers added up from the season lines the importer keeps, frozen when the puzzle is
made. A player is used only when the seasons he played, by their stat lines, reach back to his first season, so the NFL edition, whose lines start in
1999, only compares careers that began then or later. NBA career points, rebounds and assists are per-game averages
times games, rounded to the hundred. The other stats are counts from the season lines' card JSON (NFL passing,
rushing, receiving and defense; MLB hits, home runs, RBIs, steals, pitching wins, strikeouts and saves; NHL goals,
assists, points, games, and goalie wins and shutouts), plus NBA games, best scoring season (40 games or more) and
All-Star selections, the ABA's included. When the player behind is still active, the lead is one he could not close in the
month a puzzle may wait before its day. Each stat has a floor (5,000 passing yards, say), so both players in a matchup are the kind of
player it is about. The first three matchups are 35 to 75 percent apart, the next four 15 to 40 and the last three 6
to 20, as a share of the larger number. A day uses 20 different players, at most two matchups per stat and never the
same stat twice running; players rest for seven puzzles when the pool allows. Dailies draw from the 400 best-known
players in the edition's league, practice from 1,200.

## Home Field

Home Field (`home-field`, NBA, NFL, MLB and NHL editions) runs on the same endpoints, and a guess is a pin:
`POST /api/home-field/{puzzleId}/guess` takes `{ "place": "40.81,-74.07", "requestId": "<uuid>" }`, latitude and
longitude. A pin outside the lower 48 (in Alaska, Hawaii, Canada or out at sea beyond 15 miles of a coast) is turned
away with 400. The payload is five venues (`venues`: `name`, `teams`, `from`, and `to` once it stopped being home) in
the order they are played; where they are stays in the secret. Each venue takes one pin, and its `feedback` carries
`round`, `miles` from the pin to the venue, `points` (3 within 40 miles, 2 within 120, 1 within 300, else 0),
`direction` when it scored under 3, and `answer` (`name`, `city`, `state`, `latitude`, `longitude`). A guess's
`place` is the pin rounded to two decimals, and `correct` is true when it scored. A result's `score` is points out of
15, and nine or more is a win; `me/stats` counts wins by points and fills `totalPoints`, as for Born and Raised.

The venues are `src/KnowBall.Application/Games/HomeField/Data/venues.json`: current and former home venues in the
United States (the map has no Canada), made by `scripts/build-home-field-venues.py` from the list in
`scripts/home-field-venues.txt`, with each venue's coordinates from its Wikipedia article. Edit the list and run the
script again to add a venue or follow a rename. A day takes at least two venues still in use and two former ones,
never the same name twice, at most two from one Census region, and none used in the recent window while fresh ones
are left.

## Letter Jacket

The daily word (`letter-jacket`) runs on the same endpoints as the player games, so it has a number, `me/stats`,
`me/today`, `me/history` and an archive like them; there is one edition. Its payload is `{ "wordLength" }`, and the
word and its category stay in the secret. `POST /api/letter-jacket/{puzzleId}/guess` takes
`{ "word": "dunks", "requestId": "<uuid>" }` instead of `playerId`. A word of the wrong length, or one that is not in
the word list, answers 400 and saves nothing. A guess is saved with `playerId` 0, the word as `name` and feedback
`{ "word", "score": ["correct", "present", "absent", ...] }`. `POST /api/letter-jacket/{puzzleId}/hint` takes
`{ "type": "category" }` or `{ "type": "letter" }`; the hint is saved as a guess whose feedback is
`{ "hint": { "type", "category" } }` or `{ "hint": { "type", "position", "letter" } }` with `"miss": false`, and it
never uses a guess. Asking for an open hint again returns it unchanged. `maxGuesses` (6) counts words only. Give up
works as in the player games. The answer is `{ "word", "category" }`. A daily word is 4, 5 or 6 letters, drawn from
the sports answers, and is not used again for 120 days while unused words are left.

The practice rounds keep their own endpoints, with a random word of the length asked for:

| Endpoint | Purpose |
| --- | --- |
| `POST /api/letter-jacket/games` | Start a round (`wordLength` 4, 5 or 6) |
| `GET /api/letter-jacket/games/{id}` | A saved round, for resuming after a reload |
| `POST /api/letter-jacket/games/{id}/guesses` | `{ "word": "pitch", "requestId": "<uuid>" }` |
| `POST /api/letter-jacket/games/{id}/hint` | A category or letter hint |
| `POST /api/letter-jacket/games/{id}/give-up` | Ends the round as a loss and returns the saved round, word included, in the shape of `GET` |

Rounds are stored in the database, so attempts and hints survive API restarts. A guess that is not a real word
is reported as invalid and costs nothing. Retrying the same word with the same `requestId` returns its original
result; reusing the id for a different word returns 409. Rounds expire after six idle hours; new rounds and the
nightly importer delete expired rows, and an expired round offers a fresh game without recording a loss. Practice
stats are kept in the browser, one set per word length.

## Numbers Don't Lie

| Endpoint | Purpose |
| --- | --- |
| `GET /api/numbers-dont-lie/daily` | The shared five-question round for today (Eastern date) |
| `GET /api/numbers-dont-lie/daily/{date}` | The shared round for an earlier day (`YYYY-MM-DD`) in the archive; 404 for a future day or one outside the archive. A round started after its own day counts toward stats but never a streak |
| `GET /api/numbers-dont-lie/archive` | Each day from today back to the first daily quiz (November 15, 2026), at most 120 days, newest first, with this player's `status` (`new`, `playing` or `finished`), `answered` and `correct`. Read-only |
| `GET /api/numbers-dont-lie/stats` | This player's finished daily rounds: `played`, `perfect`, total `correct`, `currentStreak`, `bestStreak`, a `distribution` of scores 0 to 5 and the last 10 rounds in `recent`. Read-only: unlike `daily`, it never starts today's round |
| `GET /api/numbers-dont-lie/quizzes/{id}` | A saved daily or practice round |
| `POST /api/numbers-dont-lie/practice` | A practice round filtered by leagues, topics and season years |
| `POST /api/numbers-dont-lie/practice/coverage` | How many questions a practice filter can draw from |
| `POST /api/numbers-dont-lie/quizzes/{id}/answers` | Answer the current question |
| `POST /api/numbers-dont-lie/quizzes/{id}/continue` | Acknowledge the explanation and move on |

Moves carry a `requestId` for safe retries and an `expectedRevision` so two tabs cannot advance the same round
twice. Daily rounds also return `dailyStreak`, the Eastern days in a row, ending today or
yesterday, on which this browser finished the daily round (`null` in practice). The server scores answers and reveals a solution only after its question is answered. Topics are `history`, `nicknames`, `awards`, `teams` and `playoff-moments`; the daily round
draws only questions marked daily-eligible. See
[numbers-dont-lie/](numbers-dont-lie/README.md) for the content scope and design notes.

## Monitoring

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Database health check; never rate limited |
| `GET /api/import-runs/latest` | The last importer run, for monitoring: its source, times, status and counts, and `failed`. The error text stays in the importer's log |
| `GET /api/stats/summary` | Counts of leagues, teams, players and headshots |
| `GET /api/games/paused` | The slugs of games paused by their feature flags; usually `[]` |

Traces, metrics and logs go out over OpenTelemetry when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; see
[observability.md](observability.md). `Telemetry:TraceSampleRatio` (default 0.25) is the share of requests
traced. Console logs are JSON lines except in Development.

### Warm-up

On the small shared VM an idle site goes cold: after a quiet spell the first home page could take 15-30 s while the
next took half a second. So the API warms itself up (`WarmupWorker`): as soon as it starts, and then every
`Warmup:IntervalMinutes` (10; 0 turns it off, the run at start included), it reads today's home page list, every live
edition's daily and a guess-box search in each live league, as a visitor would. It reads under a player id no
browser can send, so it never saves a result, and a daily that does not exist yet is made as the first visitor would
make it. Each run logs how many reads it made and how long they took (`Warm-up made {Steps} reads in {Ms} ms`). After each
deploy, CI times a first home page and NFL search through the public site and prints the VM's memory.

## Rate limits

Every request to the site, pages and files included, is limited per address by `RateLimits:RequestsPerMinute`
(300; 0 turns it off; `/health` is exempt). A cold page load makes about a dozen requests. Guesses have stricter
limits on top: `Games:GuessesPerMinute` (60, also covering Numbers Don't Lie), `Games:PracticePerMinute` (10 new practice rounds in
the daily games, which are made on the spot and cost far more than a guess),
`LetterJacket:GuessesPerMinute` (20, shared by guesses and hints) and `LetterJacket:GamesPerMinute` (30). IPv6 addresses
count by their /64. A visitor over a limit gets `429` with `Retry-After` in seconds.

Across all visitors, `Games:PracticeAtOnce` (2; 0 turns it off) practice rounds of the daily games are made at once. The next 20 wait
their turn, and any beyond that get `503` with `Retry-After`.

Behind nginx the address comes from `X-Forwarded-For`, trusted only from loopback and the networks in
`ForwardedHeaders:KnownNetworks`, so a made-up header cannot dodge the limits.

## Pausing a game

Each game has a feature flag in the `FeatureManagement` section: `LetterJacket`, `ScoutingReport`, `CareerPath`,
`BackOfTheCard`, `TeamPhoto`, `PassItOn`, `TrophyRoom`, `WrongLocker`, `DraftClass`, `BornAndRaised`, `WhoHadMore`, `HomeField`, `BothBenches` and `NumbersDontLie`. A flag that is not set leaves its game on. Set one to `false` to
take that game off the site when its puzzles have gone wrong. Its endpoints then answer `503` with an `error` the game
page shows, the home page shows its card as taking a break, and the other games, stats and today's progress carry
on. `GET /api/games/paused` lists the paused slugs.

On the server, `deploy/docker-compose.yml` passes each flag from `.env`. Add `KNOWBALL_CAREER_PATH=false` (or
`KNOWBALL_LETTER_JACKET`, `KNOWBALL_SCOUTING_REPORT`, `KNOWBALL_BACK_OF_THE_CARD`, `KNOWBALL_TEAM_PHOTO`,
`KNOWBALL_BORN_AND_RAISED`, `KNOWBALL_BOTH_BENCHES`, `KNOWBALL_NUMBERS_DONT_LIE`), then run `docker compose up -d site` in `~/know-ball` so the container takes the new
value. Remove the line, or set it to `true`, and run the same command to bring the game back.

Flags are plain on/off here. `Microsoft.FeatureManagement` could also switch one by a time window or a share of
visitors, but nothing needs that yet.
