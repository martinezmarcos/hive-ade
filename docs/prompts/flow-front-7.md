# Front: fixes to the new Flow, seen in a browser

The base works: no overlaps, no horizontal scroll, focus and open steps survive the updates, reduced motion
is immediate. These have to change. Keep everything else.

1. **Names break in the middle of a word** ("payment / s-api", "feature / /check / out-flow"), because project and
   branch columns have a fixed width. Titles and subtitles are one line with an ellipsis, with the full text in
   `title`. Project, branch and pull request cards are as wide as their content, up to 220 px, measured as the
   reference does. The agent's logo stays right after the title text and never wraps or floats away from it.
2. **Opening one card at a 1280 px window turns the whole tree into the narrow list.** The view is about 1000 px wide there.
   Before giving up the columns, shrink: gaps to 24 px, then open cards down to 300, then project and branch cards
   down to 120, then closed agent cards down to 200. With the sample data at 1280x860, opening any one card, or
   "Round totals after tax" and "Build the checkout summary" together, must keep the columns. Opening a card should not switch layouts unless there is truly no room.
3. **The thread runs through the icons.** It crosses the checks and the state icon of the head, and it goes on past the last
   step, next to its output. Give the icons the card's background with a small margin, so the line passes behind
   them, as the reference does, and end it at the last step's icon. With no steps it ends at the head's icon. It stays one
   stroke: same width and tone outside and inside the card, also in the inverted card.
4. **The head of an open inverted card turns gray with unreadable text** (the question card, dark theme, after a click). No head
   gets a background of its own in any state. Hover only underlines the title, as in the reference. Check hover, focus
   and pressed for every button in normal and inverted cards, in both themes: text at least 4.5:1.
5. **The pull request icon is a down arrow** (it is the "git pull" icon). Draw the pull request one of the reference in `Icons`.
6. **Focus is lost after answering a question**: it goes to the body. Move it to the head of that card, unless the user already
   moved it somewhere else.
7. **The delivery can stand still.** It spends 72% of the time on whatever distance is left, so when the stroke was almost there it hardly moves
   for 430 ms and then draws the check. Make it one movement: continue at the stroke's speed or faster, and begin
   the check the moment it arrives. At most 700 ms in total, and shorter when little distance is left.
8. Chevrons use the secondary text color. The "All" tab is 38 px wide on a narrow view; it needs 44.
9. **Sidebar**: folder icon and seal side by side are too much. Let the seal take the place of the folder icon, in the
   project's own color, which the user chose. The arrow beside it already says whether it is folded. In Flow it stays black and white.

Run the typecheck and the renderer tests. Add tests for the shrinking order of the columns. End with what you changed and what you could not check.
