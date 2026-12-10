// Styles come from Orca's theme variables so the dashboard always matches the app. The only
// colours of its own are the two space accents, tuned per light/dark for contrast.
export const css = /* css */ `
:root {
  --bg: var(--orca-background, #fafafa);
  --fg: var(--orca-foreground, #171717);
  --card: var(--orca-card, #ffffff);
  --card-fg: var(--orca-card-foreground, var(--fg));
  --muted: var(--orca-muted, #f4f4f5);
  --muted-fg: var(--orca-muted-foreground, #6b6b73);
  --accent: var(--orca-accent, #f1f1f3);
  --accent-fg: var(--orca-accent-foreground, var(--fg));
  --primary: var(--orca-primary, #171717);
  --primary-fg: var(--orca-primary-foreground, #fafafa);
  --border: var(--orca-border, #e5e5e7);
  --ring: var(--orca-ring, #8b8b95);
  --danger: var(--orca-destructive, #dc2626);
  --radius: var(--orca-radius, 8px);
  --font: var(--orca-font-sans, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif);
  --mono: var(--orca-font-mono, ui-monospace, "SF Mono", Menlo, monospace);

  --work: #3b5bdb;
  --home: #2b8a57;
  --warn: #b45309;
  --space-unsorted: var(--muted-fg);

  --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px;
  --ease: cubic-bezier(.2, .8, .2, 1);
  color-scheme: light dark;
}
html.dark {
  --work: #91a7ff;
  --home: #69db9a;
  --warn: #fbbf24;
}

* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--fg); overflow-x: hidden; }
body {
  font: 13px/1.5 var(--font);
  -webkit-font-smoothing: antialiased;
  font-variant-numeric: tabular-nums;
}
body.full { font-size: 14px; }
button, input, select, textarea { font: inherit; color: inherit; }
.ic { flex: none; display: block; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 6px; }

/* ---------- shell ---------- */
.shell { padding: var(--s3); display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s3); max-width: 1320px; margin: 0 auto; }
body.full .shell { padding: var(--s5) var(--s6) var(--s6); gap: var(--s4); }

.top { display: grid; gap: var(--s3); }
.title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); }
.title-row > div:first-child { min-width: 0; }
.eyebrow { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted-fg); font-weight: 600; }
h1 { margin: 2px 0 0; font-size: 17px; line-height: 1.25; font-weight: 650; letter-spacing: -.01em; }
body.full h1 { font-size: 24px; letter-spacing: -.02em; }
.summary { color: var(--muted-fg); margin-top: 2px; }
.summary b { color: var(--fg); font-weight: 600; }
.tools { display: flex; gap: var(--s1); flex: none; }

.gitlab-readonly .add-inline, .gitlab-readonly [data-act="task-new"], .gitlab-readonly [data-act="features-plan"] { display: none; }
/* ---------- controls ---------- */
.btn {
  display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 10px;
  border: 1px solid var(--border); border-radius: 7px; background: var(--card); cursor: pointer;
  white-space: nowrap; transition: background .15s var(--ease), border-color .15s var(--ease), transform .1s var(--ease);
}
.btn:hover { background: var(--accent); }
.btn:active { transform: scale(.98); }
.btn.primary { background: var(--primary); color: var(--primary-fg); border-color: transparent; }
.btn.primary:hover { filter: brightness(1.08); }
.btn.ghost { border-color: transparent; background: transparent; color: var(--muted-fg); }
.btn.ghost:hover { background: var(--accent); color: var(--fg); }
.btn.sm { min-height: 26px; padding: 0 8px; font-size: 12px; }
.btn[aria-pressed="true"] { background: var(--accent); color: var(--fg); border-color: var(--border); }
.icon-btn {
  display: inline-grid; place-items: center; width: 30px; height: 30px; border-radius: 7px;
  border: 0; background: transparent; color: var(--muted-fg); cursor: pointer;
  transition: background .15s var(--ease), color .15s var(--ease);
}
.icon-btn:hover { background: var(--accent); color: var(--fg); }
.icon-btn.on { color: var(--warn); }
.icon-btn.danger:hover { color: var(--danger); }

.seg { display: inline-flex; padding: 2px; border-radius: 9px; background: var(--muted); gap: 2px; }
.seg button {
  display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent; cursor: pointer;
  min-height: 28px; padding: 0 12px; border-radius: 7px; color: var(--muted-fg); font-weight: 500;
  transition: background .15s var(--ease), color .15s var(--ease), box-shadow .15s var(--ease);
}
.seg button[aria-pressed="true"] { background: var(--card); color: var(--fg); box-shadow: 0 1px 2px rgb(0 0 0 / .08), 0 0 0 1px var(--border); }
.seg .count { font-size: 11px; color: var(--muted-fg); }
.seg.fill { display: flex; }
.seg.fill button { flex: 1 1 0; min-width: 0; justify-content: center; padding: 0 6px; overflow: hidden; }
.seg.fill button .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--space-unsorted); }
.dot.work { background: var(--work); }
.dot.home { background: var(--home); }

/* ---------- capture ---------- */
.capture {
  display: grid; gap: var(--s2); padding: var(--s2); border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px); background: var(--card);
  transition: border-color .15s var(--ease), box-shadow .15s var(--ease);
}
.capture:focus-within { border-color: var(--ring); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 18%, transparent); }
.capture-row { display: flex; gap: var(--s2); align-items: center; min-width: 0; }
.capture input[type=text], .capture input[type=search] {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; padding: 6px 4px; font-size: 14px;
}
.capture select, .field select, .field input, .field textarea, .phase-row [name=phaseName] {
  border: 1px solid var(--border); border-radius: 7px; background: var(--bg); min-height: 30px; padding: 0 8px;
}
.capture select { width: 38%; max-width: 240px; min-width: 0; font-size: 12px; }
.capture .hint { color: var(--muted-fg); font-size: 11px; padding: 0 4px; }
.kbd { font-family: var(--mono); font-size: 10.5px; padding: 1px 5px; border: 1px solid var(--border); border-radius: 4px; color: var(--muted-fg); }

/* ---------- grid + widgets ---------- */
.grid { display: grid; gap: var(--s3); grid-template-columns: minmax(0, 1fr); }
@media (min-width: 880px) {
  .grid { grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--s4); grid-auto-flow: row dense; }
  .w-focus { grid-column: span 7; }
  .w-recent { grid-column: span 5; }
  .w-projects { grid-column: span 12; }
  .w-outstanding { grid-column: span 7; }
  .w-inbox { grid-column: span 5; }
}
.widget {
  background: var(--card); color: var(--card-fg); border: 1px solid var(--border);
  border-radius: calc(var(--radius) + 4px); padding: var(--s3); min-width: 0;
  animation: rise .32s var(--ease) both; animation-delay: calc(var(--i, 0) * 40ms);
}
body.full .widget { padding: var(--s4); }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.w-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); margin-bottom: var(--s2); min-height: 28px; }
.w-title { display: flex; align-items: center; gap: var(--s2); margin: 0; font-size: 12px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--muted-fg); }
.w-title .n { font-weight: 500; letter-spacing: 0; text-transform: none; background: var(--muted); color: var(--fg); border-radius: 99px; padding: 0 7px; font-size: 11px; }
.w-actions { display: flex; align-items: center; gap: 2px; }
.empty { color: var(--muted-fg); padding: var(--s3) var(--s1); display: grid; gap: var(--s2); justify-items: start; }
.empty strong { color: var(--fg); font-weight: 550; }

/* ---------- rows ---------- */
.list { list-style: none; margin: 0; padding: 0; display: grid; }
.row {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--s2);
  padding: 6px var(--s1); border-radius: 8px; transition: background .12s var(--ease);
}
.row + .row { border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
.row:hover { background: color-mix(in srgb, var(--accent) 70%, transparent); }
.row .main { min-width: 0; display: grid; gap: 1px; }
.row .t, .next .t { overflow-wrap: anywhere; cursor: pointer; border: 0; background: none; padding: 0; text-align: left; line-height: 1.4; }
.row .t:hover, .next .t { text-decoration: underline; text-decoration-color: var(--border); text-underline-offset: 3px; }
.row.done .t { color: var(--muted-fg); text-decoration: line-through; }
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; color: var(--muted-fg); font-size: 12px; }
.meta .sep::before { content: "·"; }
.row .acts { display: flex; align-items: center; gap: 0; }
@media (hover: hover) {
  body:not(.full) .row .acts .hov { opacity: 0; transition: opacity .12s var(--ease); }
  body:not(.full) .row:hover .acts .hov, body:not(.full) .row:focus-within .acts .hov { opacity: 1; }
}

.check {
  appearance: none; width: 18px; height: 18px; margin: 0; border-radius: 5px; border: 1.5px solid var(--ring);
  display: grid; place-items: center; cursor: pointer; background: var(--card);
  transition: background .15s var(--ease), border-color .15s var(--ease);
}
.check:checked { background: var(--primary); border-color: var(--primary); }
.check:checked::after { content: ""; width: 9px; height: 5px; border: 2px solid var(--primary-fg); border-top: 0; border-right: 0; transform: translateY(-1px) rotate(-45deg); }

.pill {
  display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 7px; border-radius: 99px;
  font-size: 11px; font-weight: 550; border: 1px solid var(--border); background: transparent; cursor: pointer; color: var(--muted-fg);
}
.pill.doing { color: var(--work); border-color: color-mix(in srgb, var(--work) 40%, transparent); background: color-mix(in srgb, var(--work) 9%, transparent); }
.pill.blocked { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); }
.pill.high { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 35%, transparent); cursor: default; }
.chip { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; }
.chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.who { display: inline-flex; align-items: center; gap: 4px; }
.who.bot, .who.agent { color: var(--fg); }
.avatar {
  width: 18px; height: 18px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 9.5px; font-weight: 700;
  background: var(--muted); color: var(--fg); flex: none;
}
.avatar.bot, .avatar.agent { background: color-mix(in srgb, var(--work) 16%, var(--card)); color: var(--work); }

/* ---------- focus ---------- */
.focus-list .row { padding: 10px var(--s2); }
.focus-list .t { font-size: 14px; font-weight: 550; }
body.full .focus-list .t { font-size: 15px; }
.suggest { margin-top: var(--s2); padding-top: var(--s2); border-top: 1px dashed var(--border); }
.suggest .eyebrow { margin: 0 0 4px var(--s1); }

/* ---------- recent ---------- */
.resume > div { min-width: 0; }
.resume {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s2); align-items: center;
  padding: var(--s3); border-radius: 10px; background: var(--muted); margin-bottom: var(--s2);
}
.resume .t { font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
.timeline { list-style: none; margin: 0; padding: 0; display: grid; }
.tl { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: var(--s2); padding: 6px var(--s1); align-items: start; }
.tl .ico { color: var(--muted-fg); padding-top: 1px; }
.tl .ico.bot, .tl .ico.agent { color: var(--work); }
.tl .ico.done { color: var(--home); }
.tl .ico.blocker { color: var(--warn); }
.tl > div { min-width: 0; }
.tl .txt { overflow-wrap: anywhere; line-height: 1.4; }
.tl time { color: var(--muted-fg); font-size: 11.5px; white-space: nowrap; }
.live { display: inline-flex; align-items: center; gap: 5px; color: var(--home); font-size: 11px; font-weight: 600; }
.live::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .35; } }

/* ---------- projects ---------- */
.cards { display: grid; gap: var(--s3); grid-template-columns: minmax(0, 1fr); }
@media (min-width: 560px) { .cards { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); } }
.card {
  border: 1px solid var(--border); border-radius: var(--radius); padding: var(--s3); display: grid; gap: var(--s2);
  background: var(--bg); position: relative; transition: border-color .15s var(--ease), transform .15s var(--ease), box-shadow .15s var(--ease);
}
.card:hover { border-color: color-mix(in srgb, var(--ring) 60%, var(--border)); box-shadow: 0 4px 14px -8px rgb(0 0 0 / .25); }
.card.selected { border-color: var(--ring); box-shadow: 0 0 0 1px var(--ring); }
.card.paused { opacity: .7; }
.card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s2); }
.card h3 { margin: 0; font-size: 14px; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
.card .phase { color: var(--muted-fg); font-size: 12px; }
.bar { height: 6px; border-radius: 99px; background: var(--muted); overflow: hidden; }
.bar > i { display: block; height: 100%; border-radius: inherit; background: var(--space-unsorted); transform-origin: left; animation: grow .6s var(--ease) both; }
.bar.work > i { background: var(--work); }
.bar.home > i { background: var(--home); }
@keyframes grow { from { transform: scaleX(0); } }
.card .next { font-size: 12.5px; overflow-wrap: anywhere; }
.wiki-pages { padding-inline-start: 1.3em; }
.wiki-pages li { margin-block: .4em; overflow-wrap: anywhere; }
/* --accent is a background tone; links take the text colour with a space-tinted underline so
   they read in light and dark themes alike. */
#dlg a { color: var(--fg); font-weight: 500; text-decoration: underline; text-decoration-color: var(--work); text-decoration-thickness: 1.5px; text-underline-offset: 3px; }
#dlg a:hover, #dlg a:focus-visible { color: var(--work); }
.card .next b { font-weight: 600; color: var(--muted-fg); font-size: 11px; text-transform: uppercase; letter-spacing: .05em; margin-right: 4px; }
.card-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--s2); color: var(--muted-fg); font-size: 12px; }
.space-tag { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600; color: var(--muted-fg); border: 0; background: none; padding: 2px 0; cursor: pointer; white-space: nowrap; }
.space-tag:hover { color: var(--fg); }

.discover { margin-top: var(--s3); padding: var(--s3); border-radius: var(--radius); border: 1px dashed var(--border); display: grid; gap: var(--s2); }
.discover .row { grid-template-columns: auto minmax(0, 1fr) auto; }

/* ---------- outstanding ---------- */
.filters { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: var(--s2); }
.group + .group { margin-top: var(--s3); }
.gitlab-readonly details.group > summary { cursor: pointer; padding: 4px 0; font-weight: 600; }
.gitlab-readonly details.group > details { margin-inline-start: var(--s4); }
.gitlab-readonly a[data-act=gitlab-open] { color: var(--fg); text-decoration-color: var(--work); text-underline-offset: 3px; }
.group-head { display: flex; align-items: center; gap: var(--s2); padding: 0 var(--s1) 4px; font-size: 12px; font-weight: 650; color: var(--fg); }
.group-head .n { color: var(--muted-fg); font-weight: 500; }
.add-inline { display: flex; gap: var(--s2); padding: 4px var(--s1); }
.add-inline input { flex: 1; min-width: 0; border: 0; border-bottom: 1px dashed var(--border); background: transparent; padding: 4px 0; outline: 0; }
.add-inline input:focus { border-bottom-color: var(--ring); }

/* ---------- customize ---------- */
.customizing .widget { outline: 1px dashed color-mix(in srgb, var(--ring) 70%, transparent); outline-offset: 3px; }
.hidden-bar { display: flex; flex-wrap: wrap; gap: var(--s2); align-items: center; color: var(--muted-fg); }

/* ---------- dialog ---------- */
dialog {
  border: 1px solid var(--border); border-radius: calc(var(--radius) + 6px); background: var(--card); color: var(--card-fg);
  padding: 0; width: min(480px, calc(100vw - 24px)); box-shadow: 0 24px 64px -16px rgb(0 0 0 / .45);
}
dialog::backdrop { background: rgb(0 0 0 / .45); }
#ask { padding: var(--s4); }
#ask-message { margin: 0 0 var(--s3); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 50vh; overflow: auto; }
dialog[open] { animation: pop .2s var(--ease); }
@keyframes pop { from { opacity: 0; transform: translateY(6px) scale(.98); } }
dialog form { display: grid; gap: var(--s3); padding: var(--s4); }
dialog h2 { margin: 0; font-size: 16px; font-weight: 650; }
.field { display: grid; gap: 4px; }
.field label { font-size: 12px; font-weight: 600; color: var(--muted-fg); }
.field input, .field select { min-height: 34px; }
.field textarea { min-height: 72px; padding: 8px; resize: vertical; }
.fields-2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3); }
.dialog-foot { display: flex; justify-content: space-between; gap: var(--s2); padding-top: var(--s2); }
.dialog-foot .right { display: flex; gap: var(--s2); margin-left: auto; }
.btn.danger { color: var(--danger); }

/* ---------- toast / status ---------- */
.toast {
  position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 50;
  background: var(--primary); color: var(--primary-fg); padding: 8px 14px; border-radius: 10px; font-size: 12.5px;
  box-shadow: 0 10px 30px -10px rgb(0 0 0 / .5); max-width: calc(100vw - 32px);
  animation: pop .2s var(--ease);
}
.banner { padding: var(--s2) var(--s3); border-radius: var(--radius); background: var(--muted); color: var(--muted-fg); font-size: 12px; }
.skeleton { height: 120px; border-radius: calc(var(--radius) + 4px); background: linear-gradient(90deg, var(--muted), var(--accent), var(--muted)); background-size: 200% 100%; animation: shimmer 1.2s linear infinite; }
@keyframes shimmer { to { background-position: -200% 0; } }

/* Project card title: opens the project page. */
.card h3 .title-link { all: unset; cursor: pointer; border-radius: 4px; }
.card h3 .title-link:hover { text-decoration: underline; text-decoration-color: var(--work); text-underline-offset: 3px; }
.card h3 .title-link:focus-visible { outline: 2px solid var(--work); outline-offset: 2px; }

/* Project page */
/* Sizing comes from body.full, like the full dashboard; every card spans the grid. */
body.project #top:empty { display: none; }
.project-page > .widget, .project-page > .banner { grid-column: 1 / -1; }
#project-tasks > summary { cursor: pointer; list-style: none; }
#project-tasks > summary::-webkit-details-marker { display: none; }
#project-tasks:not([open]) > summary { margin-bottom: 0; }
#project-tasks .chev { color: var(--muted-fg); display: grid; transition: transform .15s var(--ease); }
#project-tasks:not([open]) .chev { transform: rotate(-90deg); }
.project-head { display: grid; gap: var(--s2); }
.phase-plan, .phase-plan ol { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2); }
.phase-plan ol { padding: 0; margin: 0; list-style-position: inside; }
.phase-plan li { color: var(--muted-fg); font-size: 13px; overflow-wrap: anywhere; }
.phase-plan li[aria-current] { color: var(--fg); font-weight: 600; }
.closed-epics > summary { cursor: pointer; color: var(--muted-fg); font-size: 12px; font-weight: 600; }
.phase-plan .closed-epics[open] { flex-basis: 100%; }
.phase-plan .closed-epics ul { display: flex; flex-wrap: wrap; gap: var(--s2); padding: 0; margin: 4px 0 0; list-style: none; }
#project-tasks .closed-epics { margin-top: var(--s3); padding: 0 var(--s1); }
#project-tasks .closed-epics .list { margin-top: 4px; }
.closed-tag { color: var(--muted-fg); font-size: 11px; font-weight: 500; }
#phase-rows { display: grid; gap: var(--s2); }
.phase-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; align-items: center; gap: var(--s1); }
.phase-row label { display: inline-flex; align-items: center; font-size: 12px; }
.phase-row:first-child [data-phase-up] { visibility: hidden; }
.project-head .eyebrow { display: flex; align-items: center; gap: 6px; }
.project-head .goal { margin: 4px 0 0; color: var(--muted-fg); max-width: 70ch; }
.project-head .tools { align-items: center; gap: var(--s2); }
.project-head .links { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s3); font-size: 13px; }
.project-head a, .project-page a:not(.t) { color: var(--fg); font-weight: 500; text-decoration: underline; text-decoration-color: var(--work); text-decoration-thickness: 1.5px; text-underline-offset: 3px; }
.project-head a:hover, .project-head a:focus-visible, .project-page a:not(.t):hover, .project-page a:not(.t):focus-visible { color: var(--work); }.project-features { display: grid; gap: var(--s4); }
table.features { width: 100%; border-collapse: collapse; font-size: 13px; }
table.features caption { text-align: left; padding-bottom: var(--s2); font-weight: 650; font-size: 14px; }
table.features .group-note { font-weight: 400; color: var(--muted-fg); font-size: 12.5px; margin-left: var(--s2); }
table.features th { text-align: left; font-size: 11px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted-fg); font-weight: 600; padding: 6px 8px; border-bottom: 1px solid var(--border); }
table.features td { padding: 8px; vertical-align: top; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); overflow-wrap: anywhere; }
table.features td.name { width: 26%; font-weight: 550; }
table.features td.mr, table.features td.issue, table.features td.agent { white-space: nowrap; }
table.features td.actions { text-align: right; white-space: nowrap; }
table.features td.actions .btn + .btn { margin-left: var(--s1); }
table.features td.work code { font-family: var(--mono); font-size: 12px; background: var(--muted); padding: 1px 5px; border-radius: 4px; }
table.features .sub { color: var(--muted-fg); font-size: 12px; }
table.features td.agent.working { color: var(--home); font-weight: 600; }
table.features tr.done td { color: var(--muted-fg); }
table.features tr.done td.name { text-decoration: line-through; text-decoration-color: var(--muted-fg); }
table.features tr.needs-you td { background: color-mix(in srgb, var(--warn) 9%, transparent); }
table.features tr.needs-you td:first-child { box-shadow: inset 3px 0 0 var(--warn); }
table.features tr.needs-you td.agent { color: var(--warn); font-weight: 650; }
.wiki-behind { display: inline-block; margin-left: var(--s1); padding: 0 6px; border-radius: 999px; font-size: 11px; font-weight: 600; line-height: 18px; color: var(--warn); border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); background: color-mix(in srgb, var(--warn) 10%, transparent); cursor: help; text-decoration: none; }
.project-head .live.needs-you { color: var(--warn); }
fieldset.choices { border: 0; margin: 0; padding: 0; display: grid; gap: var(--s2); }
fieldset.choices legend { padding: 0; margin-bottom: var(--s2); color: var(--muted-fg); font-size: 12px; font-weight: 600; }
fieldset.choices label { display: flex; align-items: center; gap: var(--s2); }
fieldset.repos { border: 1px solid var(--border); border-radius: 8px; margin: 0; padding: var(--s2) var(--s3) var(--s3); display: grid; gap: var(--s2); }
fieldset.repos legend { padding: 0 var(--s1); color: var(--muted-fg); font-size: 12px; font-weight: 600; }
#repo-rows { display: grid; gap: var(--s2); }
.repo-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto; gap: var(--s2); align-items: center; }
.repo-row select, .repo-row input { min-height: 34px; }
@media (max-width: 640px) { .repo-row { grid-template-columns: 1fr; } }
@media (max-width: 640px) {
  body.project .shell { padding: var(--s4); }
  table.features thead { display: none; }
  /* Rows become wrapped lines: the feature name, then its work, then the rest; nothing scrolls sideways. */
  table.features tr { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px var(--s3); padding: 8px 4px; border-bottom: 1px solid var(--border); }
  table.features td { border: 0; padding: 0; width: auto !important; white-space: normal; background: none !important; }
  table.features td.name, table.features td.work { flex: 1 0 100%; }
  table.features td.actions { flex: 1 0 100%; text-align: left; }
  table.features tr.needs-you { background: color-mix(in srgb, var(--warn) 9%, transparent); box-shadow: inset 3px 0 0 var(--warn); }
  table.features tr.needs-you td:first-child { box-shadow: none; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
`
