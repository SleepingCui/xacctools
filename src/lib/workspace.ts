import {
  JUDGEMENT_ORDER,
  isPlainObject,
  keysForMode,
  type JudgementCounts,
  type JudgementKey,
  type XaccSolver,
} from './xacc'

export type View = 'forward' | 'reverse' | 'equivalents' | 'settings'
export type Mode = 'normal' | 'xperfect'
export type CountDraft = Partial<Record<JudgementKey, string>>

export interface SolverForm {
  total: string
  target: string
  fixed: Partial<Record<JudgementKey, string>>
}

export interface EquivalentForm extends SolverForm {
  maxSolutions: string
}

export interface Workspace {
  view: View
  mode: Mode
  solver: XaccSolver
  forward: Record<Mode, CountDraft>
  reverse: Record<Mode, SolverForm>
  equivalents: Record<Mode, EquivalentForm>
}

export const WORKSPACE_KEY = 'xacc-web:workspace:v3'
export const MODEL_KEY = 'xacc-web:model:v1'
export const VIEWS: readonly View[] = ['forward', 'reverse', 'equivalents', 'settings']
export const SOLVERS: readonly XaccSolver[] = ['automatic', 'exact_dp', 'branch_and_bound', 'legacy_map_dp']

function solverForm(): SolverForm {
  return { total: '', target: '', fixed: {} }
}

function equivalentForm(): EquivalentForm {
  return { ...solverForm(), maxSolutions: '64' }
}

export function defaultWorkspace(): Workspace {
  return {
    view: 'forward',
    mode: 'normal',
    solver: 'automatic',
    forward: { normal: {}, xperfect: {} },
    reverse: { normal: solverForm(), xperfect: solverForm() },
    equivalents: { normal: equivalentForm(), xperfect: equivalentForm() },
  }
}

function copyStringFields(
  source: unknown,
  target: CountDraft,
  keys: readonly JudgementKey[] = JUDGEMENT_ORDER,
): void {
  if (!isPlainObject(source)) return
  for (const key of keys) {
    if (typeof source[key] === 'string') target[key] = source[key]
  }
}

function readSolverForm(source: unknown, target: SolverForm, keys: readonly JudgementKey[]): void {
  if (!isPlainObject(source)) return
  if (typeof source.total === 'string') target.total = source.total
  if (typeof source.target === 'string') target.target = source.target
  if (isPlainObject(source.fixed)) copyStringFields(source.fixed, target.fixed, keys)
}

/** 从受损或旧版的本地数据恢复，只接受已知字段，其余回退到默认。 */
export function normalizeWorkspace(value: unknown): Workspace {
  const base = defaultWorkspace()
  if (!isPlainObject(value)) return base
  if (typeof value.view === 'string' && (VIEWS as readonly string[]).includes(value.view)) {
    base.view = value.view as View
  }
  if (value.mode === 'normal' || value.mode === 'xperfect') base.mode = value.mode
  if (typeof value.solver === 'string' && (SOLVERS as readonly string[]).includes(value.solver)) {
    base.solver = value.solver as XaccSolver
  }
  for (const mode of ['normal', 'xperfect'] as const) {
    const keys = keysForMode(mode === 'xperfect')
    if (isPlainObject(value.forward) && isPlainObject(value.forward[mode])) {
      // 用户主动清空时保存的是空对象，不能回退到预置数据。
      base.forward[mode] = {}
      copyStringFields(value.forward[mode], base.forward[mode], keys)
    }
    if (isPlainObject(value.reverse)) readSolverForm(value.reverse[mode], base.reverse[mode], keys)
    if (isPlainObject(value.equivalents)) {
      readSolverForm(value.equivalents[mode], base.equivalents[mode], keys)
      const max = value.equivalents[mode]
      if (isPlainObject(max) && typeof max.maxSolutions === 'string') {
        base.equivalents[mode].maxSolutions = max.maxSolutions
      }
    }
  }
  return base
}

export function loadWorkspace(): Workspace {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_KEY)
    return raw === null ? defaultWorkspace() : normalizeWorkspace(JSON.parse(raw) as unknown)
  } catch {
    return defaultWorkspace()
  }
}

export function saveWorkspace(workspace: Workspace): void {
  try {
    window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspace))
  } catch {
    // 隐私模式或存储已满：计算仍可正常进行，只是不持久化。
  }
}

/** 正算的数量输入，留空按 0 计。 */
export function countDraftToCounts(draft: CountDraft, keys: readonly JudgementKey[]): JudgementCounts {
  const counts: JudgementCounts = {}
  for (const key of keys) {
    const value = Number((draft[key] ?? '').trim() || '0')
    if (Number.isSafeInteger(value) && value > 0) counts[key] = value
  }
  return counts
}
