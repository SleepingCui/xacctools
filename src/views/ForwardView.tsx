import { useId } from 'react'
import {
  KEY_LABELS,
  WEIGHT_UNITS,
  formatForwardAcc,
  formatInteger,
  formatPercentShare,
  formatScore,
  formatWeight,
  keysForMode,
  parseCountField,
  type JudgementKey,
} from '../lib/xacc'
import type { CountDraft, Mode } from '../lib/workspace'
import { JudgementName } from '../components/ui'
import { useI18n } from '../lib/i18nContext'

interface Props {
  mode: Mode
  counts: CountDraft
  onChange: (key: JudgementKey, value: string) => void
  onClear: () => void
}

export function ForwardView({ mode, counts, onChange, onClear }: Props) {
  const { locale, t } = useI18n()
  const headingId = useId()
  const resultId = useId()
  const keys = keysForMode(mode === 'xperfect')
  const rows = keys.map((key) => {
    const raw = counts[key] ?? ''
    const parsed = parseCountField(
      raw,
      t('field.judgementCount', { name: KEY_LABELS[key].name }),
      locale,
    )
    return {
      key,
      raw,
      count: parsed.ok ? parsed.value : 0,
      error: parsed.ok ? null : parsed.error,
    }
  })
  const hasFieldErrors = rows.some((row) => row.error !== null)
  let total = 0
  let scoreUnits = 0
  for (const row of rows) {
    total += row.count
    scoreUnits += row.count * WEIGHT_UNITS[row.key]
  }
  const overflow = !Number.isSafeInteger(total) || !Number.isSafeInteger(scoreUnits)
  const ready = !hasFieldErrors && !overflow && total > 0
  const accText = ready ? formatForwardAcc(scoreUnits, total) : null
  const positiveRows = rows.filter((row) => row.count > 0)

  return (
    <div className="layout">
      <section className="panel" aria-labelledby={headingId}>
        <h2 id={headingId}>{t('forward.title')}</h2>
        <table className="judgement-table">
          <thead>
            <tr>
              <th scope="col">{t('forward.col.judgement')}</th>
              <th scope="col">{t('forward.col.weight')}</th>
              <th scope="col">{t('forward.col.count')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const label = KEY_LABELS[row.key].name
              return (
                <tr key={row.key}>
                  <th scope="row"><JudgementName judgement={row.key} /></th>
                  <td className="weight-cell">× {formatWeight(row.key)}</td>
                  <td>
                    <label>
                      <span className="sr-only">{t('forward.countSr', { name: label })}</span>
                      <input
                        className="count-input"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="0"
                        value={row.raw}
                        onChange={(event) => onChange(row.key, event.target.value)}
                        aria-invalid={row.error ? true : undefined}
                      />
                    </label>
                    {row.error ? <p className="field-error" role="alert">{row.error}</p> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>

        <p className="total-line">{t('forward.total', { count: formatInteger(total) })}</p>
        <div className="actions">
          <button type="button" className="danger-button" onClick={onClear}>{t('forward.clear')}</button>
        </div>
      </section>

      <section className="panel" aria-labelledby={resultId} aria-live="polite">
        <h2 id={resultId}>{t('forward.result.heading')}</h2>
        {ready && accText !== null ? (
          <>
            <p className="result-label">{t('forward.result.label')}</p>
            <p className="result-value">{accText}<span className="result-unit">%</span></p>

            <table className="data-table summary-table">
              <tbody>
                <tr>
                  <th scope="row">{t('forward.result.totalItems')}</th>
                  <td>{t('unit.items', { count: formatInteger(total) })}</td>
                </tr>
                <tr>
                  <th scope="row">{t('forward.result.score')}</th>
                  <td>{t('unit.points', { count: formatScore(scoreUnits) })}</td>
                </tr>
                <tr>
                  <th scope="row">{t('forward.result.fullScore')}</th>
                  <td>
                    {t('unit.items', {
                      count: formatInteger(rows.find((row) => row.key === 'perfect')?.count ?? 0),
                    })}
                  </td>
                </tr>
              </tbody>
            </table>

            <h3>{t('forward.result.composition')}</h3>
            {positiveRows.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t('forward.col.judgement')}</th>
                    <th scope="col">{t('forward.col.count')}</th>
                    <th scope="col">{t('forward.col.share')}</th>
                    <th scope="col">{t('forward.col.equivalentScore')}</th>
                  </tr>
                </thead>
                <tbody>
                  {positiveRows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row"><JudgementName judgement={row.key} /></th>
                      <td>{formatInteger(row.count)}</td>
                      <td>{formatPercentShare(row.count, total)}</td>
                      <td>{formatScore(row.count * WEIGHT_UNITS[row.key])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <p className="formula-line">{t('forward.formula')}</p>
          </>
        ) : (
          <div className="empty-state">
            <p>
              {hasFieldErrors
                ? t('forward.error.fix')
                : overflow
                  ? t('forward.error.overflow')
                  : t('forward.empty')}
            </p>
          </div>
        )}
      </section>
    </div>
  )
}
