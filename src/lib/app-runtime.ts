import type { PracticeMode, ProgressSettings, StudyLevel } from '../data/types'
import { AVAILABLE_LEVELS, LEVEL_MODES } from '../data/ui'

export interface TaskClock {
  startedAt: number
  pausedAt: number | null
  pausedMs: number
}

interface VisibilitySource {
  readonly hidden: boolean
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

export function makeClock(
  now = performance.now(),
  hidden = document.hidden,
): TaskClock {
  return {
    startedAt: now,
    pausedAt: hidden ? now : null,
    pausedMs: 0,
  }
}

export function syncClockVisibility(
  clock: TaskClock,
  hidden: boolean,
  now = performance.now(),
): void {
  if (hidden && clock.pausedAt === null) {
    clock.pausedAt = now
  } else if (!hidden && clock.pausedAt !== null) {
    clock.pausedMs += now - clock.pausedAt
    clock.pausedAt = null
  }
}

export function observeClockVisibility(
  getClock: () => TaskClock,
  source: VisibilitySource = document,
  now: () => number = () => performance.now(),
): () => void {
  const handleVisibility = () => {
    syncClockVisibility(getClock(), source.hidden, now())
  }

  source.addEventListener('visibilitychange', handleVisibility)
  handleVisibility()

  return () => source.removeEventListener('visibilitychange', handleVisibility)
}

export function elapsedClockMs(clock: TaskClock, now = performance.now()): number {
  const activePause = clock.pausedAt === null ? 0 : now - clock.pausedAt
  return Math.max(250, now - clock.startedAt - clock.pausedMs - activePause)
}

export function resolveStudySettings(
  current: ProgressSettings,
  nextLevel: StudyLevel,
  nextMode: PracticeMode,
  nextProvinceId: string,
  nextCityId: string | null = current.selectedCityId,
): ProgressSettings | null {
  // 切换层级时若目标模式在该层级不可用（如省级没有车牌题），
  // 退回到该层级的第一个可用模式，而不是留下非法组合。
  const allowed = LEVEL_MODES[nextLevel]
  const normalizedMode = allowed.includes(nextMode) ? nextMode : allowed[0]

  const normalized: ProgressSettings = {
    level: nextLevel,
    mode: normalizedMode,
    selectedProvinceId: nextProvinceId,
    selectedCityId: nextLevel === 'county' ? nextCityId : null,
  }

  return normalized.level === current.level &&
    normalized.mode === current.mode &&
    normalized.selectedProvinceId === current.selectedProvinceId &&
    normalized.selectedCityId === current.selectedCityId
    ? null
    : normalized
}

/**
 * 把可能过时的进度设置收敛到当前可用范围。
 *
 * 层级与题型都会随版本扩充。旧进度里保存的组合在新版本可能已不可用
 * （例如县级数据尚未采集时保存了县级设置），此时要回退到合法组合，
 * 而不是让界面进入一个训练不出题的状态。
 */
export function normalizeStudySettings(settings: ProgressSettings): ProgressSettings {
  const level = AVAILABLE_LEVELS.includes(settings.level) ? settings.level : 'province'
  const allowed = LEVEL_MODES[level]
  const mode = allowed.includes(settings.mode) ? settings.mode : allowed[0]
  const selectedCityId = level === 'county' ? (settings.selectedCityId ?? null) : null
  if (
    level === settings.level &&
    mode === settings.mode &&
    selectedCityId === settings.selectedCityId
  ) {
    return settings
  }
  return { ...settings, level, mode, selectedCityId }
}