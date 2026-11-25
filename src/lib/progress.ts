import { getItem, prefectureProvinceIds, provincesById } from '../data/catalog'
import type {
  AnswerHistory,
  AppProgress,
  CardProgress,
  PracticeMode,
  ProgressSettings,
  SessionPlan,
  SessionTask,
  StudyItem,
  StudyLevel,
  TaskReason,
} from '../data/types'
import { normalizeStudySettings } from './app-runtime'

export const APP_VERSION = '1.2.0'
export const DATASET_VERSION = '2026-08-08.1'
export const CONTENT_REVISION = 'plates-2026-08-08.1'
export const PROGRESS_STORAGE_KEY = 'jingweiji.progress.v2'
export const PROGRESS_BACKUP_KEY = 'jingweiji.progress.v2.backup'
export const PROGRESS_CANDIDATE_KEY = 'jingweiji.progress.v2.candidate'
export const LEGACY_PROGRESS_STORAGE_KEY = 'jingweiji.progress.v1'
export const MAX_IMPORT_BYTES = 2_000_000
export const REVIEW_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30] as const

const DAY_MS = 86_400_000
const PRACTICE_MODES = new Set<PracticeMode>([
  'map-city',
  'shape-name',
  'city-plate',
  'plate-city',
  'triple',
  'neighbor-recall',
  'dictation',
])
const STUDY_LEVELS = new Set<StudyLevel>(['province', 'prefecture', 'county'])
const TASK_REASONS = new Set<TaskReason>(['new', 'due', 'relearn', 'manual'])
const REVISED_PLATE_ITEM_IDS = new Set([
  '230100',
  '350100',
  '360100',
  '370100',
  '370200',
  '370600',
  '370700',
  '430100',
  '440600',
  '450300',
  '510100',
  '654000',
])

interface LegacyAnswerHistory extends Omit<AnswerHistory, 'reason'> {
  wasReview: boolean
}

interface LegacyAppProgress extends Omit<AppProgress, 'schemaVersion' | 'appVersion' | 'datasetVersion' | 'contentRevision' | 'cards' | 'history'> {
  schemaVersion: 1
  cards: Record<string, Omit<CardProgress, 'lastAnswerCorrect'>>
  history: LegacyAnswerHistory[]
}

/**
 * v2 进度：尚无县级训练，学习范围里没有 selectedCityId。
 * 迁移时补上空值即可，学习记录一条不少。
 */
interface V2ProgressSettings extends Omit<ProgressSettings, 'selectedCityId'> {
  selectedCityId?: string | null
}

interface V2AppProgress extends Omit<AppProgress, 'schemaVersion' | 'settings'> {
  schemaVersion: 2
  settings: V2ProgressSettings
}

export interface ProgressLoadResult {
  progress: AppProgress
  source: 'empty' | 'primary' | 'candidate' | 'backup' | 'legacy'
  notice: string | null
}

export interface ProgressSaveResult {
  ok: boolean
  savedAt: string | null
  error: string | null
}

