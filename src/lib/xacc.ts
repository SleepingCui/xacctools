// XACC 模型、输入解析与格式化。
// 规则与整数单位来自 tuftools（MIT License，Copyright (c) 2026 sleepingcui）。

import { translate, type Locale } from './i18n'

export const JUDGEMENT_ORDER = [
  'perfect',
  'failMiss',
  'tooEarly',
  'early',
  'late',
  'ePerfect',
  'lPerfect',
  '+perfect',
  'xperfect',
  '-perfect',
] as const

export type JudgementKey = (typeof JUDGEMENT_ORDER)[number]
export type JudgementWeights = Record<JudgementKey, number>
export type JudgementCounts = Partial<Record<JudgementKey, number>>

export const NORMAL_KEYS: readonly JudgementKey[] = [
  'failMiss',
  'tooEarly',
  'early',
  'ePerfect',
  'perfect',
  'lPerfect',
  'late',
]

export const XPERFECT_KEYS: readonly JudgementKey[] = [
  'failMiss',
  'tooEarly',
  'early',
  'ePerfect',
  '+perfect',
  'xperfect',
  '-perfect',
  'lPerfect',
  'late',
]

export const SCORE_SCALE = 1000
export const MAX_TARGET_DECIMALS = 6
export const MAX_SAFE_INT = Number.MAX_SAFE_INTEGER
const UPSTREAM_COST_CAP = 9_000_000_000_000_000

/** XACC 的判定权重是游戏规则，不允许在界面中修改。 */
export const WEIGHT_UNITS: JudgementWeights = {
  perfect: 1000,
  failMiss: 0,
  tooEarly: 200,
  early: 400,
  late: 400,
  ePerfect: 750,
  lPerfect: 750,
  '+perfect': 1000,
  xperfect: 1000,
  '-perfect': 1000,
}

/** 默认难度系数（cost units），与 tuftools 的默认值一致。 */
export const DEFAULT_COST_UNITS: JudgementWeights = {
  perfect: 0,
  failMiss: 1000,
  tooEarly: 1500,
  early: 50000,
  late: 50000,
  ePerfect: 50000,
  lPerfect: 50000,
  '+perfect': 10000,
  xperfect: 0,
  '-perfect': 10000,
}

export const DEFAULT_COST_SCALE = 1000
export const DEFAULT_MAX_NODES = 20_000_000
export const DEFAULT_MAX_DP_CELLS = 8_000_000
export const DEFAULT_MAX_SECONDS = 5
export const MAX_DP_CELLS_LIMIT = 20_000_000

export const KEY_LABELS: Record<JudgementKey, { name: string }> = {
  perfect: { name: 'Perfect' },
  failMiss: { name: 'Fail / Miss' },
  tooEarly: { name: 'Too Early' },
  early: { name: 'Early' },
  late: { name: 'Late' },
  ePerfect: { name: 'E-Perfect' },
  lPerfect: { name: 'L-Perfect' },
  '+perfect': { name: '+Perfect' },
  xperfect: { name: 'XPerfect' },
  '-perfect': { name: '-Perfect' },
}

export interface XaccModel {
  costScale: number
  costUnits: JudgementWeights
  maxNodes: number
  maxDpCells: number
  maxSeconds: number
}

export interface XaccTarget {
  numerator: number
  decimals: number
}

export type XaccSolver = 'automatic' | 'exact_dp' | 'branch_and_bound' | 'legacy_map_dp'

export interface XaccReverseOptions {
  solver: XaccSolver
  maxNodes: number
  maxDpCells: number
  maxSeconds: number
}

export interface ReverseInput {
  model: XaccModel
  target: XaccTarget
  total: number
  fixed: JudgementCounts
  xperfect: boolean
  options: XaccReverseOptions
}

export type XaccStatus = 'ok' | 'invalid_input' | 'out_of_range' | 'unreachable' | 'budget_exhausted'

export interface XaccReverseResult {
  status: XaccStatus
  message: string
  counts: JudgementCounts
  scoreUnits: number
  distanceUnits: number
  costUnits: number
  actualAcc: number
  exact: boolean
  optimal: boolean
  solver: XaccSolver
  nodes: number
  pruned: number
  incumbentUpdates: number
  states: number
  cells: number
  elapsedMs: number
  note: string
}

