# Numbers practice continuity and replay

Practice keeps the player's league, topic and season filters. The season filter matches the year a season started, and both ends count. A saved round returns its own filters, so resuming an older round uses that round's filters, not the browser's newer choices. A daily round does not change the saved choices.

Before a round starts, the coverage check reports, for each league, how many fact families match the filters and how many the player has not seen. A round needs five distinct families spread evenly over the chosen leagues. The coverage check and the start use the same request seed. The start checks history again, so a coverage answer does not hold any questions for the player.

Every round given to an anonymous player holds its fact families for 30 days, unfinished rounds included. Recent daily rounds count too. Practice history expires with the round after 30 days. Changing filters does not reset history. Saved rounds keep their fact-family ids, though question and option ids are opaque.

When the filters cannot make an even round of fresh families, the page offers wider filters or lets the player allow repeats for that one round. Such a round still takes fresh families first, and the server never widens the filters on its own. A retried start with a saved receipt returns that round before the server checks for exhaustion. Two different starts sent at the same moment can still hold some of the same families, because no global lock exists.

This change took the bank from 88 to 96 questions with eight new historical facts, two per league: milestones, a perfect season, expansion and awards other than MVP. Each new question has its primary source, the date it was checked and an explanation. Difficulty has not been rated yet. Eight questions do not give endless fresh play under narrow filters.

Tests cover back-to-back fresh rounds, an explicit repeat after running out, ownership, expiry, coverage for a year range with no questions, restored filters, a stale coverage answer, a lost start answer, and browser round trips between daily and practice.
