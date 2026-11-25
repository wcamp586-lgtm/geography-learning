import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
} from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gzip, gunzip } from 'node:zlib'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

export const VAULT_SCHEMA_VERSION = 1
export const MAX_PROGRESS_BYTES = 2_000_000
export const GENESIS_AUDIT_HASH = 'GENESIS'

const OPERATION_LABELS = {
  'answer-recorded': '记录学习作答',
  'app-opened': '打开经纬记',
  'backup-restored': '恢复历史备份',
  'browser-data-migrated': '迁移浏览器学习进度',
  'fresh-started': '建立空白进度',
  'mistake-practice-started': '开始错题回炉',
  'progress-exported': '导出学习进度',
  'progress-imported': '导入学习进度',
  'progress-updated': '更新学习进度',
  'service-started': '本地数据服务启动',
  'service-stopped': '本地数据服务停止',
  'settings-changed': '调整学习范围',
  'vault-created': '建立电脑数据保险箱',
  'vault-recovered': '自动恢复电脑进度',
  'view-opened': '打开功能页面',
}

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableValue(value[key])]),
  )
}

export function stableStringify(value) {
  return JSON.stringify(stableValue(value))
}

export function sha256(value) {
  const payload = typeof value === 'string' || Buffer.isBuffer(value)
    ? value
    : stableStringify(value)
  return createHash('sha256').update(payload).digest('hex').toUpperCase()
}

export function validateProgressShape(progress) {
  if (!isRecord(progress) || progress.schemaVersion !== 3) {
    return { valid: false, reason: 'progress_schema_invalid' }
  }
  if (
    !isRecord(progress.cards) ||
    !Array.isArray(progress.history) ||
    !isRecord(progress.daily) ||
    !isRecord(progress.settings) ||
    !isNonNegativeInteger(progress.streakDays)
  ) {
    return { valid: false, reason: 'progress_containers_invalid' }
  }

  const serialized = JSON.stringify(progress)
  const bytes = Buffer.byteLength(serialized)
  if (bytes > MAX_PROGRESS_BYTES) {
    return { valid: false, reason: 'progress_too_large', bytes }
  }

  let cardAttempts = 0
  for (const card of Object.values(progress.cards)) {
    if (
      !isRecord(card) ||
      !isNonNegativeInteger(card.attempts) ||
      !isNonNegativeInteger(card.correct) ||
      card.correct > card.attempts ||
      !isNonNegativeInteger(card.lapses) ||
      card.lapses !== card.attempts - card.correct
    ) {
      return { valid: false, reason: 'card_invariant_invalid' }
    }
    cardAttempts += card.attempts
  }

  let dailyAttempts = 0
  for (const day of Object.values(progress.daily)) {
    if (
      !isRecord(day) ||
      !isNonNegativeInteger(day.attempts) ||
      !isNonNegativeInteger(day.correct) ||
      day.correct > day.attempts ||
      typeof day.seconds !== 'number' ||
      !Number.isFinite(day.seconds) ||
      day.seconds < 0
    ) {
      return { valid: false, reason: 'daily_invariant_invalid' }
    }
    dailyAttempts += day.attempts
  }

  if (cardAttempts !== dailyAttempts) {
    return { valid: false, reason: 'attempt_totals_mismatch' }
  }

  return {
    valid: true,
    bytes,
    stats: {
      cards: Object.keys(progress.cards).length,
      history: progress.history.length,
      daily: Object.keys(progress.daily).length,
      attempts: cardAttempts,
      correct: Object.values(progress.cards).reduce((sum, card) => sum + card.correct, 0),
    },
  }
}

function sanitizeDetails(details) {
  if (!isRecord(details)) return {}
  const entries = Object.entries(details).slice(0, 40).flatMap(([key, value]) => {
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(key)) return []
    if (typeof value === 'string') return [[key, value.slice(0, 300)]]
    if (typeof value === 'number' && Number.isFinite(value)) return [[key, value]]
    if (typeof value === 'boolean' || value === null) return [[key, value]]
    return []
  })
  return Object.fromEntries(entries)
}