export interface ImportPreview {
  progress: AppProgress
  currentAttempts: number
  incomingAttempts: number
  currentCards: number
  incomingCards: number
  currentMastered: number
  incomingMastered: number
  incomingLastStudyDate: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isIsoDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 40 &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

function isNullableIsoDate(value: unknown): value is string | null {
  return value === null || isIsoDate(value)
}

function isNullableDateKey(value: unknown): value is string | null {
  return value === null || isDateKey(value)
}

export function localDateKey(date = new Date()): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function cardKey(level: StudyLevel, mode: PracticeMode, itemId: string): string {
  return `${level}:${mode}:${itemId}`
}

function parseCardKey(key: string): [StudyLevel, PracticeMode, string] | null {
  const [level, mode, itemId, extra] = key.split(':')
  if (extra || !STUDY_LEVELS.has(level as StudyLevel) || !PRACTICE_MODES.has(mode as PracticeMode)) return null
  if (!getItem(level as StudyLevel, itemId)) return null
  return [level as StudyLevel, mode as PracticeMode, itemId]
}

export function createInitialProgress(): AppProgress {
  return {
    schemaVersion: 3,
    appVersion: APP_VERSION,
    datasetVersion: DATASET_VERSION,
    contentRevision: CONTENT_REVISION,
    cards: {},
    history: [],
    daily: {},
    streakDays: 0,
    lastStudyDate: null,
    settings: {
      level: 'province',
      selectedProvinceId: '330000',
      selectedCityId: null,
      mode: 'map-city',
    },
  }
}

function isCardProgress(value: unknown): value is CardProgress {
  if (!isRecord(value)) return false
  return (
    isNonNegativeInteger(value.stage) && value.stage < REVIEW_INTERVAL_DAYS.length &&
    isIsoDate(value.dueAt) &&
    isNonNegativeInteger(value.attempts) &&
    isNonNegativeInteger(value.correct) && value.correct <= value.attempts &&
    isNonNegativeInteger(value.lapses) && value.lapses === value.attempts - value.correct &&
    isNonNegativeNumber(value.responseMsTotal) &&
    isNonNegativeInteger(value.consecutiveSessions) &&
    isNullableDateKey(value.lastCorrectDate) &&
    isNullableIsoDate(value.lastAnsweredAt) &&
    (value.lastAnswerCorrect === null || typeof value.lastAnswerCorrect === 'boolean')
  )
}

function isAnswerHistory(value: unknown): value is AnswerHistory {
  if (!isRecord(value) || typeof value.cardKey !== 'string' || !parseCardKey(value.cardKey)) return false
  return (
    isIsoDate(value.date) &&
    typeof value.correct === 'boolean' &&
    TASK_REASONS.has(value.reason as TaskReason) &&
    isNonNegativeNumber(value.responseMs) && value.responseMs <= 86_400_000
  )
}

export function isAppProgress(value: unknown): value is AppProgress {
  if (!isRecord(value) || value.schemaVersion !== 3) return false
  if (
    typeof value.appVersion !== 'string' ||
    typeof value.datasetVersion !== 'string' ||
    typeof value.contentRevision !== 'string' ||
    !isRecord(value.cards) ||
    Object.keys(value.cards).length > 2_000 ||
    !Array.isArray(value.history) ||
    value.history.length > 500 ||
    !isRecord(value.daily) ||
    !isNonNegativeInteger(value.streakDays) ||
    !isNullableDateKey(value.lastStudyDate) ||
    !isRecord(value.settings)
  ) return false

  if (!Object.entries(value.cards).every(([key, card]) => !!parseCardKey(key) && isCardProgress(card))) return false
  if (!value.history.every(isAnswerHistory)) return false
  if (!Object.entries(value.daily).every(([date, day]) => {
    if (!isDateKey(date) || !isRecord(day)) return false
    return (
      isNonNegativeInteger(day.attempts) &&
      isNonNegativeInteger(day.correct) && day.correct <= day.attempts &&
      isNonNegativeInteger(day.seconds)
    )
  })) return false

  const level = value.settings.level as StudyLevel
  const mode = value.settings.mode as PracticeMode
  const provinceId = value.settings.selectedProvinceId
  if (!STUDY_LEVELS.has(level) || !PRACTICE_MODES.has(mode) || typeof provinceId !== 'string') return false
  if (!provincesById.has(provinceId)) return false
  if (level === 'province' && mode !== 'map-city' && mode !== 'shape-name') return false
  if (level !== 'province' && !prefectureProvinceIds.includes(provinceId)) return false

  const cards = value.cards as Record<string, CardProgress>
  const daily = value.daily as AppProgress['daily']
  const cardAttempts = Object.values(cards).reduce((sum, card) => sum + card.attempts, 0)
  const dailyAttempts = Object.values(daily).reduce((sum, day) => sum + day.attempts, 0)
  return cardAttempts === dailyAttempts
}

function looksLikeLegacyProgress(value: unknown): value is LegacyAppProgress {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.cards) || !Array.isArray(value.history)) return false
  if (!isRecord(value.daily) || !isRecord(value.settings)) return false
  return value.settings.level === 'province' || value.settings.level === 'prefecture'
}

function looksLikeV2Progress(value: unknown): value is V2AppProgress {
  if (!isRecord(value) || value.schemaVersion !== 2) return false
  if (!isRecord(value.settings) || !isRecord(value.cards) || !Array.isArray(value.history)) return false
  return value.settings.level === 'province' || value.settings.level === 'prefecture' || value.settings.level === 'county'
}

/**
 * v2 → v3 迁移。
 *
 * 只补上新增的 selectedCityId 字段，其余原样保留。
 * 学习记录是用户积累的痕迹，不能因为结构升级就丢弃。
 */
