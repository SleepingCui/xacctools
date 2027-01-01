import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  KEY_LABELS,
  MAX_DP_CELLS_LIMIT,
  WEIGHT_UNITS,
  formatCostUnits,
  formatInteger,
  formatWeight,
  keysForMode,
  parseCostUnits,
  parsePositiveInteger,
  rescaleCostUnits,
  type JudgementKey,
  type JudgementWeights,
  type XaccModel,
} from '../lib/xacc'
import type { Mode } from '../lib/workspace'
import { JudgementName } from '../components/ui'
import { useI18n } from '../lib/i18nContext'

interface Props {
  mode: Mode
  model: XaccModel
  onApply: (model: XaccModel) => void
  onReset: () => void
}

interface Drafts {
  scale: string
  costs: Record<JudgementKey, string>
  maxNodes: string
  maxDpCells: string
  maxSeconds: string
}

function makeDrafts(model: XaccModel): Drafts {
  const costs = {} as Record<JudgementKey, string>
  for (const key of Object.keys(WEIGHT_UNITS) as JudgementKey[]) {
    costs[key] = formatCostUnits(model.costUnits[key], model.costScale)
  }
  return {
    scale: String(model.costScale),
    costs,
    maxNodes: String(model.maxNodes),
    maxDpCells: String(model.maxDpCells),
    maxSeconds: String(model.maxSeconds),
  }
}

