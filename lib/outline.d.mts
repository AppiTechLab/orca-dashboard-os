export type FeatureState = '💡' | '🔧' | '🔀' | '🚀'
export type Feature = { state: FeatureState | null; name: string; url: string | null; description: string; issueUrl: string | null; issueLabel: string | null; done: boolean }
export type FeatureGroup = { title: string; note: string | null; noteUrl: string | null; features: Feature[] }
export function parseFeatures(markdown: string): FeatureGroup[]
