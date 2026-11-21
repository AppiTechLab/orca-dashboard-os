# Dashboard OS review — 2026-11-21

Reviewed the requested store, CLI, worker, HTML application, styles, icons, entry points and tests against Orca's installed plugin authoring, host API and testing references. The review starts at `fb517a2`, includes the owner's `6ed771d` JSON bridge fix, and makes no changes to the manifest, capabilities, execution profile, commands or keybindings.

## Findings, ranked by severity

Line numbers refer to the reviewed, fixed code.

| Severity | Location | Problem and resolution | Status |
| --- | --- | --- | --- |
| High | `lib/store.mjs:141`, `lib/store.mjs:205` | Initialization checked for a missing file outside the mutation lock and could overwrite a concurrent first write; an age-only stale lock could be stolen from a live process, and competing reapers could unlink a replacement lock. Initialization is now locked; populated owner directories are published atomically, live PIDs are never stolen, and reapers remove only a dead owner's unique file and an empty directory. Legacy PID locks are supported. | Fixed |
| High | `ui/app.ts:338`, `ui/app.ts:76` | Record IDs and person kinds were interpolated into HTML attributes without escaping; hand-edited or bot-supplied values could inject markup. Dynamic IDs, class values and generated date text now pass through `esc`; an actual DOM test checks that hostile text cannot create scripts, images or event attributes. | Fixed |
| High | `src/worker.ts:279` | Agent prompts embedded unquoted shell arguments, used a mutable project name, and omitted the configured `DASH_DIR`; copied commands could execute shell substitutions or update the wrong dashboard. Generated commands quote every dynamic argument, use the project ID and explicit data folder, and label title/notes as untrusted JSON task data; the confirmation includes notes. Remote hand-offs are refused because the local CLI/data are unavailable there. | Fixed; model prompt interpretation remains a limit, below |
| Medium | `ui/app.ts:97` | Optional `undefined` fields caused Orca to reject UI writes as non-JSON. Merged the owner's sanitizer and tested capture, quick task, project/task/idea dialogs, layout and space writes against a bridge that rejects non-JSON. Worker task/snapshot outputs also omit undefined values. | Fixed by owner; regression coverage added |
| Medium | `lib/store.mjs:289`, `lib/store.mjs:263`, `lib/store.mjs:278` | Suffix IDs and project/space prefixes selected the first match, allowing changes to the wrong item; empty IDs were unsafe. Empty IDs fail, exact IDs take precedence, and ambiguous suffixes/prefixes fail with a readable error. New IDs use 64 random bits. | Fixed |
| Medium | `lib/store.mjs:65`, `lib/store.mjs:544` | Normalization repaired array containers but left missing/invalid row fields and duplicate layout entries that could crash rendering; dispatch could also select inherited Object methods. Known fields now get safe defaults, extensions are preserved, ambiguous/malformed records and newer schemas fail without overwriting, operation lookup requires an own property, and mutation argument types are checked. | Fixed |
| Medium | `lib/store.mjs:419`, `lib/store.mjs:359` | Creating a done task omitted its completion time, done tasks could stay focused, repeated completion duplicated bot logs, and repeat promotion created duplicate tasks. Completion/focus/reopen rules now hold across create/update/normalize; repeated completion and promotion are idempotent. | Fixed |
| Medium | `bin/dash.mjs:38`, `bin/dash.mjs:125` | Boolean flags consumed following positionals; missing values became booleans; project list filtering ignored IDs and space filters ignored names/`all`. Parser switches/value validation and `--`/`--key=value` support now work; filters use the shared unambiguous resolvers. | Fixed |
| Medium | `src/worker.ts:17` | CLI installation removed any existing symlink, including an unrelated program or dangling link, and swallowed unrelated filesystem failures. Installation preserves other links/files and treats the existing exact Dashboard OS link as idempotent; new link creation is exclusive. Invocation through a symlink is tested. | Fixed |
| Medium | `src/worker.ts:65`, `lib/store.mjs:18` | A settings-host failure silently switched to the default folder; unsupported home syntax/relative paths could resolve unexpectedly. Settings errors propagate, data folders must be absolute or `~/…`, and changing folders refreshes panels even when revisions match. | Fixed |
| Medium | `src/worker.ts:247` | Full view passed an absolute path to `editor.open`, which Orca rejects, and workspace matching missed macOS path aliases or selected remote paths. Matching uses canonical local paths and the deepest containing workspace, then sends a relative editor path. | Fixed |
| Medium | `src/worker.ts:86`, `src/worker.ts:215` | Unhandled watcher errors could terminate the worker; directory replacement/missed events could disconnect updates; unchanged-revision hand edits were ignored. Watch errors are caught, a two-second fallback retries/rebinds directory watching, and content changes trigger updates independent of `rev`. | Fixed |
| Medium | `src/worker.ts:315` | Post-launch writes could reopen a task an agent had already completed, write to a newly selected folder, or report an already launched agent as unstarted after a persistence error. Hand-offs capture their folder, suppress simultaneous duplicate requests, conditionally update unchanged tasks, write their task/log changes together and report post-launch persistence failures honestly. | Fixed |
| Medium | `ui/app.ts:224`, `ui/app.ts:582` | Empty focused inputs could be replaced on refresh, failed quick saves lost drafts, failed dialog saves closed the form, action rejections escaped, and duplicate row keys restored focus in the wrong widget. Editable controls defer rendering until blur, checkbox completion remains immediate, drafts/dialogs survive failures with an announced error, action failures show a toast, and focus restoration stays in its widget. Late reads cannot replace a newer revision. | Fixed |
| Low | `ui/app.ts:799`, `ui/styles.ts:288` | CSS already disabled animations for reduced motion, but scripted scrolling remained smooth; dialog naming and deleted-row focus could be improved. Scripted scrolling respects reduced motion, dialogs reference their headings, deleted-row focus has a stable fallback, and UI timers/subscriptions/listeners have a disposer. | Fixed |

