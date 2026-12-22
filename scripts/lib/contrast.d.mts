export interface PairResult {
  theme: 'light' | 'dark'
  fg: string
  bg: string
  min: number
  why: string
  ratio: number
  fgHex: string
  bgHex: string
  ok: boolean
}
export function parseCss(css: string): unknown[]
export function themeVars(rules: unknown[], theme: 'light' | 'dark', set?: TripSet): Record<string, string>
export type TripSet = 'cool' | 'wide'
export function cascadeVars(rules: unknown[], page: { system: 'light' | 'dark'; root?: '' | 'light' | 'dark'; set?: TripSet }): Record<string, string>
export const TRIP_SETS: TripSet[]
export interface TileNear {
  tile: string
  token: string
  distance: number
}
export interface TileSummary {
  set: TripSet
  theme: 'light' | 'dark'
  pair: { a: string; b: string; distance: number }
  taken: TileNear
  excepted: TileNear | null
}
export interface TileFailure {
  set: TripSet
  theme: 'light' | 'dark'
  what: string
  value: number
  min: number
}
export function checkTripTiles(indexCss: string, tilesCss: string): { failures: TileFailure[]; summary: TileSummary[] }
export function describeTripTiles(summary: TileSummary[]): string[]
export function resolveColor(expr: string, vars: Record<string, string>): number[]
export function ratio(fg: number[], bg: number[]): number
export function hslToRgb(h: number, s: number, l: number): number[]
export function toHex(rgb: number[]): string
export function tokenPairs(): { fg: string; bg: string; min: number; why: string }[]
export function evaluate(
  css: string,
  overrides?: { light?: Record<string, string>; dark?: Record<string, string> }
): { results: PairResult[]; failures: PairResult[] }
export function deltaE(rgb1: readonly number[], rgb2: readonly number[]): number
