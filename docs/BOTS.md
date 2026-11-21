# Dashboard OS for bots and agents

Dashboard OS is the owner's single place that answers three questions: **what did we work on
last, where is each project, and what is outstanding**. It is split into two spaces:
`work` (day work) and `home` (home and side projects). You can read and write it.

Everything goes through the `dash` CLI. If `dash` is not on PATH, the owner runs *Dashboard OS: Install dash CLI* from Orca's command palette. It edits
`~/orca/dashboard/dashboard.json` under a lock, and the Orca panel updates live.

## Always identify yourself

Pass `--by` on every write so the owner can see who did what:

- Orca bots: `--by "bot:<your bot name>"` (e.g. `--by "bot:Project Manager"`)
- Coding agents: `--by agent:claude`, `--by agent:codex`, …

(Or set `DASH_BY` once in your environment.)

## Read before you act

```sh
dash brief                       # focus, projects, outstanding, inbox, recent
dash brief --space work --json   # machine-readable, one space
dash list tasks --project "Client portal"
dash list ideas
```

## Write

```sh
# Ideas go to the inbox; the owner triages them. Use this for anything speculative.
dash idea "Cache the brief for faster standups" --project "Orca Dashboard OS" --by bot:…

# Tasks are commitments. Add them only when asked, or when splitting agreed work.
dash task "Write onboarding tickets" --project "Client portal" --priority high --assignee "bot:Project Manager" --by bot:…

# Progress, decisions and blockers go to the log. This feeds "Last worked on".
dash log "Split auth into 3 tickets" --project "Client portal" --kind decision --by bot:…
dash log "Waiting on API keys from IT" --project "Client portal" --kind blocker --by bot:…

# Task lifecycle (ids can be the short ending shown in {braces})
dash start 1a2b --by agent:claude
dash block 1a2b --notes "needs design sign-off" --by agent:claude
dash done 1a2b --by agent:claude
```

## Etiquette

- **Don't pin to Focus** (`--focus` / `dash focus`) unless the owner asks. Focus is their short list.
- Prefer `idea` over `task` when unsure. The inbox is cheap and the owner keeps control.
- Log a one-line summary when you finish a working session on a project.
- Never delete the owner's items. Mark them done or blocked, with notes.

## Kinds and fields

| Thing | Values |
| --- | --- |
| space | `work`, `home` (names are editable in the UI; ids are stable) |
| task status | `todo`, `doing`, `blocked`, `done` |
| priority | `high`, `normal`, `low` |
| log kind | `note`, `progress`, `done`, `decision`, `blocker` |
| project status | `active`, `paused`, `done` |
