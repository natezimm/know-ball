# 0006. One image, built in CI and pulled by the VM

**Status:** accepted

## Context

The site runs on a small shared GCP VM next to other apps. Building on the server would be slow, would need the
SDKs installed there, and would make each deploy a little different.

## Decision

One Docker image holds the API, the built Angular app and the importer, running as a non-root user. CI builds it
and smoke-tests it on a fresh Postgres. On `main`, CI pushes that build to GitHub's registry by digest and runs the smoke
test on the pulled image. Once every job passes, the publish job tags that same digest with the commit and
`latest` without building again. The deploy job then tells the VM to pull the commit's tag, check that it resolves to
the tested digest, and restart with Docker Compose. The SSH step pins the VM's host key, and the job
fails unless `/health` answers within the retry window. Postgres runs in production; tests and quick local runs
use SQLite through the same EF Core model.

## Consequences

- What runs is the image the smoke test ran, promoted by digest (until December 2026 the publish job built it a
  second time from the same commit and cache).
- Rolling back the app is running an earlier tag. Migrations are not rolled back. The older app runs on the newer
  schema, which works when the migrations since then only added things. See deploy/README.md.
- The VM needs only Docker and nginx.
- SQLite and Postgres differ in places (for example date comparisons), so the integration tests run on both.
