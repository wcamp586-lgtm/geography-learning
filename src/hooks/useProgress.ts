import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppProgress } from '../data/types'
import {
  commitComputerProgress,
  computerVaultAvailableAtCurrentOrigin,
  ComputerVaultError,
  loadComputerVault,
  loadComputerVaultOverview,
  openComputerDataFolder,
  recordComputerOperation,
  restoreComputerBackup,
  type ComputerVaultState,
  type DurableOperation,
} from '../lib/local-vault'
import {
  createInitialProgress,
  isAppProgress,
  loadBackupProgress,
  loadProgressState,
  LEGACY_PROGRESS_STORAGE_KEY,
  PROGRESS_BACKUP_KEY,
  PROGRESS_CANDIDATE_KEY,
  PROGRESS_STORAGE_KEY,
  saveProgress,
} from '../lib/progress'

const OUTBOX_STORAGE_KEY = 'jingweiji.computer-vault.outbox.v1'
const MAX_OUTBOX_ITEMS = 20

interface PendingCommit {
  id: string
  progress: AppProgress
  operation: DurableOperation
}

export interface StorageHealth {
  status: 'connecting' | 'saving' | 'healthy' | 'recovered' | 'blocked' | 'error'
  mode: 'computer' | 'browser'
  label: string
  lastSavedAt: string | null
  hasBackup: boolean
  writesBlocked: boolean
  dataPath: string | null
  pendingWrites: number
}

function backupExists(): boolean {
  try {
    return window.localStorage.getItem(PROGRESS_BACKUP_KEY) !== null
  } catch {
    return false
  }
}

function readOutbox(): PendingCommit[] {
  try {
    const raw = window.localStorage.getItem(OUTBOX_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry) => {
      if (
        !entry ||
        typeof entry !== 'object' ||
        !('id' in entry) ||
        typeof entry.id !== 'string' ||
        !('operation' in entry) ||
        !entry.operation ||
        typeof entry.operation !== 'object' ||
        !('kind' in entry.operation) ||
        typeof entry.operation.kind !== 'string' ||
        !('progress' in entry) ||
        !isAppProgress(entry.progress)
      ) return []
      return [entry as PendingCommit]
    }).slice(-MAX_OUTBOX_ITEMS)
  } catch {
    return []
  }
}

function persistOutbox(outbox: PendingCommit[]): boolean {
  try {
    if (!outbox.length) window.localStorage.removeItem(OUTBOX_STORAGE_KEY)
    else window.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(outbox.slice(-MAX_OUTBOX_ITEMS)))
    return true
  } catch {
    return false
  }
}

function sameProgress(left: AppProgress | null, right: AppProgress): boolean {
  return !!left && JSON.stringify(left) === JSON.stringify(right)
}

function attempts(progress: AppProgress): number {
  return Object.values(progress.cards).reduce((sum, card) => sum + card.attempts, 0)
}

