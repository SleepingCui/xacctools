import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createDefaultModel,
  normalizeModel,
  type JudgementKey,
  type ReverseInput,
  type XaccModel,
  type XaccSolver,
} from './lib/xacc'
import {
  MODEL_KEY,
  VIEWS,
  loadWorkspace,
  saveWorkspace,
  type EquivalentForm,
  type Mode,
  type SolverForm,
  type View,
  type Workspace,
} from './lib/workspace'
import { formSignature, reverseSignature } from './lib/forms'
import { SolverWorkerClient } from './lib/workerClient'
import { ForwardView } from './views/ForwardView'
import { ReverseView, type ReverseOutput } from './views/ReverseView'
import { EquivalentsView, type EquivalentOutput } from './views/EquivalentsView'
import { SettingsView } from './views/SettingsView'
import {
  LOCALE_NAMES,
  SUPPORTED_LOCALES,
  createTranslator,
  loadLocale,
  localeTag,
  saveLocale,
  type Locale,
} from './lib/i18n'
import { I18nContext } from './lib/i18nContext'
import {
  applyTheme,
  initialTheme,
  saveTheme,
  type Theme,
} from './lib/theme'

interface PendingJob {
  kind: 'reverse' | 'equivalents'
  mode: Mode
}

interface JobError {
  kind: 'reverse' | 'equivalents'
  mode: Mode
  message: string
}

function loadModel(): XaccModel {
  try {
    const raw = window.localStorage.getItem(MODEL_KEY)
    return raw === null ? createDefaultModel() : normalizeModel(JSON.parse(raw) as unknown)
  } catch {
    return createDefaultModel()
  }
}

function ThemeIcon({ theme }: { theme: Theme }) {
  if (theme === 'dark') {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="4" fill="currentColor" />
        <path
          d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z"
        fill="currentColor"
      />
    </svg>
  )
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M3 12h18M12 3c2.7 2.5 4 5.5 4 9s-1.3 6.5-4 9c-2.7-2.5-4-5.5-4-9s1.3-6.5 4-9Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  )
}

