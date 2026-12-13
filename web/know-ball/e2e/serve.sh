#!/usr/bin/env bash
# Starts the site for the Playwright tests, the way the Docker image runs it: one API process that
# also serves the built Angular app. Each start gets a fresh SQLite database under artifacts/e2e,
# loaded without the network: player history from the test fixture CSVs, the bundled seed rosters,
# and the daily puzzles queued from them.
#
# Playwright runs this itself (playwright.config.ts). Build the Angular app first (npm run build);
# set E2E_SKIP_DOTNET_BUILD=1 to use API and importer builds that are already there.
set -euo pipefail

WEB="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$WEB/../.." && pwd)"
TFM="${TriviaTfm:-net11.0}"
SITE="$WEB/dist/know-ball/browser"
WORK="$ROOT/artifacts/e2e"

if [ ! -f "$SITE/index.html" ]; then
  echo "No Angular build in $SITE; run npm run build first." >&2
  exit 1
fi

export DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1 TriviaTfm="$TFM"
if [ "${E2E_SKIP_DOTNET_BUILD:-0}" != "1" ]; then
  dotnet build "$ROOT/src/KnowBall.Api" -c Release
  dotnet build "$ROOT/src/KnowBall.Importer" -c Release
fi

rm -rf "$WORK"
mkdir -p "$WORK"
export Database__Provider=Sqlite
export ConnectionStrings__Trivia="Data Source=$WORK/trivia.db"

HISTORY="$ROOT/tests/fixtures/bref"
NFL="$WORK/nflverse"
MLB="$WORK/mlbstats"

# Every edition is live, as on the site.
export Games__Leagues=nba,nfl,mlb,nhl

# Career Path needs the history, read here from the fixtures. Wikidata is a local stand-in
# (wikidata-fixtures.mjs) with some fixture players' birthplaces for Born and Raised, so the import stays offline. The NFL league is a made-up one written
# in the nflverse layout by nfl-fixtures.mjs, read from disk with seasonal rosters only; the MLB one is written in
# the Stats API layout by mlb-fixtures.mjs, and the NHL one by nhl-fixtures.mjs as the NHL APIs' answers.
NFL_FIRST_SEASON="$(node "$WEB/e2e/nfl-fixtures.mjs" "$NFL")"
MLB_FIRST_SEASON="$(node "$WEB/e2e/mlb-fixtures.mjs" "$MLB")"
NHL="$WORK/nhl"
NHL_FIRST_SEASON="$(node "$WEB/e2e/nhl-fixtures.mjs" "$NHL")"
WIKIDATA_PORT="${E2E_WIKIDATA_PORT:-5181}"
node "$WEB/e2e/wikidata-fixtures.mjs" "$WIKIDATA_PORT" &
WIKIDATA_PID=$!
trap 'kill "$WIKIDATA_PID" 2>/dev/null || true' EXIT
Sources__Bref__Directory="$HISTORY" Sources__Wikidata__Endpoint="http://127.0.0.1:$WIKIDATA_PORT/sparql" \
  Sources__Nflverse__Directory="$NFL" Sources__Nflverse__FirstSeason="$NFL_FIRST_SEASON" Sources__Nflverse__WeeklyFromSeason=3000 \
  Sources__MlbStats__Directory="$MLB" Sources__MlbStats__FirstSeason="$MLB_FIRST_SEASON" Sources__MlbStats__FirstDraft=3000 \
  Sources__Nhl__Directory="$NHL" Sources__Nhl__FirstSeason="$NHL_FIRST_SEASON" \
  dotnet "$ROOT/src/KnowBall.Importer/bin/Release/$TFM/KnowBall.Importer.dll" --once --source seed --history --leagues nba,nfl,mlb,nhl
kill "$WIKIDATA_PID" 2>/dev/null || true
trap - EXIT

# The tests play many rounds from one address, so the per-address limits are raised.
export ASPNETCORE_URLS="http://127.0.0.1:${E2E_PORT:-5180}"
export ASPNETCORE_WEBROOT="$SITE"
export Games__GuessesPerMinute=10000
export Games__PracticePerMinute=10000
export LetterJacket__GuessesPerMinute=10000
export LetterJacket__GamesPerMinute=10000
export RateLimits__RequestsPerMinute=0
exec dotnet "$ROOT/src/KnowBall.Api/bin/Release/$TFM/KnowBall.Api.dll"
