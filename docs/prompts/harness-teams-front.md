# Front: teams of harnesses

A harness can have members now, and then it leads a team: it does what it likes itself, and calls them when it helps. Read `HarnessMember` and `HarnessInput.members` in `src/shared/contract/models.ts`, and
`MAX_MEMBERS`, `MAX_MEMBER_INSTRUCTIONS` and `HARNESS_PRESETS` in `harnesses.ts` (two presets are teams). The fake backend has a team, Ship a Change. Only `src/renderer/**` and `docs/front-notes.md`. No new
dependencies. Do not commit.

- `harnessDraft` has to carry `members`, copied so that editing a draft never changes the preset or the saved harness. Without that, saving a team would lose it, and the types do not pass.
- **Form.** A section "Team" after the instructions, with one line: "It leads them, and can do everything itself." Each member is a row: name, what it is for, model and "Read only". A row opens in place to edit: name,
  "When to call it" (`description`), instructions (counter near the limit), model as in the harness, "Can edit files". Move up and down is not needed. "Add member" opens a menu: "Start empty", then the user's other harnesses to copy
  from (name, description, instructions, model, canEdit; one whose instructions are too long is off, with the reason in its title). Off at `MAX_MEMBERS`, saying why. Remove needs no question: the form has not been saved, and Cancel undoes it.
  A new member opens with the focus in its name; removing one leaves the focus somewhere sensible. An empty or repeated name, an empty "When to call it" or instructions are said by their field, and open the row they are in when saving.
- When the harness itself cannot edit, say it by the team: "Nobody in this team can edit, because the lead cannot."
- With checks and a member that can edit, add to the note: "They also run when a member that edits is done."
- **List.** A team says "Leads Builder, Reviewer and Tester" in its row. **Presets**: teams first, under "Teams", then the others under "One agent". Each team preset names its members.
- The menus that open a harness say "Team of 4" by a team (the lead counts), quietly. Nothing else changes there.
- A harness without members looks as it does today, with only the section "Team" and its button more.

Both themes, 390 to 1600 px, keyboard (Escape closes an open member first, then goes back from the form as today), reduced motion. Controls and tokens the view already has; calm and tidy, no cards inside cards. Rules (draft, labels, what is
wrong with a member, copying a harness) in pure functions with tests. Update the front notes. Done when `npm run typecheck`, the renderer tests and `npm run build` pass. Report decisions and what you could not verify.
