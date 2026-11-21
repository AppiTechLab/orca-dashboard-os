# Dashboard OS

A personal command centre built into [Orca](https://github.com/stablyai/orca) as a plugin. It shows
what you worked on last, where each project stands, what's outstanding, and an inbox for ideas. It
splits **Day work** from **Home & side** projects, and your bots and agents can write to it.

## Where it shows up

| Surface | How to get there |
| --- | --- |
| **Sidebar panel**: the compact, always-there view | Right sidebar → *Dashboard* (gauge icon) |
| **Full dashboard** in the main area | ⌥⌘D, the status bar item, *Dashboard OS: Open full dashboard*, or the expand button in the panel |
| **Status bar**: `2 focus · 3 inbox` | Bottom bar. It turns amber when something is blocked |
| **CLI** for you, bots and agents | `dash brief`, `dash idea "…"`, … (see [docs/BOTS.md](docs/BOTS.md)) |

## What's on it

- **Focus**: tasks you've starred or that are in progress. When fewer than 3, it suggests what's up next.
- **Last worked on**: a timeline merging Orca agent sessions (live "Running" badges), the dashboard
  log and finished tasks, with a "pick up where you left off" card that opens the workspace.
- **Projects**: one card per project with its phase ("where we are"), progress, next milestone and
  last activity (including Orca workspace activity). New Orca projects appear below the cards so you
  can sort them into a space with one click.
- **Outstanding**: open tasks grouped by project, filterable by *Mine*, *Bots & agents* and *Blocked*.
  A task in a linked project can be **handed to an agent** (the `>_` button). The agent starts in that
  project's latest workspace with instructions to update the dashboard as it works.
- **Idea inbox**: ideas with or without a project. Turn one into a task (→), archive it, or edit it.

**Editable**: everything is editable in place (click any title). The sliders button switches on
*Customize*, where you reorder or hide sections (separately for the panel and the full view) and
rename the spaces.

## Data

Everything lives in `~/orca/dashboard/dashboard.json`: plain JSON, one file, easy to back up or
sync. `Dashboard.orcadash` beside it is the launcher Orca opens as the full view. Change the folder
in Settings → Plugins → Dashboard OS (and set `DASH_DIR` for the CLI to match).

## Develop

```sh
pnpm install            # TypeScript + node types, for type-checking only (no build step)
pnpm typecheck
orca plugin test . --json
orca plugin dev watch . --check   # live reload into Orca
```

Layout: `lib/store.mjs` (data model and ops shared by the worker and CLI) · `src/worker.ts` (Orca
worker: file I/O, Orca snapshot, live updates, status bar, agent hand-off) · `ui/` (one responsive app
used as both the panel and the full editor) · `bin/dash.mjs` (CLI).
