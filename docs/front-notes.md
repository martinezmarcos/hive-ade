# Build 1 renderer handoff

The renderer uses the shared bridge and the bundled fake backend. Orca's project hierarchy and MonoCode's inset frame were visual references. Hive uses four provider outlines adapted from MonoCode (MIT). For NOTICE, the upstream files are `src/assets/providers/claude.svg`, `codex.svg`, `antigravity.svg` and `opencode.svg` in that directory. Their inline SVG adaptation lives in `src/renderer/src/components/AgentMark.tsx`. No dependencies were added.

## Contract requests

- Add a worktree display-name update method to support the existing `worktree.rename` binding. Project and tab rename already work.
- Closing a terminal ends its process and forgets its buffer. Reopen restores the tab's title, pin, focused pane and split geometry and starts fresh shells or agents. Restoring a closed process or its transcript would require backend support.

Explorer, Search and Source Control have view selectors and Build 2 placeholders. The status bar shows worktree and terminal context and reserves space for Build 3 usage.

## Verification

`npm run check` passed. Chromium was checked at 1440×900 and 760×480 with dark glass, light glass and solid surfaces. Fake-backend interaction checks covered project and tab ordering, sidebar and split resizing, layout saves, empty states, dirty removal, terminal input, detached output, tab reopening, shortcut overrides and WebGL context loss. The Build 1 reviewer also exercised the layout, terminal lifecycle and shortcuts in Electron.

After review, Chromium screenshots covered both sizes in dark glass, light glass and solid over bright, dark and busy wallpaper images. Interaction checks covered pane-local find and Escape, background-tab middle-click, double-click rename, split and single-pane chrome, scrollbar visibility and dragging, opacity settings, and both reduced-motion controls. The native compositor and title-bar hit testing still need an Electron check with the revised renderer.

Clear scrollback affects the mounted xterm. Reattaching repaints the backend snapshot. A persistent clear would need a terminal scrollback operation in the contract.
