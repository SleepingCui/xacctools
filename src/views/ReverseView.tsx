import { useId, useMemo, useState } from 'react'
import {
  KEY_LABELS,
  formatAchievedAcc,
  formatCostUnits,
  formatInteger,
  formatPercentShare,
  formatScore,
  formatTargetText,
  keysForMode,
  solverLabel,
  statusLabel,
  targetUnits,
  targetWindow,
  type ReverseInput,
  type XaccModel,
  type XaccReverseResult,
  type XaccSolver,
} from '../lib/xacc'
import { formSignature, validateSolverForm } from '../lib/forms'
import type { Mode, SolverForm } from '../lib/workspace'
import { CopyButton, JudgementName, Spinner, StatusPill } from '../components/ui'
import { useI18n } from '../lib/i18nContext'
import type { MessageKey } from '../lib/i18n'

export interface ReverseOutput {
  mode: Mode
  signature: string
  input: ReverseInput
  result: XaccReverseResult
}

interface Props {
  mode: Mode
  model: XaccModel
  solver: XaccSolver
  form: SolverForm
  onFieldChange: (field: 'total' | 'target', value: string) => void
  onFixedChange: (key: keyof typeof KEY_LABELS, value: string) => void
  onSolverChange: (solver: XaccSolver) => void
  onRun: (input: ReverseInput) => void
  onCancel: () => void
  onClearResult: () => void
  onClearFixed: () => void
  pending: boolean
  error: string | null
  last: ReverseOutput | null
}

