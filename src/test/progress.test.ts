import { beforeEach, describe, expect, it } from 'vitest'
import { itemsForProvince } from '../data/catalog'
import type { AppProgress, CardProgress, SessionTask, TaskReason } from '../data/types'
import {
  APP_VERSION,
  CONTENT_REVISION,
  DATASET_VERSION,
  LEGACY_PROGRESS_STORAGE_KEY,
  MAX_IMPORT_BYTES,
  PROGRESS_BACKUP_KEY,
  PROGRESS_CANDIDATE_KEY,
  PROGRESS_STORAGE_KEY,
  activeMistakeCount,
  buildSessionPlan,
  cardKey,
  createInitialProgress,
  importProgress,
  isAppProgress,
  isMastered,
  loadProgressState,
  recordAnswer,
  reviewAccuracy,
  saveProgress,
} from '../lib/progress'

const DAY_MS = 86_400_000
const zhejiang = itemsForProvince('330000')

function task(reason: TaskReason, itemId = '330200', mode: SessionTask['mode'] = 'city-plate'): SessionTask {
  return {
    itemId,
    level: 'prefecture',
    mode,
    reason,
  }
}

function fileFromText(text: string, size = new Blob([text]).size): File {
  return {
    size,
    text: async () => text,
  } as File
}

function asLegacyProgress(progress: AppProgress) {
  const cards = Object.fromEntries(Object.entries(progress.cards).map(([key, card]) => {
    const legacyCard: Partial<CardProgress> = { ...card }
    delete legacyCard.lastAnswerCorrect
    return [key, legacyCard]
  }))
  const history = progress.history.map((entry) => ({
    cardKey: entry.cardKey,
    date: entry.date,
    correct: entry.correct,
    wasReview: entry.reason === 'due',
    responseMs: entry.responseMs,
  }))

  return {
    schemaVersion: 1,
    cards,
    history,
    daily: progress.daily,
    streakDays: progress.streakDays,
    lastStudyDate: progress.lastStudyDate,
    settings: progress.settings,
  }
}

function progressWithDueResults(results: boolean[], now: Date): AppProgress {
  return results.reduce(
    (progress, correct, index) => recordAnswer(
      progress,
      task('due', zhejiang[index].id),
      correct,
      1_000,
      new Date(now.getTime() + index * 1_000),
    ),
    createInitialProgress(),
  )
}

