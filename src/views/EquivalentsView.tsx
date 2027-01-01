import { useEffect, useId, useMemo, useState } from 'react'
import {
  KEY_LABELS,
  formatAchievedAcc,
  formatCostUnits,
  formatInteger,
  formatPercentShare,
  formatScore,
  formatTargetText,
  keysForMode,
  statusLabel,
  targetUnits,
  type JudgementCounts,
  type ReverseInput,
  type XaccEquivalentResult,
  type XaccModel,
  type XaccSolver,
} from '../lib/xacc'
import { reverseSignature, validateMaxSolutions, validateSolverForm } from '../lib/forms'
import type { EquivalentForm, Mode } from '../lib/workspace'
import { CopyButton, JudgementName, Spinner, StatusPill } from '../components/ui'
import { useI18n } from '../lib/i18nContext'
import type { MessageKey } from '../lib/i18n'

export interface EquivalentOutput {
  mode: Mode
  signature: string
  input: ReverseInput
  maxSolutions: number
  result: XaccEquivalentResult
}

interface Props {
  mode: Mode
  model: XaccModel
  solver: XaccSolver
  form: EquivalentForm
  onFieldChange: (field: 'total' | 'target' | 'maxSolutions', value: string) => void
  onFixedChange: (key: keyof typeof KEY_LABELS, value: string) => void
  onSolverChange: (solver: XaccSolver) => void
  onRun: (input: ReverseInput, maxSolutions: number) => void
  onCancel: () => void
  onClearResult: () => void
  onClearFixed: () => void
  pending: boolean
  error: string | null
  last: EquivalentOutput | null
}

const PAGE_SIZE = 6

