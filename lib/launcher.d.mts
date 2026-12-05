export function launcherFileName(project: { id: string; name: string }): string
export function launcherText(project: { id: string }): string
export function projectIdFromLauncher(text: unknown): string | null
