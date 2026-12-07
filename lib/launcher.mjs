// Project page launchers: one small file per project that Orca opens in the dashboard editor.
// Pure helpers (no Node imports) so the editor frame can read a launcher too.

const FIRST_LINE = /^project: (\S+)\s*$/m

/** `<slug>-<last 6 of id>.orcadash`: readable in Orca's tab, unique per project, safe on every OS. */
export function launcherFileName(project) {
  const slug = String(project.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project'
  const tail = String(project.id).replace(/[^A-Za-z0-9]/g, '').slice(-6).toLowerCase()
  return `${slug}-${tail}.orcadash`
}

export function launcherText(project) {
  return `project: ${project.id}\nDashboard OS project page launcher. Orca opens this file as the project page.\n`
}

/** The project id a launcher names, or null for the full-dashboard launcher or anything else. */
export function projectIdFromLauncher(text) {
  if (typeof text !== 'string') return null
  const first = text.split(/\r?\n/, 1)[0]
  const match = FIRST_LINE.exec(first)
  return match ? match[1] : null
}
