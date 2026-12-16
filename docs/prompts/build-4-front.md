# Build 4, front: settings, shortcut editor and quick commands

You own the front end of Hive again. A lot changed since build 1, so read `AGENTS.md`, `docs/PLAN.md`,
`docs/front-notes.md`, all of `src/shared/contract`, and then the renderer before writing. Edit only
`src/renderer/**` and `docs/front-notes.md`. Work on the fake backend (`npm run dev:web`).

## Taste

The user has corrected these already. Do not bring them back.

- Clean and minimal, close to capy.ai. Transparent glass over their wallpaper. No decorative art,
  gradients, glow or emoji, no big headings, no explanations that repeat the label.
- SF Pro through `--ui-font`. Motion is quick and coordinated: `--t` and `--ease`, nothing entering from
  the bottom. Respect `reduceEffects`.
- Reuse what exists: the `view`, `view-head`, `view-column`, `connections`, `field-row` styles, `Choice`,
  `Toggle`, `Menu`, `ScrollArea`, `ask`, `Tool`, `Picker`. UI behaviours come from `@ui-sdk/react`, which is
  installed. Look at Inbox, Automations and Accounts: settings must look like their sibling.

## Build this

1. **Settings view.** A fifth `View`, opened by `app.settings` (Ctrl+,), the palette, and a gear at the
   bottom of the left sidebar, next to "Add project". Sections on the left, one section on the right. A
   search box filters rows across all sections. It has to work at 760x480. Remember the section while Hive is open.
   - Appearance, Terminal, Agents, Accounts, Git, Shortcuts, Notifications, General.
   - Cover every field of `settingsSchema`, with the limits of its schema. Give each a short human label and
     help only when the label is not enough.
   - Changes apply at once. Sliders preview while dragged and save when released or after a short pause;
     fast changes must not arrive out of order or make the control jump back. Text saves on blur or Enter.
   - A changed row can go back to its default. Each section has "Reset section" (`hive.settings.reset`), and
     asks first. Compare with `DEFAULT_SETTINGS`.
   - Fonts: a field that accepts any name, with suggestions from `hive.system.fonts()`, monospace ones first
     for the terminal. Show what the font looks like.
   - `material` needs a restart: say so on the row and offer `hive.system.restart()`. Flush layouts and UI
     first, and do not restart over unsaved files without asking (see `guardUnsaved` in `App.tsx`).
   - Agents: on or off, command, arguments, environment variables and permissions per agent, plus the
     default agent. Show the version found, or the install hint. `full-access` skips every permission
     prompt, so confirm before turning it on and keep it visibly marked. Arguments are a list: one input
     that splits like a shell, quotes included, and shows them back losslessly. Put that in a pure function.
   - Accounts has only the behaviour settings, with a link to the Accounts view.
   - Notifications: a "Send a test" button (`hive.system.testNotification`). Under it, say that the desktop's
     do-not-disturb mode can hide them.
2. **Shortcut editor**, in the Shortcuts section. Every action of `KEYBINDINGS`, grouped by scope, searchable by
   name and by chord. Record a chord by pressing it, with `chordOf`; several chords per action; remove one;
   back to default. While recording, no app shortcut may fire and Escape cancels. Show conflicts from
   `findConflicts` on both rows and let the user keep them. When a chord of a focused scope hides a global
   one, that is on purpose and not a conflict. `terminalPriority` goes on top, with one line on what it changes.
   An override equal to the default should be deleted rather than stored.
3. **Quick commands** (`general.quickCommands`). Edit, reorder and delete them in General. Run them from the palette and the new-terminal
   menu: each opens a terminal with `command` in the current worktree.
4. **Open in** (`general.openIn`). Edit them in General. Run them from the worktree menu and the palette with
   `hive.worktrees.openIn`. Show nothing when the list is empty, except in settings.
5. **Changes as a tree.** `git.changesView: 'tree'` is not used yet. Source Control should group changes by
   folder, with folders that fold and that stage or unstage all they hold. Keep the list view as it is.

Keep settings state in one small store or hook, with the write queue covered by tests. Test argument
splitting, the chord override logic and the changes tree. Do not test markup.

## Limits

- No new dependencies. Do not edit `src/shared`, `src/main`, `src/preload`, `src/pty-host` or build config.
  If the contract lacks something, write it under "Contract requests" in `docs/front-notes.md` and go on.
- Do not run git commands that change state. Claude reviews and commits.
- One component per concern. `Settings.tsx` must not become the file that does everything: split by section.

## Finish

Run `npm run check` until it passes. Look at every section in a headless browser at 1440x900 and 760x480, in dark, light and
solid, if the sandbox lets you, and fix what looks wrong. Add a short "Build 4" part to `docs/front-notes.md`.
End with a short report: what works, what does not, what you could not verify, and contract requests.