export function SettingsView({ mode, model, onApply, onReset }: Props) {
  const { locale, t } = useI18n()
  const headingId = useId()
  const [drafts, setDrafts] = useState<Drafts>(() => makeDrafts(model))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<string | null>(null)
  const statusTimer = useRef<number | null>(null)
  const keys = keysForMode(mode === 'xperfect')

  useEffect(() => {
    setDrafts(makeDrafts(model))
    setErrors({})
  }, [model])

  useEffect(() => {
    return () => {
      if (statusTimer.current !== null) window.clearTimeout(statusTimer.current)
    }
  }, [])

  const announce = (message: string) => {
    setStatus(message)
    if (statusTimer.current !== null) window.clearTimeout(statusTimer.current)
    statusTimer.current = window.setTimeout(() => setStatus(null), 5000)
  }

  const update = (patch: Partial<Drafts>) => {
    setDrafts((current) => ({ ...current, ...patch }))
    setStatus(null)
  }

  const updateCost = (key: JudgementKey, value: string) => {
    setDrafts((current) => ({ ...current, costs: { ...current.costs, [key]: value } }))
    setStatus(null)
  }

  const preview = useMemo(() => {
    const parsedScale = parsePositiveInteger(drafts.scale, t('settings.scale'), locale)
    return {
      scaleError: !parsedScale.ok
        ? parsedScale.error
        : parsedScale.value > 1_000_000
          ? t('settings.err.scaleMax')
          : null,
    }
  }, [drafts.scale, locale, t])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextErrors: Record<string, string> = {}

    const scaleParsed = parsePositiveInteger(drafts.scale, t('settings.scale'), locale)
    let newScale = model.costScale
    if (!scaleParsed.ok) nextErrors.scale = scaleParsed.error
    else if (scaleParsed.value > 1_000_000) nextErrors.scale = t('settings.err.scaleMax')
    else newScale = scaleParsed.value

    const units = {} as JudgementWeights
    for (const key of Object.keys(WEIGHT_UNITS) as JudgementKey[]) {
      const parsed = parseCostUnits(drafts.costs[key], model.costScale, locale)
      if (!parsed.ok) nextErrors[`cost:${key}`] = parsed.error
      else units[key] = parsed.value
    }

    const nodesParsed = parsePositiveInteger(
      drafts.maxNodes,
      t('settings.maxNodes'),
      locale,
    )
    if (!nodesParsed.ok) nextErrors.maxNodes = nodesParsed.error

    const cellsParsed = parsePositiveInteger(
      drafts.maxDpCells,
      t('settings.maxDpCells'),
      locale,
    )
    if (!cellsParsed.ok) nextErrors.maxDpCells = cellsParsed.error
    else if (cellsParsed.value > MAX_DP_CELLS_LIMIT) {
      nextErrors.maxDpCells = t('settings.err.cellsMax', {
        limit: formatInteger(MAX_DP_CELLS_LIMIT),
      })
    }

    const secondsText = drafts.maxSeconds.trim()
    let seconds = model.maxSeconds
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(secondsText)) {
      nextErrors.maxSeconds = t('settings.err.secondsNumber')
    } else {
      seconds = Number(secondsText)
      if (!Number.isFinite(seconds) || seconds <= 0) {
        nextErrors.maxSeconds = t('settings.err.secondsPositive')
      } else if (seconds > 86400) {
        nextErrors.maxSeconds = t('settings.err.secondsMax')
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      setStatus(null)
      return
    }

    const rescaled = rescaleCostUnits(units, model.costScale, newScale)
    onApply({
      costScale: newScale,
      costUnits: rescaled.units,
      maxNodes: nodesParsed.ok ? nodesParsed.value : model.maxNodes,
      maxDpCells: cellsParsed.ok ? cellsParsed.value : model.maxDpCells,
      maxSeconds: seconds,
    })
    setErrors({})
    announce(
      rescaled.rounded
        ? t('settings.announce.appliedRounded')
        : t('settings.announce.applied'),
    )
  }

  return (
    <section className="panel settings-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('settings.title')}</h2>
      <form noValidate onSubmit={submit}>
        <section className="settings-section" aria-labelledby={`${headingId}-cost`}>
          <h3 id={`${headingId}-cost`}>
            {t('settings.cost.title', {
              mode: mode === 'xperfect' ? 'XPerfect' : t('settings.mode.normal'),
            })}
          </h3>
          <p className="field-hint">{t('settings.cost.hint')}</p>

          <label className="field">
            <span className="field-label">{t('settings.scale')}</span>
            <span className="input-with-unit short-input">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                value={drafts.scale}
                onChange={(event) => update({ scale: event.target.value })}
                aria-invalid={errors.scale ?? preview.scaleError ? true : undefined}
              />
              <span className="input-unit">{t('settings.scale.unit')}</span>
            </span>
            <span className="field-hint">
              {t('settings.scale.hint', { scale: formatInteger(model.costScale) })}
            </span>
            {errors.scale ?? preview.scaleError ? (
              <span className="field-error" role="alert">{errors.scale ?? preview.scaleError}</span>
            ) : null}
          </label>

          <table className="judgement-table cost-table">
            <thead>
              <tr>
                <th scope="col">{t('forward.col.judgement')}</th>
                <th scope="col">{t('settings.col.weight')}</th>
                <th scope="col">{t('settings.col.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => {
                const err = errors[`cost:${key}`]
                return (
                  <tr key={key}>
                    <th scope="row"><JudgementName judgement={key} /></th>
                    <td>× {formatWeight(key)}</td>
                    <td>
                      <label>
                        <span className="sr-only">
                          {t('settings.cost.sr', { name: KEY_LABELS[key].name })}
                        </span>
                        <input
                          className="count-input"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          spellCheck={false}
                          value={drafts.costs[key]}
                          onChange={(event) => updateCost(key, event.target.value)}
                          aria-invalid={err ? true : undefined}
                        />
                      </label>
                      {err ? <p className="field-error" role="alert">{err}</p> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>

        <section className="settings-section" aria-labelledby={`${headingId}-budget`}>
          <h3 id={`${headingId}-budget`}>{t('settings.budget.title')}</h3>
          <div className="three-fields">
            <label className="field">
              <span className="field-label">{t('settings.maxNodes')}</span>
              <span className="input-with-unit">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={drafts.maxNodes}
                  onChange={(event) => update({ maxNodes: event.target.value })}
                />
                <span className="input-unit">{t('settings.maxNodes.unit')}</span>
              </span>
              <span className="field-hint">{t('settings.maxNodes.hint')}</span>
              {errors.maxNodes ? (
                <span className="field-error" role="alert">{errors.maxNodes}</span>
              ) : null}
            </label>
            <label className="field">
              <span className="field-label">{t('settings.maxDpCells')}</span>
              <span className="input-with-unit">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={drafts.maxDpCells}
                  onChange={(event) => update({ maxDpCells: event.target.value })}
                />
                <span className="input-unit">{t('settings.maxDpCells.unit')}</span>
              </span>
              <span className="field-hint">{t('settings.maxDpCells.hint')}</span>
              {errors.maxDpCells ? (
                <span className="field-error" role="alert">{errors.maxDpCells}</span>
              ) : null}
            </label>
            <label className="field">
              <span className="field-label">{t('settings.maxSeconds')}</span>
              <span className="input-with-unit">
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={drafts.maxSeconds}
                  onChange={(event) => update({ maxSeconds: event.target.value })}
                />
                <span className="input-unit">{t('settings.maxSeconds.unit')}</span>
              </span>
              <span className="field-hint">{t('settings.maxSeconds.hint')}</span>
              {errors.maxSeconds ? (
                <span className="field-error" role="alert">{errors.maxSeconds}</span>
              ) : null}
            </label>
          </div>
        </section>

        <div className="actions">
          <button type="submit" className="primary-button">{t('settings.apply')}</button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              onReset()
              setErrors({})
              announce(t('settings.announce.reset'))
            }}
          >
            {t('settings.reset')}
          </button>
        </div>
        {status ? <p className="settings-status" role="status">{status}</p> : null}
      </form>

      <h3>{t('settings.current')}</h3>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{t('forward.col.judgement')}</th>
            <th scope="col">{t('settings.col.weight')}</th>
            <th scope="col">{t('settings.col.cost')}</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key}>
              <th scope="row"><JudgementName judgement={key} /></th>
              <td>× {formatWeight(key)}</td>
              <td>{formatCostUnits(model.costUnits[key], model.costScale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="data-table summary-table">
        <tbody>
          <tr>
            <th scope="row">{t('settings.scale')}</th>
            <td>1/{formatInteger(model.costScale)}</td>
          </tr>
          <tr>
            <th scope="row">{t('settings.maxNodes')}</th>
            <td>{formatInteger(model.maxNodes)} {t('settings.maxNodes.unit')}</td>
          </tr>
          <tr>
            <th scope="row">{t('settings.maxDpCells')}</th>
            <td>{formatInteger(model.maxDpCells)} {t('settings.maxDpCells.unit')}</td>
          </tr>
          <tr>
            <th scope="row">{t('settings.maxSeconds')}</th>
            <td>{t('unit.seconds', { value: formatInteger(model.maxSeconds) })}</td>
          </tr>
        </tbody>
      </table>
      <p className="field-hint">{t('settings.note')}</p>
    </section>
  )
}
