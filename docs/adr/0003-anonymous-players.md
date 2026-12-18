# 0003. Anonymous players instead of accounts

**Status:** accepted

## Context

Stats, streaks, the archive and resumable rounds need to know which browser is playing. Sign-up would add
friction to a daily game played in a minute or two, and storing accounts brings privacy and security work that
a personal project does not need yet.

## Decision

The browser makes up a random id on its first visit, keeps it in `localStorage` and sends it as `X-Anon-Id`
(`web/know-ball/src/app/core/anon-id.ts`). The API keys player-game results and Numbers Don't Lie plays by it.
Letter Jacket rounds are not tied to it. The browser keeps each round's random round id, and a round expires
after six idle hours.

## Consequences

- Players do not sign up, and the site stores no personal data.
- Clearing site data or switching devices starts a player over. The id is identity, not authentication. Anyone who
  copies an id can play as it, which is acceptable for game progress and nothing else.
- Accounts can be added later by linking an account to one or more anonymous ids.
