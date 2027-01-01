import {
  KEY_LABELS,
  cloneModel,
  keysForMode,
  optionsFor,
  parseFixedField,
  parsePositiveInteger,
  parseTarget,
  parseUnsignedInteger,
  type JudgementCounts,
  type JudgementKey,
  type ReverseInput,
  type XaccModel,
  type XaccSolver,
  type XaccTarget,
} from './xacc'
import type { Mode, SolverForm } from './workspace'
import { translate, type Locale } from './i18n'

export type FormErrorKey = 'total' | 'target' | 'fixed' | 'maxSolutions' | `fixed:${JudgementKey}`

export interface SolverFormCheck {
  /** 仅在全部输入有效时为非 null。 */
  input: ReverseInput | null
  errors: Partial<Record<FormErrorKey, string>>
  total: number | null
  target: XaccTarget | null
  fixed: JudgementCounts
  fixedSum: number
  freeNotes: number
}

export function validateSolverForm(
  form: SolverForm,
  mode: Mode,
  model: XaccModel,
  solver: XaccSolver,
  locale: Locale = 'cn',
): SolverFormCheck {
  const errors: Partial<Record<FormErrorKey, string>> = {}
  const fixed: JudgementCounts = {}
  let fixedSum = 0

  const totalParsed = parseUnsignedInteger(form.total, translate(locale, 'field.total'), locale)
  let total: number | null = null
  if (!totalParsed.ok) {
    errors.total = totalParsed.error
  } else if (totalParsed.value === 0) {
    errors.total = translate(locale, 'err.total.positive')
  } else {
    total = totalParsed.value
  }

  const targetParsed = parseTarget(form.target, locale)
  let target: XaccTarget | null = null
  if (targetParsed.ok) target = targetParsed.value
  else errors.target = targetParsed.error

  const keys = keysForMode(mode === 'xperfect')
  for (const key of keys) {
    const parsed = parseFixedField(form.fixed[key] ?? '', KEY_LABELS[key].name, locale)
    if (!parsed.ok) {
      errors[`fixed:${key}`] = parsed.error
    } else if (parsed.value !== undefined) {
      fixed[key] = parsed.value
      fixedSum += parsed.value
    }
  }

  if (total !== null && fixedSum > total) {
    errors.fixed = translate(locale, 'err.fixedExceed', { fixed: fixedSum, total })
  }

  const freeNotes = total === null ? 0 : total - fixedSum
  const valid = Object.keys(errors).length === 0 && total !== null && target !== null
  const input: ReverseInput | null = valid
    ? {
        model: cloneModel(model),
        target: target as XaccTarget,
        total: total as number,
        fixed: { ...fixed },
        xperfect: mode === 'xperfect',
        options: optionsFor(model, solver),
      }
    : null

  return { input, errors, total, target, fixed, fixedSum, freeNotes }
}

export interface MaxSolutionsCheck {
  value: number | null
  error: string | null
}

export function validateMaxSolutions(text: string, locale: Locale = 'cn'): MaxSolutionsCheck {
  const parsed = parsePositiveInteger(text, translate(locale, 'field.maxSolutions'), locale)
  if (!parsed.ok) return { value: null, error: parsed.error }
  if (parsed.value > 4096) return { value: null, error: translate(locale, 'err.maxSolutions.exceed') }
  return { value: parsed.value, error: null }
}

export function formSignature(input: ReverseInput): string {
  return JSON.stringify(input)
}

export function reverseSignature(input: ReverseInput, maxSolutions?: number): string {
  return JSON.stringify({ input, maxSolutions: maxSolutions ?? null })
}