function normalizeOperation(operation) {
  const kind = typeof operation?.kind === 'string' && /^[a-z0-9-]{1,60}$/.test(operation.kind)
    ? operation.kind
    : 'progress-updated'
  return {
    kind,
    label: OPERATION_LABELS[kind] ?? '记录一次操作',
    details: sanitizeDetails(operation?.details),
    clientAt: typeof operation?.clientAt === 'string' ? operation.clientAt.slice(0, 40) : null,
    operationId: typeof operation?.operationId === 'string'
      ? operation.operationId.slice(0, 100)
      : randomUUID(),
  }
}

function operationSummary(operation) {
  const details = operation.details
  if (operation.kind === 'answer-recorded') {
    const item = details.itemName || details.itemId || '当前题目'
    return `${item} · ${details.correct ? '答对' : '答错'}`
  }
  if (operation.kind === 'settings-changed') {
    return `${details.provinceName || '当前范围'} · ${details.modeLabel || details.mode || '训练模式'}`
  }
  if (operation.kind === 'view-opened') return String(details.viewLabel || '功能页面')
  if (operation.kind === 'backup-restored') return `恢复 ${details.sourceSequence || details.backupId || '历史版本'}`
  if (operation.kind === 'progress-imported') return `导入 ${details.attempts ?? 0} 次作答`
  if (operation.kind === 'browser-data-migrated') return `迁移 ${details.attempts ?? 0} 次作答`
  return operation.label
}

async function atomicWrite(target, data) {
  await mkdir(path.dirname(target), { recursive: true })
  const temp = `${target}.tmp-${process.pid}-${Date.now()}-${randomUUID()}`
  const handle = await open(temp, 'wx')
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }

  try {
    await rename(temp, target)
  } catch (error) {
    if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error?.code)) {
      await rm(temp, { force: true })
      throw error
    }
    const displaced = `${target}.replaced-${process.pid}-${Date.now()}`
    try {
      await rename(target, displaced)
    } catch (renameError) {
      if (renameError?.code !== 'ENOENT') {
        await rm(temp, { force: true })
        throw renameError
      }
    }
    await rename(temp, target)
    await rm(displaced, { force: true })
  }
}

async function atomicWriteJson(target, value) {
  await atomicWrite(target, `${JSON.stringify(value, null, 2)}\n`)
}

async function appendAndSync(target, line) {
  await mkdir(path.dirname(target), { recursive: true })
  const handle = await open(target, 'a')
  try {
    await handle.writeFile(`${line}\n`)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function walkFiles(root, predicate) {
  if (!existsSync(root)) return []
  const found = []
  async function visit(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) await visit(absolute)
      else if (predicate(absolute)) found.push(absolute)
    }
  }
  await visit(root)
  return found.sort()
}

async function readJsonIfValid(target) {
  try {
    return JSON.parse(await readFile(target, 'utf8'))
  } catch {
    return null
  }
}

async function readAuditEntries(auditRoot) {
  const files = await walkFiles(auditRoot, (file) => file.endsWith('.jsonl'))
  const entries = []
  for (const file of files) {
    const text = await readFile(file, 'utf8')
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        entries.push(JSON.parse(line))
      } catch {
        entries.push({ malformed: true, file })
      }
    }
  }
  return entries.sort((left, right) => (left.sequence ?? Number.MAX_SAFE_INTEGER) - (right.sequence ?? Number.MAX_SAFE_INTEGER))
}

function verifyAuditEntries(entries) {
  let previous = GENESIS_AUDIT_HASH
  for (const entry of entries) {
    if (!isRecord(entry) || entry.malformed || entry.previousEntryHash !== previous) {
      return { valid: false, reason: 'audit_chain_link_invalid', lastHash: previous }
    }
    const { entryHash, ...payload } = entry
    if (typeof entryHash !== 'string' || sha256(payload) !== entryHash) {
      return { valid: false, reason: 'audit_entry_hash_invalid', lastHash: previous }
    }
    previous = entryHash
  }
  return { valid: true, reason: null, lastHash: previous }
}