function ReverseResult({
  last,
  stale,
  onClearResult,
}: {
  last: ReverseOutput
  stale: boolean
  onClearResult: () => void
}) {
  const { locale, t } = useI18n()
  const { input, result } = last
  const keys = keysForMode(input.xperfect)
  const rows = keys
    .map((key) => ({ key, count: result.counts[key] ?? 0 }))
    .filter((row) => row.count > 0)
  const noteId = useId()

  if (result.status !== 'ok') {
    return (
      <div className="result-body">
        <div className="result-heading">
          <h3>{t('reverse.noDistribution')}</h3>
          <StatusPill tone={result.status === 'budget_exhausted' ? 'warn' : 'bad'}>
            {statusLabel(result.status, locale)}
          </StatusPill>
        </div>
        {stale ? <StaleNotice /> : null}
        <div className="failure-block" role="alert">
          <p className="failure-code">{result.status}</p>
          <p>{result.message || t('common.noDetail')}</p>
          <p className="field-hint">
            {t(`reverse.failure.${result.status}` as MessageKey)}
          </p>
        </div>
        <p className="result-footnote">
          {t('reverse.note.target', {
            target: formatTargetText(input.target),
            total: formatInteger(input.total),
          })}
        </p>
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
  const summary = {
    tool: 'xacc-web',
    kind: 'reverse',
    mode: input.xperfect ? 'xperfect' : 'normal',
    target: `${targetText}%`,
    total: input.total,
    fixed: input.fixed,
    actualAcc: actual,
    scoreUnits: result.scoreUnits,
    targetUnits: targetUnits(input.target, input.total),
    distanceUnits: result.distanceUnits,
    costUnits: result.costUnits,
    costScale: input.model.costScale,
    counts: result.counts,
    exact: result.exact,
    optimal: result.optimal,
    solver: result.solver,
    elapsedMs: Math.round(result.elapsedMs * 10) / 10,
  }

  return (
    <div className="result-body">
      <div className="result-heading">
        <h3>{t('reverse.result.heading')}</h3>
        <div className="inline-actions">
          {result.optimal && result.solver !== 'legacy_map_dp' ? (
            <StatusPill tone="neutral">{t('reverse.optimal')}</StatusPill>
          ) : null}
          <CopyButton text={JSON.stringify(summary, null, 2)} label={t('common.copyJson')} />
        </div>
      </div>
      {stale ? <StaleNotice /> : null}

      <p className="result-label">{t('reverse.result.actualLabel')}</p>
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
            <th scope="row">{t('reverse.summary.time')}</th>
            <td>
              {result.elapsedMs < 10
                ? result.elapsedMs.toFixed(1)
                : formatInteger(Math.round(result.elapsedMs))}{' '}
              ms
            </td>
          </tr>
          <tr>
            <th scope="row">{t('reverse.summary.solver')}</th>
            <td>{solverLabel(result.solver, locale)}</td>
          </tr>
          <tr>
            <th scope="row">{t('reverse.summary.status')}</th>
            <td>{statusLabel(result.status, locale)}</td>
          </tr>
        </tbody>
      </table>

      <h3>{t('reverse.composition.title')}</h3>
      {rows.length > 0 ? (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t('forward.col.judgement')}</th>
              <th scope="col">{t('forward.col.count')}</th>
              <th scope="col">{t('forward.col.share')}</th>
              <th scope="col">{t('reverse.col.cost')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row"><JudgementName judgement={row.key} /></th>
                <td>{formatInteger(row.count)}</td>
                <td>{formatPercentShare(row.count, input.total)}</td>
                <td>
                  {formatCostUnits(
                    row.count * input.model.costUnits[row.key],
                    input.model.costScale,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="field-hint">{t('reverse.noCounts')}</p>
      )}

      {Object.keys(input.fixed).length > 0 ? (
        <p className="fixed-used">
          {t('reverse.fixedUsed', {
            items: Object.entries(input.fixed)
              .filter(([, value]) => value !== undefined)
              .map(
                ([key, value]) =>
                  `${KEY_LABELS[key as keyof typeof KEY_LABELS].name} ${formatInteger(value as number)}`,
              )
              .join(t('common.listSeparator')),
          })}
        </p>
      ) : null}
      {result.note ? <p className="field-hint">{result.note}</p> : null}
      {result.solver === 'legacy_map_dp' ? (
        <p className="field-hint">{t('reverse.legacyWarning')}</p>
      ) : null}

      <details className="solver-details">
        <summary>{t('reverse.details.summary')}</summary>
        <table className="data-table">
          <tbody aria-describedby={noteId}>
            <tr>
              <th scope="row">{t('reverse.details.selected')}</th>
              <td>{solverLabel(result.solver, locale)}</td>
            </tr>
            <tr>
              <th scope="row">{t('reverse.details.nodes')}</th>
              <td>{formatInteger(result.nodes)}</td>
            </tr>
            <tr>
              <th scope="row">{t('reverse.details.pruned')}</th>
              <td>{formatInteger(result.pruned)}</td>
            </tr>
            <tr>
              <th scope="row">{t('reverse.details.incumbent')}</th>
              <td>{formatInteger(result.incumbentUpdates)}</td>
            </tr>
            <tr>
              <th scope="row">{t('reverse.details.states')}</th>
              <td>{formatInteger(result.states)}</td>
            </tr>
            <tr>
              <th scope="row">{t('reverse.details.cells')}</th>
              <td>{formatInteger(result.cells)}</td>
            </tr>
          </tbody>
        </table>
        <p id={noteId} className="field-hint">{result.note || t('common.noAdditionalNote')}</p>
      </details>

      <p className="result-footnote">{t('reverse.footnote')}</p>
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
      {t('reverse.stale')}
    </p>
  )
}

export function ReverseView({
  mode,
  model,
  solver,
  form,
  onFieldChange,
  onFixedChange,
  onSolverChange,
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
  const currentSignature = check.input ? formSignature(check.input) : null
  const matchingLast = last && last.mode === mode ? last : null
  const stale =
    matchingLast !== null &&
    (currentSignature === null || currentSignature !== matchingLast.signature)
  const targetPreview = check.target
    ? targetWindow(check.target, check.total ?? 0, locale)
    : null

  return (
    <div className="layout">
      <section className="panel" aria-labelledby={headingId}>
        <h2 id={headingId}>{t('reverse.title')}</h2>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            setShowErrors(true)
            if (check.input) onRun(check.input)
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
            {check.target && check.total !== null && targetPreview && !('error' in targetPreview) ? (
              t('reverse.targetHint.window', {
                center: formatScore(targetUnits(check.target, check.total) ?? 0),
                low: formatScore(targetPreview.low),
                high: formatScore(targetPreview.high),
              })
            ) : (
              t('reverse.targetHint.free')
            )}
          </p>

          <label className="field">
            <span className="field-label">{t('reverse.solver')}</span>
            <select
              value={solver}
              onChange={(event) => onSolverChange(event.target.value as XaccSolver)}
            >
              <option value="automatic">{solverLabel('automatic', locale)}</option>
              <option value="exact_dp">{solverLabel('exact_dp', locale)}</option>
              <option value="branch_and_bound">{solverLabel('branch_and_bound', locale)}</option>
              <option value="legacy_map_dp">{solverLabel('legacy_map_dp', locale)}</option>
            </select>
            <span className="field-hint">
              {t(`solver.hint.${solver}` as MessageKey)}
            </span>
          </label>

          <div className="fixed-block">
            <div className="fixed-head">
              <h3>{t('reverse.fixed.title')}</h3>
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
            <p className="field-hint">{t('reverse.fixed.hint')}</p>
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
                            {t('reverse.fixed.sr', { name: KEY_LABELS[key].name })}
                          </span>
                          <input
                            className="count-input"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            spellCheck={false}
                            placeholder={t('reverse.fixed.placeholder')}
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
            {check.total !== null ? (
              <p className="fixed-summary">
                {t('reverse.fixed.summary', {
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
              {pending ? t('reverse.running') : t('reverse.run')}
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
          <p className="solving" role="status"><Spinner /> {t('reverse.solving')}</p>
        ) : matchingLast ? (
          <ReverseResult last={matchingLast} stale={stale} onClearResult={onClearResult} />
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
