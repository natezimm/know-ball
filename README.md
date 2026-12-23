# Know Ball

Sports trivia: four daily guess-the-player games, a daily sports trivia quiz and an unlimited word game, with new
dailies at midnight Eastern. Angular front end, ASP.NET Core API and PostgreSQL, fed by a nightly import of every NBA player
since 1947.

[![CI](https://github.com/natezimm/know-ball/actions/workflows/ci.yml/badge.svg)](https://github.com/natezimm/know-ball/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Live site](https://img.shields.io/badge/play-knowball.nathanzimmerman.com-1e2a4f)](https://knowball.nathanzimmerman.com)

![Solving today's Career Path on the first guess, then opening Scouting Report from the home page and grading a guess](docs/screenshots/demo.gif)

**Play it at [knowball.nathanzimmerman.com](https://knowball.nathanzimmerman.com).** There is no sign-up, and your progress
stays in your browser.

| Scouting Report | Career Path |
| --- | --- |
| ![Scouting Report with three graded guesses](docs/screenshots/scouting-report.png) | ![Career Path showing a player's teams and unlocked hints](docs/screenshots/career-path.png) |
| **Letter Jacket** | **Numbers Don't Lie** |
| ![Letter Jacket mid-game with the on-screen keyboard](docs/screenshots/letter-jacket.png) | ![Numbers Don't Lie question with its explanation](docs/screenshots/numbers-dont-lie.png) |

## What it does

- **Letter Jacket**: find the daily sports word of 4, 5 or 6 letters in six tries, with free category and letter hints,
  a streak and an archive. Practice rounds give a random word of the length you pick, as many as you like.
- **Scouting Report**: guess today's NBA, NFL or MLB player in eight tries; each guess is graded on team, conference,
  division, position, height, age and jersey number.
- **Career Path**: name the NBA, NFL or MLB player from every team they played for, in order; each miss unlocks a hint.
- **Back of the Card**: name the NBA, NFL or MLB player from every season's stats on the back of their card; each miss uncovers
  their teams, then position and height, then award stamps, then draft and college.
- **Team Photo**: a blank team photo of one of the 100 NBA Finals teams since the 1976 merger, one of the NFL's
  Super Bowl teams since 1999, or one of MLB's World Series teams since 1960; name its starting five, its quarterback,
  running back, two receivers and tight end, or its eight fielders and ace, before your fourth miss. Naming a bench
  player is free.
- **Pass It On**: get from one NBA, NFL, MLB or NHL player to another from a different era by naming teammates, one
  link at a time. Six links at most, three misses lose, and par is the shortest chain.
- **Trophy Room**: one season's NBA, NFL, MLB or NHL award winners on a shelf, from MVP down; name every winner
  before your fourth miss. Each miss shows a hint on every empty trophy: team, then position, then stat line.
- **Wrong Locker**: five locker rooms of four NBA, NFL, MLB or NHL players a day. Three in each room share a school, a draft
  class, a team in one season or an award; tap the one who does not belong before your third miss. A wrong tap tells
  you what kind of link to look for.
- **Draft Class**: five NBA, NFL, MLB or NHL players from one draft class, shuffled; put them back in the order they were picked
  in three tries. After each try every player shows whether he is in place, one place off or further, and the ones in
  place lock.
- **Born and Raised**: five US-born players from one league (NBA, NFL or MLB), one at a time; tap the state each was born in.
  The NHL edition plays on a map of Canada and the US: tap the province or state. A first-try hit
  scores 2 and a second-try hit 1, and a miss says how many miles off it is, which way to go and whether it borders
  the right state. Six points of ten win the day.
- **Who Had More**: ten matchups of two NBA, NFL, MLB or NHL players and one stat, such as career points or passing
  yards; tap the one who had more. The first wrong pick ends the day, five in a row wins and ten is perfect, and the
  matchups get closer as you go.
- **Home Field**: five arenas, stadiums or ballparks from one league (NBA, NFL, MLB or NHL), old and new, one at a
  time; drop a pin on the map where each one stands or stood. Within 40 miles scores 3, within 120 miles 2 and within
  300 miles 1. Nine points of fifteen win the day.
- **Both Benches**: a 3 by 3 grid with an NBA, NFL, MLB or NHL team over each column and beside each row; fill each
  square with a player who played for both. Names that fit are free, the third miss ends the grid, and six squares of
  nine win. Afterwards each name shows how many other players picked it, for a deep cuts score.
- **Numbers Don't Lie**: five multiple-choice questions on records, nicknames, famous numbers and history across the
  NBA, NFL, MLB and NHL, with an explanation and source for every answer.
- The player games, Born and Raised, Who Had More, Home Field and Both Benches have practice rounds, an archive of past dailies, stats and streaks, and a
  spoiler-free share card. Letter Jacket keeps stats and streaks per word length. Numbers Don't Lie has a daily round
  with stats and a streak, filtered practice with a Playoff Moments topic and a share card; it has no archive yet.
- A stats page shows each player's whole record: an overall line, recent results, and every game by league.
- Installable as a phone app (PWA), and built for phones first.

## Engineering highlights

- **Answers never leave the server early.** Each puzzle keeps its public payload apart from its secret, guesses
  are graded on the server, and the answer is attached only once the game is won or lost
  ([ADR 0002](docs/adr/0002-answers-stay-on-the-server.md), [`GameService`](src/KnowBall.Application/Games/GameService.cs)).
- **Retries never cost a guess.** Guesses carry a client `requestId` and are saved with a compare-and-swap, so a
  dropped response or two open tabs cannot spend or lose a guess, with no schema change
  ([ADR 0004](docs/adr/0004-idempotent-guesses.md)).
- **A defensive nightly import.** Changes land in one save, imports are repeatable (CI runs them twice and expects
  nothing to change), and a feed that suddenly returns under half the league fails the run instead of retiring
  everyone. A nightly canary runs the live sources against a throwaway database
  ([ADR 0005](docs/adr/0005-defensive-nightly-import.md), [`PlayerImportService`](src/KnowBall.Application/Import/PlayerImportService.cs)).
- **Inward-pointing layers, two databases.** Domain, Application, Infrastructure and two thin hosts share one engine,
  and each game implements `IGame`. Tests run the same code on SQLite and PostgreSQL
  ([ADR 0001](docs/adr/0001-layered-backend.md)).
- **Abuse limits that hold behind a proxy.** Every request is rate limited per address, with stricter limits on
  guesses, IPv6 counted by /64, and `X-Forwarded-For` trusted only from known proxies
  ([`RateLimits`](src/KnowBall.Api/Endpoints/RateLimits.cs)).
- **Observable without a collector.** OpenTelemetry traces, metrics and logs go straight to Grafana Cloud's free
  tier, including game and import metrics of its own; a browser's failed call logs a trace id the server's traces
  share ([observability](docs/observability.md), [ADR 0007](docs/adr/0007-opentelemetry-without-a-collector.md)).

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>Angular 22 app, service worker"] -->|"HTTPS"| Nginx["Host nginx<br/>TLS, X-Forwarded-For"]
  Nginx -->|"127.0.0.1:8090"| Api["KnowBall.Api<br/>minimal API + static Angular build"]
  Api --> Db[("PostgreSQL 18<br/>players, puzzles, results, rounds")]
  Importer["KnowBall.Importer<br/>nightly worker, 04:00 Eastern"] --> Db
  Importer --> Sources["Basketball-Reference mirror<br/>Wikidata, ESPN"]

  subgraph Vm["GCP VM, Docker Compose"]
    Nginx
    Api
    Importer
    Db
  end

  classDef client fill:#dcfce7,stroke:#15803d,color:#14532d
  classDef server fill:#ffedd5,stroke:#c2410c,color:#7c2d12
  classDef data fill:#fef3c7,stroke:#b45309,color:#78350f
  classDef site fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
  classDef external fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
  class Browser client
  class Nginx site
  class Api,Importer server
  class Db data
  class Sources external
```

One process serves the API and the Angular build; the importer is the same image with another entry point.
[docs/architecture.md](docs/architecture.md) has the system context, the project layering, the daily puzzle and
guess sequence, and the delivery pipeline. Design decisions are recorded in [docs/adr](docs/adr/README.md).

## Tech stack

| Area | Choices |
| --- | --- |
| Front end | Angular 22 (standalone, zoneless, signals), service worker, Vitest |
| API | ASP.NET Core minimal APIs on .NET 11, built-in rate limiting, health checks |
| Data | EF Core with PostgreSQL 18 (migrations) and SQLite (tests and quick local runs) |
| Import | Hosted worker, Basketball-Reference CSV mirror, Wikidata SPARQL, ESPN roster feed |
| Testing | xUnit, `FakeTimeProvider`, Playwright, Docker smoke test |
| Delivery | GitHub Actions, GitHub Container Registry, Docker Compose on a GCP VM, nginx, Let's Encrypt |

## Run it locally

With Docker, the whole site on http://localhost:8080 (the importer loads the live player data on first start,
which takes about a minute):

```bash
docker compose --profile site up -d --build
```

From source, with .NET 11 and Node 26 LTS (see `.nvmrc`):

```bash
docker compose up -d db                                # Postgres on :5432 (KNOWBALL_DB_PORT to change)
dotnet run --project src/KnowBall.Importer -- --once   # full history, then today's rosters
dotnet run --project src/KnowBall.Api                  # http://localhost:5080
cd web/know-ball && npm install && npm start           # http://localhost:4200
```

No Docker? Set `Database__Provider=Sqlite ConnectionStrings__Trivia="Data Source=$PWD/artifacts/trivia-dev.db"`
for both the importer and the API. Add `--source seed --no-history --leagues nba` to the importer to load a bundled sample of
players without the network. Importer options are in [docs/importer.md](docs/importer.md) and endpoints in
[docs/api.md](docs/api.md).

## Tests and quality

```bash
dotnet test tests/KnowBall.UnitTests
dotnet test tests/KnowBall.IntegrationTests      # SQLite; set TRIVIA_TEST_POSTGRES to a connection string for Postgres
cd web/know-ball && npm test
cd web/know-ball && npm run e2e                  # Playwright plays every game against the real API
```

CI runs on every pull request: the .NET build with unit tests and integration tests on both SQLite and Postgres,
an importer repeatability check, the Angular specs and production build, Playwright end-to-end tests that win and
lose each game against the real API, and a Docker job that smoke-tests the production image and rehearses a
backup and restore. `./scripts/verify.sh` runs all of it locally.

## Deployment

Every push to `main` that passes CI publishes the image to GitHub Container Registry, and the deploy job has the
VM pull that commit's image, restart with Docker Compose and pass a health check. Postgres and the importer run
beside the site and are not reachable from outside. Setup, backups and recovery are in
[deploy/README.md](deploy/README.md).

## Project layout

```
src/
  KnowBall.Domain/            entities: League, Team, Player, PlayerTeamStint, Puzzle, UserResult...
  KnowBall.Application/       Games/ (engine and one folder per game), Import/, Numbers/, Players/
  KnowBall.Infrastructure/    EF Core context and migrations, data source clients, bundled data
  KnowBall.Api/               minimal API endpoints; serves the Angular build from wwwroot
  KnowBall.Importer/          nightly worker and CLI
tests/
  KnowBall.UnitTests/         engine, games, importers, parsers (fixture CSVs in tests/fixtures)
  KnowBall.IntegrationTests/  the API over HTTP on SQLite or Postgres
web/know-ball/                Angular app: core/, shared/, games/, pages/; e2e/ for Playwright
deploy/                       production compose file, nginx site, operations tooling
docs/                         architecture, ADRs, API and importer reference, archive/
```

## Roadmap

- **Numbers Don't Lie** has 96 questions so far. Next: a larger reviewed question bank on the approved-content
  queue that is already built, and an archive like the other games
  ([current scope](docs/numbers-dont-lie/README.md)).
- **A daily Letter Jacket** on the shared engine, keeping today's open-ended rounds as practice.
- **More games**, each designed in the mockups lab before it is built.
- **Accounts**, by linking an account to a browser's anonymous id, so progress can follow a player across devices.

## Data and images

Player data comes from the Basketball-Reference mirror, nflverse, MLB's Stats API, Wikidata, ESPN's public feeds and, for NFL
All-Pro teams and Pro Bowls, Wikipedia (CC BY-SA 4.0); headshots and logos are the leagues', linked from their CDNs
and never stored. That is fine for a personal project and would need revisiting for
anything commercial. Know Ball is not affiliated with or endorsed by the NBA, NFL, MLB or NHL. Details in
[docs/research.md](docs/research.md).

## License

The code is MIT-licensed; see [LICENSE](LICENSE). It does not cover the player data, headshots or logos the site
loads from the sources above, which belong to their owners.