function SolutionBlock({
  index,
  counts,
  input,
}: {
  index: number
  counts: JudgementCounts
  input: ReverseInput
}) {
  const { t } = useI18n()
  const keys = keysForMode(input.xperfect)
  const rows = keys
    .map((key) => ({ key, count: counts[key] ?? 0 }))
    .filter((row) => row.count > 0)
  const detail = {
    index: index + 1,
    total: input.total,
    target: `${formatTargetText(input.target)}%`,
    counts,
    costUnits: rows.reduce(
      (sum, row) => sum + row.count * input.model.costUnits[row.key],
      0,
    ),
    costScale: input.model.costScale,
  }
  return (
    <article className="solution-block">
      <div className="solution-head">
        <h4>{t('eq.solution.title', { index: index + 1 })}</h4>
        <CopyButton
          text={JSON.stringify(detail, null, 2)}
          label={t('common.copySolution')}
          className="small-button"
        />
      </div>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{t('forward.col.judgement')}</th>
            <th scope="col">{t('forward.col.count')}</th>
            <th scope="col">{t('forward.col.share')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row"><JudgementName judgement={row.key} /></th>
              <td>{t('unit.items', { count: formatInteger(row.count) })}</td>
              <td>{formatPercentShare(row.count, input.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  )
}

function EquivalentsResult({
  last,
  stale,
  onClearResult,
}: {
  last: EquivalentOutput
  stale: boolean
  onClearResult: () => void
}) {
  const { locale, t } = useI18n()
  const { input, result, maxSolutions } = last
  const [page, setPage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(result.solutions.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  useEffect(() => {
    setPage(0)
  }, [last])

  if (result.status !== 'ok') {
    return (
      <div className="result-body">
        <div className="result-heading">
          <h3>{t('eq.noSets')}</h3>
          <StatusPill tone={result.status === 'budget_exhausted' ? 'warn' : 'bad'}>
            {statusLabel(result.status, locale)}
          </StatusPill>
        </div>
        {stale ? <StaleNotice /> : null}
        <div className="failure-block" role="alert">
          <p className="failure-code">{result.status}</p>
          <p>{result.message || t('common.noDetail')}</p>
          <p className="field-hint">
            {t(`eq.failure.${result.status}` as MessageKey)}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="secondary-button" onClick={onClearResult}>
            {t('common.clearResult')}
          </button>
        </div>
      </div>
    )
  }

  const actual = formatAchievedAcc(result.actualAcc, input.target.decimals)
  const targetText = formatTargetText(input.target)
  const solutions = result.solutions
  const pageRows = solutions.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)
  const exportPayload = {
    tool: 'xacc-web',
    kind: 'equivalents',
    mode: input.xperfect ? 'xperfect' : 'normal',
    target: `${targetText}%`,
    total: input.total,
    fixedIsMinimum: true,
    fixed: input.fixed,
    maxSolutions,
    returned: solutions.length,
    truncated: result.truncated,
    actualAcc: actual,
    scoreUnits: result.scoreUnits,
    targetUnits: targetUnits(input.target, input.total),
    distanceUnits: result.distanceUnits,
    costUnits: result.costUnits,
    costScale: input.model.costScale,
    elapsedMs: Math.round(result.elapsedMs * 10) / 10,
    solutions,
  }

  return (
    <div className="result-body">
      <div className="result-heading">
        <h3>{t('eq.count', { count: formatInteger(solutions.length) })}</h3>
        <CopyButton
          text={JSON.stringify(exportPayload, null, 2)}
          label={t('common.copyAllJson')}
        />
      </div>
      {stale ? <StaleNotice /> : null}

      <p className="result-label">{t('eq.actualLabel')}</p>
      <p className="result-value">{actual}<span className="result-unit">%</span></p>
      <p className="result-subline">
        {t('reverse.result.subline', {
          target: targetText,
          distance: formatScore(Math.abs(result.distanceUnits)),
        })}
      </p>

      <table className="data-table summary-table">
        <tbody>
          <tr>
            <th scope="row">{t('reverse.summary.cost')}</th>
            <td>{formatCostUnits(result.costUnits, input.model.costScale)}</td>
          </tr>
          <tr>
            <th scope="row">{t('reverse.summary.score')}</th>
            <td>{t('unit.points', { count: formatScore(result.scoreUnits) })}</td>
          </tr>
          <tr>
            <th scope="row">{t('eq.summary.total')}</th>
            <td>{t('unit.items', { count: formatInteger(input.total) })}</td>
          </tr>
          <tr>
            <th scope="row">{t('eq.summary.time')}</th>
            <td>
              {result.elapsedMs < 10
                ? result.elapsedMs.toFixed(1)
                : formatInteger(Math.round(result.elapsedMs))}{' '}
              ms
            </td>
          </tr>
          <tr>
            <th scope="row">{t('eq.summary.limit')}</th>
            <td>{t('unit.sets', { count: formatInteger(maxSolutions) })}</td>
          </tr>
        </tbody>
      </table>

      <p className="field-hint">{t('eq.groupNote')}</p>

      {result.truncated ? (
        <p className="truncated-notice" role="status">
          {t('eq.truncated', {
            limit: formatInteger(maxSolutions),
            returned: formatInteger(solutions.length),
          })}
        </p>
      ) : null}

      <h3>{t('eq.list.title')}</h3>
      <div className="solution-list">
        {pageRows.map((counts, index) => (
          <SolutionBlock
            key={`${safePage}-${index}`}
            index={safePage * PAGE_SIZE + index}
            counts={counts}
            input={input}
          />
        ))}
      </div>
      {pageCount > 1 ? (
        <div className="pagination">
          <button
            type="button"
            className="secondary-button small-button"
            disabled={safePage === 0}
            onClick={() => setPage(Math.max(0, safePage - 1))}
          >
            {t('common.prevPage')}
          </button>
          <span>
            {t('common.pageStatus', {
              page: safePage + 1,
              pages: pageCount,
              count: formatInteger(solutions.length),
            })}
          </span>
          <button
            type="button"
            className="secondary-button small-button"
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
          >
            {t('common.nextPage')}
          </button>
        </div>
      ) : null}

      <p className="field-hint">{t('eq.footnote')}</p>
      <p className="fixed-used">
        {Object.keys(input.fixed).length > 0
          ? t('eq.fixedBase', {
              items: Object.entries(input.fixed)
                .map(
                  ([key, value]) =>
                    `${KEY_LABELS[key as keyof typeof KEY_LABELS].name} ${formatInteger(value as number)}`,
                )
                .join(t('common.listSeparator')),
            })
          : t('eq.fixedBase.none')}
      </p>
      <div className="actions">
        <button type="button" className="secondary-button" onClick={onClearResult}>
          {t('common.clearResult')}
        </button>
      </div>
    </div>
  )
}

function StaleNotice() {
  const { t } = useI18n()
  return (
    <p className="stale-notice" role="status">
      {t('eq.stale')}
    </p>
  )
}

export function EquivalentsView({
  mode,
  model,
  solver,
  form,
  onFieldChange,
  onFixedChange,
  onRun,
  onCancel,
  onClearResult,
  onClearFixed,
  pending,
  error,
  last,
}: Props) {
  const { locale, t } = useI18n()
  const headingId = useId()
  const resultId = useId()
  const [showErrors, setShowErrors] = useState(false)
  const keys = keysForMode(mode === 'xperfect')
  const check = useMemo(
    () => validateSolverForm(form, mode, model, solver, locale),
    [form, mode, model, solver, locale],
  )
  const maxCheck = useMemo(
    () => validateMaxSolutions(form.maxSolutions, locale),
    [form.maxSolutions, locale],
  )
  const freeError =
    check.input && check.freeNotes <= 0 ? t('eq.freeError') : null
  const canRun = check.input !== null && maxCheck.value !== null && freeError === null
  const currentInput = canRun ? check.input : null
  const currentSignature =
    currentInput && maxCheck.value !== null
      ? reverseSignature(currentInput, maxCheck.value)
      : null
  const matchingLast = last && last.mode === mode ? last : null
  const stale =
    matchingLast !== null &&
    (currentSignature === null || currentSignature !== matchingLast.signature)

  return (
    <div className="layout">
      <section className="panel" aria-labelledby={headingId}>
        <h2 id={headingId}>{t('eq.title')}</h2>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            setShowErrors(true)
            if (canRun && check.input && maxCheck.value !== null) {
              onRun(check.input, maxCheck.value)
            }
          }}
        >
          <div className="two-fields">
            <label className="field">
              <span className="field-label">{t('reverse.total')}</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                value={form.total}
                onChange={(event) => onFieldChange('total', event.target.value)}
                onBlur={() => setShowErrors(true)}
                aria-invalid={showErrors && check.errors.total ? true : undefined}
              />
              {showErrors && check.errors.total ? (
                <span className="field-error" role="alert">{check.errors.total}</span>
              ) : null}
            </label>
            <label className="field">
              <span className="field-label">{t('reverse.target')}</span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                placeholder="98.07"
                value={form.target}
                onChange={(event) => onFieldChange('target', event.target.value)}
                onBlur={() => setShowErrors(true)}
                aria-invalid={showErrors && check.errors.target ? true : undefined}
              />
              {showErrors && check.errors.target ? (
                <span className="field-error" role="alert">{check.errors.target}</span>
              ) : null}
            </label>
          </div>
          <p className="field-hint">
            {check.target && check.total !== null
              ? t('eq.targetHint.window', {
                  center: formatScore(targetUnits(check.target, check.total) ?? 0),
                })
              : t('eq.targetHint.free')}
          </p>

          <label className="field">
            <span className="field-label">{t('eq.max')}</span>
            <span className="input-with-unit short-input">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder="64"
                value={form.maxSolutions}
                onChange={(event) => onFieldChange('maxSolutions', event.target.value)}
                onBlur={() => setShowErrors(true)}
                aria-invalid={showErrors && maxCheck.error ? true : undefined}
              />
              <span className="input-unit">{t('eq.max.unit')}</span>
            </span>
            {showErrors && maxCheck.error ? (
              <span className="field-error" role="alert">{maxCheck.error}</span>
            ) : (
              <span className="field-hint">{t('eq.max.hint')}</span>
            )}
          </label>
          <p className="field-hint">{t('eq.exactDp')}</p>

          <div className="fixed-block">
            <div className="fixed-head">
              <h3>{t('eq.fixed.title')}</h3>
              <div className="inline-actions">
                <button
                  type="button"
                  className="secondary-button small-button"
                  onClick={onClearFixed}
                >
                  {t('common.clear')}
                </button>
              </div>
            </div>
            <p className="field-hint">{t('eq.fixed.hint')}</p>
            <table className="judgement-table fixed-table">
              <tbody>
                {keys.map((key) => {
                  const raw = form.fixed[key] ?? ''
                  const err = check.errors[`fixed:${key}`]
                  return (
                    <tr key={key}>
                      <th scope="row"><JudgementName judgement={key} /></th>
                      <td>
                        <label>
                          <span className="sr-only">
                            {t('eq.fixed.sr', { name: KEY_LABELS[key].name })}
                          </span>
                          <input
                            className="count-input"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="0"
                            value={raw}
                            onChange={(event) => onFixedChange(key, event.target.value)}
                            onBlur={() => setShowErrors(true)}
                            aria-invalid={showErrors && err ? true : undefined}
                          />
                        </label>
                        {showErrors && err ? (
                          <p className="field-error" role="alert">{err}</p>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {showErrors && check.errors.fixed ? (
              <p className="field-error block-error" role="alert">{check.errors.fixed}</p>
            ) : null}
            {showErrors && freeError ? (
              <p className="field-error block-error" role="alert">{freeError}</p>
            ) : null}
            {check.total !== null ? (
              <p className="fixed-summary">
                {t('eq.fixed.summary', {
                  fixed: formatInteger(check.fixedSum),
                  free: formatInteger(Math.max(0, check.freeNotes)),
                })}
              </p>
            ) : null}
          </div>

          {error ? <p className="job-error" role="alert">{error}</p> : null}

          <div className="actions">
            <button type="submit" className="primary-button" disabled={pending}>
              {pending ? <Spinner /> : null}
              {pending ? t('eq.running') : t('eq.run')}
            </button>
            {pending ? (
              <button type="button" className="secondary-button" onClick={onCancel}>
                {t('common.cancel')}
              </button>
            ) : null}
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby={resultId} aria-busy={pending} aria-live="polite">
        <h2 id={resultId}>{t('forward.result.heading')}</h2>
        {pending ? (
          <p className="solving" role="status"><Spinner /> {t('eq.running')}</p>
        ) : matchingLast ? (
          <EquivalentsResult last={matchingLast} stale={stale} onClearResult={onClearResult} />
        ) : error ? (
          <div className="failure-block" role="alert">
            <p><StatusPill tone="bad">{t('common.solverFailed')}</StatusPill></p>
            <p>{error}</p>
            <p className="field-hint">{t('common.retryHint')}</p>
          </div>
        ) : (
          <p className="empty-state">{t('reverse.empty')}</p>
        )}
      </section>
    </div>
  )
}
