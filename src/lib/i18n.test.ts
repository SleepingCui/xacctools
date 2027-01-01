import { describe, expect, it } from 'vitest'
import {
  DICTIONARIES,
  SUPPORTED_LOCALES,
  createTranslator,
  localeTag,
  normalizeLocale,
  translate,
  type MessageKey,
} from './i18n'

const keys = Object.keys(DICTIONARIES.cn) as MessageKey[]

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
}

describe('i18n', () => {
  it('提供 zh-CN、en-US、ko-KR 三种语言', () => {
    expect(SUPPORTED_LOCALES).toEqual(['cn', 'en', 'kr'])
    expect(SUPPORTED_LOCALES.map(localeTag)).toEqual(['zh-CN', 'en-US', 'ko-KR'])
  })

  it('每种语言都有完整、非空的文案', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(DICTIONARIES[locale]).sort()).toEqual([...keys].sort())
      for (const key of keys) {
        expect(
          DICTIONARIES[locale][key].trim(),
          `${locale} 缺少文案: ${key}`,
        ).not.toBe('')
      }
    }
  })

  it('各翻译保留与中文相同的插值参数', () => {
    for (const key of keys) {
      const expected = placeholders(DICTIONARIES.cn[key])
      for (const locale of ['en', 'kr'] as const) {
        expect(placeholders(DICTIONARIES[locale][key]), `${locale}: ${key}`).toEqual(expected)
      }
    }
  })

  it('英文与韩文文案中没有遗留中文字符', () => {
    for (const locale of ['en', 'kr'] as const) {
      for (const key of keys) {
        expect(DICTIONARIES[locale][key], `${locale}: ${key}`).not.toMatch(/[\u3400-\u9fff]/)
      }
    }
  })

  it('插值会替换全部参数并保留缺失参数', () => {
    expect(translate('cn', 'common.pageStatus', { page: 2, pages: 4, count: 8 })).toBe(
      '第 2 / 4 页，共 8 组',
    )
    expect(translate('en', 'common.pageStatus', { page: 2, pages: 4 })).toBe(
      'Page 2 of 4, {count} sets',
    )
    expect(createTranslator('kr')('app.title')).toBe('XACC 도구')
  })

  it('物量只显示数值，不附带“次”或“회”单位', () => {
    expect(translate('cn', 'unit.items', { count: '1,000' })).toBe('1,000')
    expect(translate('cn', 'forward.total', { count: '1,000' })).toBe('判定合计：1,000')
    expect(translate('cn', 'reverse.fixed.summary', { fixed: '944', free: '56' })).toBe(
      '已固定 944，剩余自由物量 56',
    )
    expect(translate('cn', 'eq.fixed.summary', { fixed: '0', free: '100' })).toBe(
      '固定基数 0，剩余可分配 100',
    )
    expect(translate('cn', 'eq.freeError')).not.toMatch(/\d+\s*次/)

    expect(translate('kr', 'unit.items', { count: '1,000' })).toBe('1,000')
    expect(translate('kr', 'forward.total', { count: '1,000' })).toBe('판정 합계: 1,000')
    expect(translate('kr', 'reverse.fixed.summary', { fixed: '944', free: '56' })).toBe(
      '고정 944, 남은 자유 물량 56',
    )
    expect(translate('kr', 'eq.fixed.summary', { fixed: '0', free: '100' })).toBe(
      '고정 하한 0, 남은 배분 가능 100',
    )
    expect(translate('kr', 'eq.freeError')).not.toMatch(/\d+\s*회/)
  })

  it('未知或损坏的语言设置回退到简体中文', () => {
    expect(normalizeLocale('en')).toBe('en')
    expect(normalizeLocale('kr')).toBe('kr')
    expect(normalizeLocale('jp')).toBe('cn')
    expect(normalizeLocale(null)).toBe('cn')
  })
})