export interface XaccEquivalentResult {
  status: XaccStatus
  message: string
  solutions: JudgementCounts[]
  truncated: boolean
  scoreUnits: number
  distanceUnits: number
  costUnits: number
  actualAcc: number
  elapsedMs: number
}

export function keysForMode(xperfect: boolean): readonly JudgementKey[] {
  return xperfect ? XPERFECT_KEYS : NORMAL_KEYS
}

export function isJudgementKey(value: string): value is JudgementKey {
  return (JUDGEMENT_ORDER as readonly string[]).includes(value)
}

export function createDefaultModel(): XaccModel {
  return {
    costScale: DEFAULT_COST_SCALE,
    costUnits: { ...DEFAULT_COST_UNITS },
    maxNodes: DEFAULT_MAX_NODES,
    maxDpCells: DEFAULT_MAX_DP_CELLS,
    maxSeconds: DEFAULT_MAX_SECONDS,
  }
}

export function cloneModel(model: XaccModel): XaccModel {
  return { ...model, costUnits: { ...model.costUnits } }
}

export function optionsFor(model: XaccModel, solver: XaccSolver): XaccReverseOptions {
  return {
    solver,
    maxNodes: model.maxNodes,
    maxDpCells: model.maxDpCells,
    maxSeconds: model.maxSeconds,
  }
}

export function solverLabel(solver: XaccSolver, locale: Locale = 'cn'): string {
  switch (solver) {
    case 'automatic':
      return translate(locale, 'solver.automatic')
    case 'exact_dp':
      return translate(locale, 'solver.exact_dp')
    case 'branch_and_bound':
      return translate(locale, 'solver.branch_and_bound')
    case 'legacy_map_dp':
      return translate(locale, 'solver.legacy_map_dp')
  }
}

export function statusLabel(status: XaccStatus, locale: Locale = 'cn'): string {
  switch (status) {
    case 'ok':
      return translate(locale, 'status.ok')
    case 'invalid_input':
      return translate(locale, 'status.invalid_input')
    case 'out_of_range':
      return translate(locale, 'status.out_of_range')
    case 'unreachable':
      return translate(locale, 'status.unreachable')
    case 'budget_exhausted':
      return translate(locale, 'status.budget_exhausted')
  }
}

/** 识别 localStorage 里的模型；损坏的字段回退到默认值。 */
export function normalizeModel(value: unknown): XaccModel {
  const fallback = createDefaultModel()
  if (!isPlainObject(value)) return fallback
  const costScale = value.costScale
  const maxNodes = value.maxNodes
  const maxDpCells = value.maxDpCells
  const maxSeconds = value.maxSeconds
  const costUnits = value.costUnits
  if (
    !Number.isSafeInteger(costScale) ||
    (costScale as number) <= 0 ||
    (costScale as number) > 1_000_000 ||
    !Number.isSafeInteger(maxNodes) ||
    (maxNodes as number) <= 0 ||
    !Number.isSafeInteger(maxDpCells) ||
    (maxDpCells as number) <= 0 ||
    (maxDpCells as number) > MAX_DP_CELLS_LIMIT ||
    typeof maxSeconds !== 'number' ||
    !Number.isFinite(maxSeconds) ||
    maxSeconds <= 0 ||
    maxSeconds > 86400 ||
    !isPlainObject(costUnits)
  ) {
    return fallback
  }
  const units: JudgementWeights = { ...fallback.costUnits }
  for (const key of JUDGEMENT_ORDER) {
    const candidate = costUnits[key]
    if (
      !Number.isSafeInteger(candidate) ||
      (candidate as number) < 0 ||
      (candidate as number) > UPSTREAM_COST_CAP
    ) {
      return fallback
    }
    units[key] = candidate as number
  }
  return {
    costScale: costScale as number,
    costUnits: units,
    maxNodes: maxNodes as number,
    maxDpCells: maxDpCells as number,
    maxSeconds,
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function modelWeight(key: JudgementKey): number {
  return WEIGHT_UNITS[key]
}

export function modelCost(model: XaccModel, key: JudgementKey): number {
  return model.costUnits[key]
}

// ----------------------------------------------------------- safe integers ---

export function safeAdd(a: number, b: number): number | null {
  const value = a + b
  return Number.isSafeInteger(value) ? value : null
}

export function safeSub(a: number, b: number): number | null {
  const value = a - b
  return Number.isSafeInteger(value) ? value : null
}

export function safeMul(a: number, b: number): number | null {
  const value = a * b
  return Number.isSafeInteger(value) ? value : null
}

export function floorDivAny(a: number, b: number): number {
  if (b === 0) return 0
  let quotient = Math.trunc(a / b)
  const remainder = a % b
  if (remainder !== 0 && (remainder < 0) !== (b < 0)) quotient -= 1
  return quotient
}

export function ceilDivAny(a: number, b: number): number {
  if (b === 0) return 0
  let quotient = Math.trunc(a / b)
  const remainder = a % b
  if (remainder !== 0 && (remainder < 0) === (b < 0)) quotient += 1
  return quotient
}

export function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y !== 0) {
    const remainder = x % y
    x = y
    y = remainder
  }
  return x
}