## Commits

- `bc22782` — Fix concurrent store writes and validate CLI references.
- `b6ef97f` — Harden worker handoffs, file watching and workspace opening.
- `a4eeace` — Protect dashboard rendering and cover JSON bridge payloads.
- The documentation commit containing this report records verification and operating limits.

The owner's `6ed771d` is an ancestor, not a review-authored commit.

## Verification

Baseline: **6 tests, 6 passed**. Final: **43 tests, 43 passed, 0 failed**, across four test files: 13 store, 4 CLI, 18 worker (including the original store brief test), and 8 UI tests.

All required gates finished with **exit 0**:

```text
npx tsc -p . --noEmit
orca plugin test . --json        43 passed / 0 failed
orca plugin validate . --json    ok: true, valid: true, errors: []
orca plugin check . --json       ok: true, valid: true, errors: []
```

Raw logs are retained locally under `.orca/review/{typecheck,test,validate,check}.log` (ignored by Git). Each final gate ran with its own temporary `DASH_DIR`; worker tests use explicit temporary settings folders, and CLI tests set `DASH_DIR`. The real `~/orca/dashboard` was neither read nor written. No plugin was installed, enabled, approved, published or pushed; host agent calls are mocked and no bots were messaged.

Coverage includes 24 simultaneous first-time CLI writers, 16 simultaneous stale-lock contenders, live and dead legacy locks, failed-write rollback, malformed files/operations, transitions, CLI parsing/filtering/symlink invocation, host/launch failures, hand-off races, local/remote workspace resolution, real filesystem change notifications, missed-watch fallback, folder-setting changes, hostile HTML, JSON bridge inputs, form errors, keyboard focus and 600 rendered tasks. The 600-task/20-project DOM test completed in roughly 130–165 ms on this machine; that is a synthetic DOM result, not a browser performance guarantee.

## Recommendations and limits not changed

- **Local disk / one machine:** lock ownership uses the local PID namespace and macOS/Linux directory rename semantics. Do not use this as a multi-machine/shared-network writer protocol. Backup or sync a quiescent data file, not a live lock directory. Unknown or reused-PID locks fail closed and require checking for active writers before manual recovery. The three-second synchronous lock deadline can briefly delay worker replies under heavy contention.
- **Prompt trust:** shell quoting and a marked JSON brief protect generated command syntax; wording cannot prove an agent will resist prompt injection. Review bot task titles and notes before confirming a launch, and retain the agent's normal permissions. Concurrent suppression is within one worker process, not a durable exactly-once launch protocol across worker restarts.
- **Host launch and disk persistence:** launching an agent and recording it on disk cannot be one transaction. Post-launch write failure is explicitly reported; an interruption between launch and persistence still needs human reconciliation.
- **Platform/UI evidence:** execution was on macOS, with native file watching and a DOM harness. Run the same suite on Linux before claiming tested Linux support. The installed `plugin check` checks the editor's source graph and manifest but did not render the HTML panel; no live Orca visual, screen-reader or agent-behaviour smoke test is claimed.
- **Large data:** 600 tasks are covered; the application still uses whole-file JSON writes and whole-widget renders. Add pagination/indexing only if representative user data demonstrates a problem.
- **No permissions changes:** no additional capabilities, execution changes, commands or keybindings were needed. Keep the no-build/runtime-dependency design; `happy-dom` was added only as a development test dependency.
