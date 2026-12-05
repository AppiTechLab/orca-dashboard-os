export type FeatureState = '💡' | '🔧' | '🔀' | '🚀'
export type Feature = { state: FeatureState | null; name: string; url: string | null; description: string; branch: string | null; issueUrl: string | null; issueLabel: string | null; done: boolean }
export type FeatureGroup = { title: string; note: string | null; noteUrl: string | null; features: Feature[] }
export function parseFeatures(markdown: string): FeatureGroup[]
export type FeaturesResult = { page: string | null; title: string | null; groups: FeatureGroup[]; fetchedAt: number | null; stale: boolean; error: string | null; needsToken: boolean }
export function loadFeatures(
  dir: string | undefined,
  project: { id: string; name?: string; featuresPage?: string | null; wikiPages?: unknown },
  opts?: { fetcher?: typeof fetch; env?: Record<string, string | undefined>; now?: () => number }
): Promise<FeaturesResult>
