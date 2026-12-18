# Numbers Don't Lie gameplay

The home card opens `/numbers-dont-lie`. The old hosted preview redirects there. The Angular app does not ship the prototype question bank or its answer keys.

The API serves a shared five-question daily round, picked by Eastern date, and custom practice across the NBA, NFL, MLB and NHL. A practice round can mix leagues and topics and can set first and last season years. The server saves answers, the score, the current question and any explanation the player has not yet closed in `NumbersPlays`, so a reload or an API restart keeps a player's progress. The server scores each answer and sends a solution only for a question the player has answered. Answer request ids and a revision check stop a retry or a second tab from answering twice. A player cannot skip a question by sending Continue.

`X-Anon-Id`, sent by the app's anonymous-player interceptor, identifies the browser. Reading or writing a round needs that same id. It identifies a browser and does not authenticate an account. Clearing browser storage loses access to saved rounds. The game did not import progress from the prototype. A practice link expires after 30 days. Nothing deletes expired rows yet.

The Postgres migration that creates `NumbersPlays` runs when the API starts, and the SQLite schema version went up with it. The game needs no new hosting service or environment variable.

## Content scope

The game launched with 88 questions, 22 per league: six stats, five awards, six championship teams and five season clues. The embedded `Data/numbers-questions.json` took the 56 questions of the prototype bank and added 32 source-checked historical questions. Each league and topic pair has enough distinct facts for a five-question practice round with no year limits. A narrow year range can still run out of questions.

The prototype catalogue is kept as a design fixture. The server bank keeps each question's source and its prototype review status, and selection runs with `requireApproved: false`. On first read, a daily round saves its questions, with opaque question ids and shuffled opaque option ids. A saved round does not change when the bank grows. The 32 historical facts were checked on October 25, 2026 against the linked NBA and NHL histories, team championship histories, MLB postseason histories, Baseball Almanac MVP records and EDSFootball AP MVP records. An NFL championship clue uses the season year, and its explanation gives the Super Bowl date in the next calendar year.

The approved-content queue is separate and off by default. Still to build: feeding the game from the approved queue, a larger bank, repeat avoidance across practice rounds, more stats and an archive. Round scores, explanations and spoiler-free share text work today.

### Pack 1: records, nicknames and history

The November 2026 pack added 120 questions, 30 per league, in two new topics. `history` covers records, famous numbers ("How many career points did Wayne Gretzky score?"), firsts, trophies, famous moments and last season's champion. `nicknames` asks whose nickname a famous one was. Every question is four-choice trivia with a linked source, checked on November 2, 2026. The pack brought the bank to 216 questions.

- **Daily rounds use pack questions only.** The original 96 questions carry `"dailyEligible": false`, so they stay in Practice and never appear in the daily round. A question without the field is daily-eligible.
- **No season for timeless topics.** `history` and `nicknames` questions may leave out `season`, and the page never shows one for them. A practice round with year limits leaves them out.
- **Last season rotates out.** A question about last season's champion has a `recheckBy` date. Selection skips it after that date until someone updates it.
- **One feat per round.** A record question and the famous-number question about the same feat share a `factFamily`, so a round never holds both.

### Playoff Moments

The first Playoff Moments pack added six questions per league. Playoff Moments replaced the Stats topic, and its year filter uses the year the season started. Season prompts about awards and records were rewritten and moved into Awards and History. The duplicate Wilt Chamberlain 100-point prompt and the NHL expansion-year question were removed. That change left the bank at 214 questions, 120 of them eligible for Daily before their recheck dates. Rounds saved before the change keep their original questions.

### Awards, Teams and Playoff Moments expansion

The November 5 expansion added 48 Practice questions, four per league in each of Awards, Teams and Playoff Moments. The bank has 262 questions, with ten Playoff Moments per league. Awards cover rookie, defensive, reserve, comeback, manager and postseason honors. Teams questions use a championship opponent or a known title run as the clue. Each new question has four choices, a short explanation and an official league or team source checked on November 5, 2026. The new questions keep the bank's prototype review status and are Practice-only.

Related championship and playoff facts share a fact family. The replay tests use a six-question NBA playoff window of 1991–2015, so they still cover running out, explicit repeats, saved filters and start retries as the bank grows.

## Streaks

Daily rounds return `dailyStreak`: the Eastern days in a row, ending today or yesterday, on which this browser finished the daily round. An unfinished round today does not break a streak that ran through yesterday. The server counts it from the saved `NumbersPlays` rows, so it needed no migration. The page shows the streak on the results screen and in the share text, and shows a hot streak after three correct answers in a row.

## Question quality and variety

The October 26 content pass rewrote 48 of the 88 questions and kept the bank at 88:

- All 24 stat questions got clearer wording, and their explanations compare the real totals. Eight ask which player finished closest to a round-number target, two per league. The validator works out each distance and rejects a tie or a wrong answer key.
- Twelve championship questions name the opponent in the Finals, World Series or Super Bowl. Their explanations add the series result or explain the gap between an NFL season and its Super Bowl's calendar year. The named opponent is left out of the choices, so it cannot be a choice the clue already rules out.
- Two repeated Tom Brady MVP questions became Defensive Player of the Year questions on Troy Polamalu and Aaron Donald, with team sources and defenders as the wrong choices. Ten other award explanations lost filler.

For a round drawn from the embedded catalogue, selection picks the least-used topics first, then the least-used question types (numbers or trivia), and the seeded order breaks ties. It works inside each league's eligible pool, so league balance, chosen topics, year limits and fact-family rules still hold. When filters shrink the pool, a round may lack some question types, and two practice rounds can still repeat a question. The approved queue keeps its own selection rules.

Saved daily and practice rounds keep their original wording and answers. To see this pass after a deploy, start a new practice round. The next daily round made after the deploy uses it too. It needed no migration.

Rules for new questions:

- Give players something to recognize, compare or reason about. Mix stat judgments, award winners, championship matchups and historical seasons, and avoid a run of near-identical MVP recall prompts.
- State the season, the award and the stat's scope exactly. Say "among these four" for a comparison that is not a league-wide leader. Keep an NFL season's year apart from its Super Bowl's calendar year.
- Make every wrong choice a real player or team from the same sport and era. Leave out joke choices, choices repeated in the clue, and choices the clue rules out.
- Explain the answer with a comparison or a historical detail. Give a source for every new fact, and keep each question's source credit and check status. Rewording a question does not count as checking its source again.
- Prefer fewer good questions to a padded bank. Difficulty has not been rated yet and needs playtesting. This pass does not approve the whole bank for publication.

## Verification

Content tests check the embedded bank and all 465 non-empty league and topic filter combinations, and check that daily rounds use only daily-eligible questions. Integration tests cover the shared daily round, ownership, hidden solutions to unanswered questions (opaque question ids included), saved feedback, scoring, an answer retry after the round ends, practice start retries and conflicting start filters. Browser tests play all five questions, wait for each new question before answering it, reload between feedback and Continue, resume finished results, start an NBA-only practice round, check for overflow on a phone, and check the old preview redirect and the removed answer-bank URL.
