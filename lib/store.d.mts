// Types for store.mjs, enough for the worker and UI to type-check.
export const FILE_NAME: string
export const LAUNCHER_NAME: string
export const TASK_STATUSES: string[]
export const PRIORITIES: string[]
export function resolveDir(dir?: string): string
export function dataPath(dir?: string): string
export function read(dir?: string): any
export function ensure(dir?: string): { root: string; file: string; launcher: string }
export function apply(dir: string | undefined, op: string, args?: Record<string, unknown>): { result: any; data: any }
export function brief(data: any, opts?: { space?: string }): any
export function spaceOf(data: any, item: any): string | null
export function normalize(raw: unknown): any

export function mutate(dir: string | undefined, fn: (data: any) => any): { result: any; data: any }
export const ops: Record<string, (data: any, args: any) => any>
export function findProject(data: any, ref: string): any
export function findSpace(data: any, ref: string): string | null
export function emptyData(): any
export function ensureProjectLauncher(dir: string | undefined, project: { id: string; name: string }): string
export function ensureWorkspaceLauncher(root: string, project: { id: string; name: string }): string
export function projectIdFromLauncher(text: unknown): string | null