export function roundHalfAwayFromZero(value: number): number {
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5)
}

// ------------------------------------------------------------ target/input ---

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

export function parseUnsignedInteger(
  text: string,
  label: string,
  locale: Locale = 'cn',
): ParseResult<number> {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: false, error: translate(locale, 'err.empty', { label }) }
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: translate(locale, 'err.unsigned', { label }) }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value)) return { ok: false, error: translate(locale, 'err.tooLarge', { label }) }
  return { ok: true, value }
}

/** 留空按 0 计。 */
export function parseCountField(text: string, label: string, locale: Locale = 'cn'): ParseResult<number> {
  if (text.trim() === '') return { ok: true, value: 0 }
  return parseUnsignedInteger(text, label, locale)
}

/** 反推的固定数量：留空 = 未固定；0 = 明确固定为 0。 */
export function parseFixedField(
  text: string,
  label: string,
  locale: Locale = 'cn',
): ParseResult<number | undefined> {
  if (text.trim() === '') return { ok: true, value: undefined }
  return parseUnsignedInteger(text, label, locale)
}

export function parsePositiveInteger(
  text: string,
  label: string,
  locale: Locale = 'cn',
): ParseResult<number> {
  const parsed = parseUnsignedInteger(text, label, locale)
  if (!parsed.ok) return parsed
  if (parsed.value <= 0) return { ok: false, error: translate(locale, 'err.positive', { label }) }
  return parsed
}

export function parseTarget(text: string, locale: Locale = 'cn'): ParseResult<XaccTarget> {
  let value = text.trim()
  if (value.endsWith('%')) value = value.slice(0, -1).trim()
  if (value === '') return { ok: false, error: translate(locale, 'err.target.empty') }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) {
    return { ok: false, error: translate(locale, 'err.target.number', { text }) }
  }
  const [whole, fraction = ''] = value.split('.')
  if (fraction.length > MAX_TARGET_DECIMALS) {
    return {
      ok: false,
      error: translate(locale, 'err.target.decimals', { max: MAX_TARGET_DECIMALS }),
    }
  }
  const digits = `${whole.replace(/^0+/, '') || '0'}${fraction}`
  const numerator = Number(digits)
  const limit = 100 * 10 ** fraction.length
  if (!Number.isSafeInteger(numerator) || numerator > limit) {
    return { ok: false, error: translate(locale, 'err.target.range', { text }) }
  }
  return { ok: true, value: { numerator, decimals: fraction.length } }
}

export function targetUnits(target: XaccTarget, total: number): number | null {
  const denominator = 100 * 10 ** target.decimals
  const base = safeMul(target.numerator, total)
  if (base === null) return null
  const scaled = safeMul(base, SCORE_SCALE)
  if (scaled === null) return null
  // 目标单位四舍五入（输入非负，等价于 half-up）。
  const quotient = Math.floor(scaled / denominator)
  const remainder = scaled % denominator
  return remainder * 2 >= denominator ? quotient + 1 : quotient
}

export function targetWindow(
  target: XaccTarget,
  total: number,
  locale: Locale = 'cn',
): { low: number; high: number } | { error: string } {
  if (total < 0) return { error: translate(locale, 'err.window.negative') }
  const denominator = 200 * 10 ** target.decimals
  const base = safeMul(total, SCORE_SCALE)
  if (base === null) return { error: translate(locale, 'err.window.overflowWeight') }
  const lowProduct = safeMul(2 * target.numerator - 1, base)
  const highProduct = safeMul(2 * target.numerator + 1, base)
  if (lowProduct === null || highProduct === null) {
    return { error: translate(locale, 'err.window.overflowTarget') }
  }
  const low = Math.max(0, ceilDivAny(lowProduct, denominator))
  const high = ceilDivAny(highProduct, denominator) - 1
  if (high < low) return { error: translate(locale, 'err.window.noRange') }
  return { low, high }
}

