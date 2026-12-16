# Hive

A desktop app that runs coding agents in terminals, grouped by project and worktree. For Linux and Windows 10 and 11.

![A project with Claude Code beside a shell, and its changes](docs/screenshots/workspace.png)

- **Agents:** Claude Code, Codex, OpenCode and Antigravity, each in a real terminal. Hive shows which one is working, done, or waiting for you.
- **Worktrees:** one branch and one folder per task, with files, diffs, commits and search at hand.
- **Nothing lost:** agents go on while Hive is closed. After a restart of the computer, shells come back with their text, and Claude Code, Codex and OpenCode 2 with their conversation.
- **Accounts:** several logins for Claude Code and Codex, with the limits of each one.
- **Inbox and automations:** start an agent from an issue or a review, or on a schedule.

| Inbox | Accounts |
|---|---|
| ![Inbox](docs/screenshots/inbox.png) | ![Accounts](docs/screenshots/accounts.png) |

The screenshots show demo data.

## Build it

You need Git and Node.js 26. The agents are installed apart, and Hive finds them on your `PATH`.

```sh
npm ci
npm run dev          # run it
npm run package      # Arch Linux package, in dist/
npm run package:win  # Windows installer, in dist/ (run it on Windows)
```

The Windows installer is not signed, so SmartScreen asks before it runs.

`npm run check` runs types, tests and build. `npm run e2e` drives the real app.

## Credits

Hive follows the way of working of [Orca](https://github.com/stablyai/orca) and the look of
[MonoCode](https://github.com/hardbeat920/monocode), and adapts parts of both. They are MIT licensed. What
comes from each one is in [NOTICE](NOTICE).

## License

[MIT](LICENSE)
