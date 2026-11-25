import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createLocalServer } from '../local-runtime/server.mjs'
import {
  createVaultStore,
  sha256,
  validateProgressShape,
  VaultConflictError,
} from '../local-runtime/vault-core.mjs'

function initialProgress() {
  return {
    schemaVersion: 3,
    appVersion: '1.2.0',
    datasetVersion: '2026-08-08.1',
    contentRevision: 'plates-2026-08-08.1',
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

function answeredProgress() {
  const progress = initialProgress()
  progress.cards['province:map-city:330000'] = {
    stage: 1,
    dueAt: '2026-08-09T00:00:00.000Z',
    attempts: 1,
    correct: 1,
    lapses: 0,
    responseMsTotal: 1200,
    consecutiveSessions: 1,
    lastCorrectDate: '2026-08-08',
    lastAnsweredAt: '2026-08-08T00:00:00.000Z',
    lastAnswerCorrect: true,
  }
  progress.history.push({
    cardKey: 'province:map-city:330000',
    date: '2026-08-08T00:00:00.000Z',
    correct: true,
    reason: 'new',
    responseMs: 1200,
  })
  progress.daily['2026-08-08'] = { attempts: 1, correct: 1, seconds: 1.2 }
  progress.lastStudyDate = '2026-08-08'
  return progress
}

async function getJson(url, options = {}) {
  const response = await fetch(url, options)
  const payload = await response.json()
  return { response, payload }
}

const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'jingweiji-vault-test-'))
try {
  const dataRoot = path.join(tempRoot, 'data')
  const clockValues = [
    '2026-08-08T00:00:00.000Z',
    '2026-08-08T00:01:00.000Z',
    '2026-08-08T00:02:00.000Z',
    '2026-08-08T00:03:00.000Z',
  ]
  let clockIndex = 0
  const store = createVaultStore({
    dataRoot,
    now: () => new Date(clockValues[Math.min(clockIndex++, clockValues.length - 1)]),
  })
  await store.initialize()

  assert.equal(validateProgressShape(initialProgress()).valid, true)
  const first = await store.commit({
    progress: initialProgress(),
    expectedStateHash: null,
    operation: { kind: 'vault-created' },
  })
  assert.equal(first.stateHash, sha256(initialProgress()))

  await store.recordEvent({ kind: 'app-opened', details: { browser: 'test' } })
  const second = await store.commit({
    progress: answeredProgress(),
    expectedStateHash: first.stateHash,
    operation: {
      kind: 'answer-recorded',
      details: { itemName: '浙江省', correct: true },
    },
  })
  assert.notEqual(second.stateHash, first.stateHash)

  await assert.rejects(
    () => store.commit({
      progress: answeredProgress(),
      expectedStateHash: first.stateHash,
      operation: { kind: 'progress-updated' },
    }),
    (error) => error instanceof VaultConflictError && error.currentStateHash === second.stateHash,
  )

  const beforeRestore = await store.status()
  assert.equal(beforeRestore.operationCount, 3)
  assert.equal(beforeRestore.backupCount, 2)
  assert.equal(beforeRestore.auditIntegrity.valid, true)
  assert.equal(beforeRestore.recentOperations[0].summary, '浙江省 · 答对')

  const restored = await store.restore({
    backupId: first.backupId,
    expectedStateHash: second.stateHash,
  })
  assert.equal(restored.stateHash, first.stateHash)
  const afterRestore = await store.status()
  assert.deepEqual(afterRestore.progress, initialProgress())
  assert.equal(afterRestore.operationCount, 4)
  assert.equal(afterRestore.backupCount, 3)
  assert.equal((await store.verify()).auditIntegrity.valid, true)

  await writeFile(path.join(dataRoot, '当前进度.json'), '{broken', 'utf8')
  const recoveredStore = createVaultStore({ dataRoot })
  await recoveredStore.initialize()
  const recovered = await recoveredStore.status()
  assert.equal(recovered.stateHash, first.stateHash)
  assert.deepEqual(recovered.progress, initialProgress())

  const auditPath = path.join(dataRoot, '操作日志', '2026-08-08.jsonl')
  const auditText = await readFile(auditPath, 'utf8')
  await writeFile(auditPath, auditText.replace('建立电脑数据保险箱', '被改动的记录'), 'utf8')
  const guardedStore = createVaultStore({ dataRoot })
  await guardedStore.initialize()
  assert.equal((await guardedStore.status()).auditIntegrity.valid, false)
  await assert.rejects(
    () => guardedStore.commit({
      progress: initialProgress(),
      expectedStateHash: first.stateHash,
      operation: { kind: 'progress-updated' },
    }),
    (error) => error?.code === 'audit_entry_hash_invalid',
  )

  const appHtmlPath = path.join(tempRoot, 'app.html')
  await writeFile(appHtmlPath, '<!doctype html><title>经纬记测试</title><main>ok</main>', 'utf8')
  const serverDataRoot = path.join(tempRoot, 'server-data')
  const runtime = await createLocalServer({
    port: 0,
    dataRoot: serverDataRoot,
    appHtmlPath,
    allowOpenFolder: false,
  })
  try {
    const health = await getJson(`${runtime.url}api/health`)
    assert.equal(health.response.status, 200)
    assert.equal(health.payload.appId, 'jingweiji-local-vault')

    const commit = await getJson(`${runtime.url}api/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        progress: answeredProgress(),
        operation: { kind: 'browser-data-migrated', details: { attempts: 1 } },
        expectedStateHash: null,
      }),
    })
    assert.equal(commit.response.status, 200)
    assert.equal(commit.payload.ok, true)

    const state = await getJson(`${runtime.url}api/state`)
    assert.equal(state.payload.progress.history.length, 1)
    assert.equal(state.payload.auditIntegrity.valid, true)

    const conflict = await getJson(`${runtime.url}api/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        progress: initialProgress(),
        operation: { kind: 'progress-updated' },
        expectedStateHash: null,
      }),
    })
    assert.equal(conflict.response.status, 409)
    assert.equal(conflict.payload.error, 'vault_conflict')

    const foreignOrigin = await getJson(`${runtime.url}api/state`, {
      headers: { Origin: 'https://example.com' },
    })
    assert.equal(foreignOrigin.response.status, 403)
    assert.equal(foreignOrigin.payload.error, 'origin_not_allowed')

    const html = await fetch(runtime.url).then((response) => response.text())
    assert.match(html, /经纬记测试/)
  } finally {
    await runtime.close()
  }

  const serviceLog = await readFile(path.join(serverDataRoot, '运行日志', '服务.log'), 'utf8')
  assert.match(serviceLog, /started/)
  assert.match(serviceLog, /stopped/)

  console.log(JSON.stringify({
    ok: true,
    durableCommits: 3,
    auditChain: 'valid',
    corruptAuditWriteBlock: 'valid',
    conflictProtection: 'valid',
    corruptCurrentRecovery: 'valid',
    httpApi: 'valid',
    originProtection: 'valid',
  }))
} finally {
  const resolved = path.resolve(tempRoot)
  if (!resolved.startsWith(path.resolve(os.tmpdir()))) {
    throw new Error(`Refusing to remove unexpected test directory: ${resolved}`)
  }
  await rm(resolved, { recursive: true, force: true })
}