export default function App() {
  const [locale, setLocale] = useState<Locale>(() => loadLocale())
  const [theme, setTheme] = useState<Theme>(() => initialTheme())
  const t = useMemo(() => createTranslator(locale), [locale])
  const i18n = useMemo(() => ({ locale, t }), [locale, t])
  const [model, setModel] = useState<XaccModel>(() => loadModel())
  const [workspace, setWorkspace] = useState<Workspace>(() => loadWorkspace())
  const [reverseOutput, setReverseOutput] = useState<ReverseOutput | null>(null)
  const [equivalentOutput, setEquivalentOutput] = useState<EquivalentOutput | null>(null)
  const [pending, setPending] = useState<PendingJob | null>(null)
  const [jobError, setJobError] = useState<JobError | null>(null)
  const clientRef = useRef<SolverWorkerClient | null>(null)
  const requestSeq = useRef(0)

  useEffect(() => {
    try {
      window.localStorage.setItem(MODEL_KEY, JSON.stringify(model))
    } catch {
      // Storage unavailable: calculations still work, just without persistence.
    }
  }, [model])

  useEffect(() => {
    saveWorkspace(workspace)
  }, [workspace])

  useEffect(() => {
    saveLocale(locale)
    document.documentElement.lang = localeTag(locale)
    document.title = t('app.title')
  }, [locale, t])

  useEffect(() => {
    applyTheme(theme)
    saveTheme(theme)
  }, [theme])

  useEffect(() => {
    return () => {
      requestSeq.current += 1
      clientRef.current?.cancel()
    }
  }, [])

  const mode = workspace.mode
  const solver = workspace.solver
  const view = workspace.view

  function client(): SolverWorkerClient {
    if (clientRef.current === null) clientRef.current = new SolverWorkerClient()
    return clientRef.current
  }

  function clearError(kind: PendingJob['kind']) {
    setJobError((current) => (current?.kind === kind ? null : current))
  }

  async function runReverse(input: ReverseInput) {
    const modeAtStart = mode
    const seq = ++requestSeq.current
    setPending({ kind: 'reverse', mode: modeAtStart })
    setJobError(null)
    try {
      const response = await client().run({ kind: 'reverse', input, locale })
      if (seq !== requestSeq.current || response === null) return
      setPending(null)
      if (response.kind === 'error') {
        setJobError({ kind: 'reverse', mode: modeAtStart, message: response.message })
        return
      }
      if (response.kind !== 'reverse') {
        setJobError({
          kind: 'reverse',
          mode: modeAtStart,
          message: t('common.unexpectedResponse'),
        })
        return
      }
      setReverseOutput({
        mode: modeAtStart,
        signature: formSignature(input),
        input,
        result: response.result,
      })
    } catch (caught) {
      if (seq !== requestSeq.current) return
      setPending(null)
      setJobError({
        kind: 'reverse',
        mode: modeAtStart,
        message: caught instanceof Error ? caught.message : String(caught),
      })
    }
  }

  async function runEquivalents(input: ReverseInput, maxSolutions: number) {
    const modeAtStart = mode
    const seq = ++requestSeq.current
    setPending({ kind: 'equivalents', mode: modeAtStart })
    setJobError(null)
    try {
      const response = await client().run({ kind: 'equivalents', input, maxSolutions, locale })
      if (seq !== requestSeq.current || response === null) return
      setPending(null)
      if (response.kind === 'error') {
        setJobError({ kind: 'equivalents', mode: modeAtStart, message: response.message })
        return
      }
      if (response.kind !== 'equivalents') {
        setJobError({
          kind: 'equivalents',
          mode: modeAtStart,
          message: t('common.unexpectedResponse'),
        })
        return
      }
      setEquivalentOutput({
        mode: modeAtStart,
        signature: reverseSignature(input, maxSolutions),
        input,
        maxSolutions,
        result: response.result,
      })
    } catch (caught) {
      if (seq !== requestSeq.current) return
      setPending(null)
      setJobError({
        kind: 'equivalents',
        mode: modeAtStart,
        message: caught instanceof Error ? caught.message : String(caught),
      })
    }
  }

  function cancelJob(kind: PendingJob['kind']) {
    if (!pending || pending.kind !== kind) return
    requestSeq.current += 1
    clientRef.current?.cancel()
    setPending(null)
    clearError(kind)
  }

  function changeView(next: View) {
    if (VIEWS.includes(next)) setWorkspace((current) => ({ ...current, view: next }))
  }

  function setMode(next: Mode) {
    setWorkspace((current) => ({ ...current, mode: next }))
  }

  function setSolver(next: XaccSolver) {
    setWorkspace((current) => ({ ...current, solver: next }))
  }

  function updateForwardCount(key: JudgementKey, value: string) {
    setWorkspace((current) => ({
      ...current,
      forward: {
        ...current.forward,
        [mode]: { ...current.forward[mode], [key]: value },
      },
    }))
  }

  function updateReverseForm(patch: Partial<SolverForm>) {
    setWorkspace((current) => ({
      ...current,
      reverse: {
        ...current.reverse,
        [mode]: { ...current.reverse[mode], ...patch },
      },
    }))
  }

  function updateReverseFixed(key: JudgementKey, value: string) {
    setWorkspace((current) => ({
      ...current,
      reverse: {
        ...current.reverse,
        [mode]: {
          ...current.reverse[mode],
          fixed: { ...current.reverse[mode].fixed, [key]: value },
        },
      },
    }))
  }

  function updateEquivalentForm(patch: Partial<EquivalentForm>) {
    setWorkspace((current) => ({
      ...current,
      equivalents: {
        ...current.equivalents,
        [mode]: { ...current.equivalents[mode], ...patch },
      },
    }))
  }

  function updateEquivalentFixed(key: JudgementKey, value: string) {
    setWorkspace((current) => ({
      ...current,
      equivalents: {
        ...current.equivalents,
        [mode]: {
          ...current.equivalents[mode],
          fixed: { ...current.equivalents[mode].fixed, [key]: value },
        },
      },
    }))
  }

  const scopedReversePending = pending?.kind === 'reverse' && pending.mode === mode ? pending : null
  const scopedEquivalentPending =
    pending?.kind === 'equivalents' && pending.mode === mode ? pending : null
  const reverseError =
    jobError?.kind === 'reverse' && jobError.mode === mode ? jobError.message : null
  const equivalentError =
    jobError?.kind === 'equivalents' && jobError.mode === mode ? jobError.message : null

  const tabs: { view: View; label: string }[] = [
    { view: 'forward', label: t('tabs.forward') },
    { view: 'reverse', label: t('tabs.reverse') },
    { view: 'equivalents', label: t('tabs.equivalents') },
    { view: 'settings', label: t('tabs.settings') },
  ]

  return (
    <I18nContext.Provider value={i18n}>
      <div className="app">
        <a className="skip-link" href="#workspace">{t('app.skip')}</a>
        <header className="page-header">
          <h1>{t('app.title')}</h1>
          <div className="preferences">
            <button
              type="button"
              className="preference-button"
              aria-label={t('prefs.theme.toggle')}
              onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
            >
              <ThemeIcon theme={theme} />
              <span>{theme === 'dark' ? t('prefs.theme.toLight') : t('prefs.theme.toDark')}</span>
            </button>
            <label className="preference-select">
              <GlobeIcon />
              <span className="sr-only">{t('prefs.language')}</span>
              <select
                aria-label={t('prefs.language')}
                value={locale}
                onChange={(event) => setLocale(event.target.value as Locale)}
              >
                {SUPPORTED_LOCALES.map((item) => (
                  <option key={item} value={item}>
                    {LOCALE_NAMES[item]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>

        <div className="toolbar">
          <nav className="view-tabs" aria-label={t('app.navLabel')}>
            {tabs.map((tab) => (
              <button
                key={tab.view}
                type="button"
                className={`view-tab${view === tab.view ? ' is-active' : ''}`}
                aria-current={view === tab.view ? 'page' : undefined}
                onClick={() => changeView(tab.view)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
          <div className="mode-control" role="group" aria-label={t('tabs.modeLabel')}>
            <span className="mode-caption">{t('tabs.modeLabel')}</span>
            <button
              type="button"
              className={`mode-button${mode === 'normal' ? ' is-active' : ''}`}
              aria-pressed={mode === 'normal'}
              onClick={() => setMode('normal')}
            >
              {t('tabs.normalMode')}
            </button>
            <button
              type="button"
              className={`mode-button${mode === 'xperfect' ? ' is-active' : ''}`}
              aria-pressed={mode === 'xperfect'}
              onClick={() => setMode('xperfect')}
            >
              {t('tabs.xperfectMode')}
            </button>
          </div>
        </div>

        <main id="workspace" className={`workspace view-${view}`}>
          {view === 'forward' ? (
            <ForwardView
              mode={mode}
              counts={workspace.forward[mode]}
              onChange={updateForwardCount}
              onClear={() =>
                setWorkspace((current) => ({
                  ...current,
                  forward: { ...current.forward, [mode]: {} },
                }))
              }
            />
          ) : null}

          {view === 'reverse' ? (
            <ReverseView
              mode={mode}
              model={model}
              solver={solver}
              form={workspace.reverse[mode]}
              onFieldChange={(field, value) => updateReverseForm({ [field]: value })}
              onFixedChange={updateReverseFixed}
              onSolverChange={setSolver}
              onRun={(input) => {
                void runReverse(input)
              }}
              onCancel={() => cancelJob('reverse')}
              onClearResult={() => {
                setReverseOutput(null)
                clearError('reverse')
              }}
              onClearFixed={() => updateReverseForm({ fixed: {} })}
              pending={scopedReversePending !== null}
              error={reverseError}
              last={reverseOutput}
            />
          ) : null}

          {view === 'equivalents' ? (
            <EquivalentsView
              mode={mode}
              model={model}
              solver={solver}
              form={workspace.equivalents[mode]}
              onFieldChange={(field, value) => updateEquivalentForm({ [field]: value })}
              onFixedChange={updateEquivalentFixed}
              onSolverChange={setSolver}
              onRun={(input, maxSolutions) => {
                void runEquivalents(input, maxSolutions)
              }}
              onCancel={() => cancelJob('equivalents')}
              onClearResult={() => {
                setEquivalentOutput(null)
                clearError('equivalents')
              }}
              onClearFixed={() => updateEquivalentForm({ fixed: {} })}
              pending={scopedEquivalentPending !== null}
              error={equivalentError}
              last={equivalentOutput}
            />
          ) : null}

          {view === 'settings' ? (
            <SettingsView
              mode={mode}
              model={model}
              onApply={(next) => setModel(normalizeModel(next))}
              onReset={() => setModel(createDefaultModel())}
            />
          ) : null}
        </main>

        <footer className="site-footer">
          <p>
            {t('app.footerSource')}{' '}
            <a
              href="https://github.com/SleepingCui/tuftools"
              target="_blank"
              rel="noreferrer"
            >
              tuftools
            </a>
            {t('app.footerLicense')}
          </p>
        </footer>
      </div>
    </I18nContext.Provider>
  )
}
