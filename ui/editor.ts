// Dashboard tabs: Orca opens .orcadash launchers in this editor, in the main area. The launcher
// holds no data. Dashboard.orcadash opens the full dashboard; a projects/<name>.orcadash
// launcher names a project and opens that project's page. Neither file is ever edited.
import { start } from './app'
import { projectIdFromLauncher } from '../lib/launcher.mjs'

async function boot() {
  let projectId: string | null = null
  try {
    const doc = await orca.document?.get()
    if (doc?.content.kind === 'text') projectId = projectIdFromLauncher(doc.content.text)
  } catch {
    // No document (older Orca): show the full dashboard.
  }
  start(projectId ? 'project' : 'full', projectId ? { projectId } : {})
}

void boot()
