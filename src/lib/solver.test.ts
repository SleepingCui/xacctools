import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_DP_CELLS,
  DEFAULT_MAX_NODES,
  DEFAULT_MAX_SECONDS,
  WEIGHT_UNITS,
  createDefaultModel,
  keysForMode,
  optionsFor,
  targetUnits,
  targetWindow,
  type ReverseInput,
  type XaccModel,
} from './xacc'
import { xaccEquivalents, xaccReverseSearch } from './solver'

function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a += 0x6d2b79f5
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface FullCandidate {
  counts: number[]
  score: number
  cost: number
  nonBase: number
  distance: number
}

function enumerateFree(
  input: ReverseInput,
  visit: (candidate: FullCandidate) => void,
  fixedAsMinimum = false,
): void {
  const keys = keysForMode(input.xperfect)
  const fixedCounts = keys.map((key) => input.fixed[key] ?? 0)
  const fixedSum = fixedCounts.reduce((a, b) => a + b, 0)
  const free = input.total - fixedSum
  const freeKeys = fixedAsMinimum ? keys : keys.filter((key) => input.fixed[key] === undefined)
  const units = targetUnits(input.target, input.total)!
  const current = new Array<number>(freeKeys.length).fill(0)
  const minWeight = Math.min(...freeKeys.map((key) => WEIGHT_UNITS[key]))
  const baseIndex = (() => {
    let bestIndex = 0
    for (let i = 1; i < freeKeys.length; i += 1) {
      const u = WEIGHT_UNITS[freeKeys[i]] - minWeight
      const bestU = WEIGHT_UNITS[freeKeys[bestIndex]] - minWeight
      if (u < bestU || (u === bestU && input.model.costUnits[freeKeys[i]] < input.model.costUnits[freeKeys[bestIndex]])) {
        bestIndex = i
      }
    }
    return bestIndex
  })()
  const rec = (position: number, remaining: number): void => {
    if (position === freeKeys.length - 1) {
      current[position] = remaining
      let score = 0
      let cost = 0
      const allocated = fixedAsMinimum ? current.slice() : new Array<number>(keys.length).fill(0)
      if (!fixedAsMinimum) {
        for (let i = 0; i < freeKeys.length; i += 1) {
          allocated[keys.indexOf(freeKeys[i])] = current[i]
        }
      }
      const counts: number[] = []
      for (let i = 0; i < keys.length; i += 1) {
        const total = fixedCounts[i] + allocated[i]
        counts.push(total)
        score += WEIGHT_UNITS[keys[i]] * total
        cost += input.model.costUnits[keys[i]] * total
      }
      visit({
        counts,
        score,
        cost,
        nonBase: free - allocated[keys.indexOf(freeKeys[baseIndex])],
        distance: Math.abs(score - units),
      })
      return
    }
    for (let take = 0; take <= remaining; take += 1) {
      current[position] = take
      rec(position + 1, remaining - take)
    }
  }
  rec(0, free)
}

function isBetter(a: FullCandidate, b: FullCandidate): boolean {
  if (a.distance !== b.distance) return a.distance < b.distance
  if (a.cost !== b.cost) return a.cost < b.cost
  if (a.nonBase !== b.nonBase) return a.nonBase < b.nonBase
  for (let i = 0; i < a.counts.length; i += 1) {
    if (a.counts[i] !== b.counts[i]) return a.counts[i] > b.counts[i]
  }
  return false
}

function bruteBest(input: ReverseInput): FullCandidate {
  let best: FullCandidate | undefined
  enumerateFree(input, (candidate) => {
    if (best === undefined || isBetter(candidate, best)) best = candidate
  })
  return best!
}

function asArray(input: ReverseInput, counts: Partial<Record<string, number>>): number[] {
  return keysForMode(input.xperfect).map((key) => counts[key] ?? 0)
}

function makeModel(rand: () => number): XaccModel {
  const model = createDefaultModel()
  for (const key of Object.keys(model.costUnits) as (keyof typeof model.costUnits)[]) {
    model.costUnits[key] = Math.floor(rand() * 5)
  }
  return model
}

function makeInput(rand: () => number, index: number): ReverseInput {
  const xperfect = index % 3 === 0
  const keys = keysForMode(xperfect)
  const total = 1 + Math.floor(rand() * 6)
  const fixed: ReverseInput['fixed'] = {}
  if (rand() < 0.4) fixed[keys[0]] = Math.floor(rand() * Math.min(2, total + 1))
  if (rand() < 0.25) fixed[keys[3]] = Math.floor(rand() * 2)
  const fixedSum = Object.values(fixed).reduce((a, b) => a + (b ?? 0), 0)
  if (fixedSum > total) return makeInput(rand, index)
  // 以某个真实可达的分布为目标，并保留足够的小数位，保证窗口内至少有一个分数。
  const free = total - fixedSum
  const fixedCounts = keys.map((key) => fixed[key] ?? 0)
  const freeKeys = keys.filter((key) => fixed[key] === undefined)
  const sampleCounts = new Array<number>(keys.length).fill(0)
  if (free > 0) sampleCounts[keys.indexOf(freeKeys[Math.floor(rand() * freeKeys.length)])] = free
  let sampleScore = 0
  for (let i = 0; i < keys.length; i += 1) sampleScore += WEIGHT_UNITS[keys[i]] * (fixedCounts[i] + sampleCounts[i])
  const decimals = total >= 10 ? 2 : 1
  const numerator = Math.round((sampleScore * 100 * 10 ** decimals) / (total * 1000))
  return {
    xperfect,
    total,
    fixed,
    target: { numerator, decimals },
    model: makeModel(rand),
    options: {
      solver: 'automatic',
      maxNodes: DEFAULT_MAX_NODES,
      maxDpCells: DEFAULT_MAX_DP_CELLS,
      maxSeconds: DEFAULT_MAX_SECONDS,
    },
  }
}

