# Numbers content storage

The importer saves an approved catalogue to the database:

```sh
dotnet run --project src/KnowBall.Importer -- --import-numbers /path/to/approved-questions.json
```

The command runs once and exits. It does not run roster jobs or the nightly worker, and it uses the normal database settings. Validation rejects entries marked prototype-only. This change did not mark any preview question approved.

A catalogue's id is the SHA-256 hash of its canonical JSON, with object keys sorted and array order kept. A change to whitespace or key order reuses the existing row, and a change to the content makes a new row. An import saves all of it or none of it. An identical import running at the same time returns the row the first one saved.

`NumbersContentStore.StageDailyAsync` stages a daily round for internal use. It picks five approved questions and saves their full private JSON once for each date. A retry for that date returns the saved row, even when a newer catalogue exists. A unique index on the date decides between two writes that race. EF rejects any tracked update to a saved catalogue or round. Changing them with direct SQL is up to the administrator.

These rows are not live gameplay, and no endpoint or home card shows them. Before publication the game needs the queue rules (a rotating league bonus, difficulty, a 30-day gap between uses of a fact), stable puzzle numbers, a way to withdraw a question and the supply simulation. Practice ownership, practice retention and attempt receipts belong to the gameplay schema that came next. This first schema holds only catalogues and staged daily rounds.

## Deployment and rollback

The Postgres migration `PersistNumbersContent` adds two tables, a foreign key and a unique index on the daily date. It does not touch existing game data, and normal backups include both tables. The previous app runs with the extra tables unused, so rolling back the app does not mean dropping content. Running the migration down deletes the two tables.

The SQLite schema version went up with this change. As for any local SQLite change, rebuild an older local SQLite file: stop the local app, copy out anything you need, delete the throwaway database and run the importer again. Never do this to Postgres.

Tests cover a repeated import, a changed revision, recovery in a fresh context, saved content that cannot change, too few questions and a duplicate date. The integration test runs the real API's database setup on SQLite and in the Postgres CI job.
