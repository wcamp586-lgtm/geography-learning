import { describe, expect, it } from 'vitest'
import { normalizeStudySettings, resolveStudySettings } from '../lib/app-runtime'
import { createInitialProgress, parseProgressText } from '../lib/progress'
import type { ProgressSettings, StudyLevel } from '../data/types'
import { AVAILABLE_LEVELS, LEVEL_MODES } from '../data/ui'

const base: ProgressSettings = {
  level: 'prefecture',
  selectedProvinceId: '330000',
  mode: 'city-plate',
}

describe('学习范围收敛', () => {
  it('当前版本没有县级数据时，不暴露县级层级', () => {
    expect(AVAILABLE_LEVELS).not.toContain('county')
    expect(AVAILABLE_LEVELS).toEqual(['province', 'prefecture'])
  })

  it('各层级声明的模式都在可用集合内', () => {
    for (const level of AVAILABLE_LEVELS) {
      expect(LEVEL_MODES[level].length).toBeGreaterThan(0)
    }
  })

  it('切到省级时把车牌题换成位置题', () => {
    const next = resolveStudySettings(base, 'province', 'city-plate', '330000')
    expect(next?.level).toBe('province')
    expect(next?.mode).toBe('map-city')
  })

  it('切到地级时保留可用模式', () => {
    // 设置本来就合法且未变化，按约定返回 null（无需更新）。
    expect(resolveStudySettings(base, 'prefecture', 'city-plate', '330000')).toBeNull()
  })

  it('切到地级时把非法模式换成可用模式', () => {
    const next = resolveStudySettings(base, 'prefecture', 'dictation', '330000')
    expect(next?.level).toBe('prefecture')
    expect(LEVEL_MODES.prefecture).toContain(next?.mode)
  })

  it('不可用的模式退回该层级首个可用模式', () => {
    const next = resolveStudySettings(base, 'province', 'dictation', '330000')
    expect(next?.mode).toBe(LEVEL_MODES.province[0])
  })

  it('归一化把已失效的层级收敛回省级', () => {
    const stale: ProgressSettings = { ...base, level: 'county' as StudyLevel, mode: 'dictation' }
    const normalized = normalizeStudySettings(stale)
    expect(normalized.level).toBe('province')
    expect(LEVEL_MODES.province).toContain(normalized.mode)
  })

  it('归一化保留合法设置原样', () => {
    expect(normalizeStudySettings(base)).toBe(base)
  })
})

describe('进度文件兼容', () => {
  it('正常进度不受影响', () => {
    const progress = createInitialProgress()
    const text = JSON.stringify(progress)
    expect(parseProgressText(text).settings.level).toBe('province')
  })

  it('旧进度里的失效范围被收敛，学习记录保留', () => {
    const progress = createInitialProgress()
    progress.settings = { level: 'county' as StudyLevel, selectedProvinceId: '330000', mode: 'dictation' }
    progress.cards['prefecture:city-plate:130100'] = {
      stage: 2,
      dueAt: new Date().toISOString(),
      attempts: 3,
      correct: 2,
      lapses: 1,
      responseMsTotal: 3000,
      consecutiveSessions: 2,
      lastCorrectDate: '2026-11-24',
      lastAnsweredAt: new Date().toISOString(),
      lastAnswerCorrect: true,
    }
    progress.daily['2026-11-24'] = { attempts: 3, correct: 2, seconds: 12 }

    const parsed = parseProgressText(JSON.stringify(progress))

    // 范围被收敛
    expect(AVAILABLE_LEVELS).toContain(parsed.settings.level)
    expect(LEVEL_MODES[parsed.settings.level]).toContain(parsed.settings.mode)
    // 学习记录一条不少
    expect(Object.keys(parsed.cards)).toContain('prefecture:city-plate:130100')
    expect(parsed.cards['prefecture:city-plate:130100'].attempts).toBe(3)
  })
})
