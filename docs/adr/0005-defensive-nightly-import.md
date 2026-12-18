# 0005. The nightly import refuses bad data rather than trusting it

**Status:** accepted

## Context

The games depend on free upstream feeds (a Basketball-Reference CSV mirror, Wikidata, ESPN) that can change
format, go down or return partial data without warning. A naive import of an empty roster would retire every
player and leave no puzzles.

## Decision

- Each roster import applies all of its changes in one save and writes an `ImportRun` row. A failure discards
  the pending changes and keeps only the failed run record.
- A feed that returns under half the currently active players fails the run instead of deactivating the league
  (`PlayerImportService.MinRetainedFraction`). The ESPN source also requires every NBA team, because a feed
  missing only a few teams would pass that check.
- Imports are repeatable. Running twice with the same data changes nothing, and CI checks that against Postgres.
- Runs retry, can fall back to a second source, and top up the puzzle queues even when the roster step fails,
  since yesterday's rosters still make fair puzzles. Thirty days of puzzles stay queued ahead.
- A scheduled workflow runs the import against the live sources every night on a throwaway database, so an
  upstream change is caught before the production run.

## Consequences

- When an upstream feed fails, the site keeps yesterday's data and keeps working.
- A real mass roster change, such as a new league season, can trip the threshold. The run reports it and does not apply it.
- `GET /api/import-runs/latest` gives monitoring a single place to look.
