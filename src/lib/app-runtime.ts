import type { PracticeMode, ProgressSettings, StudyLevel } from '../data/types'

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
): ProgressSettings | null {
  const normalized: ProgressSettings = {
    level: nextLevel,
    mode:
      nextLevel === 'province' && nextMode !== 'map-city' && nextMode !== 'shape-name'
        ? 'map-city'
        : nextMode,
    selectedProvinceId: nextProvinceId,
  }

  return normalized.level === current.level &&
    normalized.mode === current.mode &&
    normalized.selectedProvinceId === current.selectedProvinceId
    ? null
    : normalized
}
