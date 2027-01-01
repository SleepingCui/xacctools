// 浏览器版 XACC 反推 / 等效组合求解器。
// 逐段移植自 tuftools/src/xacc_solver.cpp（MIT License，Copyright (c) 2026 sleepingcui）。
// 使用 Number 的安全整数运算；任何会越过 2^53-1 的中间量都会被当作溢出并跳过。

import {
  SCORE_SCALE,
  WEIGHT_UNITS,
  accPercent,
  ceilDivAny,
  floorDivAny,
  formatAchievedAcc,
  gcd,
  keysForMode,
  modelCost,
  modelWeight,
  optionsFor,
  roundHalfAwayFromZero,
  safeAdd,
  safeMul,
  safeSub,
  targetUnits,
  targetWindow,
  type JudgementCounts,
  type JudgementKey,
  type ReverseInput,
  type XaccEquivalentResult,
  type XaccModel,
  type XaccReverseResult,
  type XaccSolver,
  type XaccStatus,
} from './xacc'
import { translate, type Locale, type MessageKey, type MessageParams } from './i18n'

const COST_INF = Number.POSITIVE_INFINITY
const NOTE_INF = Number.MAX_SAFE_INTEGER
const LARGE_DISTANCE = Math.floor(Number.MAX_SAFE_INTEGER / 4)
const MAX_LEGACY_STATES = 2_000_000
const MAX_DOMINANCE_ENTRIES = 2_000_000
const MAX_LEX_TIES = 64
const TIE_EPSILON = 1e-9
const MAX_SOLUTIONS = 4096

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

interface Item {
  key: JudgementKey
  keyIndex: number
  weight: number
  cost: number
  u: number
  ur: number
}

interface Candidate {
  valid: boolean
  score: number
  cost: number
  nonBase: number
  distance: number
  counts: number[]
}

function emptyCandidate(): Candidate {
  return { valid: false, score: 0, cost: 0, nonBase: NOTE_INF, distance: 0, counts: [] }
}