describe('目标与精度', () => {
  it('把 98.07% 映射到正确的目标窗口', () => {
    expect(targetUnits({ numerator: 9807, decimals: 2 }, 1000)).toBe(980700)
    expect(targetWindow({ numerator: 9807, decimals: 2 }, 1000)).toEqual({ low: 980650, high: 980749 })
  })
  it('接受 0、100 和带省略小数位的写法', () => {
    expect(targetWindow({ numerator: 0, decimals: 0 }, 10)).toEqual({ low: 0, high: 49 })
    expect(targetWindow({ numerator: 100, decimals: 0 }, 10)).toEqual({ low: 9950, high: 10049 })
  })
})

describe('XACC 反推与暴力枚举一致', () => {
  const random = seeded(20260101)
  for (let index = 0; index < 44; index += 1) {
    const input = makeInput(random, index)
    it(`案例 ${index}: ${input.xperfect ? 'XPerfect' : '普通'} 物量 ${input.total}`, () => {
      const expected = bruteBest(input)
      for (const solver of ['exact_dp', 'branch_and_bound'] as const) {
        const result = xaccReverseSearch({ ...input, options: { ...input.options, solver } })
        expect(result.status, result.message).toBe('ok')
        expect(result.optimal, result.note).toBe(true)
        expect(result.solver).toBe(solver)
        const actualCounts = asArray(input, result.counts)
        expect(actualCounts.reduce((sum, value) => sum + value, 0)).toBe(input.total)
        // 精确 DP 与上游一样只对前 64 个并列状态做字典序回溯，因此这里验证
        // 目标函数值；分支定界应完整地达到暴力枚举的字典序最优解。
        if (solver === 'branch_and_bound') expect(actualCounts).toEqual(expected.counts)
        else {
          let actualCost = 0
          let actualScore = 0
          keysForMode(input.xperfect).forEach((key, i) => {
            actualCost += input.model.costUnits[key] * actualCounts[i]
            actualScore += WEIGHT_UNITS[key] * actualCounts[i]
          })
          expect(actualScore).toBe(expected.score)
          expect(actualCost).toBe(expected.cost)
        }
        expect(result.scoreUnits).toBe(expected.score)
        expect(result.costUnits).toBe(expected.cost)
        expect(result.distanceUnits).toBe(expected.distance)
      }
    })
  }
})

describe('XACC 等效组合', () => {
  const random = seeded(88991)
  for (let index = 0; index < 34; index += 1) {
    const input = makeInput(random, index + 100)
    it(`案例 ${index}: 枚举所有最优等效组合`, () => {
      const all: FullCandidate[] = []
      // 等效组合把固定数量当作下限：剩余物量仍可继续分配给所有判定。
      enumerateFree(input, (candidate) => all.push(candidate), true)
      let best: FullCandidate | undefined
      for (const candidate of all) if (best === undefined || isBetter(candidate, best)) best = candidate
      if (best === undefined) return
      if (input.total === Object.values(input.fixed).reduce((a, b) => a + (b ?? 0), 0)) {
        const refused = xaccEquivalents(input, 4096)
        expect(refused.status).toBe('invalid_input')
        return
      }
      const expected = new Map<string, FullCandidate>()
      for (const candidate of all) {
        if (candidate.distance === best.distance && candidate.cost === best.cost && candidate.nonBase === best.nonBase) {
          expected.set(candidate.counts.join(','), candidate)
        }
      }
      const output = xaccEquivalents(input, 4096)
      expect(output.status, output.message).toBe('ok')
      expect(output.scoreUnits).toBe(best.score)
      expect(output.costUnits).toBe(best.cost)
      expect(output.distanceUnits).toBe(best.distance)
      const got = new Set(output.solutions.map((solution) => asArray(input, solution).join(',')))
      expect(got.size).toBe(output.solutions.length)
      const expectedAll = [...expected.keys()].sort()
      const gotAll = [...got].sort()
      if (!output.truncated) expect(gotAll).toEqual(expectedAll)
      else {
        expect(gotAll.length).toBe(4096)
        for (const item of gotAll) expect(expected.has(item)).toBe(true)
      }
    })
  }
})

describe('默认模型', () => {
  it('自动模式在小实例上走精确 DP', () => {
    const input: ReverseInput = {
      xperfect: false,
      total: 1000,
      fixed: { failMiss: 0, tooEarly: 2, early: 6, ePerfect: 20, lPerfect: 22, late: 6 },
      target: { numerator: 9807, decimals: 2 },
      model: createDefaultModel(),
      options: optionsFor(createDefaultModel(), 'automatic'),
    }
    const output = xaccReverseSearch(input)
    expect(output.status, output.message).toBe('ok')
    expect(output.exact).toBe(true)
    expect(output.optimal).toBe(true)
    expect(output.solver).toBe('exact_dp')
    expect(output.counts.perfect).toBeGreaterThan(0)
    const keys = keysForMode(false)
    expect(keys.reduce((sum, key) => sum + (output.counts[key] ?? 0), 0)).toBe(1000)
  })
})
