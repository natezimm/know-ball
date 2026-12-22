import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** What Know Ball is, how the daily games work, what the site keeps about a player, and where the data comes from. */
@Component({
  selector: 'app-about',
  imports: [RouterLink],
  template: `
    <section class="kb-hero">
      <p class="kb-kicker">About</p>
      <h1>Built for people who <span class="kb-script">know ball.</span></h1>
      <p class="kb-lede">Know Ball is a set of daily sports trivia games for NBA, NFL, MLB and NHL fans, made by one person as a side project.</p>
    </section>

    <div class="sections">
      <section aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <p>Each daily game has a new puzzle in every league at midnight Eastern, the same for everyone. Missed a day? Every game keeps an archive of past puzzles, and most offer practice rounds. Letter Jacket's practice gives a random word as often as you like.</p>
        <p>Your results, streaks and win rates are on <a routerLink="/stats">your stats page</a>.</p>
      </section>

      <section id="privacy" aria-labelledby="privacy-title">
        <h2 id="privacy-title">Privacy</h2>
        <ul>
          <li><strong>No accounts.</strong> There is no sign-up, email or password.</li>
          <li><strong>One random id.</strong> The first time you play, your browser makes a random id and keeps it in its local storage. The site stores your guesses and results against that id, so your streaks follow you from page to page. It is not linked to your name or any other site.</li>
          <li><strong>Settings stay in your browser.</strong> Letter Jacket's record, which help you've seen and your quiz leagues are kept in local storage and never sent anywhere.</li>
          <li><strong>No ads and no trackers.</strong> No advertising, analytics or social scripts run on this site. Like any website, the server keeps request logs, which include your IP address, for a short time to keep the site running and to stop abuse.</li>
          <li><strong>Pictures come from their owners.</strong> Player headshots and team logos load straight from the leagues' and ESPN's own image servers, which see that request as they would from any site.</li>
        </ul>
        <p>Clearing this site's data in your browser removes the id, which starts a fresh record.</p>
      </section>

      <section aria-labelledby="data">
        <h2 id="data">Where the data comes from</h2>
        <p>Players, teams and stats come from public sources and are refreshed every night: a Basketball-Reference data mirror and Wikidata for the NBA, nflverse for the NFL, the MLB Stats API and the NHL's own APIs. Mistakes are ours; tell us and we'll fix them.</p>
        <p>Know Ball is not affiliated with or endorsed by the NBA, NFL, MLB or NHL. Player names, likenesses, team names and logos belong to their owners.</p>
      </section>

      <section aria-labelledby="contact">
        <h2 id="contact">Contact</h2>
        <p>Found a wrong answer or a bug, or have an idea for a game? Open an issue on <a href="https://github.com/natezimm/know-ball/issues">GitHub</a>, or reach Nathan through <a href="https://www.nathanzimmerman.com/">nathanzimmerman.com</a>.</p>
      </section>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sections { display: grid; gap: var(--space-7); max-width: 720px; }
    section[aria-labelledby] { scroll-margin-top: 96px; }
    h2 { margin: 0 0 var(--space-3); font: 400 var(--fs-xl)/1.15 var(--display); }
    p, li { margin: 0 0 var(--space-3); font-size: var(--fs-md); line-height: 1.5; }
    ul { margin: 0 0 var(--space-3); padding-left: var(--space-5); }
    li::marker { color: var(--accent); }
    a { text-underline-offset: 3px; }
    a:hover { color: var(--accent); }
  `,
})
export class About {}
