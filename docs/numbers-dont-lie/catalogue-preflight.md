# Numbers Don't Lie backend: catalogue preflight

The expanded preview was accepted on October 24, 2026. The full game keeps its awards, teams and seasons topics, its league multiselect and its optional topic and era filters.

This was the first backend step of delivery milestone 2. It added a .NET content validator with no side effects and a seeded round selector that keeps answers private. It added no API and did not change the preview.

To validate a catalogue offline, without starting the worker or opening a database:

```sh
dotnet run --project src/KnowBall.Importer -- --validate-numbers docs/prototypes/numbers-dont-lie/questions.json
```

Add `--require-approved` to check a catalogue before publication. The 56-question preview fails that check, because accepting its look did not approve its facts. Review status is an editor's mark, and the validator cannot prove it.

The validator handles comparison, exact-value and historical trivia questions. It checks each question's id, revision, sources, dates, scope, choices, answer key and, for number questions, that no two choices share a value. The selector sorts the leagues into a fixed order, applies any year and topic filters, skips fact families held by recent dailies, spreads five questions over the chosen leagues and returns copies of them. The same seed gives the same round. When a league runs short, the selector fails. It never borrows from another league or returns a short round.

Milestone 2 still needed, at the time: the production catalogue and schema, a lasting import and saved rounds that never change, daily scheduling with rotating bonus, difficulty and repeat rules, database migrations, and the 120-day supply simulation. The selector picks questions and does not schedule dailies. The 56-question preview is far short of the 240 fact families the release needs. The gameplay API with saved rounds and the Angular page came after those steps. This step added no home card and no migration.
