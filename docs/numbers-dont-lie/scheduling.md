# Daily policy and offline supply check

Run this before publishing a queue:

```sh
dotnet run --project src/KnowBall.Importer -- --simulate-numbers approved.json --start 2026-11-01
```

The command writes no database rows. It validates the approved content, simulates 120 days, then holds the first 30 daily rounds and checks all 15 practice league choices. It prints the days it completed, the number of distinct facts and the first shortage, and exits 1 on a failure. The tests use made-up questions, so they prove the algorithm and say nothing about how many real questions editors have written.

Version 1 of the daily rules asks for one question per league plus a bonus question whose league rotates NBA, NFL, MLB, NHL from the launch date. Each round has exactly two easy questions, two medium and one hard. A fact family cannot come back within 30 days. A question's optional `focusKey` keeps one round from asking about the same athlete twice. Editors must fill it in for the rule to catch two different facts about one athlete. Selection and question order are seeded, so the same inputs give the same round. The search has a limit, and it reports a failure rather than hanging or relaxing a rule. A date that already has a saved round gets that round back unchanged.

## Persistent queue

The nightly importer also runs a separate Numbers queue job. Set `NumbersDontLie:QueueEnabled=true`, set `NumbersDontLie:CatalogueId` to the hash of an imported approved catalogue, and set `NumbersDontLie:LaunchDate` to a fixed ISO date. The job is off by default. It fills 30 dates, starting today in Eastern time or on the launch date if that is later. A failed roster import does not stop the Numbers job.

The job loads the saved rounds around the range, keeps every date that already has one and makes the missing dates in order. It saves the whole range in one serializable transaction. A shortage of questions or a serialization conflict saves nothing, and the next run tries again from the saved rows. The unique index still guards each date. The job logs its own failures and never replaces a saved round. This step added no migration and no public gameplay endpoint.

Still to do before release: 240 approved fact families (60 per league), `focusKey` filled in, a difficulty mix and topic and era combinations for practice, answers spread evenly over the four choice positions, and the gameplay APIs with saved rounds. The approved-content check rejects the current preview on purpose, because its questions are prototype-only.