// -------------------------------------------------------------- formatting ---

export function accPercent(scoreUnits: number, total: number): number {
  if (total <= 0) return 0
  return (100 * scoreUnits) / (total * SCORE_SCALE)
}

export function trimFixed(value: number, digits: number): string {
  return value
    .toFixed(digits)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')
}

export function decimalPlacesOf(text: string): number {
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : text.length - dot - 1
}

/** JSON 接口同款显示：最多 6 位；不足目标要求的位数时用 0 补齐。 */
export function formatAchievedAcc(value: number, targetDecimals: number): string {
  const short = trimFixed(value, 6)
  if (decimalPlacesOf(short) < targetDecimals) return value.toFixed(targetDecimals)
  return short
}

export function formatForwardAcc(scoreUnits: number, total: number): string {
  return trimFixed(accPercent(scoreUnits, total), 6)
}

export function formatScore(scoreUnits: number): string {
  return trimFixed(scoreUnits / SCORE_SCALE, 3)
}

export function formatTargetText(target: XaccTarget): string {
  const scale = 10 ** target.decimals
  if (target.decimals === 0) return String(target.numerator)
  return `${Math.floor(target.numerator / scale)}.${String(target.numerator % scale).padStart(target.decimals, '0')}`
}

export function formatCostUnits(units: number, scale: number): string {
  if (scale <= 0) return '0'
  return trimFixed(units / scale, Math.min(9, Math.max(3, Math.ceil(Math.log10(scale + 1)) + 1)))
}

export function formatWeight(key: JudgementKey): string {
  const value = WEIGHT_UNITS[key] / SCORE_SCALE
  return value.toFixed(2)
}

export function formatPercentShare(count: number, total: number): string {
  if (total <= 0 || count <= 0) return '0%'
  const percent = (count * 100) / total
  if (percent >= 10) return `${percent.toFixed(1)}%`
  if (percent >= 1) return `${percent.toFixed(2)}%`
  return `${percent.toFixed(3)}%`
}

export function formatInteger(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value)
}

/** 配置里的十进制数字 → cost units；仅接受可精确表示的数。 */
export function parseCostUnits(text: string, scale: number, locale: Locale = 'cn'): ParseResult<number> {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: false, error: translate(locale, 'err.cost.empty') }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
    return { ok: false, error: translate(locale, 'err.cost.decimal', { text }) }
  }
  const [wholeRaw, fractionRaw = ''] = trimmed.split('.')
  const whole = wholeRaw === '' ? '0' : wholeRaw
  const digits = `${whole}${fractionRaw}`.replace(/^0+(?=\d)/, '')
  try {
    const numerator = BigInt(digits === '' ? '0' : digits)
    const denominator = 10n ** BigInt(fractionRaw.length)
    const scaled = numerator * BigInt(scale)
    if (scaled % denominator !== 0n) {
      return { ok: false, error: translate(locale, 'err.cost.precise', { scale, text }) }
    }
    const units = scaled / denominator
    if (units > BigInt(UPSTREAM_COST_CAP)) {
      return { ok: false, error: translate(locale, 'err.cost.large', { text }) }
    }
    return { ok: true, value: Number(units) }
  } catch {
    return { ok: false, error: translate(locale, 'err.cost.parse', { text }) }
  }
}

/**
 * 修改 costScale 时保持显示值不变（与上游一致）：按比例缩放并四舍五入。
 * 返回缩放后的 units 以及是否发生了取整。
 */
export function rescaleCostUnits(
  costUnits: JudgementWeights,
  oldScale: number,
  newScale: number,
): { units: JudgementWeights; rounded: boolean } {
  const units = { ...costUnits }
  if (oldScale === newScale) return { units, rounded: false }
  let rounded = false
  for (const key of JUDGEMENT_ORDER) {
    const numerator = BigInt(costUnits[key]) * BigInt(newScale)
    const denominator = BigInt(oldScale)
    if (numerator % denominator !== 0n) rounded = true
    let scaled = (numerator * 2n + denominator) / (denominator * 2n) // half-up（非负）
    if (scaled > BigInt(UPSTREAM_COST_CAP)) {
      scaled = BigInt(UPSTREAM_COST_CAP)
      rounded = true
    }
    units[key] = Number(scaled)
  }
  return { units, rounded }
}
