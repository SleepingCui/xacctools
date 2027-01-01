import type {
  ReverseInput,
  XaccEquivalentResult,
  XaccReverseResult,
} from './xacc'
import type { Locale } from './i18n'

export type WorkerRequest =
  | { id: number; kind: 'reverse'; input: ReverseInput; locale: Locale }
  | { id: number; kind: 'equivalents'; input: ReverseInput; maxSolutions: number; locale: Locale }

export type WorkerResponse =
  | { id: number; kind: 'reverse'; result: XaccReverseResult }
  | { id: number; kind: 'equivalents'; result: XaccEquivalentResult }
  | { id: number; kind: 'error'; message: string }