function migrateV2Progress(v2: V2AppProgress): AppProgress {
  return {
    ...v2,
    schemaVersion: 3,
    settings: {
      level: v2.settings.level,
      selectedProvinceId: v2.settings.selectedProvinceId,
      selectedCityId: v2.settings.selectedCityId ?? null,
      mode: v2.settings.mode,
    },
  }
}

function resetRevisedPlateKnowledge(cards: AppProgress['cards']): AppProgress['cards'] {
  return Object.fromEntries(Object.entries(cards).map(([key, card]) => {
    const parsed = parseCardKey(key)
    if (!parsed) return [key, card]
    const [, mode, itemId] = parsed
    if (!REVISED_PLATE_ITEM_IDS.has(itemId) || !['city-plate', 'plate-city', 'triple'].includes(mode)) return [key, card]
    return [key, {
      ...card,
      stage: 0,
      dueAt: new Date(0).toISOString(),
      consecutiveSessions: 0,
      lastAnswerCorrect: null,
    }]
  }))
}

function migrateLegacyProgress(legacy: LegacyAppProgress): AppProgress {
  const lastAnswerByCard = new Map<string, boolean>()
  const history: AnswerHistory[] = legacy.history.slice(-500).flatMap((entry) => {
    if (!entry || typeof entry.cardKey !== 'string' || !parseCardKey(entry.cardKey)) return []
    if (!isIsoDate(entry.date) || typeof entry.correct !== 'boolean' || !isNonNegativeNumber(entry.responseMs)) return []
    lastAnswerByCard.set(entry.cardKey, entry.correct)
    return [{
      cardKey: entry.cardKey,
      date: entry.date,
      correct: entry.correct,
      reason: entry.wasReview ? 'due' : 'new',
      responseMs: entry.responseMs,
    }]
  })

  const cards = Object.fromEntries(Object.entries(legacy.cards).flatMap(([key, card]) => {
    if (!parseCardKey(key) || !isRecord(card)) return []
    const migrated = {
      ...card,
      lastAnswerCorrect: lastAnswerByCard.get(key) ?? null,
    }
    return isCardProgress(migrated) ? [[key, migrated]] : []
  }))

  const candidate: AppProgress = {
    schemaVersion: 3,
    appVersion: APP_VERSION,
    datasetVersion: DATASET_VERSION,
    contentRevision: CONTENT_REVISION,
    cards: resetRevisedPlateKnowledge(cards),
    history,
    daily: legacy.daily,
    streakDays: legacy.streakDays,
    lastStudyDate: legacy.lastStudyDate,
    settings: legacy.settings,
  }

  if (!isAppProgress(candidate)) throw new Error('旧版进度结构不完整，未执行迁移。')
  return candidate
}

function refreshProgressMetadata(progress: AppProgress): AppProgress {
  if (
    progress.appVersion === APP_VERSION &&
    progress.datasetVersion === DATASET_VERSION &&
    progress.contentRevision === CONTENT_REVISION
  ) return progress

  return {
    ...progress,
    appVersion: APP_VERSION,
    datasetVersion: DATASET_VERSION,
    contentRevision: CONTENT_REVISION,
    cards: progress.contentRevision === CONTENT_REVISION
      ? progress.cards
      : resetRevisedPlateKnowledge(progress.cards),
  }
}

/**
 * 把进度里的学习范围收敛到当前可用组合。
 *
 * 层级与题型会随版本扩充，旧进度保存的组合在新版本可能已不可用
 * （例如县级数据尚未采集时保存了县级设置）。此时只调整设置，
 * 卡片与历史记录一律保留——那是用户的学习痕迹，不能因为
 * 选项变了就丢掉。
 */
function normalizeProgressSettings(progress: AppProgress): AppProgress {
  const settings = progress.settings
  if (!isRecord(settings)) return progress
  const normalized = normalizeStudySettings({
    level: settings.level as StudyLevel,
    selectedProvinceId: typeof settings.selectedProvinceId === 'string' ? settings.selectedProvinceId : '',
    selectedCityId: typeof settings.selectedCityId === 'string' ? settings.selectedCityId : null,
    mode: settings.mode as PracticeMode,
  })
  if (normalized === settings) return progress
  return { ...progress, settings: normalized }
}

