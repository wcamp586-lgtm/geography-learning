import { describe, expect, it, vi } from 'vitest'
import type { ProgressSettings } from '../data/types'
import {
  elapsedClockMs,
  makeClock,
  observeClockVisibility,
  resolveStudySettings,
  syncClockVisibility,
} from '../lib/app-runtime'

describe('task clock', () => {
  it('pauses and resumes across a normal visibility change', () => {
    const clock = makeClock(100, false)

    syncClockVisibility(clock, true, 150)
    expect(clock.pausedAt).toBe(150)
    expect(elapsedClockMs(clock, 250)).toBe(250)

    syncClockVisibility(clock, false, 300)
    expect(clock).toEqual({ startedAt: 100, pausedAt: null, pausedMs: 150 })
    expect(elapsedClockMs(clock, 500)).toBe(250)
  })

  it('starts paused when the page is initially hidden', () => {
    const clock = makeClock(400, true)

    expect(clock).toEqual({ startedAt: 400, pausedAt: 400, pausedMs: 0 })
    expect(elapsedClockMs(clock, 900)).toBe(250)
  })

  it('keeps a reset clock paused while the page remains hidden', () => {
    const priorClock = makeClock(100, false)
    syncClockVisibility(priorClock, true, 300)

    const resetClock = makeClock(500, true)
    expect(elapsedClockMs(resetClock, 900)).toBe(250)

    syncClockVisibility(resetClock, false, 1_000)
    expect(elapsedClockMs(resetClock, 1_100)).toBe(250)
    expect(resetClock.pausedMs).toBe(500)
  })

  it('synchronizes immediately after registering the listener and removes it on cleanup', () => {
    let hidden = true
    let currentNow = 80
    let listener: (() => void) | null = null
    const source = {
      get hidden() {
        return hidden
      },
      addEventListener: vi.fn((_type: 'visibilitychange', nextListener: () => void) => {
        listener = nextListener
      }),
      removeEventListener: vi.fn((_type: 'visibilitychange', nextListener: () => void) => {
        if (listener === nextListener) listener = null
      }),
    }
    const clock = makeClock(50, false)

    const cleanup = observeClockVisibility(() => clock, source, () => currentNow)
    expect(source.addEventListener).toHaveBeenCalledOnce()
    expect(clock.pausedAt).toBe(80)

    hidden = false
    currentNow = 130
    const notifyVisibility = listener as (() => void) | null
    notifyVisibility?.()
    expect(clock).toEqual({ startedAt: 50, pausedAt: null, pausedMs: 50 })

    cleanup()
    expect(source.removeEventListener).toHaveBeenCalledOnce()
    expect(listener).toBeNull()
  })
})

describe('study settings normalization', () => {
  const provinceSettings: ProgressSettings = {
    level: 'province',
    mode: 'map-city',
    selectedProvinceId: '330000',
    selectedCityId: null,
  }

  it('returns no change when the requested settings already match', () => {
    expect(resolveStudySettings(provinceSettings, 'province', 'map-city', '330000')).toBeNull()
  })

  it('returns no change when an unsupported province mode normalizes to the current mode', () => {
    expect(resolveStudySettings(provinceSettings, 'province', 'city-plate', '330000')).toBeNull()
  })

  it('returns normalized settings when one effective field changes', () => {
    expect(resolveStudySettings(provinceSettings, 'province', 'city-plate', '320000')).toEqual({
      level: 'province',
      mode: 'map-city',
      selectedProvinceId: '320000',
      selectedCityId: null,
    })
  })

  it('keeps the selected city when switching to county level', () => {
    const countySettings: ProgressSettings = {
      level: 'county',
      selectedProvinceId: '330000',
      selectedCityId: '330100',
      mode: 'map-city',
    }
    expect(resolveStudySettings(countySettings, 'county', 'map-city', '330000', '330100')).toBeNull()
  })
})
