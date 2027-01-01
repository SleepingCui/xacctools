import { useEffect, useRef, useState, type ReactNode } from 'react'
import { KEY_LABELS, type JudgementKey } from '../lib/xacc'
import type { MessageKey } from '../lib/i18n'
import { useI18n } from '../lib/i18nContext'

const HINT_KEYS: Record<JudgementKey, MessageKey> = {
  perfect: 'judgement.hint.perfect',
  failMiss: 'judgement.hint.failMiss',
  tooEarly: 'judgement.hint.tooEarly',
  early: 'judgement.hint.early',
  late: 'judgement.hint.late',
  ePerfect: 'judgement.hint.ePerfect',
  lPerfect: 'judgement.hint.lPerfect',
  '+perfect': 'judgement.hint.+perfect',
  xperfect: 'judgement.hint.xperfect',
  '-perfect': 'judgement.hint.-perfect',
}

export function JudgementName({ judgement }: { judgement: JudgementKey }) {
  const { t } = useI18n()
  return (
    <span className="judgement-name">
      <span>{KEY_LABELS[judgement].name}</span>
      <small>{t(HINT_KEYS[judgement])}</small>
    </span>
  )
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 退回到不依赖 Clipboard API 的复制方式。
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '-1000px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.focus()
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

export function CopyButton({
  text,
  label,
  className = '',
}: {
  text: string
  label?: string
  className?: string
}) {
  const { t } = useI18n()
  const displayLabel = label ?? t('common.copyResult')
  const [copied, setCopied] = useState<false | 'ok' | 'fail'>(false)
  const timer = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])
  const status =
    copied === 'ok' ? t('common.copied') : copied === 'fail' ? t('common.copyFailed') : displayLabel
  return (
    <button
      type="button"
      className={`secondary-button copy-button ${className}`}
      data-copied={copied === 'ok' ? 'true' : undefined}
      onClick={async (event) => {
        event.stopPropagation()
        const ok = await writeClipboard(text)
        setCopied(ok ? 'ok' : 'fail')
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), 1800)
      }}
    >
      <span aria-live="polite">{status}</span>
    </button>
  )
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />
}

export function StatusPill({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'neutral'; children: ReactNode }) {
  return <span className={`status-pill tone-${tone}`}>{children}</span>
}
