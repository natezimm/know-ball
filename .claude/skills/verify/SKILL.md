---
name: verify
description: "Check a change to Know Ball by running the built site and trying to break it. Use before shipping any change to what the site or API does, but not for docs or tests alone."
user-invocable: true
---

Run everything from web/know-ball.

1. Build: `npm ci` if `node_modules` is missing, then `npm run build`
2. Start in the background: `bash e2e/serve.sh`. It builds the API and loads offline fixture data. Up when `curl -fs http://127.0.0.1:5180/health` says `Healthy`
3. Play the part you changed in a real browser, at 1440x900 and 390x844, day and night theme, and look at the screenshots. Then try to break it: a first visit (How to play opens by itself), odd or huge text in the guess box, a double tap on a guess, reload halfway, the last guess, a loss as well as a win, a second tab, every league the game has, a 320px wide phone
4. If the API changed, call it: `answer` is `null` until the round is won or lost, the same `requestId` twice spends one guess, no `X-Anon-Id` gets a 400
5. Stop the server you started
6. Say what you ran and what it showed. If it didn't build or start, give the error

Headshots and team logos are blank without the leagues' image servers, and `serve.sh` raises the rate limits, so check those two elsewhere. This adds to the test suites in `AGENTS.md`; it does not replace them.
