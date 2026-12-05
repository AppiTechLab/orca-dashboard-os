export function wikiPageUrl(value: unknown): string | null
export function wikiSearchUrl(name: string): string
export function pinnedWikiPages(values: unknown): string[]
export function projectWikiPages(pins: unknown, tasks: { gitlab?: { description?: string }; notes?: string }[]): { url: string; title: string }[]
