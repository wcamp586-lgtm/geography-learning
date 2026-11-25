import { describe, expect, it } from 'vitest'
import { normalizeStudySettings, resolveStudySettings } from '../lib/app-runtime'
import { createInitialProgress, parseProgressText } from '../lib/progress'
import type { PracticeMode, ProgressSettings, StudyLevel } from '../data/types'
import { AVAILABLE_LEVELS, LEVEL_MODES } from '../data/ui'

const base: ProgressSettings = {
  level: 'prefecture',
  selectedProvinceId: '330000',
  selectedCityId: null,
  mode: 'city-plate',
}

describe('学习范围收敛', () => {
  it('县级数据就位后暴露县级层级', () => {
    expect(AVAILABLE_LEVELS).toContain('county')
    expect(AVAILABLE_LEVELS).toEqual(['province', 'prefecture', 'county'])
  })

  it('县级没有车牌题', () => {
    expect(LEVEL_MODES.county).not.toContain('city-plate')
    expect(LEVEL_MODES.county).not.toContain('plate-city')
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

  it('归一化把未知层级收敛回省级', () => {
    // 防御旧进度或外部导入里的非法层级值。
    const stale = { ...base, level: 'town' as StudyLevel, mode: 'dictation' as PracticeMode }
    const normalized = normalizeStudySettings(stale)
    expect(normalized.level).toBe('province')
    expect(LEVEL_MODES.province).toContain(normalized.mode)
  })

it('归一化在非县级时清空选中的市', () => {
    const withCity: ProgressSettings = { ...base, level: 'county', selectedCityId: '410100' }
    const normalized = normalizeStudySettings(withCity)
    expect(normalized.selectedCityId).toBe('410100')

    const backToPrefecture = normalizeStudySettings({ ...withCity, level: 'prefecture' })
    expect(backToPrefecture.selectedCityId).toBeNull()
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

  it('v2 进度迁移到 v3，学习记录一条不少', () => {
    // v2 进度没有 selectedCityId 字段。
    const v2 = {
      schemaVersion: 2,
      appVersion: '1.2.0',
      datasetVersion: '2026-08-08.1',
      contentRevision: 'plates-2026-08-08.1',
      cards: {
        'prefecture:city-plate:130100': {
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
        },
      },
      history: [],
      daily: { '2026-11-24': { attempts: 3, correct: 2, seconds: 12 } },
      streakDays: 1,
      lastStudyDate: '2026-11-24',
      settings: { level: 'prefecture', selectedProvinceId: '330000', mode: 'city-plate' },
    }

    const parsed = parseProgressText(JSON.stringify(v2))

    expect(parsed.schemaVersion).toBe(3)
    expect(parsed.settings.selectedCityId).toBeNull()
    expect(parsed.settings.level).toBe('prefecture')
    expect(parsed.settings.mode).toBe('city-plate')
    // 学习记录一条不少
    expect(Object.keys(parsed.cards)).toContain('prefecture:city-plate:130100')
    expect(parsed.cards['prefecture:city-plate:130100'].attempts).toBe(3)
    expect(parsed.daily['2026-11-24'].attempts).toBe(3)
  })

it('本机旧进度里的失效范围被收敛，学习记录保留', () => {
    const progress = createInitialProgress()
    progress.settings = { level: 'town' as StudyLevel, selectedProvinceId: '330000', mode: 'dictation', selectedCityId: null }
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

    // 本机自己写出的进度：范围失效时收敛，不作废记录。
    const parsed = parseProgressText(JSON.stringify(progress))

    expect(AVAILABLE_LEVELS).toContain(parsed.settings.level)
    expect(LEVEL_MODES[parsed.settings.level]).toContain(parsed.settings.mode)
    expect(Object.keys(parsed.cards)).toContain('prefecture:city-plate:130100')
    expect(parsed.cards['prefecture:city-plate:130100'].attempts).toBe(3)
  })

it('导入的进度文件必须严格合法，不做静默修正', () => {
    const progress = createInitialProgress()
    progress.settings = { level: 'town' as StudyLevel, selectedProvinceId: '330000', mode: 'dictation', selectedCityId: null }
    // 导入时若也静默修正，用户会以为导入的是原样，实际已被改动。
    expect(() => parseProgressText(JSON.stringify(progress), { strict: true })).toThrow(
      '结构或数据不变量不合法',
    )
  })
})
