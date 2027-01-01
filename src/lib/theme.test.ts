import { describe, expect, it } from 'vitest'
import { THEME_KEY, normalizeTheme } from './theme'

describe('theme', () => {
  it('只接受浅色和深色两种主题', () => {
    expect(normalizeTheme('light')).toBe('light')
    expect(normalizeTheme('dark')).toBe('dark')
    expect(normalizeTheme('system')).toBeNull()
    expect(normalizeTheme(null)).toBeNull()
  })

  it('主题偏好使用带版本的存储键', () => {
    expect(THEME_KEY).toBe('xacc-web:theme:v1')
  })
})
