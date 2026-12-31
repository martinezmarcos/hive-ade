<p align="center"><img src="build/icon.svg" width="128" alt="The icon of Hive"></p>
<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/hive-dark.svg">
    <img src="docs/logo/hive-light.svg" height="56" alt="Hive">
  </picture>
</h1>

A desktop app that runs coding agents in terminals, grouped by project and worktree. For Linux and Windows 10 and 11.

![A project with Claude Code beside a shell, and its changes](docs/screenshots/workspace.webp)

- **Agents:** Claude Code, Codex, OpenCode and Antigravity, each in a real terminal. Hive shows which one is working, done, or waiting for you.
- **Worktrees:** one branch and one folder per task, with files, diffs, commits and search at hand.
- **Nothing lost:** agents go on while Hive is closed. After a restart of the computer, shells come back with their text, and Claude Code, Codex and OpenCode 2 with their conversation.
- **Board:** tasks as cards. Start one and an agent works on it in its own worktree; the card moves by itself to review, and to done when its pull request is merged. Cards that change the same files say so before you merge.
- **Bots and teams:** agents with a role, a face, a model and checks to pass. A team has a lead that calls the others.
- **Dictation:** speak, and Hive writes it in the terminal. Speech is recognized on your computer, and it never presses Enter.
- **Markdown and images:** files open as they read, and what an agent just wrote lights up at its side.
- **Accounts:** several logins for Claude Code and Codex, with the limits of each one.
- **Inbox and automations:** start an agent from an issue or a review, or on a schedule.

| Board | Bots |
|---|---|
| ![Board](docs/screenshots/board.webp) | ![Bots](docs/screenshots/bots.webp) |
| **Markdown** | **Inbox** |
| ![A Markdown file, with what an agent just added](docs/screenshots/markdown.webp) | ![Inbox](docs/screenshots/inbox.webp) |

![Accounts, with the limits of each one](docs/screenshots/accounts.webp)

The screenshots show demo data, with the glass look on Linux.

## Download

From [the latest release](https://github.com/martinezmarcos/hive-ade/releases/latest):

- **Windows 10 and 11:** run `Hive-Setup-….exe`. It is not signed, so Windows warns first: choose *More info*, then *Run anyway*.
- **Linux:** make `Hive-….AppImage` executable (`chmod +x`) and run it.
- **Arch Linux:** install `hive-ade-….pacman` with `sudo pacman -U`.

Hive tells you when there is a new version, and updates itself when you press the button.

You also need Git, and the agents you want to use. Hive finds them on your `PATH`.

## Build it

You need Git and Node.js 26.

```sh
npm ci
npm run dev          # run it
npm run package      # AppImage and Arch Linux package, in dist/
npm run package:win  # Windows installer, in dist/ (run it on Windows)
```

`npm run check` runs types, tests and build. `npm run e2e` drives the real app.

## Credits

Hive follows the way of working of [Orca](https://github.com/stablyai/orca) and the look of
[MonoCode](https://github.com/hardbeat920/monocode), and adapts parts of both. They are MIT licensed. What
comes from each one is in [NOTICE](NOTICE).

## License

[MIT](LICENSE)