describe('spaced repetition progress schema v2', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('labels unseen cards as new, actually due cards as due, and never invents reviews', () => {
    const firstStudy = new Date('2026-08-07T08:00:00+08:00')
    const initialPlan = buildSessionPlan(
      createInitialProgress(),
      zhejiang,
      'prefecture',
      'city-plate',
      firstStudy,
    )

    expect(initialPlan.newCount).toBe(9)
    expect(initialPlan.reviewCount).toBe(0)
    expect(initialPlan.tasks.every((entry) => entry.reason === 'new')).toBe(true)

    const learned = recordAnswer(createInitialProgress(), task('new'), true, 2_000, firstStudy)
    const beforeDue = buildSessionPlan(
      learned,
      zhejiang,
      'prefecture',
      'city-plate',
      new Date('2026-08-07T20:00:00+08:00'),
    )
    expect(beforeDue.reviewCount).toBe(0)
    expect(beforeDue.tasks.some((entry) => entry.reason === 'due')).toBe(false)

    const whenDue = buildSessionPlan(
      learned,
      zhejiang,
      'prefecture',
      'city-plate',
      new Date('2026-08-08T08:00:00+08:00'),
    )
    expect(whenDue.reviewCount).toBe(1)
    expect(whenDue.tasks[0]).toEqual(task('due'))
  })

  it('caps new administrative units per day while allowing another mode to reinforce the same set', () => {
    const morning = new Date('2026-08-07T08:00:00+08:00')
    const firstPlan = buildSessionPlan(
      createInitialProgress(),
      zhejiang,
      'prefecture',
      'city-plate',
      morning,
    )
    let progress = createInitialProgress()
    for (const [index, planned] of firstPlan.tasks.entries()) {
      progress = recordAnswer(
        progress,
        planned,
        true,
        1_000,
        new Date(morning.getTime() + index * 1_000),
      )
    }

    const sameModeRestart = buildSessionPlan(
      progress,
      zhejiang,
      'prefecture',
      'city-plate',
      new Date('2026-08-07T12:00:00+08:00'),
    )
    expect(sameModeRestart.newCount).toBe(0)
    expect(sameModeRestart.reviewCount).toBe(0)
    expect(sameModeRestart.dailyNewLimitReached).toBe(true)

    const reinforcement = buildSessionPlan(
      progress,
      zhejiang,
      'prefecture',
      'shape-name',
      new Date('2026-08-07T12:00:00+08:00'),
    )
    expect(reinforcement.newCount).toBe(9)
    expect(reinforcement.dailyNewLimitReached).toBe(true)
    expect(new Set(reinforcement.tasks.map((entry) => entry.itemId))).toEqual(
      new Set(firstPlan.tasks.map((entry) => entry.itemId)),
    )
  })

  it('locks prefecture introductions to the first province started that day', () => {
    const morning = new Date('2026-08-07T08:00:00+08:00')
    const first = recordAnswer(createInitialProgress(), task('new'), true, 1_000, morning)
    const jiangsu = itemsForProvince('320000')
    const otherProvince = buildSessionPlan(
      first,
      jiangsu,
      'prefecture',
      'city-plate',
      new Date('2026-08-07T09:00:00+08:00'),
    )

    expect(otherProvince.newCount).toBe(0)
    expect(otherProvince.dailyNewLimitReached).toBe(false)
    expect(otherProvince.dailyProvinceLocked).toBe(true)
  })

  it('records new, due and relearn reasons and keeps a same-day recovery at one day', () => {
    const firstStudy = new Date('2026-08-07T08:00:00+08:00')
    const reviewTime = new Date('2026-08-08T08:00:00+08:00')
    const learned = recordAnswer(createInitialProgress(), task('new'), true, 2_000, firstStudy)
    const failedReview = recordAnswer(learned, task('due'), false, 3_000, reviewTime)
    const key = cardKey('prefecture', 'city-plate', '330200')

    expect(failedReview.cards[key].stage).toBe(1)
    expect(failedReview.cards[key].lastAnswerCorrect).toBe(false)
    expect(activeMistakeCount(failedReview)).toBe(1)
    expect(new Date(failedReview.cards[key].dueAt).getTime() - reviewTime.getTime()).toBe(DAY_MS)

    const recovered = recordAnswer(failedReview, task('relearn'), true, 1_500, reviewTime)
    expect(recovered.history.map((entry) => entry.reason)).toEqual(['new', 'due', 'relearn'])
    expect(recovered.cards[key]).toMatchObject({
      stage: 1,
      dueAt: failedReview.cards[key].dueAt,
      lastAnswerCorrect: true,
    })
    expect(activeMistakeCount(recovered)).toBe(0)
    expect(isMastered(recovered.cards[key])).toBe(false)
  })

  it('only counts correct answers on different dates toward mastery', () => {
    const firstStudy = new Date('2026-08-07T08:00:00+08:00')
    const first = recordAnswer(createInitialProgress(), task('new'), true, 2_000, firstStudy)
    const key = cardKey('prefecture', 'city-plate', '330200')

    expect(first.cards[key]).toMatchObject({ stage: 1, consecutiveSessions: 1 })
    expect(isMastered(first.cards[key])).toBe(false)

    const second = recordAnswer(
      first,
      task('due'),
      true,
      1_800,
      new Date('2026-08-08T08:00:00+08:00'),
    )
    expect(second.cards[key]).toMatchObject({ stage: 2, consecutiveSessions: 2 })
    expect(isMastered(second.cards[key])).toBe(true)
  })

  it('pauses new cards below 80 percent due-review accuracy, but not at 80 percent', () => {
    const now = new Date('2026-08-07T08:00:00+08:00')
    const belowThreshold = progressWithDueResults([true, true, true, false, false], now)
    const paused = buildSessionPlan(
      belowThreshold,
      zhejiang,
      'prefecture',
      'city-plate',
      new Date('2026-08-07T10:00:00+08:00'),
    )

    expect(reviewAccuracy(belowThreshold)).toBe(0.6)
    expect(paused.reviewAccuracy).toBe(0.6)
    expect(paused.newCardsPaused).toBe(true)
    expect(paused.newCount).toBe(0)
    expect(paused.tasks.some((entry) => entry.reason === 'new')).toBe(false)

    const atThreshold = progressWithDueResults([true, true, true, true, false], now)
    const continuing = buildSessionPlan(
      atThreshold,
      zhejiang,
      'prefecture',
      'city-plate',
      new Date('2026-08-07T10:00:00+08:00'),
    )
    expect(reviewAccuracy(atThreshold)).toBe(0.8)
    expect(continuing.newCardsPaused).toBe(false)
    expect(continuing.newCount).toBeGreaterThan(0)
  })

  it('migrates v1 history to reason-based schema v2 and resets revised plate knowledge', () => {
    const now = new Date('2026-08-07T08:00:00+08:00')
    const revisedKey = cardKey('prefecture', 'city-plate', '230100')
    const stableKey = cardKey('prefecture', 'shape-name', '330200')
    let seeded = recordAnswer(createInitialProgress(), task('new', '230100'), true, 2_000, now)
    seeded = recordAnswer(seeded, task('due', '330200', 'shape-name'), false, 3_000, now)
    window.localStorage.setItem(
      LEGACY_PROGRESS_STORAGE_KEY,
      JSON.stringify(asLegacyProgress(seeded)),
    )

    const loaded = loadProgressState(window.localStorage)
    expect(loaded.source).toBe('legacy')
    expect(loaded.notice).toContain('旧版进度已迁移')
    expect(loaded.progress).toMatchObject({
      schemaVersion: 2,
      appVersion: APP_VERSION,
      datasetVersion: DATASET_VERSION,
      contentRevision: CONTENT_REVISION,
    })
    expect(loaded.progress.history.map((entry) => entry.reason)).toEqual(['new', 'due'])
    expect(loaded.progress.cards[revisedKey]).toMatchObject({
      stage: 0,
      dueAt: new Date(0).toISOString(),
      consecutiveSessions: 0,
      lastAnswerCorrect: null,
    })
    expect(loaded.progress.cards[stableKey].lastAnswerCorrect).toBe(false)
    expect(isAppProgress(loaded.progress)).toBe(true)
  })

  it('recovers from a damaged primary snapshot without overwriting the evidence', () => {
    const valid = recordAnswer(
      createInitialProgress(),
      task('new'),
      true,
      2_000,
      new Date('2026-08-07T08:00:00+08:00'),
    )
    const damaged = '{"schemaVersion":2,"cards":'
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, damaged)
    window.localStorage.setItem(PROGRESS_BACKUP_KEY, JSON.stringify(valid))

    const loaded = loadProgressState(window.localStorage)
    expect(loaded.source).toBe('backup')
    expect(loaded.notice).toContain('上一份有效备份')
    expect(loaded.progress).toEqual(valid)
    expect(window.localStorage.getItem(PROGRESS_STORAGE_KEY)).toBe(damaged)
  })

  it('prefers a valid candidate snapshot left by an interrupted transaction', () => {
    const now = new Date('2026-08-07T08:00:00+08:00')
    const primary = createInitialProgress()
    const candidate = recordAnswer(primary, task('new'), true, 1_000, now)
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(primary))
    window.localStorage.setItem(PROGRESS_CANDIDATE_KEY, JSON.stringify(candidate))

    const loaded = loadProgressState(window.localStorage)
    expect(loaded.source).toBe('candidate')
    expect(loaded.progress).toEqual(candidate)
    expect(loaded.notice).toContain('最新候选快照')
  })

  it('reports storage failures without throwing or claiming a successful save', () => {
    const storage = {
      getItem: () => null,
      setItem: () => { throw new DOMException('quota', 'QuotaExceededError') },
      removeItem: () => undefined,
    } as unknown as Storage

    expect(saveProgress(createInitialProgress(), storage)).toEqual({
      ok: false,
      savedAt: null,
      error: '本地保存失败：QuotaExceededError',
    })
  })

  it('strictly imports valid v2 data and rejects legacy-shaped history, broken invariants and oversized files', async () => {
    const valid = recordAnswer(
      createInitialProgress(),
      task('new'),
      true,
      2_000,
      new Date('2026-08-07T08:00:00+08:00'),
    )
    await expect(importProgress(fileFromText(JSON.stringify(valid)))).resolves.toEqual(valid)

    const legacyShapedHistory = JSON.parse(JSON.stringify(valid)) as {
      history: Array<Record<string, unknown>>
    }
    legacyShapedHistory.history[0].wasReview = false
    delete legacyShapedHistory.history[0].reason
    await expect(importProgress(fileFromText(JSON.stringify(legacyShapedHistory)))).rejects.toThrow(
      '结构或数据不变量不合法',
    )

    const mismatchedDaily = JSON.parse(JSON.stringify(valid)) as AppProgress
    const dateKey = Object.keys(mismatchedDaily.daily)[0]
    mismatchedDaily.daily[dateKey].attempts += 1
    await expect(importProgress(fileFromText(JSON.stringify(mismatchedDaily)))).rejects.toThrow(
      '结构或数据不变量不合法',
    )

    const invalidMode = JSON.parse(JSON.stringify(valid)) as AppProgress
    invalidMode.settings.mode = 'not-a-mode' as AppProgress['settings']['mode']
    await expect(importProgress(fileFromText(JSON.stringify(invalidMode)))).rejects.toThrow(
      '结构或数据不变量不合法',
    )

    const impossibleDate = JSON.parse(JSON.stringify(valid)) as AppProgress
    impossibleDate.lastStudyDate = '2026-02-30'
    await expect(importProgress(fileFromText(JSON.stringify(impossibleDate)))).rejects.toThrow(
      '结构或数据不变量不合法',
    )

    const negativeCount = JSON.parse(JSON.stringify(valid)) as AppProgress
    negativeCount.cards[Object.keys(negativeCount.cards)[0]].attempts = -1
    await expect(importProgress(fileFromText(JSON.stringify(negativeCount)))).rejects.toThrow(
      '结构或数据不变量不合法',
    )

    await expect(importProgress(fileFromText('{}', MAX_IMPORT_BYTES + 1))).rejects.toThrow(
      '超过2 MB',
    )
  })
})