export function parseProgressText(text: string, options: { strict?: boolean } = {}): AppProgress {
  if (new Blob([text]).size > MAX_IMPORT_BYTES) throw new Error('进度文件超过2 MB，已拒绝导入。')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('进度文件不是有效的JSON。')
  }
  if (looksLikeLegacyProgress(parsed)) return migrateLegacyProgress(parsed)
  if (looksLikeV2Progress(parsed)) {
    const migrated = migrateV2Progress(parsed)
    if (isAppProgress(migrated)) return migrated
  }
  if (!isRecord(parsed)) throw new Error('进度文件结构或数据不变量不合法。')

  // 严格模式用于导入：外部文件必须完全合法。
  // 静默修正会让用户以为导入的是 A、实际变成 B，比直接拒绝更糟。
  if (options.strict) {
    if (!isAppProgress(parsed)) throw new Error('进度文件结构或数据不变量不合法。')
    const refreshed = refreshProgressMetadata(parsed)
    if (!isAppProgress(refreshed)) throw new Error('进度文件升级失败。')
    return refreshed
  }

  // 非严格模式用于读取本机自己写出的进度：
  // 范围失效时先收敛再校验，不因为一个下拉框的旧值作废整份学习记录。
  const converged = normalizeProgressSettings(parsed as unknown as AppProgress)
  if (!isAppProgress(converged)) throw new Error('进度文件结构或数据不变量不合法。')
  const refreshed = refreshProgressMetadata(converged)
  if (!isAppProgress(refreshed)) throw new Error('进度文件升级失败。')
  return refreshed
}

function readValidProgress(storage: Storage, key: string): AppProgress | null {
  const raw = storage.getItem(key)
  if (!raw) return null
  try {
    return parseProgressText(raw)
  } catch {
    return null
  }
}

export function loadProgressState(storage: Storage = window.localStorage): ProgressLoadResult {
  let primaryRaw: string | null = null
  try {
    primaryRaw = storage.getItem(PROGRESS_STORAGE_KEY)
    const candidate = readValidProgress(storage, PROGRESS_CANDIDATE_KEY)
    if (candidate) {
      return {
        progress: candidate,
        source: 'candidate',
        notice: '检测到未完成的保存事务，已从最新候选快照恢复。',
      }
    }

    if (primaryRaw) {
      try {
        return { progress: parseProgressText(primaryRaw), source: 'primary', notice: null }
      } catch {
        // Continue to the recovery slots without mutating the damaged primary value.
      }
    }

    const backup = readValidProgress(storage, PROGRESS_BACKUP_KEY)
    if (backup) {
      return {
        progress: backup,
        source: 'backup',
        notice: '主进度异常，已从上一份有效备份恢复；损坏原件未被覆盖。',
      }
    }

    const legacyRaw = storage.getItem(LEGACY_PROGRESS_STORAGE_KEY)
    if (legacyRaw) {
      return {
        progress: parseProgressText(legacyRaw),
        source: 'legacy',
        notice: '旧版进度已迁移；受本次车牌修订影响的知识点已重新设为待复核。',
      }
    }

    return {
      progress: createInitialProgress(),
      source: 'empty',
      notice: primaryRaw ? '发现无法恢复的异常进度；原始内容仍保留，请先导出诊断文件。' : null,
    }
  } catch {
    return {
      progress: createInitialProgress(),
      source: 'empty',
      notice: '浏览器暂时无法读取本地进度；本次学习不会自动覆盖原数据。',
    }
  }
}

export function loadProgress(): AppProgress {
  return loadProgressState().progress
}

export function saveProgress(progress: AppProgress, storage: Storage = window.localStorage): ProgressSaveResult {
  if (!isAppProgress(progress)) {
    return { ok: false, savedAt: null, error: '进度数据未通过保存前校验。' }
  }
  try {
    const serialized = JSON.stringify(progress)
    const previousRaw = storage.getItem(PROGRESS_STORAGE_KEY)
    storage.setItem(PROGRESS_CANDIDATE_KEY, serialized)
    if (previousRaw) {
      try {
        parseProgressText(previousRaw)
        storage.setItem(PROGRESS_BACKUP_KEY, previousRaw)
      } catch {
        // Never copy a damaged primary value over the last known-good backup.
      }
    }
    storage.setItem(PROGRESS_STORAGE_KEY, serialized)
    storage.removeItem(PROGRESS_CANDIDATE_KEY)
    return { ok: true, savedAt: new Date().toISOString(), error: null }
  } catch (error) {
    const name = isRecord(error) && typeof error.name === 'string' ? error.name : null
    return {
      ok: false,
      savedAt: null,
      error: name ? `本地保存失败：${name}` : '本地保存失败。',
    }
  }
}

