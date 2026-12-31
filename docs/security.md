# Security and threat model

What Know Ball protects, from whom, and which risks it accepts on purpose. A change that opens a way in (an endpoint, a secret, an outside service, a kind of sign-in) updates this page in the same pull request. To report a problem, see [SECURITY.md](../SECURITY.md).

## What is worth protecting

| Asset | Where it lives | Worst case |
| --- | --- | --- |
| Unfinished puzzles' answers | `Puzzle.SecretJson`, Letter Jacket sessions, Numbers Don't Lie plays | The daily is spoiled |
| Game history | PostgreSQL, keyed by a random id | Lost streaks. It holds no names or emails |
| The site being up | One small VM shared with other apps | Know Ball is down and its neighbors are slow |
| Deploy access | Secrets in GitHub's `production` environment, which only `main` can use | Someone runs code on the VM |
| Database password and telemetry token | `.env` on the VM | With access to the VM, the database; false telemetry |

## Who can reach what

- **Anyone on the internet** can reach the site, `/health` and every `/api` endpoint. There is no sign-in and no admin API. OpenAPI is served only in development.
- **Only nginx on the VM** can reach the app's port. PostgreSQL and the importer publish none.
- **The importer** makes the outbound calls to data sources. A visitor cannot give the server an address to fetch.
- **Dependencies, base images and GitHub Actions** run with the build's access.

## Defenses

- **Answers.** Public and secret puzzle data are separate columns. The answer is attached only after a win or loss, and a daily cannot be opened before its Eastern date ([ADR 0002](adr/0002-answers-stay-on-the-server.md)).
- **Abuse.** Every request is limited per address, with tighter limits on guesses and practice rounds, and only a few practice rounds are made at once across all visitors, so a handful of addresses can hold up practice for a while but not the dailies. `X-Forwarded-For` counts only from trusted proxies ([rate limits](api.md#rate-limits)). Old practice rounds are deleted.
- **Input.** Ids and bodies are checked, database access goes through EF Core, and Angular escapes what it renders. Imported names are data like any other input: no `innerHTML`, no raw SQL built from them.
- **Headers.** No framing, no sniffing, HSTS over HTTPS (`SiteShell.cs`).
- **Containers.** The app runs as a non-root user, read-only, with no capabilities and a memory cap (`deploy/docker-compose.yml`).
- **Delivery.** `main` deploys the image digest CI tested, over SSH with a pinned host key ([ADR 0006](adr/0006-one-image-pulled-by-the-vm.md)). Actions are pinned to commits, and `security.yml` runs CodeQL, an image scan and dependency audits.
- **Telemetry** never carries an anonymous id, a player's guess or an address ([observability.md](observability.md)).

## Accepted risks

- **An `X-Anon-Id` can be copied.** Whoever has one can play as it and see its record. Fine for game progress and nothing else ([ADR 0003](adr/0003-anonymous-players.md)).
- **A determined player can cheat.** A second id can finish today's puzzle and reveal the answer to the first. There is no leaderboard or prize to protect. Both Benches' crowd numbers can be skewed the same way.
- **No full content security policy yet.** Angular inlines its critical CSS with a script, which a strict policy would block.
- **Headshots and logos come from outside servers,** which see the visitor's request.
- **One VM, one database.** Recovery is the daily backup ([deploy/README.md](../deploy/README.md)), not a standby.

## Not a concern

Leave these alone unless the design changes; hardening them only adds friction.

- Signing, encrypting or expiring the anonymous id, or adding logins or CAPTCHAs.
- Cross-site request forgery: the API uses no cookies.
- Hiding puzzle ids, player ids or the player search. They are public, and a daily's date is checked on the server.
- Secrecy of the player data. It all comes from public sources.
