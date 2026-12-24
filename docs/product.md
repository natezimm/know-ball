# Product principles

What Know Ball is for and how to settle an argument about it. The [README](../README.md) lists the games; this page is the reasoning they share.

**Who it is for:** NBA, NFL, MLB and NHL fans who want a few minutes of trivia a day, mostly on a phone.

**What it promises:** a new puzzle in every game and league at midnight Eastern, the same for everyone, with nothing to sign up for.

## Principles

1. **The daily is the product.** Practice and the archive are extras. Only dailies count in stats, and only a daily started on its own Eastern day counts toward a streak ([api.md](api.md)).
2. **Play in one tap.** No account, email or setup. A browser's random id carries its record ([ADR 0003](adr/0003-anonymous-players.md)).
3. **Fair before clever.** The answer never reaches the browser early ([ADR 0002](adr/0002-answers-stay-on-the-server.md)), a dropped connection never costs a guess ([ADR 0004](adr/0004-idempotent-guesses.md)), and a puzzle is made only from facts the data can prove.
4. **Misses teach.** In most games a wrong guess gives something back: a clue, a direction, a hint. A near miss that is still true, such as naming a bench player in Team Photo, costs nothing.
5. **Famous names first.** Dailies favor well-known players; practice goes deeper.
6. **Sharing never spoils.** A result shares the score in Know Ball's own marks, without the answer.
7. **The games are our own.** Names are checked before use, and no other game is named in copy, share text, code or docs ([naming rules](research.md#naming-the-games)).
8. **Wrong data is a bug.** Better to keep yesterday's rosters than load a broken feed ([ADR 0005](adr/0005-defensive-nightly-import.md)), and one game can be paused without taking down the rest.

## What it will not do

- Show ads, or run advertising, analytics or social scripts. The [About page](https://knowball.nathanzimmerman.com/about) promises this.
- Copy or store headshots and logos. They load from their owners' servers.
- Bring back a retired game or name.
- Cost money for data. No source needs a key or a paid plan ([research.md](research.md)).

Accounts are a possible later addition, by linking one to a browser's id. Until that is decided, do not build toward them.
