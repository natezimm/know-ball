import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GAMES } from '../../core/games';

/** Any address the app has no page for. The server answers these with a 404 status too (SiteShell). */
@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <section class="kb-hero">
      <p class="kb-kicker">404 · Page not found</p>
      <h1 tabindex="-1">That one's <span class="kb-script">out of bounds.</span></h1>
      <p class="kb-lede">There's no page at this address. It may have moved, or the link has a typo.</p>
      <div class="actions">
        <a class="kb-btn primary" routerLink="/">All games</a>
        <a class="kb-btn" routerLink="/stats">Your stats</a>
      </div>
    </section>
    <nav class="games" aria-label="Games">
      <h2 class="kb-label">Or jump straight in</h2>
      <ul>
        @for (game of games; track game.slug) {
          <li><a [routerLink]="['/', game.slug]">{{ game.name }}</a></li>
        }
      </ul>
    </nav>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-6); }
    .actions .kb-btn { padding: 10px 18px; font-size: var(--fs-sm); }
    .games { margin-top: var(--space-7); padding-top: var(--space-5); border-top: 1px solid var(--tan); max-width: 720px; }
    .games h2 { margin: 0 0 var(--space-3); color: var(--muted); }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); }
    a:not(.kb-btn) { font-size: var(--fs-md); font-weight: 700; text-underline-offset: 3px; }
    a:not(.kb-btn):hover { color: var(--accent); }
  `,
})
export class NotFound {
  protected readonly games = GAMES;
}
