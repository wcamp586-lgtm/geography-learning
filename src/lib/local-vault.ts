import type { AppProgress } from '../data/types'

export type DurableOperationKind =
  | 'answer-recorded'
  | 'app-opened'
  | 'backup-restored'
  | 'browser-data-migrated'
  | 'fresh-started'
  | 'mistake-practice-started'
  | 'progress-exported'
  | 'progress-imported'
  | 'progress-updated'
  | 'settings-changed'
  | 'vault-created'
  | 'view-opened'

export interface DurableOperation {
  kind: DurableOperationKind
  clientAt?: string
  operationId?: string
  details?: Record<string, string | number | boolean | null>
}

export interface VaultAuditEntry {
  sequence: number
  timestamp: string
  kind: string
  label: string
  summary: string
  details: Record<string, string | number | boolean | null>
  previousStateHash: string | null
  stateHash: string | null
  backupId: string | null
  entryHash: string
  stats: {
    cards: number
    history: number
    daily: number
    attempts: number
    correct: number
  } | null
}

export interface VaultBackupRecord {
  backupId: string
  sequence: number
  timestamp: string
  label: string
  summary: string
  stateHash: string
  stats: VaultAuditEntry['stats']
}

export interface ComputerVaultState {
  dataPath: string
  progress: AppProgress | null
  stateHash: string | null
  lastSavedAt: string | null
  sequence: number
  operationCount: number
  backupCount: number
  auditIntegrity: {
    valid: boolean
    reason: string | null
    lastHash: string
  }
  recentOperations: VaultAuditEntry[]
  recentBackups: VaultBackupRecord[]
}

export interface VaultCommitResult {
  progress: AppProgress
  stateHash: string
  sequence: number
  savedAt: string
  backupId: string
}

export class ComputerVaultError extends Error {
  readonly status: number | null
  readonly code: string | null
  readonly currentStateHash: string | null

  constructor(
    message: string,
    options: { status?: number; code?: string; currentStateHash?: string | null } = {},
  ) {
    super(message)
    this.name = 'ComputerVaultError'
    this.status = options.status ?? null
    this.code = options.code ?? null
    this.currentStateHash = options.currentStateHash ?? null
  }
}

function isComputerVaultOrigin(): boolean {
  return (
    window.location.protocol === 'http:' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
  )
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  timeoutMs = 3_000,
): Promise<T> {
  if (!isComputerVaultOrigin()) {
    throw new ComputerVaultError('当前不是从桌面快捷方式打开，未连接电脑数据保险箱。', {
      code: 'vault_origin_unavailable',
    })
  }

  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(path, {
      ...options,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok || payload?.ok === false) {
      throw new ComputerVaultError(
        typeof payload?.message === 'string' ? payload.message : `电脑数据服务返回错误（${response.status}）。`,
        {
          status: response.status,
          code: typeof payload?.error === 'string' ? payload.error : undefined,
          currentStateHash: typeof payload?.currentStateHash === 'string' ? payload.currentStateHash : null,
        },
      )
    }
    return payload as T
  } catch (error) {
    if (error instanceof ComputerVaultError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ComputerVaultError('连接电脑数据保险箱超时。', { code: 'vault_timeout' })
    }
    throw new ComputerVaultError('电脑数据保险箱暂时无法连接。', { code: 'vault_unreachable' })
  } finally {
    window.clearTimeout(timeoutId)
  }
}

function withOperationDefaults(operation: DurableOperation): DurableOperation {
  return {
    ...operation,
    clientAt: operation.clientAt ?? new Date().toISOString(),
    operationId: operation.operationId ?? crypto.randomUUID(),
  }
}

export async function loadComputerVault(): Promise<ComputerVaultState> {
  return requestJson<{ ok: true } & ComputerVaultState>('/api/state')
}

export async function loadComputerVaultOverview(): Promise<ComputerVaultState> {
  return requestJson<{ ok: true } & ComputerVaultState>('/api/vault')
}

export async function commitComputerProgress(
  progress: AppProgress,
  operation: DurableOperation,
  expectedStateHash: string | null,
): Promise<VaultCommitResult> {
  return requestJson<{ ok: true } & VaultCommitResult>(
    '/api/commit',
    {
      method: 'POST',
      body: JSON.stringify({
        progress,
        operation: withOperationDefaults(operation),
        expectedStateHash,
      }),
      keepalive: true,
    },
    8_000,
  )
}

export async function recordComputerOperation(operation: DurableOperation): Promise<void> {
  await requestJson(
    '/api/event',
    {
      method: 'POST',
      body: JSON.stringify({ operation: withOperationDefaults(operation) }),
      keepalive: true,
    },
    5_000,
  )
}

export async function restoreComputerBackup(
  backupId: string,
  expectedStateHash: string | null,
): Promise<VaultCommitResult> {
  return requestJson<{ ok: true } & VaultCommitResult>(
    '/api/restore',
    {
      method: 'POST',
      body: JSON.stringify({ backupId, expectedStateHash }),
    },
    8_000,
  )
}

export async function openComputerDataFolder(): Promise<string> {
  const result = await requestJson<{ ok: true; dataPath: string }>(
    '/api/open-data-folder',
    { method: 'POST', body: '{}' },
  )
  return result.dataPath
}

export function computerVaultAvailableAtCurrentOrigin(): boolean {
  return isComputerVaultOrigin()
}
