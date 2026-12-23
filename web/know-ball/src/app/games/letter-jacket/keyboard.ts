import { Component, input, output, ChangeDetectionStrategy } from '@angular/core';
import { LetterStatus } from './scoring';

const ROWS = [[...'qwertyuiop'], [...'asdfghjkl'], ['Enter', ...'zxcvbnm', 'Backspace']];

/** On-screen keyboard. Keys take the colour of the best result seen for that letter. */
@Component({
  selector: 'app-letter-jacket-keyboard',
  template: `
    <div class="keyboard" role="group" aria-label="Keyboard">
      @for (row of rows; track $index) {
        <div class="keys">
          @for (key of row; track key) {
            <!-- Keeping focus off a clicked key stops a physical Enter from "clicking" it again. -->
            <button
              type="button"
              class="key"
              [class]="statuses()[key] || ''"
              [class.wide]="key.length > 1"
              [attr.aria-label]="label(key)"
              (mousedown)="$event.preventDefault()"
              (click)="pressed.emit(key)"
            >
              {{ key === 'Backspace' ? '⌫' : key }}
            </button>
          }
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    :host { display: block; }
    .keyboard { display: grid; gap: 6px; }
    .keys { display: flex; justify-content: center; gap: 5px; }
    .key {
      flex: 1 1 0; min-width: 0; max-width: 44px; height: var(--key, clamp(42px, 6.4dvh, 52px)); padding: 0;
      border: 2px solid var(--line); border-radius: var(--radius-sm); background: var(--surface); color: var(--text);
      font: 700 var(--fs-base)/1 var(--font); text-transform: uppercase; cursor: pointer; touch-action: manipulation;
    }
    .key:hover { filter: brightness(.96); }
    .key:active { transform: translateY(1px); }
    .key.wide { flex-grow: 1.6; max-width: 70px; font-size: var(--fs-xs); letter-spacing: 0; }
    /* "ENTER" in full needs more of the row on the narrowest phones. */
    @media (max-width: 400px) {
      .keys { gap: 4px; }
      .key.wide { flex-grow: 2.3; letter-spacing: -.03em; }
    }
    .key.correct { background: var(--ok); color: var(--ok-ink); }
    .key.present { background: var(--close) var(--clue-stripes); color: var(--close-ink); }
    .key.absent { background: var(--miss); border-color: var(--miss-line); color: var(--miss-ink); }
  `,
})
export class LetterJacketKeyboard {
  readonly statuses = input<Readonly<Record<string, LetterStatus>>>({});
  /** A letter, "Enter" or "Backspace". */
  readonly pressed = output<string>();

  protected readonly rows = ROWS;

  protected label(key: string): string {
    const status = this.statuses()[key];
    return status ? `${key}, ${status}` : key;
  }
}