function countsPreferEarlier(a: number[], b: number[]): boolean {
  const count = Math.min(a.length, b.length)
  for (let i = 0; i < count; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return a.length > b.length
}

function candidateBetter(a: Candidate, b: Candidate): boolean {
  if (!b.valid) return true
  if (a.distance !== b.distance) return a.distance < b.distance
  if (a.cost !== b.cost) return a.cost < b.cost
  if (a.nonBase !== b.nonBase) return a.nonBase < b.nonBase
  return countsPreferEarlier(a.counts, b.counts)
}

function emptyReverseResult(): XaccReverseResult {
  return {
    status: 'invalid_input',
    message: '',
    counts: {},
    scoreUnits: 0,
    distanceUnits: 0,
    costUnits: 0,
    actualAcc: 0,
    exact: false,
    optimal: false,
    solver: 'automatic',
    nodes: 0,
    pruned: 0,
    incumbentUpdates: 0,
    states: 0,
    cells: 0,
    elapsedMs: 0,
    note: '',
  }
}

class Search {
  private readonly locale: Locale
  private readonly model: XaccModel
  private readonly target: ReverseInput['target']
  private readonly total: number
  private readonly options: ReverseInput['options']
  private readonly keys: readonly JudgementKey[]
  private readonly fixedIn: JudgementCounts

  private readonly fixedCounts = new Map<JudgementKey, number>()
  private readonly items: Item[] = []
  private freeNotes = 0
  private fixedScore = 0
  private fixedCost = 0
  private targetUnits = 0
  private windowLow = 0
  private windowHigh = 0
  private baseScoreAll = 0
  private targetLoss = 0
  private gcdValue = 1
  private maxUr = 0
  private baseIndex = 0
  private n = 0

  private branch: number[] = []
  private assigned: number[] = []
  private suffixMin: number[] = []
  private suffixMax: number[] = []
  private suffixGcd: number[] = []
  private seen = new Map<string, { cost: number; nonBase: number }>()
  private incumbent: Candidate = emptyCandidate()
  private nodes = 0
  private pruned = 0
  private incumbentUpdates = 0
  private budgetHit = false
  private started = 0

  constructor(input: ReverseInput, locale: Locale = 'cn') {
    this.locale = locale
    this.model = input.model
    this.target = input.target
    this.total = input.total
    this.options = input.options
    this.keys = keysForMode(input.xperfect)
    this.fixedIn = input.fixed
  }

  private t(key: MessageKey, params?: MessageParams): string {
    return translate(this.locale, key, params)
  }

  run(): XaccReverseResult {
    this.started = nowMs()
    const prepared = this.prepare()
    if (!prepared.ok) return this.fail('invalid_input', prepared.error)

    const emptyCounts = new Array<number>(this.n).fill(0)
    if (this.freeNotes === 0) {
      const only: Candidate = {
        valid: true,
        counts: emptyCounts,
        score: this.fixedScore,
        cost: this.fixedCost,
        nonBase: 0,
        distance: Math.abs(this.fixedScore - this.targetUnits),
      }
      const used = this.options.solver === 'automatic' ? 'exact_dp' : this.options.solver
      const result = this.buildResult(only, true, used, 0, 0)
      if (!result.exact) result.message = this.t('solver.msg.fixedMismatch')
      return result
    }

    let minWeight = this.items[0].weight
    let maxWeight = this.items[0].weight
    for (const item of this.items) {
      minWeight = Math.min(minWeight, item.weight)
      maxWeight = Math.max(maxWeight, item.weight)
    }
    let span = safeMul(this.freeNotes, minWeight)
    let reachableLow: number | null = span === null ? null : safeAdd(this.fixedScore, span)
    if (span === null || reachableLow === null) return this.fail('invalid_input', this.t('solver.msg.scoreOverflow'))
    span = safeMul(this.freeNotes, maxWeight)
    let reachableHigh: number | null = span === null ? null : safeAdd(this.fixedScore, span)
    if (span === null || reachableHigh === null) return this.fail('invalid_input', this.t('solver.msg.scoreOverflow'))
    if (reachableHigh < this.windowLow || reachableLow > this.windowHigh) {
      const lowText = formatAchievedAcc(accPercent(reachableLow, this.total), this.target.decimals)
      const highText = formatAchievedAcc(accPercent(reachableHigh, this.total), this.target.decimals)
      return this.fail('out_of_range', this.t('solver.msg.outOfRange', { low: lowText, high: highText }))
    }

    let divisor = 0
    for (const item of this.items) {
      item.u = item.weight - minWeight
      divisor = gcd(divisor, item.u)
    }
    this.baseIndex = 0
    for (let i = 1; i < this.n; i += 1) {
      const item = this.items[i]
      const base = this.items[this.baseIndex]
      if (item.u < base.u || (item.u === base.u && item.cost < base.cost)) this.baseIndex = i
    }

    span = safeMul(this.freeNotes, minWeight)
    const baseScore = span === null ? null : safeAdd(this.fixedScore, span)
    if (span === null || baseScore === null) return this.fail('invalid_input', this.t('solver.msg.scoreOverflow'))
    this.baseScoreAll = baseScore

    if (divisor <= 0) {
      let cheapest = 0
      for (let i = 1; i < this.n; i += 1) {
        if (this.items[i].cost < this.items[cheapest].cost) cheapest = i
      }
      const counts = new Array<number>(this.n).fill(0)
      counts[cheapest] = this.freeNotes
      const cost = safeAdd(this.fixedCost, this.freeNotes * this.items[cheapest].cost)
      if (cost === null) return this.fail('invalid_input', this.t('solver.msg.costOverflow'))
      const only: Candidate = {
        valid: true,
        counts,
        score: this.baseScoreAll,
        cost,
        nonBase: this.freeNotes - counts[this.baseIndex],
        distance: Math.abs(this.baseScoreAll - this.targetUnits),
      }
      return this.buildResult(only, true, 'exact_dp', 0, 1)
    }

    this.gcdValue = divisor
    this.maxUr = 0
    for (const item of this.items) {
      item.ur = item.u / divisor
      this.maxUr = Math.max(this.maxUr, item.ur)
    }
    this.targetLoss = this.targetUnits - this.baseScoreAll
    const cells = this.estimateCells()
    let chosen: XaccSolver = this.options.solver
    if (chosen === 'automatic') {
      chosen = cells <= this.options.maxDpCells ? 'exact_dp' : 'branch_and_bound'
    }
    if (chosen === 'exact_dp' && cells > this.options.maxDpCells) {
      return this.fail(
        'budget_exhausted',
        this.t('solver.msg.exactTooLarge', {
          cells: Math.trunc(cells),
          budget: this.options.maxDpCells,
        }),
      )
    }
    if (chosen === 'legacy_map_dp') return this.runLegacy()
    if (chosen === 'branch_and_bound') return this.runBranchAndBound()
    return this.runDenseDp()
  }

  private prepare(): { ok: true } | { ok: false; error: string } {
    if (this.total < 0) return { ok: false, error: this.t('solver.msg.negativeTotal') }
    for (const key of Object.keys(this.fixedIn) as JudgementKey[]) {
      const value = this.fixedIn[key]
      if (value === undefined) continue
      if (!Number.isSafeInteger(value) || value < 0) {
        return { ok: false, error: this.t('solver.msg.negativeFixed', { key }) }
      }
      if (!this.keys.includes(key)) {
        return { ok: false, error: this.t('solver.msg.keyNotInMode', { key }) }
      }
    }
    const win = targetWindow(this.target, this.total, this.locale)
    if ('error' in win) return { ok: false, error: win.error }
    this.windowLow = win.low
    this.windowHigh = win.high
    const units = targetUnits(this.target, this.total)
    if (units === null) return { ok: false, error: this.t('solver.msg.targetTotalOverflow') }
    this.targetUnits = units

    let fixedNotes = 0
    for (let index = 0; index < this.keys.length; index += 1) {
      const key = this.keys[index]
      const count = this.fixedIn[key]
      if (count === undefined) {
        this.items.push({
          key,
          keyIndex: index,
          weight: modelWeight(key),
          cost: modelCost(this.model, key),
          u: 0,
          ur: 0,
        })
        continue
      }
      const nextFixed = safeAdd(fixedNotes, count)
      if (nextFixed === null) return { ok: false, error: this.t('solver.msg.fixedOverflow') }
      fixedNotes = nextFixed
      const scoreAdd = safeMul(modelWeight(key), count)
      const nextScore = scoreAdd === null ? null : safeAdd(this.fixedScore, scoreAdd)
      if (scoreAdd === null || nextScore === null) {
        return { ok: false, error: this.t('solver.msg.fixedScoreOverflow') }
      }
      this.fixedScore = nextScore
      const costAdd = safeMul(modelCost(this.model, key), count)
      const nextCost = costAdd === null ? null : safeAdd(this.fixedCost, costAdd)
      if (costAdd === null || nextCost === null) {
        return { ok: false, error: this.t('solver.msg.fixedCostOverflow') }
      }
      this.fixedCost = nextCost
      this.fixedCounts.set(key, count)
    }
    if (fixedNotes > this.total) return { ok: false, error: this.t('solver.msg.fixedExceedsTotal') }
    this.freeNotes = this.total - fixedNotes
    this.n = this.items.length
    if (this.freeNotes > 0 && this.n === 0) return { ok: false, error: this.t('solver.msg.noFree') }
    return { ok: true }
  }

  private estimateCells(): number {
    if (this.n === 0 || this.maxUr <= 0) return 1
    if (this.freeNotes > this.options.maxDpCells) return this.options.maxDpCells + 1
    let cells = 0
    for (let t = 1; t <= this.freeNotes; t += 1) {
      cells += t * this.maxUr + 1
      if (cells > this.options.maxDpCells) break
    }
    return cells
  }

  private fail(status: XaccStatus, message: string): XaccReverseResult {
    const result = emptyReverseResult()
    result.status = status
    result.message = message
    result.elapsedMs = nowMs() - this.started
    result.solver = this.options.solver === 'automatic' ? 'exact_dp' : this.options.solver
    return result
  }

  private buildResult(
    best: Candidate,
    optimal: boolean,
    solver: XaccSolver,
    states: number,
    cells: number,
  ): XaccReverseResult {
    const result = emptyReverseResult()
    result.status = 'ok'
    result.costUnits = best.cost
    result.scoreUnits = best.score
    result.actualAcc = accPercent(best.score, this.total)
    result.exact = best.score >= this.windowLow && best.score <= this.windowHigh
    result.optimal = optimal
    result.distanceUnits = best.distance
    result.solver = solver
    result.nodes = this.nodes
    result.pruned = this.pruned
    result.incumbentUpdates = this.incumbentUpdates
    result.states = states
    result.cells = cells
    result.elapsedMs = nowMs() - this.started
    for (const [key, count] of this.fixedCounts) result.counts[key] = count
    for (let i = 0; i < this.n; i += 1) result.counts[this.items[i].key] = best.counts[i]
    if (!result.exact) {
      result.message = this.t('solver.msg.inexact', {
        total: this.total,
        decimals: this.target.decimals,
      })
    }
    if (!optimal) result.note = this.t('solver.msg.budgetUnproven')
    return result
  }

  // ------------------------------------------------------------- dense DP ---

  private runDenseDp(): XaccReverseResult {
    const free = this.freeNotes
    const offsets = new Array<number>(free + 2).fill(0)
    let totalCells = 0
    for (let t = 1; t <= free; t += 1) {
      const width = t * this.maxUr + 1
      offsets[t] = totalCells
      totalCells += width
      if (totalCells > this.options.maxDpCells) {
        return this.fail('budget_exhausted', this.t('solver.msg.dpBudget'))
      }
    }
    offsets[free + 1] = totalCells
    const choice = new Uint16Array(totalCells)
    let previousCost = new Float64Array(1)
    let previousNonBase = new Float64Array(1)
    previousCost[0] = 0
    previousNonBase[0] = 0

    for (let t = 1; t <= free; t += 1) {
      const base = offsets[t]
      const width = offsets[t + 1] - base
      const currentCost = new Float64Array(width).fill(COST_INF)
      const currentNonBase = new Float64Array(width).fill(COST_INF)
      const previousWidth = previousCost.length
      for (let i = 0; i < this.n; i += 1) {
        const step = this.items[i].ur
        const stepCost = this.items[i].cost
        const stepNonBase = i === this.baseIndex ? 0 : 1
        for (let k = 0; k < previousWidth; k += 1) {
          const sourceCost = previousCost[k]
          if (sourceCost >= COST_INF) continue
          const target = k + step
          if (target >= width) continue
          const candidateCost = safeAdd(sourceCost, stepCost)
          if (candidateCost === null) continue
          const candidateNonBase = previousNonBase[k] + stepNonBase
          if (
            candidateCost < currentCost[target] ||
            (candidateCost === currentCost[target] && candidateNonBase < currentNonBase[target])
          ) {
            currentCost[target] = candidateCost
            currentNonBase[target] = candidateNonBase
            choice[base + target] = i
          }
        }
      }
      previousCost = currentCost
      previousNonBase = currentNonBase
    }

    let found = false
    let bestDistance = 0
    let bestCost = 0
    let bestNonBase = 0
    const ties: number[] = []
    for (let k = 0; k < previousCost.length; k += 1) {
      const entryCost = previousCost[k]
      if (entryCost >= COST_INF) continue
      const loss = safeMul(k, this.gcdValue)
      if (loss === null) continue
      const score = safeAdd(this.baseScoreAll, loss)
      if (score === null) continue
      const distance = Math.abs(score - this.targetUnits)
      const cost = safeAdd(this.fixedCost, entryCost)
      if (cost === null) continue
      const better =
        !found ||
        distance < bestDistance ||
        (distance === bestDistance &&
          (cost < bestCost || (cost === bestCost && previousNonBase[k] < bestNonBase)))
      if (better) {
        found = true
        bestDistance = distance
        bestCost = cost
        bestNonBase = previousNonBase[k]
        ties.length = 0
        ties.push(k)
      } else if (
        distance === bestDistance &&
        cost === bestCost &&
        previousNonBase[k] === bestNonBase &&
        ties.length < MAX_LEX_TIES
      ) {
        ties.push(k)
      }
    }
    if (!found) return this.fail('unreachable', this.t('solver.msg.dpNoReachable'))

    let best = emptyCandidate()
    for (const tie of ties) {
      const counts = new Array<number>(this.n).fill(0)
      let k = tie
      for (let t = free; t >= 1; t -= 1) {
        const index = choice[offsets[t] + k]
        counts[index] += 1
        k -= this.items[index].ur
      }
      if (k !== 0) continue
      const loss = safeMul(tie, this.gcdValue)
      const score = loss === null ? null : safeAdd(this.baseScoreAll, loss)
      if (loss === null || score === null) continue
      let cost: number | null = this.fixedCost
      for (let i = 0; i < this.n; i += 1) {
        const add = safeMul(this.items[i].cost, counts[i])
        cost = add === null || cost === null ? null : safeAdd(cost, add)
        if (cost === null) break
      }
      if (cost === null) continue
      const candidate: Candidate = {
        valid: true,
        counts,
        score,
        cost,
        nonBase: free - counts[this.baseIndex],
        distance: Math.abs(score - this.targetUnits),
      }
      if (candidateBetter(candidate, best)) best = candidate
    }
    if (!best.valid) return this.fail('unreachable', this.t('solver.msg.dpBacktrack'))
    return this.buildResult(best, true, 'exact_dp', 0, totalCells)
  }

  // ------------------------------------------------------- branch and bound ---

  private branchDistance(lo: number, hi: number, accumulatedUr: number, congruence: number): number {
    if (congruence <= 0) {
      const value = safeMul(accumulatedUr, this.gcdValue)
      if (value === null) return 0
      return Math.abs(value - this.targetLoss)
    }
    const first = ceilDivAny(lo - accumulatedUr, congruence)
    const last = floorDivAny(hi - accumulatedUr, congruence)
    if (first > last) return LARGE_DISTANCE
    const targetUr = this.targetLoss / this.gcdValue
    let middle = Math.trunc(roundHalfAwayFromZero((targetUr - accumulatedUr) / congruence))
    middle = Math.max(first, Math.min(last, middle))
    let best = LARGE_DISTANCE
    for (let j = middle - 1; j <= middle + 1; j += 1) {
      if (j < first || j > last) continue
      const ur = accumulatedUr + congruence * j
      const value = safeMul(ur, this.gcdValue)
      if (value === null) continue
      best = Math.min(best, Math.abs(value - this.targetLoss))
    }
    return best
  }

  private lpCostBound(remaining: number, neededUr: number): number | null {
    let found = false
    let best = 0
    for (let i = 0; i < this.n; i += 1) {
      const contributed = this.items[i].ur * remaining
      if (Math.abs(contributed - neededUr) <= TIE_EPSILON) {
        const value = remaining * this.items[i].cost
        if (!found || value < best) {
          best = value
          found = true
        }
      }
    }
    for (let i = 0; i < this.n; i += 1) {
      for (let j = i + 1; j < this.n; j += 1) {
        const difference = this.items[i].ur - this.items[j].ur
        if (difference === 0) continue
        const left = (neededUr - remaining * this.items[j].ur) / difference
        const right = remaining - left
        if (left < -TIE_EPSILON || right < -TIE_EPSILON) continue
        const value =
          Math.max(0, left) * this.items[i].cost + Math.max(0, right) * this.items[j].cost
        if (!found || value < best) {
          best = value
          found = true
        }
      }
    }
    return found ? best : null
  }

  private seedCandidate(counts: number[]): void {
    const candidate: Candidate = {
      valid: true,
      counts,
      cost: this.fixedCost,
      score: this.fixedScore,
      nonBase: 0,
      distance: 0,
    }
    for (let i = 0; i < this.n; i += 1) {
      const scoreAdd = safeMul(this.items[i].weight, counts[i])
      const costAdd = safeMul(this.items[i].cost, counts[i])
      const nextScore = scoreAdd === null ? null : safeAdd(candidate.score, scoreAdd)
      const nextCost = costAdd === null ? null : safeAdd(candidate.cost, costAdd)
      if (nextScore === null || nextCost === null) return
      candidate.score = nextScore
      candidate.cost = nextCost
    }
    candidate.nonBase = this.freeNotes - counts[this.baseIndex]
    candidate.distance = Math.abs(candidate.score - this.targetUnits)
    if (candidateBetter(candidate, this.incumbent)) {
      this.incumbent = candidate
      this.incumbentUpdates += 1
    }
  }

  private seedIncumbent(): void {
    const counts = new Array<number>(this.n).fill(0)
    for (let i = 0; i < this.n; i += 1) {
      counts.fill(0)
      counts[i] = this.freeNotes
      this.seedCandidate(counts)
    }
    const targetUr = this.targetLoss / this.gcdValue
    for (let i = 0; i < this.n; i += 1) {
      for (let j = 0; j < this.n; j += 1) {
        if (i === j) continue
        const difference = this.items[i].ur - this.items[j].ur
        let guess: number
        if (difference === 0) {
          guess = Math.floor(this.freeNotes / 2)
        } else {
          const raw = (targetUr - this.freeNotes * this.items[j].ur) / difference
          if (raw < -4 || raw > this.freeNotes + 4) continue
          guess = roundHalfAwayFromZero(raw)
        }
        for (let delta = -2; delta <= 2; delta += 1) {
          const first = guess + delta
          if (first < 0 || first > this.freeNotes) continue
          counts.fill(0)
          counts[i] = first
          counts[j] = this.freeNotes - first
          this.seedCandidate(counts)
        }
      }
    }
  }

  private evaluateLeaf(finalUr: number, accumulatedCost: number, nonBase: number): void {
    const counts = new Array<number>(this.n).fill(0)
    for (let p = 0; p < this.n; p += 1) counts[this.branch[p]] += this.assigned[p]
    const loss = safeMul(finalUr, this.gcdValue)
    if (loss === null) return
    const score = safeAdd(this.baseScoreAll, loss)
    if (score === null) return
    const candidate: Candidate = {
      valid: true,
      counts,
      score,
      cost: accumulatedCost,
      nonBase,
      distance: Math.abs(score - this.targetUnits),
    }
    if (candidateBetter(candidate, this.incumbent)) {
      this.incumbent = candidate
      this.incumbentUpdates += 1
    }
  }

  private dfs(
    position: number,
    remaining: number,
    accumulatedUr: number,
    accumulatedCost: number,
    nonBase: number,
  ): void {
    this.nodes += 1
    const overNodes = this.nodes > this.options.maxNodes
    const overTime = (this.nodes & 0x3ff) === 0 && nowMs() - this.started > this.options.maxSeconds * 1000
    if (overNodes || overTime) {
      this.budgetHit = true
      return
    }
    if (position >= this.n) return

    if (position === this.n - 1) {
      this.assigned[position] = remaining
      const last = this.items[this.branch[position]]
      const add = safeMul(last.cost, remaining)
      if (add === null) {
        this.budgetHit = true
        return
      }
      const extra = this.branch[position] === this.baseIndex ? 0 : remaining
      this.evaluateLeaf(
        accumulatedUr + remaining * last.ur,
        accumulatedCost + add,
        nonBase + extra,
      )
      return
    }

    const neededUr = this.targetLoss / this.gcdValue - accumulatedUr

    // 相同的 (position, remaining, accumulatedUr) 拥有相同的未来。
    const seenKey = `${position}|${remaining}|${accumulatedUr}`
    const seen = this.seen.get(seenKey)
    if (seen !== undefined && seen.cost < accumulatedCost && seen.nonBase <= nonBase) {
      this.pruned += 1
      return
    }
    if (seen === undefined) {
      if (this.seen.size < MAX_DOMINANCE_ENTRIES) this.seen.set(seenKey, { cost: accumulatedCost, nonBase })
    } else if (accumulatedCost < seen.cost) {
      this.seen.set(seenKey, { cost: accumulatedCost, nonBase })
    }

    const minUr = this.suffixMin[position]
    const maxUr = this.suffixMax[position]
    const congruence = this.suffixGcd[position]
    const reachableFirst = accumulatedUr + remaining * minUr
    const reachableLast = accumulatedUr + remaining * maxUr
    const bestGuess = this.branchDistance(reachableFirst, reachableLast, accumulatedUr, congruence)
    const allowed = this.incumbent.valid ? this.incumbent.distance : LARGE_DISTANCE
    if (bestGuess > allowed) {
      this.pruned += 1
      return
    }
    if (bestGuess === 0 && this.incumbent.valid && this.incumbent.distance === 0) {
      const bound = this.lpCostBound(remaining, neededUr)
      if (bound !== null && accumulatedCost + bound > this.incumbent.cost) {
        this.pruned += 1
        return
      }
    }

    const item = this.items[this.branch[position]]
    const nextMin = this.suffixMin[position + 1]
    const nextMax = this.suffixMax[position + 1]
    let low = 0
    let high = remaining
    let canBound = true

    const lowSlope = safeMul(this.gcdValue, item.ur - nextMin)
    const highSlope = safeMul(this.gcdValue, item.ur - nextMax)
    const sharedUr = safeMul(this.gcdValue, accumulatedUr)
    let lowBase: number | null = sharedUr
    const remainingMin = safeMul(this.gcdValue, remaining)
    const minPart = remainingMin === null ? null : safeMul(remainingMin, nextMin)
    if (lowBase !== null && minPart !== null) lowBase = safeAdd(lowBase, minPart)
    else lowBase = null
    let highBase: number | null = sharedUr
    const maxPart = remainingMin === null ? null : safeMul(remainingMin, nextMax)
    if (highBase !== null && maxPart !== null) highBase = safeAdd(highBase, maxPart)
    else highBase = null
    const upperTarget = safeAdd(this.targetLoss, allowed)
    const lowerTarget = safeSub(this.targetLoss, allowed)
    if (
      lowSlope === null ||
      highSlope === null ||
      lowBase === null ||
      highBase === null ||
      upperTarget === null ||
      lowerTarget === null
    ) {
      canBound = false
    }

    if (canBound) {
      const applyLe = (slope: number, base: number, bound: number): void => {
        const difference = safeSub(bound, base)
        if (difference === null) return
        if (slope === 0) {
          if (difference < 0) {
            low = 1
            high = 0
          }
          return
        }
        if (slope > 0) {
          const limit = floorDivAny(difference, slope)
          if (limit < high) high = limit
        } else {
          const limit = ceilDivAny(difference, slope)
          if (limit > low) low = limit
        }
      }
      applyLe(lowSlope as number, lowBase as number, upperTarget as number)
      const negHighSlope = safeSub(0, highSlope as number)
      const negHighBase = safeSub(0, highBase as number)
      const negLowerTarget = safeSub(0, lowerTarget as number)
      if (negHighSlope !== null && negHighBase !== null && negLowerTarget !== null) {
        applyLe(negHighSlope, negHighBase, negLowerTarget)
      }
    }

    if (low < 0) low = 0
    if (high > remaining) high = remaining
    if (low > high) {
      this.pruned += 1
      return
    }

    const span = high - low
    let center = low
    if (item.ur > 0) {
      const ratio = neededUr / item.ur
      let guess = low
      if (ratio >= high) guess = high
      else if (ratio > low) guess = Math.trunc(roundHalfAwayFromZero(ratio))
      if (guess < low) guess = low
      if (guess > high) guess = high
      center = guess
    } else {
      center = high
    }

    for (let step = 0; step <= span; step += 1) {
      const takes = [center - step, center + step]
      for (let which = 0; which < 2; which += 1) {
        if (step === 0 && which === 1) continue
        const take = takes[which]
        if (take < low || take > high) continue
        this.assigned[position] = take
        const add = safeMul(item.cost, take)
        if (add === null) {
          this.budgetHit = true
          return
        }
        this.dfs(
          position + 1,
          remaining - take,
          accumulatedUr + take * item.ur,
          accumulatedCost + add,
          nonBase + (this.branch[position] === this.baseIndex ? 0 : take),
        )
        if (this.budgetHit) return
      }
    }
  }

  private runBranchAndBound(): XaccReverseResult {
    this.branch = Array.from({ length: this.n }, (_, index) => index)
    this.branch.sort((a, b) => {
      const x = this.items[a]
      const y = this.items[b]
      if (x.ur !== y.ur) return y.ur - x.ur
      if (x.cost !== y.cost) return x.cost - y.cost
      return x.keyIndex - y.keyIndex
    })
    this.assigned = new Array<number>(this.n).fill(0)
    this.suffixMin = new Array<number>(this.n + 1).fill(Number.MAX_SAFE_INTEGER)
    this.suffixMax = new Array<number>(this.n + 1).fill(-Number.MAX_SAFE_INTEGER)
    this.suffixGcd = new Array<number>(this.n + 1).fill(0)
    for (let p = this.n - 1; p >= 0; p -= 1) {
      const ur = this.items[this.branch[p]].ur
      this.suffixMin[p] = Math.min(ur, this.suffixMin[p + 1])
      this.suffixMax[p] = Math.max(ur, this.suffixMax[p + 1])
      this.suffixGcd[p] = gcd(this.suffixGcd[p + 1], ur)
    }
    this.seedIncumbent()
    this.dfs(0, this.freeNotes, 0, this.fixedCost, 0)

    if (!this.incumbent.valid) {
      if (this.budgetHit) return this.fail('budget_exhausted', this.t('solver.msg.bnbNoFeasible'))
      return this.fail('unreachable', this.t('solver.msg.noFeasible'))
    }
    return this.buildResult(this.incumbent, !this.budgetHit, 'branch_and_bound', 0, 0)
  }

  // --------------------------------------------------------- legacy map DP ---

  private runLegacy(): XaccReverseResult {
    interface LossItem {
      item: number
      loss: number
      delta: number
    }
    interface State {
      deltaCost: number
      layout: number[]
    }
    let base = 0
    for (let i = 1; i < this.n; i += 1) {
      const candidate = this.items[i]
      const current = this.items[base]
      if (candidate.weight > current.weight || (candidate.weight === current.weight && candidate.cost < current.cost)) {
        base = i
      }
    }
    const baseWeight = this.items[base].weight
    const baseCost = this.items[base].cost
    const bestByLoss = new Map<number, number>()
    for (let i = 0; i < this.n; i += 1) {
      if (i === base) continue
      const loss = baseWeight - this.items[i].weight
      if (loss <= 0) continue
      const existing = bestByLoss.get(loss)
      if (existing === undefined || this.items[i].cost < this.items[existing].cost) bestByLoss.set(loss, i)
    }
    const lossItems: LossItem[] = [...bestByLoss.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([loss, item]) => ({ item, loss, delta: this.items[item].cost - baseCost }))

    const baseTotal = safeAdd(this.fixedScore, this.freeNotes * baseWeight)
    if (baseTotal === null) return this.fail('invalid_input', this.t('solver.msg.scoreOverflow'))
    const ideal = baseTotal - this.targetUnits
    const fixedPlusBase = safeAdd(this.fixedCost, this.freeNotes * baseCost)
    if (fixedPlusBase === null) return this.fail('invalid_input', this.t('solver.msg.costOverflow'))

    if (lossItems.length === 0) {
      const counts = new Array<number>(this.n).fill(0)
      counts[base] = this.freeNotes
      const only: Candidate = {
        valid: true,
        counts,
        score: baseTotal,
        cost: fixedPlusBase,
        nonBase: this.freeNotes - counts[this.baseIndex],
        distance: Math.abs(baseTotal - this.targetUnits),
      }
      return this.buildResult(only, true, 'legacy_map_dp', 0, 0)
    }

    const denominator = 200 * 10 ** this.target.decimals
    const product = safeMul(this.total, SCORE_SCALE)
    if (product === null) return this.fail('invalid_input', this.t('solver.msg.targetTotalOverflow'))
    const halfExact = Math.ceil(product / denominator)
    const slack = Math.floor((SCORE_SCALE * 4) / 10)
    const cap = Math.floor((4096 * SCORE_SCALE) / 20)
    const half = Math.min(Math.max(halfExact, slack), cap)
    let lossMin = baseTotal - (this.targetUnits + half)
    if (lossMin < 0) lossMin = 0
    const lossMax = baseTotal - (this.targetUnits - half)
    if (lossMax < 0) return this.fail('unreachable', this.t('solver.msg.maxBelowTarget'))

    let current = new Map<number, State>()
    current.set(0, { deltaCost: 0, layout: new Array<number>(lossItems.length).fill(0) })
    let best = emptyCandidate()
    let states = 1
    let budget = false

    for (let step = 0; step < this.freeNotes; step += 1) {
      const next = new Map<number, State>()
      for (const [loss, state] of current) {
        for (let i = 0; i < lossItems.length; i += 1) {
          const newLoss = loss + lossItems[i].loss
          if (newLoss > lossMax) continue
          const newCost = safeAdd(state.deltaCost, lossItems[i].delta)
          if (newCost === null) continue
          const existing = next.get(newLoss)
          if (existing === undefined || newCost < existing.deltaCost) {
            const layout = state.layout.slice()
            layout[i] += 1
            next.set(newLoss, { deltaCost: newCost, layout })
          }
        }
      }
      if (next.size === 0) break
      const used = step + 1
      for (const [loss, state] of next) {
        if (loss < lossMin) continue
        const candidateCost = safeAdd(fixedPlusBase, state.deltaCost)
        if (candidateCost === null) continue
        const distance = Math.abs(loss - ideal)
        const better =
          !best.valid ||
          distance < best.distance ||
          (distance === best.distance && candidateCost < best.cost)
        if (!better) continue
        const counts = new Array<number>(this.n).fill(0)
        for (let i = 0; i < lossItems.length; i += 1) counts[lossItems[i].item] += state.layout[i]
        counts[base] += this.freeNotes - used
        best = {
          valid: true,
          counts,
          cost: candidateCost,
          score: 0,
          nonBase: this.freeNotes - counts[this.baseIndex],
          distance,
        }
      }
      states = next.size
      if (states > MAX_LEGACY_STATES) {
        budget = true
        break
      }
      current = next
    }

    if (!best.valid) {
      if (budget) return this.fail('budget_exhausted', this.t('solver.msg.legacyBudget'))
      return this.fail('unreachable', this.t('solver.msg.legacyNoLoss'))
    }
    let score = this.fixedScore
    let cost = this.fixedCost
    for (let i = 0; i < this.n; i += 1) {
      const scoreAdd = safeMul(this.items[i].weight, best.counts[i])
      const costAdd = safeMul(this.items[i].cost, best.counts[i])
      const nextScore = scoreAdd === null ? null : safeAdd(score, scoreAdd)
      const nextCost = costAdd === null ? null : safeAdd(cost, costAdd)
      if (nextScore === null) return this.fail('invalid_input', this.t('solver.msg.scoreOverflow'))
      if (nextCost === null) return this.fail('invalid_input', this.t('solver.msg.costOverflow'))
      score = nextScore
      cost = nextCost
    }
    best.score = score
    best.cost = cost
    best.distance = Math.abs(score - this.targetUnits)
    const result = this.buildResult(best, !budget, 'legacy_map_dp', states, 0)
    const legacyNote = this.t('solver.msg.legacyNote')
    const separator = this.locale === 'cn' ? '；' : this.locale === 'en' ? '; ' : '; '
    result.note = result.note === '' ? legacyNote : `${result.note}${separator}${legacyNote}`
    return result
  }
}

export function xaccReverseSearch(input: ReverseInput, locale: Locale = 'cn'): XaccReverseResult {
  return new Search(input, locale).run()
}

// ---------------------------------------------------------- equivalent sets ---

interface DpEntryArrays {
  cost: Float64Array
  nonBase: Float64Array
}

function collectCombinations(
  offsets: number[],
  items: Item[],
  order: number[],
  k: number,
  layer: number,
  spent: number,
  budget: number,
  current: number[],
  out: number[][],
  cap: number,
  maxUr: number,
): void {
  if (out.length >= cap) return
  if (spent > budget) return
  if (k < 0) return
  if (k > layer * maxUr) return
  if (layer === 0) {
    if (k === 0 && spent === budget) out.push(current.slice())
    return
  }
  const base = offsets[layer]
  const previousBase = offsets[layer - 1]
  const previousWidth = base - previousBase
  for (const index of order) {
    const item = items[index]
    const previousK = k - item.ur
    if (previousK < 0 || previousK >= previousWidth) continue
    const nextSpent = spent + item.cost
    if (nextSpent > budget) continue
    current[index] += 1
    collectCombinations(
      offsets,
      items,
      order,
      previousK,
      layer - 1,
      nextSpent,
      budget,
      current,
      out,
      cap,
      maxUr,
    )
    current[index] -= 1
    if (out.length >= cap) return
  }
}

export function xaccEquivalents(
  input: ReverseInput,
  requestedMaxSolutions: number,
  locale: Locale = 'cn',
): XaccEquivalentResult {
  const started = nowMs()
  const out: XaccEquivalentResult = {
    status: 'invalid_input',
    message: '',
    solutions: [],
    truncated: false,
    scoreUnits: 0,
    distanceUnits: 0,
    costUnits: 0,
    actualAcc: 0,
    elapsedMs: 0,
  }
  const fail = (status: XaccStatus, message: string): XaccEquivalentResult => {
    out.status = status
    out.message = message
    out.elapsedMs = nowMs() - started
    return out
  }
  const t = (key: MessageKey, params?: MessageParams): string => translate(locale, key, params)

  const keys = keysForMode(input.xperfect)
  const n = keys.length
  const target = input.target
  const total = input.total
  const model = input.model
  const options = input.options
  const maxSolutions = Math.max(1, Math.min(MAX_SOLUTIONS, Math.trunc(requestedMaxSolutions) || 1))
  if (total <= 0) return fail('invalid_input', t('solver.msg.totalPositive'))

  let fixedNotes = 0
  let fixedScore = 0
  let fixedCost = 0
  for (const key of Object.keys(input.fixed) as JudgementKey[]) {
    const count = input.fixed[key]
    if (count === undefined) continue
    if (!Number.isSafeInteger(count) || count < 0) {
      return fail('invalid_input', t('solver.msg.negativeFixed', { key }))
    }
    if (count === 0) continue
    if (!keys.includes(key)) return fail('invalid_input', t('solver.msg.keyNotInMode', { key }))
  }
  for (const key of keys) {
    const count = input.fixed[key] ?? 0
    const nextFixed = safeAdd(fixedNotes, count)
    if (nextFixed === null) return fail('invalid_input', t('solver.msg.fixedOverflow'))
    fixedNotes = nextFixed
    const scoreAdd = safeMul(WEIGHT_UNITS[key], count)
    const costAdd = safeMul(modelCost(model, key), count)
    const nextScore = scoreAdd === null ? null : safeAdd(fixedScore, scoreAdd)
    const nextCost = costAdd === null ? null : safeAdd(fixedCost, costAdd)
    if (nextScore === null || nextCost === null) return fail('invalid_input', t('solver.msg.fixedPartOverflow'))
    fixedScore = nextScore
    fixedCost = nextCost
  }
  if (fixedNotes > total) return fail('invalid_input', t('solver.msg.fixedExceedsTotal'))
  const freeNotes = total - fixedNotes
  if (freeNotes === 0) return fail('invalid_input', t('solver.msg.noFree'))

  let minWeight = Number.POSITIVE_INFINITY
  for (const key of keys) minWeight = Math.min(minWeight, WEIGHT_UNITS[key])
  const items: Item[] = new Array<Item>(n)
  let divisor = 0
  let baseIndex = 0
  for (let i = 0; i < n; i += 1) {
    const key = keys[i]
    const weight = WEIGHT_UNITS[key]
    const cost = modelCost(model, key)
    const item: Item = {
      key,
      keyIndex: i,
      weight,
      cost,
      u: weight - minWeight,
      ur: 0,
    }
    items[i] = item
    divisor = gcd(divisor, item.u)
    if (
      item.u < items[baseIndex].u ||
      (item.u === items[baseIndex].u && item.cost < items[baseIndex].cost)
    ) {
      baseIndex = i
    }
  }
  if (divisor <= 0) return fail('invalid_input', t('solver.msg.equalWeights'))
  let maxUr = 0
  for (const item of items) {
    item.ur = item.u / divisor
    maxUr = Math.max(maxUr, item.ur)
  }
  const baseScoreAll = safeAdd(fixedScore, freeNotes * minWeight)
  if (baseScoreAll === null) return fail('invalid_input', t('solver.msg.scoreOverflow'))
  const units = targetUnits(target, total)
  if (units === null) return fail('invalid_input', t('solver.msg.targetTotalOverflow'))
  if (units < baseScoreAll) return fail('unreachable', t('solver.msg.belowMinimum'))

  const offsets = new Array<number>(freeNotes + 2).fill(0)
  let totalCells = 1
  for (let layer = 1; layer <= freeNotes; layer += 1) {
    offsets[layer] = totalCells
    totalCells += layer * maxUr + 1
    if (totalCells > options.maxDpCells) {
      return fail(
        'budget_exhausted',
        t('solver.msg.eqBudget', { cells: totalCells, budget: options.maxDpCells }),
      )
    }
  }
  offsets[freeNotes + 1] = totalCells

  let previous: DpEntryArrays = {
    cost: Float64Array.of(0),
    nonBase: Float64Array.of(0),
  }
  for (let layer = 1; layer <= freeNotes; layer += 1) {
    const base = offsets[layer]
    const width = offsets[layer + 1] - base
    const current: DpEntryArrays = {
      cost: new Float64Array(width).fill(COST_INF),
      nonBase: new Float64Array(width).fill(COST_INF),
    }
    const previousWidth = previous.cost.length
    for (let i = 0; i < n; i += 1) {
      const step = items[i].ur
      const stepCost = items[i].cost
      const stepNonBase = i === baseIndex ? 0 : 1
      for (let k = 0; k < previousWidth; k += 1) {
        const sourceCost = previous.cost[k]
        if (sourceCost >= COST_INF) continue
        const cell = k + step
        if (cell >= width) continue
        const candidateCost = safeAdd(sourceCost, stepCost)
        if (candidateCost === null) continue
        const candidateNonBase = previous.nonBase[k] + stepNonBase
        if (
          candidateCost < current.cost[cell] ||
          (candidateCost === current.cost[cell] && candidateNonBase < current.nonBase[cell])
        ) {
          current.cost[cell] = candidateCost
          current.nonBase[cell] = candidateNonBase
        }
      }
    }
    previous = current
  }

  let bestCost = COST_INF
  let bestNonBase = COST_INF
  let bestDistance = 0
  let bestKs: number[] = []
  for (let k = 0; k < previous.cost.length; k += 1) {
    const entryCost = previous.cost[k]
    const entryNonBase = previous.nonBase[k]
    if (entryCost >= COST_INF) continue
    const loss = safeMul(k, divisor)
    if (loss === null) continue
    const score = safeAdd(baseScoreAll, loss)
    if (score === null) continue
    const distance = Math.abs(score - units)
    const cost = safeAdd(fixedCost, entryCost)
    if (cost === null) continue
    const better =
      bestKs.length === 0 ||
      distance < bestDistance ||
      (distance === bestDistance &&
        (cost < bestCost || (cost === bestCost && entryNonBase < bestNonBase)))
    if (better) {
      bestDistance = distance
      bestCost = cost
      bestNonBase = entryNonBase
      bestKs = [k]
    } else if (distance === bestDistance && cost === bestCost && entryNonBase === bestNonBase) {
      bestKs.push(k)
    }
  }
  if (bestKs.length === 0) return fail('unreachable', t('solver.msg.noReachable'))

  out.scoreUnits = baseScoreAll + bestKs[0] * divisor
  out.costUnits = bestCost
  out.distanceUnits = bestDistance
  out.actualAcc = accPercent(out.scoreUnits, total)

  const order = Array.from({ length: n }, (_, index) => index)
  order.sort((a, b) => {
    const x = items[a]
    const y = items[b]
    if (x.cost !== y.cost) return x.cost - y.cost
    return x.keyIndex - y.keyIndex
  })

  const seen = new Set<string>()
  for (const k of bestKs) {
    if (out.solutions.length >= maxSolutions) {
      out.truncated = true
      break
    }
    const current = new Array<number>(n).fill(0)
    const combos: number[][] = []
    const cap = maxSolutions - out.solutions.length
    collectCombinations(
      offsets,
      items,
      order,
      k,
      freeNotes,
      fixedCost,
      bestCost,
      current,
      combos,
      cap,
      maxUr,
    )
    for (const counts of combos) {
      let comboCost: number | null = fixedCost
      let comboNonBase = 0
      let comboNotes = 0
      let ok = true
      for (let i = 0; i < n; i += 1) {
        const add = safeMul(items[i].cost, counts[i])
        if (add === null || comboCost === null) {
          ok = false
          break
        }
        comboCost = safeAdd(comboCost, add)
        if (comboCost === null) {
          ok = false
          break
        }
        comboNotes += counts[i]
        if (i !== baseIndex) comboNonBase += counts[i]
      }
      if (!ok) continue
      if (comboNotes !== freeNotes) continue
      if (comboCost !== bestCost || comboNonBase !== bestNonBase) continue
      const key = counts.join(',')
      if (seen.has(key)) continue
      seen.add(key)

      const solution: JudgementCounts = {}
      for (let i = 0; i < n; i += 1) {
        const fixed = input.fixed[items[i].key] ?? 0
        const count = fixed + counts[i]
        if (count > 0) solution[items[i].key] = count
      }
      out.solutions.push(solution)
      if (out.solutions.length >= maxSolutions) {
        out.truncated = true
        break
      }
    }
    if (out.solutions.length >= maxSolutions) {
      out.truncated = true
      break
    }
  }
  out.status = 'ok'
  out.elapsedMs = nowMs() - started
  return out
}

/** 仅用于确认 optionsFor 被导出用于 worker；避免打包器移除语义。 */
export { optionsFor }
