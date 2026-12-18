# Front: fixes to the Flow bento, seen in a browser

Layout, colours and behaviour are right. Keep them. Fix only this:

1. **Ended pull requests flood the view.** A project can have 30 merged in a week. With 33 the page grew to 2,135 px. Leave ended pull requests that have no
   local worktree out of the Worktrees tile and of "N quiet". The Pull requests tile shows every open and draft one, then at most three ended
   ones, the latest first. In the three column layout a long list scrolls inside its tile and never makes the page taller than the view.
2. **A calm choice leaves a huge empty main tile.** When the main tile has no question, steps, next or subagents, use a calm layout from 1080 px:
   Worktrees on the left for the full height; on the right the main tile at its natural height (about 200 px at least) and under it, in one row
   of equal columns filling the rest, the tiles that were at the side. Its Open terminal sits right under the title, not at the bottom.
3. **"N quiet" opens by itself** on entering, because the first choice is made before the activity arrives. Open it only when the user's
   choice is inside, never because of the first choice.
4. **Times.** "Needs your answer · 0:00 ago" and "Idle for 720:00" read badly. Use: working, `m:ss` and from one hour `1 h 5 min`;
   otherwise "just now", "12 min", "3 h", "2 d", as "Idle for 12 min", "Needs your answer · 4 min", "Done 3 h ago". Step times stay `m:ss`.
5. An ended pull request in a row is grey, not violet.
6. With a question in the main tile, Open terminal is a secondary button, so there is a single primary one.
7. The main title takes at most three lines, with the full text in `title`.

Add tests for 1, 3 and 4. Run the typecheck and the renderer tests. Only touch `src/renderer`. End with what you changed and what you could not check.
