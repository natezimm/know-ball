# Design principles

Know Ball looks like a set of printed trading cards: cream stock, navy ink, red and mustard trim. The values live in [`web/know-ball/src/styles.css`](../web/know-ball/src/styles.css), whose comments are the reference; this page is the thinking behind them.

## Principles

1. **It is a printed object.** Halftone dots, hard shadows, slight corners, foil on a win. A new game gets its own object (a clipboard, a locker, a trophy shelf) made from the same materials.
2. **Phones first.** Design at 390 px wide and check 320 px, then let desktop breathe. Nothing scrolls sideways.
3. **Easy to tap, easy to read.** Small controls keep their size but take a tap of at least 44 px. Body text is 18 px. Player games, Letter Jacket, the quiz and the home page show nothing under 13 px (`e2e/touch-comfort.spec.ts`).
4. **Never color alone.** A close clue has stripes as well as mustard, a hint dot has stripes, and arrows say higher or lower.
5. **Night is the same card, reversed.** Dark mode swaps the base color variables, so a component that uses the role tokens needs no dark rules. Follow the system unless the player picks a theme in the footer.
6. **Motion is a reward.** Cards flip and stamps land when a round ends. Everything works, and nothing is lost, under `prefers-reduced-motion`.
7. **Every game ends the same way.** The result card shows the verdict, the answer, Share, and the way to the next game.
8. **Help appears once.** How to play opens on the first visit to a game and never again unasked.

## Building with it

- Pick the nearest step of the type, space, radius and motion scales. A size between two steps means the design wants one of them.
- Use the role tokens (`--surface`, `--text`, `--accent`, `--ok`, `--close`, `--miss`), not raw colors, and the shared `kb-` classes for buttons, dialogs, title rows and results.
- `--print-navy` and `--print-cream` are for things that look the same in both themes.
- Fonts are bundled: Rokkitt for text, Alfa Slab One for display, Yellowtail for the script wordmarks. Alfa Slab One has one weight, so set it at 400.
- New games are drawn in the mockups lab (`/mockups`) before they are built.