export function loadBackupProgress(storage: Storage = window.localStorage): AppProgress | null {
  try {
    return readValidProgress(storage, PROGRESS_BACKUP_KEY)
  } catch {
    return null
  }
}

function freshCard(now: Date): CardProgress {
  return {
    stage: 0,
    dueAt: now.toISOString(),
    attempts: 0,
    correct: 0,
    lapses: 0,
    responseMsTotal: 0,
    consecutiveSessions: 0,
    lastCorrectDate: null,
    lastAnsweredAt: null,
    lastAnswerCorrect: null,
  }
}

function nextStudyDate(date: Date, days: number): string {
  return new Date(date.getTime() + days * DAY_MS).toISOString()
}

function updateStreak(progress: AppProgress, today: string): number {
  if (progress.lastStudyDate === today) return progress.streakDays
  if (!progress.lastStudyDate) return 1
  const previous = new Date(`${progress.lastStudyDate}T00:00:00`)
  const current = new Date(`${today}T00:00:00`)
  const difference = Math.round((current.getTime() - previous.getTime()) / DAY_MS)
  return difference === 1 ? progress.streakDays + 1 : 1
}

export function recordAnswer(
  progress: AppProgress,
  task: SessionTask,
  correct: boolean,
  responseMs: number,
  now = new Date(),
): AppProgress {
  const key = cardKey(task.level, task.mode, task.itemId)
  const today = localDateKey(now)
  const existing = progress.cards[key] ?? freshCard(now)
  const previousAnswer = [...progress.history].reverse().find((entry) => entry.cardKey === key)
  const recoveringSameDay = correct && previousAnswer?.correct === false && localDateKey(new Date(previousAnswer.date)) === today
  const isRelearn = task.reason === 'relearn' || recoveringSameDay
  const nextStage = correct
    ? isRelearn
      ? Math.max(1, existing.stage)
      : Math.min(existing.stage + 1, REVIEW_INTERVAL_DAYS.length - 1)
    : 1
  const nextDueAt = correct && isRelearn && new Date(existing.dueAt).getTime() > now.getTime()
    ? existing.dueAt
    : nextStudyDate(now, REVIEW_INTERVAL_DAYS[nextStage])
  const distinctCorrectSession = correct && existing.lastCorrectDate !== today
  const nextCard: CardProgress = {
    ...existing,
    stage: nextStage,
    dueAt: nextDueAt,
    attempts: existing.attempts + 1,
    correct: existing.correct + (correct ? 1 : 0),
    lapses: existing.lapses + (correct ? 0 : 1),
    responseMsTotal: existing.responseMsTotal + responseMs,
    consecutiveSessions: correct
      ? distinctCorrectSession
        ? existing.consecutiveSessions + 1
        : Math.max(existing.consecutiveSessions, 1)
      : 0,
    lastCorrectDate: correct ? today : existing.lastCorrectDate,
    lastAnsweredAt: now.toISOString(),
    lastAnswerCorrect: correct,
  }
  const historyEntry: AnswerHistory = {
    cardKey: key,
    date: now.toISOString(),
    correct,
    reason: task.reason,
    responseMs,
  }
  const todayProgress = progress.daily[today] ?? { attempts: 0, correct: 0, seconds: 0 }

  return {
    ...progress,
    cards: { ...progress.cards, [key]: nextCard },
    history: [...progress.history, historyEntry].slice(-500),
    daily: {
      ...progress.daily,
      [today]: {
        attempts: todayProgress.attempts + 1,
        correct: todayProgress.correct + (correct ? 1 : 0),
        seconds: todayProgress.seconds + Math.round(responseMs / 1000),
      },
    },
    streakDays: updateStreak(progress, today),
    lastStudyDate: today,
  }
}

export function reviewAccuracy(progress: AppProgress): number | null {
  const reviews = progress.history.filter((entry) => entry.reason === 'due').slice(-20)
  if (reviews.length < 5) return null
  return reviews.filter((entry) => entry.correct).length / reviews.length
}

function stableOrder(items: StudyItem[], seed: number): StudyItem[] {
  if (!items.length) return []
  const offset = seed % items.length
  return [...items.slice(offset), ...items.slice(0, offset)]
}

