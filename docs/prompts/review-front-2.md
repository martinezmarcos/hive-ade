# Front: Review, second pass

The flow works in the browser against the fake: open, comment on a range, save, side by side, send. The back is
merged, and `ReviewChanges.from` is never null now. `locateComment` moved to `src/shared/review.ts`. Same rules as
`review-front.md`: only `src/renderer/**` and `docs/front-notes.md`, no new dependencies, no git commands that
change state. These were seen on screen at 1440x900, dark:

1. Every line has two numbers: the editor's own (1, 2, 3…) and ours. Only ours must show. The theme that hides
   `.cm-lineNumbers` loses, so leave that gutter out of the extensions instead of hiding it.
2. Numbers below a comment no longer match their line (3 and 4 sit above `}`). CodeMirror measures a block widget
   without its margins: give the host padding and no margin, and no margins that collapse through it. Also tell
   the view to measure again when the box changes its height (typing, editing, an error).
3. Side by side, a comment pushes its side down and the two no longer line up. Put a spacer of the same height in the
   other side, which follows the height of the box. The box is also wider than its side and gets cut, with Edit
   and Delete out of sight: it must be as wide as what is visible, and stay there when the code scrolls sideways.
   Both sides scroll sideways together.
4. The send dialog chooses the agent that is `working`, which cannot be sent to. Choose the last active one only
   when it can take it, else the first that can, else a new one. If the chosen one becomes busy while the dialog is
   open, keep it chosen, disable Send and say why.
5. In that dialog each agent takes four lines, centered. It must be one compact row: radio, logo, title, state at
   the right. A general rule for `label` or `dialog` is winning over `.review-target`. "New" agents read "New Claude
   Code" with no second "New" at the right. The buttons stay in sight while the content scrolls.
6. The placeholder of the note looks like typed text. Use the muted colour, at 4.5:1.
7. "1 comments". Without comments the button says only "Send to agent".
8. Less chrome: one header row with base, counts, and the options as small icon or text toggles in the style of the
   other toolbars, and "Send to agent" at the right. `Inline / Side by side` is one segmented control or a toggle whose
   text does not depend on its state. File headers lighter, sticky while their file scrolls, with M, A, D, R, U as Source
   Control shows them and `previousPath` for renames.
9. In Source Control "Review" is squeezed against the arrows. Give it the place and the style of a real action there.
   The tab has an icon of its own and not the one of a file.
10. "Review sent" goes away by itself after a few seconds, or when a new comment is written. The one about the message
    box stays until it is cleared or the terminal's agent starts working.

Add tests for 4 (a pure function) and for the height or row logic of 3 that can be tested without a browser.
Done when `npm run typecheck` (now without errors) and the renderer tests pass. End with a short report.
