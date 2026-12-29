import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { PageMetaData } from '../../core/page-meta';

/**
 * What the game on this page is, in the words of its route's search description. Shown beside a puzzle that could not
 * be loaded: robots.txt keeps crawlers off /api/, so that is the page Google sees, and without this every game and
 * league looks the same to it. Archive and practice pages have no description, and show nothing.
 */
@Component({
  selector: 'app-game-intro',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (text) { <p class="intro">{{ text }}</p> }`,
  styles: `.intro { margin: var(--space-4) 0 0; color: var(--muted); font-size: var(--fs-base); }`,
})
export class GameIntro {
  protected readonly text = (inject(ActivatedRoute).snapshot.data as PageMetaData).description;
}