export function buildSessionPlan(
  progress: AppProgress,
  items: StudyItem[],
  level: StudyLevel,
  mode: PracticeMode,
  now = new Date(),
): SessionPlan {
  const accuracy = reviewAccuracy(progress)
  const newCardsPaused = accuracy !== null && accuracy < 0.8
  const due: SessionTask[] = []
  const unseen: StudyItem[] = []

  for (const item of items) {
    const key = cardKey(level, mode, item.id)
    const card = progress.cards[key]
    if (!card) {
      unseen.push(item)
    } else if (new Date(card.dueAt).getTime() <= now.getTime()) {
      due.push({ itemId: item.id, level, mode, reason: 'due' })
    }
  }

  due.sort((left, right) => {
    const leftDue = progress.cards[cardKey(level, mode, left.itemId)]?.dueAt ?? ''
    const rightDue = progress.cards[cardKey(level, mode, right.itemId)]?.dueAt ?? ''
    return leftDue.localeCompare(rightDue)
  })

  const reviewTasks = due.slice(0, 14)
  const seed = Object.keys(progress.cards).length + Number(localDateKey(now).replaceAll('-', ''))
  const introducedToday = new Set(
    progress.history
      .filter((entry) => entry.reason === 'new' && localDateKey(new Date(entry.date)) === localDateKey(now))
      .flatMap((entry) => {
        const parsed = parseCardKey(entry.cardKey)
        return parsed?.[0] === level ? [parsed[2]] : []
      }),
  )
  const reinforcementItems = unseen.filter((item) => introducedToday.has(item.id))
  const introducedProvinceId = level === 'prefecture'
    ? [...introducedToday]
        .map((itemId) => getItem(level, itemId)?.provinceId)
        .find((provinceId): provinceId is string => !!provinceId) ?? null
    : null
  const currentProvinceId = level === 'prefecture' ? items[0]?.provinceId ?? null : null
  const dailyProvinceLocked = !!(
    introducedProvinceId &&
    currentProvinceId &&
    introducedProvinceId !== currentProvinceId
  )
  const freshUnitLimit = dailyProvinceLocked ? 0 : Math.max(0, 9 - introducedToday.size)
  const freshItems = unseen.filter((item) => !introducedToday.has(item.id))
  const newTasks = newCardsPaused
    ? []
    : [
        ...stableOrder(reinforcementItems, seed),
        ...stableOrder(freshItems, seed).slice(0, freshUnitLimit),
      ]
        .slice(0, 9)
        .map<SessionTask>((item) => ({ itemId: item.id, level, mode, reason: 'new' }))

  return {
    tasks: [...reviewTasks, ...newTasks],
    reviewCount: reviewTasks.length,
    newCount: newTasks.length,
    newCardsPaused,
    dailyNewLimitReached: introducedToday.size >= 9,
    dailyProvinceLocked,
    reviewAccuracy: accuracy,
  }
}

export function isMastered(card: CardProgress | undefined): boolean {
  return !!card && card.consecutiveSessions >= 2
}

export function isActiveMistake(card: CardProgress | undefined): boolean {
  return !!card && card.lastAnswerCorrect === false
}

export function activeMistakeCount(progress: AppProgress): number {
  return Object.values(progress.cards).filter(isActiveMistake).length
}

export function exportProgress(progress: AppProgress): void {
  const blob = new Blob([JSON.stringify(progress, null, 2)], { type: 'application/json' })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = `经纬记-学习进度-${localDateKey()}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(href), 0)
}

export async function importProgress(file: File): Promise<AppProgress> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('进度文件超过2 MB，已拒绝导入。')
  // 导入的文件必须严格合法，不做静默修正。
  return parseProgressText(await file.text(), { strict: true })
}

function totalAttempts(progress: AppProgress): number {
  return Object.values(progress.cards).reduce((sum, card) => sum + card.attempts, 0)
}

export function createImportPreview(current: AppProgress, incoming: AppProgress): ImportPreview {
  return {
    progress: incoming,
    currentAttempts: totalAttempts(current),
    incomingAttempts: totalAttempts(incoming),
    currentCards: Object.keys(current.cards).length,
    incomingCards: Object.keys(incoming.cards).length,
    currentMastered: Object.values(current.cards).filter(isMastered).length,
    incomingMastered: Object.values(incoming.cards).filter(isMastered).length,
    incomingLastStudyDate: incoming.lastStudyDate,
  }
}
