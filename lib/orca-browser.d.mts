export function openGitlabInOrca(value: string, origins: string[], path: string | null | undefined): Promise<{ opened: true; reused: boolean }>
export function wikiLinkUrl(value: unknown): string | null
export function orcaCli(env?: Record<string, string | undefined>, execPath?: string, exists?: (file: string) => boolean): string
export function cliEnv(env?: Record<string, string | undefined>): Record<string, string | undefined>
export function openWikiInOrca(value: unknown, workspacePath: string | null | undefined, run?: (args: string[]) => Promise<string>): Promise<{ opened: true; reused: boolean }>