function safeDateSegment(iso) {
  return iso.slice(0, 10)
}

function safeTimestampSegment(iso) {
  return iso.replace(/[-:.TZ]/g, '').slice(0, 17)
}

function compactReason(kind) {
  return kind.replace(/[^a-z0-9-]/g, '-').slice(0, 40)
}

export class VaultConflictError extends Error {
  constructor(currentStateHash) {
    super('电脑进度已被另一个窗口更新，本次操作未覆盖它。')
    this.name = 'VaultConflictError'
    this.code = 'vault_conflict'
    this.currentStateHash = currentStateHash
  }
}

export function createVaultStore({ dataRoot, now = () => new Date() }) {
  const root = path.resolve(dataRoot)
  const currentPath = path.join(root, '当前进度.json')
  const previousPath = path.join(root, '上一版进度.json')
  const metadataPath = path.join(root, '元数据.json')
  const auditRoot = path.join(root, '操作日志')
  const backupRoot = path.join(root, '自动备份')
  let currentEnvelope = null
  let metadata = null
  let initialized = false
  let initializePromise = null
  let queue = Promise.resolve()

  function serialize(task) {
    const running = queue.then(task, task)
    queue = running.catch(() => undefined)
    return running
  }

  async function readBackup(absolute) {
    try {
      const compressed = await readFile(absolute)
      const snapshot = JSON.parse((await gunzipAsync(compressed)).toString('utf8'))
      const validation = validateProgressShape(snapshot.progress)
      if (!validation.valid || snapshot.stateHash !== sha256(snapshot.progress)) return null
      return snapshot
    } catch {
      return null
    }
  }

  async function recoverEnvelope() {
    const validCandidates = []
    const candidates = [currentPath, previousPath]
    for (const candidate of candidates) {
      const envelope = await readJsonIfValid(candidate)
      if (!envelope) continue
      const validation = validateProgressShape(envelope.progress)
      if (validation.valid && envelope.stateHash === sha256(envelope.progress)) validCandidates.push(envelope)
    }

    const backups = (await walkFiles(backupRoot, (file) => file.endsWith('.json.gz'))).reverse()
    for (const backup of backups) {
      const snapshot = await readBackup(backup)
      if (!snapshot) continue
      validCandidates.push({
        schemaVersion: VAULT_SCHEMA_VERSION,
        savedAt: snapshot.savedAt,
        stateHash: snapshot.stateHash,
        sequence: snapshot.sequence,
        progress: snapshot.progress,
      })
      break
    }
    return validCandidates.reduce(
      (latest, candidate) => !latest || candidate.sequence > latest.sequence ? candidate : latest,
      null,
    )
  }

  async function rebuildMetadata() {
    const auditEntries = await readAuditEntries(auditRoot)
    const auditIntegrity = verifyAuditEntries(auditEntries)
    const backupFiles = await walkFiles(backupRoot, (file) => file.endsWith('.json.gz'))
    const lastEntry = auditEntries.at(-1)
    return {
      schemaVersion: VAULT_SCHEMA_VERSION,
      sequence: Number.isInteger(lastEntry?.sequence) ? lastEntry.sequence : 0,
      operationCount: auditEntries.length,
      backupCount: backupFiles.length,
      currentStateHash: currentEnvelope?.stateHash ?? null,
      lastSavedAt: currentEnvelope?.savedAt ?? null,
      lastAuditHash: auditIntegrity.lastHash,
      auditIntegrity,
      recentOperations: auditEntries.filter((entry) => !entry.malformed).slice(-30).reverse(),
    }
  }

  async function initialize() {
    if (initialized) return
    if (!initializePromise) {
      initializePromise = (async () => {
        await mkdir(auditRoot, { recursive: true })
        await mkdir(backupRoot, { recursive: true })
        currentEnvelope = await recoverEnvelope()
        metadata = await rebuildMetadata()
        if (currentEnvelope) {
          const diskCurrent = await readJsonIfValid(currentPath)
          if (
            !diskCurrent ||
            diskCurrent.stateHash !== currentEnvelope.stateHash ||
            diskCurrent.sequence !== currentEnvelope.sequence
          ) {
            await atomicWriteJson(currentPath, currentEnvelope)
          }
        }
        await atomicWriteJson(metadataPath, metadata)
        initialized = true
      })()
    }
    try {
      await initializePromise
    } finally {
      if (!initialized) initializePromise = null
    }
  }

  function assertAuditWritable() {
    if (!metadata?.auditIntegrity?.valid) {
      const error = new Error('操作日志完整性校验失败。为保留现场，电脑数据保险箱已拒绝继续写入。')
      error.code = metadata?.auditIntegrity?.reason ?? 'audit_integrity_invalid'
      throw error
    }
  }

  function makeAuditEntry({ sequence, timestamp, operation, previousStateHash, stateHash, backupId, stats }) {
    const payload = {
      schemaVersion: VAULT_SCHEMA_VERSION,
      sequence,
      timestamp,
      kind: operation.kind,
      label: operation.label,
      summary: operationSummary(operation),
      details: operation.details,
      clientAt: operation.clientAt,
      operationId: operation.operationId,
      previousStateHash,
      stateHash,
      backupId,
      stats: stats ?? null,
      previousEntryHash: metadata.lastAuditHash || GENESIS_AUDIT_HASH,
    }
    return { ...payload, entryHash: sha256(payload) }
  }

  async function appendAuditEntry(entry) {
    const auditPath = path.join(auditRoot, `${safeDateSegment(entry.timestamp)}.jsonl`)
    await appendAndSync(auditPath, JSON.stringify(entry))
    metadata = {
      ...metadata,
      sequence: entry.sequence,
      operationCount: metadata.operationCount + 1,
      currentStateHash: currentEnvelope?.stateHash ?? null,
      lastSavedAt: currentEnvelope?.savedAt ?? metadata.lastSavedAt,
      lastAuditHash: entry.entryHash,
      auditIntegrity: { valid: true, reason: null, lastHash: entry.entryHash },
      recentOperations: [entry, ...metadata.recentOperations].slice(0, 30),
    }
    await atomicWriteJson(metadataPath, metadata)
  }

  async function commitInternal({ progress, operation, expectedStateHash }) {
    assertAuditWritable()
    const validation = validateProgressShape(progress)
    if (!validation.valid) {
      const error = new Error(`进度未通过电脑保存校验：${validation.reason}`)
      error.code = validation.reason
      throw error
    }
    const currentHash = currentEnvelope?.stateHash ?? null
    if ((expectedStateHash ?? null) !== currentHash) throw new VaultConflictError(currentHash)

    const normalizedOperation = normalizeOperation(operation)
    const timestamp = now().toISOString()
    const sequence = metadata.sequence + 1
    const stateHash = sha256(progress)
    const backupName = `${String(sequence).padStart(8, '0')}-${safeTimestampSegment(timestamp)}-${compactReason(normalizedOperation.kind)}-${stateHash.slice(0, 12)}.json.gz`
    const backupId = `${safeDateSegment(timestamp)}/${backupName}`
    const backupPath = path.join(backupRoot, ...backupId.split('/'))
    const snapshot = {
      schemaVersion: VAULT_SCHEMA_VERSION,
      sequence,
      savedAt: timestamp,
      operation: normalizedOperation,
      previousStateHash: currentHash,
      stateHash,
      progress,
    }
    await atomicWrite(backupPath, await gzipAsync(Buffer.from(`${JSON.stringify(snapshot)}\n`, 'utf8')))

    if (currentEnvelope) await atomicWriteJson(previousPath, currentEnvelope)
    currentEnvelope = {
      schemaVersion: VAULT_SCHEMA_VERSION,
      savedAt: timestamp,
      stateHash,
      sequence,
      progress,
    }
    await atomicWriteJson(currentPath, currentEnvelope)

    const entry = makeAuditEntry({
      sequence,
      timestamp,
      operation: normalizedOperation,
      previousStateHash: currentHash,
      stateHash,
      backupId,
      stats: validation.stats,
    })
    metadata = { ...metadata, backupCount: metadata.backupCount + 1 }
    await appendAuditEntry(entry)
    return {
      progress,
      stateHash,
      sequence,
      savedAt: timestamp,
      operation: entry,
      backupId,
    }
  }

  async function commit(input) {
    await initialize()
    return serialize(() => commitInternal(input))
  }

  async function recordEvent(operation) {
    await initialize()
    return serialize(async () => {
      assertAuditWritable()
      const normalizedOperation = normalizeOperation(operation)
      const timestamp = now().toISOString()
      const sequence = metadata.sequence + 1
      const entry = makeAuditEntry({
        sequence,
        timestamp,
        operation: normalizedOperation,
        previousStateHash: currentEnvelope?.stateHash ?? null,
        stateHash: currentEnvelope?.stateHash ?? null,
        backupId: null,
        stats: currentEnvelope ? validateProgressShape(currentEnvelope.progress).stats : null,
      })
      await appendAuditEntry(entry)
      return entry
    })
  }

  async function restore({ backupId, expectedStateHash }) {
    await initialize()
    return serialize(async () => {
      if (typeof backupId !== 'string' || !/^\d{4}-\d{2}-\d{2}\/[a-zA-Z0-9-]+\.json\.gz$/.test(backupId)) {
        throw new Error('备份标识不合法。')
      }
      const absolute = path.resolve(backupRoot, ...backupId.split('/'))
      if (!absolute.startsWith(`${backupRoot}${path.sep}`)) throw new Error('备份路径越界。')
      const snapshot = await readBackup(absolute)
      if (!snapshot) throw new Error('备份损坏或无法读取。')
      return commitInternal({
        progress: snapshot.progress,
        expectedStateHash,
        operation: {
          kind: 'backup-restored',
          details: {
            backupId,
            sourceSequence: snapshot.sequence,
            sourceSavedAt: snapshot.savedAt,
          },
        },
      })
    })
  }

  async function status() {
    await initialize()
    const recentBackups = metadata.recentOperations
      .filter((entry) => entry.backupId)
      .map((entry) => ({
        backupId: entry.backupId,
        sequence: entry.sequence,
        timestamp: entry.timestamp,
        label: entry.label,
        summary: entry.summary,
        stateHash: entry.stateHash,
        stats: entry.stats,
      }))
    return {
      schemaVersion: VAULT_SCHEMA_VERSION,
      dataPath: root,
      progress: currentEnvelope?.progress ?? null,
      stateHash: currentEnvelope?.stateHash ?? null,
      lastSavedAt: currentEnvelope?.savedAt ?? null,
      sequence: metadata.sequence,
      operationCount: metadata.operationCount,
      backupCount: metadata.backupCount,
      auditIntegrity: metadata.auditIntegrity,
      recentOperations: metadata.recentOperations,
      recentBackups,
    }
  }

  async function verify() {
    await initialize()
    const entries = await readAuditEntries(auditRoot)
    const auditIntegrity = verifyAuditEntries(entries)
    const envelope = await recoverEnvelope()
    const backupFiles = await walkFiles(backupRoot, (file) => file.endsWith('.json.gz'))
    return {
      auditIntegrity,
      currentValid: !envelope || validateProgressShape(envelope.progress).valid,
      currentStateHash: envelope?.stateHash ?? null,
      operationCount: entries.length,
      backupCount: backupFiles.length,
    }
  }

  return {
    root,
    initialize,
    commit,
    recordEvent,
    restore,
    status,
    verify,
  }
}