export function useProgress() {
  const initialRef = useRef<ReturnType<typeof loadProgressState> | null>(null)
  const initialOutboxRef = useRef<PendingCommit[] | null>(null)
  if (!initialRef.current) initialRef.current = loadProgressState()
  if (!initialOutboxRef.current) initialOutboxRef.current = readOutbox()
  const initial = initialRef.current
  const initialOutbox = initialOutboxRef.current
  const initiallyBlocked = initial.source === 'empty' && initial.notice !== null
  const initialProgress = initialOutbox.at(-1)?.progress ?? initial.progress

  const [progress, setProgressState] = useState<AppProgress>(initialProgress)
  const [ready, setReady] = useState(false)
  const [notice, setNotice] = useState<string | null>(initial.notice)
  const [vaultOverview, setVaultOverview] = useState<ComputerVaultState | null>(null)
  const [storageHealth, setStorageHealth] = useState<StorageHealth>({
    status: 'connecting',
    mode: 'browser',
    label: '正在连接电脑数据保险箱',
    lastSavedAt: null,
    hasBackup: backupExists(),
    writesBlocked: initiallyBlocked,
    dataPath: null,
    pendingWrites: initialOutbox.length,
  })

  const progressRef = useRef(initialProgress)
  const mountedRef = useRef(true)
  const startedRef = useRef(false)
  const serverReadyRef = useRef(false)
  const stateHashRef = useRef<string | null>(null)
  const pendingRef = useRef<PendingCommit[]>(initialOutbox)
  const drainingRef = useRef(false)
  const retryTimerRef = useRef<number | null>(null)

  const applyLocalProgress = useCallback((next: AppProgress) => {
    progressRef.current = next
    setProgressState(next)
    return saveProgress(next)
  }, [])

  const refreshVault = useCallback(async () => {
    if (!serverReadyRef.current) return null
    try {
      const overview = await loadComputerVaultOverview()
      if (mountedRef.current) setVaultOverview(overview)
      return overview
    } catch {
      return null
    }
  }, [])

  const scheduleRetry = useCallback((drain: () => Promise<void>) => {
    if (retryTimerRef.current !== null) return
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null
      void drain()
    }, 3_000)
  }, [])

  const drainPendingRef = useRef<() => Promise<void>>(async () => undefined)
  drainPendingRef.current = async () => {
    if (!serverReadyRef.current || drainingRef.current || !pendingRef.current.length) return
    drainingRef.current = true
    try {
      while (pendingRef.current.length && serverReadyRef.current) {
        const pending = pendingRef.current[0]
        if (mountedRef.current) {
          setStorageHealth((current) => ({
            ...current,
            status: 'saving',
            mode: 'computer',
            label: '正在写入电脑文件并生成备份',
            pendingWrites: pendingRef.current.length,
          }))
        }

        try {
          const result = await commitComputerProgress(
            pending.progress,
            pending.operation,
            stateHashRef.current,
          )
          stateHashRef.current = result.stateHash
          pendingRef.current.shift()
          persistOutbox(pendingRef.current)
          if (mountedRef.current) {
            setStorageHealth((current) => ({
              ...current,
              status: 'healthy',
              mode: 'computer',
              label: '电脑文件已保存，并已生成逐操作备份',
              lastSavedAt: result.savedAt,
              hasBackup: true,
              writesBlocked: false,
              pendingWrites: pendingRef.current.length,
            }))
          }
        } catch (error) {
          if (error instanceof ComputerVaultError && error.code === 'vault_conflict') {
            const remote = await loadComputerVault().catch(() => null)
            if (remote?.progress && sameProgress(remote.progress, pending.progress)) {
              stateHashRef.current = remote.stateHash
              pendingRef.current.shift()
              persistOutbox(pendingRef.current)
              continue
            }
            if (mountedRef.current) {
              setStorageHealth((current) => ({
                ...current,
                status: 'blocked',
                label: '另一浏览器已有更新，为避免覆盖，电脑写入已暂停',
                writesBlocked: true,
                pendingWrites: pendingRef.current.length,
              }))
              setNotice('检测到另一浏览器同时修改进度。当前操作仍留在本浏览器，请关闭其他窗口后刷新处理。')
            }
            break
          }

          if (mountedRef.current) {
            setStorageHealth((current) => ({
              ...current,
              status: 'error',
              label: '电脑文件暂未写入，正在自动重试',
              writesBlocked: false,
              pendingWrites: pendingRef.current.length,
            }))
            setNotice('电脑数据服务暂时没有确认保存；当前操作仍保留在浏览器待写队列中。')
          }
          scheduleRetry(() => drainPendingRef.current())
          break
        }
      }
    } finally {
      drainingRef.current = false
      if (!pendingRef.current.length) await refreshVault()
    }
  }

  const enqueueComputerCommit = useCallback((next: AppProgress, operation: DurableOperation) => {
    const pending: PendingCommit = {
      id: crypto.randomUUID(),
      progress: next,
      operation: {
        ...operation,
        clientAt: operation.clientAt ?? new Date().toISOString(),
        operationId: operation.operationId ?? crypto.randomUUID(),
      },
    }
    pendingRef.current.push(pending)
    if (pendingRef.current.length > MAX_OUTBOX_ITEMS) {
      setStorageHealth((current) => ({
        ...current,
        status: 'blocked',
        label: '待写操作过多，已暂停以保护记录顺序',
        writesBlocked: true,
        pendingWrites: pendingRef.current.length,
      }))
      setNotice('电脑文件连续保存失败，待写队列已满。请保持页面打开并重新启动桌面快捷方式。')
      return
    }
    if (!persistOutbox(pendingRef.current)) {
      setStorageHealth((current) => ({
        ...current,
        status: 'error',
        label: '浏览器待写队列无法保存',
        pendingWrites: pendingRef.current.length,
      }))
    }
    void drainPendingRef.current()
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    const hydrate = async () => {
      if (!computerVaultAvailableAtCurrentOrigin()) {
        setStorageHealth({
          status: initiallyBlocked ? 'blocked' : 'error',
          mode: 'browser',
          label: '当前仅保存到浏览器，请从桌面“经纬记”快捷方式打开',
          lastSavedAt: null,
          hasBackup: backupExists(),
          writesBlocked: initiallyBlocked,
          dataPath: null,
          pendingWrites: pendingRef.current.length,
        })
        setReady(true)
        return
      }

      try {
        const remote = await loadComputerVault()
        if (!remote.auditIntegrity.valid) {
          throw new ComputerVaultError('电脑操作日志完整性校验失败，已停止自动覆盖。', {
            code: remote.auditIntegrity.reason ?? 'audit_integrity_invalid',
          })
        }
        serverReadyRef.current = true
        stateHashRef.current = remote.stateHash

        if (pendingRef.current.length) {
          applyLocalProgress(pendingRef.current.at(-1)!.progress)
        } else if (remote.progress) {
          if (!isAppProgress(remote.progress)) throw new Error('电脑进度结构不合法。')
          applyLocalProgress(remote.progress)
        } else {
          const local = progressRef.current
          const migrationKind = initial.source === 'empty' ? 'vault-created' : 'browser-data-migrated'
          const result = await commitComputerProgress(local, {
            kind: migrationKind,
            details: {
              attempts: attempts(local),
              cards: Object.keys(local.cards).length,
              source: initial.source,
            },
          }, null)
          stateHashRef.current = result.stateHash
        }

        const overview = await loadComputerVaultOverview()
        setVaultOverview(overview)
        setStorageHealth({
          status: initial.source === 'empty' ? 'healthy' : 'recovered',
          mode: 'computer',
          label: pendingRef.current.length
            ? '检测到待写操作，正在补记到电脑文件'
            : '电脑文件保存正常，浏览器数据可安全清理',
          lastSavedAt: overview.lastSavedAt,
          hasBackup: overview.backupCount > 0,
          writesBlocked: false,
          dataPath: overview.dataPath,
          pendingWrites: pendingRef.current.length,
        })
        setReady(true)
        await recordComputerOperation({
          kind: 'app-opened',
          details: {
            browser: navigator.userAgent.slice(0, 180),
            pendingWrites: pendingRef.current.length,
          },
        })
        if (pendingRef.current.length) void drainPendingRef.current()
        else await refreshVault()
      } catch (error) {
        setStorageHealth({
          status: initiallyBlocked ? 'blocked' : 'error',
          mode: 'browser',
          label: '电脑数据保险箱未连接，当前只剩浏览器临时保存',
          lastSavedAt: null,
          hasBackup: backupExists(),
          writesBlocked: initiallyBlocked,
          dataPath: null,
          pendingWrites: pendingRef.current.length,
        })
        setNotice(error instanceof Error ? error.message : '电脑数据保险箱连接失败。')
        setReady(true)
      }
    }

    void hydrate()
  }, [applyLocalProgress, initiallyBlocked, initial.source, refreshVault])

  const setProgress = useCallback((
    next: AppProgress | ((current: AppProgress) => AppProgress),
    operation: DurableOperation = { kind: 'progress-updated' },
  ) => {
    const resolved = typeof next === 'function' ? next(progressRef.current) : next
    const localResult = applyLocalProgress(resolved)
    if (!localResult.ok) {
      setStorageHealth((current) => ({
        ...current,
        status: 'error',
        label: localResult.error ?? '浏览器缓存写入失败',
      }))
    }
    if (serverReadyRef.current) enqueueComputerCommit(resolved, operation)
  }, [applyLocalProgress, enqueueComputerCommit])

  const replaceProgress = useCallback((
    next: AppProgress,
    message?: string,
    operation: DurableOperation = {
      kind: 'progress-imported',
      details: { attempts: attempts(next), cards: Object.keys(next.cards).length },
    },
  ) => {
    setProgress(next, operation)
    setNotice(message ?? '进度已安全替换，每次变更都已保留电脑备份。')
  }, [setProgress])

  const applyServerResult = useCallback(async (result: Awaited<ReturnType<typeof restoreComputerBackup>>) => {
    stateHashRef.current = result.stateHash
    applyLocalProgress(result.progress)
    const overview = await refreshVault()
    setStorageHealth((current) => ({
      ...current,
      status: 'healthy',
      mode: 'computer',
      label: '电脑历史版本已恢复，并另存为新的当前版本',
      lastSavedAt: result.savedAt,
      hasBackup: true,
      writesBlocked: false,
      dataPath: overview?.dataPath ?? current.dataPath,
      pendingWrites: 0,
    }))
    return result.progress
  }, [applyLocalProgress, refreshVault])

  const restoreBackup = useCallback(async (): Promise<AppProgress | null> => {
    if (serverReadyRef.current) {
      const overview = vaultOverview ?? await refreshVault()
      const backup = overview?.recentBackups.find((candidate) => candidate.stateHash !== stateHashRef.current)
      if (!backup) {
        setNotice('电脑中还没有更早的不同版本可恢复。')
        return null
      }
      try {
        const result = await restoreComputerBackup(backup.backupId, stateHashRef.current)
        setNotice(`已恢复第 ${backup.sequence} 次操作后的版本；恢复动作本身也已留档。`)
        return await applyServerResult(result)
      } catch (error) {
        setNotice(error instanceof Error ? error.message : '电脑备份恢复失败。')
        return null
      }
    }

    const backup = loadBackupProgress()
    if (!backup) {
      setNotice('没有找到可恢复的浏览器备份。')
      return null
    }
    applyLocalProgress(backup)
    setNotice('已恢复浏览器上一份有效备份。')
    return backup
  }, [applyLocalProgress, applyServerResult, refreshVault, vaultOverview])

  const restoreBackupById = useCallback(async (backupId: string): Promise<AppProgress | null> => {
    if (!serverReadyRef.current) {
      setNotice('请从桌面快捷方式打开后再恢复电脑备份。')
      return null
    }
    try {
      const result = await restoreComputerBackup(backupId, stateHashRef.current)
      setNotice('指定的电脑备份已恢复；原来的当前版本仍留在历史记录中。')
      return await applyServerResult(result)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '指定备份恢复失败。')
      return null
    }
  }, [applyServerResult])

  const recordOperation = useCallback((operation: DurableOperation) => {
    if (!serverReadyRef.current) return
    void recordComputerOperation(operation)
      .then(() => refreshVault())
      .catch(() => {
        setStorageHealth((current) => ({
          ...current,
          status: 'error',
          label: '操作日志暂未写入，稍后会随进度再次校验',
        }))
      })
  }, [refreshVault])

  const openDataFolder = useCallback(async () => {
    try {
      const dataPath = await openComputerDataFolder()
      setNotice(`已打开电脑数据目录：${dataPath}`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '无法打开电脑数据目录。')
    }
  }, [])

  const exportRecoveryBundle = useCallback((): boolean => {
    try {
      const bundle = {
        exportedAt: new Date().toISOString(),
        computerVault: vaultOverview,
        pendingComputerWrites: pendingRef.current,
        primary: window.localStorage.getItem(PROGRESS_STORAGE_KEY),
        candidate: window.localStorage.getItem(PROGRESS_CANDIDATE_KEY),
        backup: window.localStorage.getItem(PROGRESS_BACKUP_KEY),
        legacy: window.localStorage.getItem(LEGACY_PROGRESS_STORAGE_KEY),
      }
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
      const href = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = href
      link.download = `经纬记-异常进度诊断-${new Date().toISOString().slice(0, 10)}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 0)
      setNotice('异常进度与电脑保险箱元数据已导出。')
      return true
    } catch {
      setNotice('浏览器拒绝读取异常进度，诊断文件未能导出。')
      return false
    }
  }, [vaultOverview])

  const startFreshAfterFailure = useCallback(async (): Promise<AppProgress | null> => {
    try {
      const fresh = createInitialProgress()
      window.localStorage.removeItem(PROGRESS_CANDIDATE_KEY)
      setProgress(fresh, { kind: 'fresh-started' })
      setNotice('已建立新的空白进度；旧版本仍保留在电脑自动备份中。')
      return fresh
    } catch {
      setNotice('暂时无法建立新进度。')
      return null
    }
  }, [setProgress])

  const clearNotice = useCallback(() => setNotice(null), [])

  return {
    ready,
    progress,
    setProgress,
    replaceProgress,
    storageHealth,
    vaultOverview,
    notice,
    clearNotice,
    restoreBackup,
    restoreBackupById,
    refreshVault,
    recordOperation,
    openDataFolder,
    exportRecoveryBundle,
    startFreshAfterFailure,
  }
}
