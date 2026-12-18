# Front: last fixes to Flow, seen in a browser

Everything in round 7 works except for these. Keep the rest as it is.

1. **Short names are cut although there is room**: "2 qui…", "1 qui…", "not…" (notes), "payments-…" and "Checks runni…", at 1280x860 with few
   cards open. The measured natural width is too small for some cards (probably the quiet rows and those whose project font is 17px, or a
   width measured before the font or chevron is there). Measure the content itself, with its padding, icon and chevron, and round up. Up to the 220 px
   limit no name may be cut while the columns have room. Measure again when fonts finish loading and when the subtitle changes.
2. **Shrinking cuts names that were not in the way**: with a wide "feature/checkout-flow" in the column, "main" became "m…". A column
   only needs its widest cards to give way. Shrink by a common cap per column, `min(natural, cap)`, not by a share of each card.
3. An open pull request card may shrink to 240 px, after the open agent cards and before the project and branch cards. Opening PR 42 next to open agent cards at 1280x860 must keep the columns.
4. **Live output reserves six empty lines.** Remove the fixed height of `.live-log`. It takes the height of its lines, up to six rows of
   text, and while the step runs it only grows, never shrinks.
5. **"Full log" only when `step.more` is true**, also for a running step.
6. A step's title is at most two lines, then an ellipsis, with the full text in `title`.

Add tests for 2 and 3. Run the typecheck and the renderer tests. End with what you changed and what you could not check.
