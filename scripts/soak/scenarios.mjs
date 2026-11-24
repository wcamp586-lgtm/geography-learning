import { copyFile, readFile } from 'node:fs/promises'

import { canonicalJson, sha256Text } from './io.mjs'
import {
  createIsolatedPage,
  launchFaultRuntime,
  launchIsolatedBrowser,
  navigateAndMeasure,
} from './browser-runtime.mjs'
import { validateProgress } from './invariants.mjs'

const MODE_LABELS = {
  'map-city': '地图点城市',
  'shape-name': '看轮廓答名称',
  'city-plate': '城市答车牌',
  'plate-city': '车牌答城市',
  triple: '三连问',
}
const MODES = Object.keys(MODE_LABELS)
const PRIMARY_SOAK_PROVINCE_ID = '440000'
// Mirror loadProgressState(): an interrupted write leaves the newest valid
// candidate, then primary, backup and finally legacy are considered.
const STORAGE_KEYS = [
  'jingweiji.progress.v2.candidate',
  'jingweiji.progress.v2',
  'jingweiji.progress.v2.backup',
  'jingweiji.progress.v1',
]

function nowIso() {
  return new Date().toISOString()
}

function elapsedMs(started) {
  return performance.now() - started
}

async function ensureQuestion(page) {
  await page.locator('.question-panel h2').waitFor({ state: 'visible', timeout: 12_000 })
}

async function ensureToday(page) {
  const questionVisible = await page.locator('.question-panel').isVisible().catch(() => false)
  const completeVisible = await page.locator('.session-complete').isVisible().catch(() => false)
  if (!questionVisible && !completeVisible) {
    await page.getByRole('button', { name: '今日训练', exact: true }).first().click()
  }
  await page.locator('.question-panel, .session-complete').first().waitFor({ state: 'visible', timeout: 12_000 })
}

export async function configureTraining(page, catalog, index, options = {}) {
  await ensureToday(page)
  const levelButton = page.getByRole('button', { name: '地级进阶', exact: true }).first()
  const active = (await levelButton.getAttribute('class'))?.includes('is-active')
  if (!active) await levelButton.click()
  const provinceId = options.provinceId ?? PRIMARY_SOAK_PROVINCE_ID
  if (!catalog.prefectureProvinceIds.has(provinceId)) {
    throw new Error(`训练省份没有地级题库：${provinceId}`)
  }
  const mode = MODES[index % MODES.length]
  const provinceSelect = page.locator('.province-select select').first()
  const selectedProvinceId = await provinceSelect.inputValue()
  const provinceSelectionChanged = selectedProvinceId !== provinceId
  if (provinceSelectionChanged) await provinceSelect.selectOption(provinceId)
  await page.locator('.mode-tabs').getByRole('button', { name: MODE_LABELS[mode], exact: true }).click()
  await page.waitForFunction(
    (selectedMode) => {
      if (document.querySelector('.session-complete')) return true
      const prompt = document.querySelector('.question-prompt')?.textContent ?? ''
      if (selectedMode === 'map-city') return prompt.includes('点出')
      if (selectedMode === 'shape-name') return prompt.includes('观察')
      if (selectedMode === 'city-plate') return prompt.includes('主车牌代码')
      return prompt.includes('车牌来自')
    },
    mode,
    { timeout: 8_000 },
  )
  const available = await page.locator('.question-panel h2').isVisible().catch(() => false)
  const completionHeading = available
    ? null
    : (await page.locator('.session-complete h1').textContent().catch(() => null))?.trim() ?? null
  if (!available && !completionHeading) {
    throw new Error(`训练界面既没有题目也没有合法完成态：${provinceId}/${mode}`)
  }
  return { provinceId, mode, available, completionHeading, provinceSelectionChanged }
}

export async function runIsolatedProvinceCoverage({
  chromium,
  config,
  io,
  catalog,
  fileUrl,
  onFinding,
  onInteraction,
}) {
  const allProvinceIds = [...catalog.prefectureProvinceIds]
    .filter((provinceId) => provinceId !== PRIMARY_SOAK_PROVINCE_ID)
    .sort()
  const dryRunSamples = ['130000', '320000', '460000', '510000', '650000']
  const provinceIds = config.dryRun
    ? dryRunSamples.filter((provinceId) => catalog.prefectureProvinceIds.has(provinceId))
    : allProvinceIds
  const browser = await launchIsolatedBrowser(chromium, config)
  try {
    for (const [index, provinceId] of provinceIds.entries()) {
      const surface = `province-isolated:${provinceId}`
      const isolated = await createIsolatedPage(browser, config, io, onFinding, surface)
      const started = performance.now()
      try {
        await navigateAndMeasure(isolated.page, fileUrl)
        const configuration = await configureTraining(isolated.page, catalog, index, { provinceId })
        const title = (await isolated.page.locator('.question-panel h2').innerText()).trim()
        await onInteraction({
          kind: 'isolated-province-ui-coverage',
          surface,
          isolated: true,
          provinceId,
          configuration,
          title,
          latencyMs: elapsedMs(started),
          pass: Boolean(title),
        })
      } catch (error) {
        await onInteraction({
          kind: 'isolated-province-ui-coverage',
          surface,
          isolated: true,
          provinceId,
          latencyMs: elapsedMs(started),
          pass: false,
          error: error instanceof Error ? error.message : String(error),
        })
      } finally {
        await isolated.context.close()
      }
    }
  } finally {
    await browser.close()
  }
  return { tested: provinceIds.length, provinceIds }
}

async function answerOption(page, expected, forceWrong) {
  const options = await page.locator('.answer-option').all()
  const optionValues = []
  for (const option of options) {
    const lines = (await option.innerText())
      .split('\n')
      .map((value) => value.trim())
      .filter(Boolean)
    optionValues.push({ lines, text: lines.join(' ') })
  }
  const correctIndex = optionValues.findIndex(({ lines }) => lines.includes(expected))
  const chosenIndex = forceWrong
    ? optionValues.findIndex((_, index) => index !== correctIndex)
    : correctIndex
  if (correctIndex < 0 || chosenIndex < 0) {
    throw new Error(
      `无法选择答案：expected=${expected}, options=${optionValues.map(({ text }) => text).join('|')}`,
    )
  }
  // CSS hover/transform transitions can make Playwright's actionability
  // stability check dominate the measurement.  The element has already been
  // resolved and read above, so force only skips that runner-side wait; the
  // browser still dispatches a real pointer click through React.
  await options[chosenIndex].click({ force: true })
  const chosen = optionValues[chosenIndex].lines.find((value) => !/^\d+$/.test(value))
  return chosen ?? optionValues[chosenIndex].text
}

async function answerMap(page, expected, forceWrong) {
  // Some compact/coastal regions are rendered as callout <g> controls while
  // their underlying path is intentionally non-interactive.  Target the
  // actual accessible controls, not the visual path implementation detail.
  const paths = await page
    .locator('svg.map-svg--detail [role="button"][aria-label]')
    .all()
  const labels = []
  for (const path of paths) labels.push(await path.getAttribute('aria-label'))
  const chosen = forceWrong ? labels.find((label) => label && label !== expected) : expected
  const index = labels.findIndex((label) => label === chosen)
  if (index < 0) throw new Error(`地图中找不到 ${chosen}; target=${expected}`)
  const target = paths[index]
  const diagnostics = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const matchesTarget = (hit) =>
      hit === element || hit?.closest?.('[role="button"]') === element
    let hitPoint = null
    // Find a point that is actually painted by the irregular SVG geometry;
    // Playwright's bounding-box centre may sit in a concavity or the sea.
    for (let row = 1; row <= 19 && !hitPoint; row += 1) {
      for (let column = 1; column <= 19; column += 1) {
        const x = rect.left + (rect.width * column) / 20
        const y = rect.top + (rect.height * row) / 20
        if (matchesTarget(document.elementFromPoint(x, y))) {
          hitPoint = { x, y }
          break
        }
      }
    }
    return {
      tag: element.tagName,
      className: element.getAttribute('class'),
      role: element.getAttribute('role'),
      ariaLabel: element.getAttribute('aria-label'),
      pointerEvents: getComputedStyle(element).pointerEvents,
      connected: element.isConnected,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      hitPoint,
    }
  })
  let attemptStarted = await page.evaluate(() => performance.now())
  let primaryMethod = 'pointer-painted-point'
  if (diagnostics.hitPoint) {
    await page.mouse.click(diagnostics.hitPoint.x, diagnostics.hitPoint.y)
  } else {
    primaryMethod = 'keyboard-enter-no-painted-point'
    await target.focus()
    await target.press('Enter')
  }
  const feedback = page.locator('.answer-feedback')
  let retryUsed = false
  if (!(await feedback.waitFor({ state: 'visible', timeout: 250 }).then(() => true).catch(() => false))) {
    retryUsed = true
    const retryTarget = page
      .locator('svg.map-svg--detail [role="button"][aria-label]')
      .filter({ has: page.locator('title') })
      .filter({ hasText: chosen })
      .first()
    // Prefer the exact current accessible target after any React re-render.
    const exactRetryTarget = page.locator(
      `svg.map-svg--detail [role="button"][aria-label="${chosen.replaceAll('"', '\\"')}"]`,
    ).first()
    const currentTarget = await exactRetryTarget.count() ? exactRetryTarget : retryTarget
    // An irregular SVG path's bounding-box centre can fall outside its painted
    // geometry, so a second pointer click would repeat the same automation
    // artefact.  The control explicitly exposes role=button, tabIndex and Enter
    // handling; use that real, user-facing accessibility path for the one retry.
    await currentTarget.focus()
    attemptStarted = await page.evaluate(() => performance.now())
    await currentTarget.press('Enter')
    const recovered = await feedback
      .waitFor({ state: 'visible', timeout: 1_500 })
      .then(() => true)
      .catch(() => false)
    if (!recovered) {
      throw new Error(`地图点击两次均无反馈：${JSON.stringify({ expected, chosen, diagnostics })}`)
    }
  }
  const attemptEnded = await page.evaluate(() => performance.now())
  return {
    chosen,
    retryUsed,
    primaryMethod,
    retryMethod: retryUsed ? 'keyboard-enter' : null,
    successfulAttemptLatencyMs: attemptEnded - attemptStarted,
    diagnostics,
  }
}

async function expectedAnswer(page, catalog) {
  const panel = page.locator('.question-panel')
  const title = (await panel.locator('h2').innerText()).trim()
  const prompt = (await panel.locator('.question-prompt').innerText()).trim()
  const optionCount = await panel.locator('.answer-option').count()
  if (!optionCount) return { expected: title, title, prompt, kind: 'map' }
  if (prompt.includes('主车牌代码')) {
    const region = catalog.regionByName.get(title)
    if (!region) throw new Error(`题目城市不在数据表：${title}`)
    return { expected: region.primaryPlate, title, prompt, kind: 'option' }
  }
  if (prompt.includes('车牌来自')) {
    const region = catalog.regionByPlate.get(title)
    if (!region) throw new Error(`题目车牌不在数据表：${title}`)
    return { expected: region.name, title, prompt, kind: 'option' }
  }
  if (prompt.includes('观察')) {
    const target = page.locator('svg.map-svg--detail path.map-region--target').first()
    const targetName = await target.getAttribute('aria-label')
    if (!targetName) throw new Error('轮廓题没有可识别的高亮目标')
    return { expected: targetName, title, prompt, kind: 'option' }
  }
  throw new Error(`无法识别题型：${prompt}`)
}

export async function answerCurrentTask(page, catalog, options = {}) {
  const { forceWrong = false } = options
  await ensureQuestion(page)
  const started = performance.now()
  const steps = []
  for (let step = 0; step < 3; step += 1) {
    const expected = await expectedAnswer(page, catalog)
    const shouldBeWrong = forceWrong && step === 0
    const feedbackStarted = await page.evaluate(() => performance.now())
    const selection =
      expected.kind === 'map'
        ? await answerMap(page, expected.expected, shouldBeWrong)
        : await answerOption(page, expected.expected, shouldBeWrong)
    const chosen = typeof selection === 'string' ? selection : selection.chosen
    const feedback = page.locator('.answer-feedback')
    await feedback.waitFor({ state: 'visible', timeout: 8_000 })
    const feedbackEnded = await page.evaluate(() => performance.now())
    const feedbackLatencyMs =
      typeof selection === 'string'
        ? feedbackEnded - feedbackStarted
        : selection.successfulAttemptLatencyMs
    const feedbackText = (await feedback.locator('strong').innerText()).trim()
    const actualCorrect = feedbackText === '答对了'
    const expectedCorrect = !shouldBeWrong
    const continueButton = feedback.locator('button')
    const continueLabel = (await continueButton.innerText()).trim()
    steps.push({
      step: step + 1,
      title: expected.title,
      prompt: expected.prompt,
      expected: expected.expected,
      chosen,
      expectedCorrect,
      actualCorrect,
      feedback: feedbackText,
      feedbackLatencyMs,
      mapRetryUsed: typeof selection === 'string' ? false : selection.retryUsed,
      mapRetryMethod: typeof selection === 'string' ? null : selection.retryMethod,
      mapPrimaryMethod: typeof selection === 'string' ? null : selection.primaryMethod,
      mapTargetDiagnostics: typeof selection === 'string' ? null : selection.diagnostics,
      pass: actualCorrect === expectedCorrect,
    })
    await continueButton.click({ force: true })
    if (!continueLabel.includes('下一环')) break
    await page.locator('.question-panel h2').waitFor({ state: 'visible' })
  }
  return {
    timestamp: nowIso(),
    latencyMs: elapsedMs(started),
    feedbackLatencyMs: steps.length ? Math.max(...steps.map((step) => step.feedbackLatencyMs)) : null,
    forceWrong,
    pass: steps.length > 0 && steps.every((step) => step.pass),
    steps,
  }
}

export async function readProgress(page, catalog) {
  await page.waitForFunction(
    (keys) => keys.some((key) => localStorage.getItem(key) !== null),
    STORAGE_KEYS,
    { timeout: 5_000 },
  )
  const stored = await page.evaluate(
    (keys) => keys.map((key) => ({ key, raw: localStorage.getItem(key) })).filter(({ raw }) => raw !== null),
    STORAGE_KEYS,
  )
  const failures = []
  for (const slot of stored) {
    try {
      const progress = JSON.parse(slot.raw)
      const validation = validateProgress(progress, catalog)
      if (!validation.valid) {
        failures.push(`${slot.key}: ${validation.errors.join('; ')}`)
        continue
      }
      const canonical = canonicalJson(progress)
      return {
        progress,
        storageKey: slot.key,
        raw: slot.raw,
        bytes: Buffer.byteLength(slot.raw, 'utf8'),
        hash: sha256Text(canonical),
        validation,
      }
    } catch (error) {
      failures.push(`${slot.key}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new Error(
    stored.length
      ? `localStorage中没有有效进度：${failures.join(' | ')}`
      : 'localStorage中没有经纬记进度',
  )
}

export async function saveCheckpoint(page, catalog, io, name) {
  const snapshot = await readProgress(page, catalog)
  await io.writeJson(`state-checkpoints/${name}.json`, snapshot.progress)
  await io.appendJsonl('checkpoints.jsonl', {
    timestamp: nowIso(),
    name,
    hash: snapshot.hash,
    bytes: snapshot.bytes,
    validation: snapshot.validation,
  })
  return snapshot
}

export async function takeScreenshot(page, io, label) {
  const path = io.path('screenshots', `${label}.png`)
  await page.screenshot({ path, fullPage: true })
  await io.appendJsonl('screenshots.jsonl', { timestamp: nowIso(), label, path })
  return path
}

export async function hardReload(page) {
  const started = performance.now()
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 })
  await page.locator('main').first().waitFor({ state: 'visible', timeout: 15_000 })
  return elapsedMs(started)
}

export async function exportThroughUi(page, catalog, io, name) {
  const path = io.path('state-checkpoints', `${name}.json`)
  const downloadPromise = page.waitForEvent('download', { timeout: 12_000 })
  await page.getByRole('button', { name: '导出进度', exact: true }).first().click()
  const download = await downloadPromise
  await download.saveAs(path)
  const progress = JSON.parse(await readFile(path, 'utf8'))
  const validation = validateProgress(progress, catalog)
  const hash = sha256Text(canonicalJson(progress))
  await io.appendJsonl('checkpoints.jsonl', {
    timestamp: nowIso(),
    name,
    source: 'ui-export',
    hash,
    validation,
  })
  return { path, progress, validation, hash }
}

export async function clearAndImport(page, catalog, io, exported) {
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('main').first().waitFor({ state: 'visible' })
  const blank = await readProgress(page, catalog)
  await page.locator('input[type="file"]').setInputFiles(exported.path)
  await page.waitForTimeout(500)
  const importDialog = page.getByRole('dialog', { name: '确认替换当前进度？' })
  if (await importDialog.isVisible().catch(() => false)) {
    await importDialog.getByRole('button', { name: '确认并保留回滚', exact: true }).click()
  } else {
    await page.locator('[role="status"]').waitFor({ state: 'visible', timeout: 8_000 })
  }
  await page.waitForTimeout(500)
  const restored = await readProgress(page, catalog)
  const pass = restored.hash === exported.hash && restored.validation.valid
  await io.appendJsonl('interactions.jsonl', {
    timestamp: nowIso(),
    kind: 'clear-import-roundtrip',
    blankHash: blank.hash,
    expectedHash: exported.hash,
    actualHash: restored.hash,
    pass,
  })
  return { blank, restored, pass }
}

export async function rapidSwitchBurst(page, catalog, count, onInteraction) {
  const started = performance.now()
  let available = 0
  let completed = 0
  for (let index = 0; index < count; index += 1) {
    const configuration = await configureTraining(page, catalog, index)
    if (configuration.available) available += 1
    else completed += 1
  }
  await onInteraction({
    kind: 'rapid-burst-visibility',
    switches: count,
    available,
    completed,
    pass: available + completed === count,
  })
  return { switches: count, answers: 0, available, completed, latencyMs: elapsedMs(started) }
}

export async function testFilePathIsolation(context, originalPage, artifactPath, catalog, io) {
  const original = await readProgress(originalPage, catalog)
  const copiedPath = io.path('artifact-copy.html')
  await copyFile(artifactPath, copiedPath)
  const page = await context.newPage()
  await navigateAndMeasure(page, new URL(`file:///${copiedPath.replaceAll('\\', '/')}`).href)
  const copied = await readProgress(page, catalog)
  const shared = copied.hash === original.hash
  await io.appendJsonl('interactions.jsonl', {
    timestamp: nowIso(),
    kind: 'file-path-origin-check',
    originalHash: original.hash,
    copiedHash: copied.hash,
    storageShared: shared,
    note: shared
      ? '当前浏览器实现共享file存储；该行为没有跨浏览器保证'
      : '文件路径变化后进度不共享；移动前必须导出',
    pass: true,
  })
  await page.close()
  return { shared, originalHash: original.hash, copiedHash: copied.hash }
}

export async function runFaultIsolation({ chromium, config, io, catalog, fileUrl, onFinding }) {
  const runtime = await launchFaultRuntime(chromium, config, io, onFinding)
  const results = []
  try {
    const { page, context } = runtime
    await navigateAndMeasure(page, fileUrl)

    const corruptRaw = '{"schemaVersion":2,"cards":'
    await page.evaluate((value) => localStorage.setItem('jingweiji.progress.v2', value), corruptRaw)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(300)
    const afterCorrupt = await page.evaluate(() => localStorage.getItem('jingweiji.progress.v2'))
    const corruptPreserved = afterCorrupt === corruptRaw
    const corruptResult = {
      timestamp: nowIso(),
      kind: 'corrupt-storage-recovery',
      corruptPreserved,
      pass: corruptPreserved,
      observed: corruptPreserved ? '原始坏数据仍可抢救' : '坏数据被空白进度覆盖',
    }
    results.push(corruptResult)
    await io.appendJsonl('faults.jsonl', corruptResult)
    if (!corruptPreserved) {
      await onFinding('P0', 'corrupt_progress_overwritten', '解析失败后原始进度被空白进度覆盖', corruptResult)
    }

    await page.evaluate(() => localStorage.clear())
    await page.reload({ waitUntil: 'domcontentloaded' })
    const semanticInvalid = {
      schemaVersion: 2,
      appVersion: '1.1.0',
      datasetVersion: catalog.data.datasetVersion ?? 'unknown',
      contentRevision: 'soak-invalid',
      cards: {},
      history: [],
      daily: {},
      streakDays: -7,
      lastStudyDate: 'not-a-date',
      settings: { level: 'prefecture', mode: 'not-a-mode', selectedProvinceId: '000000' },
    }
    const semanticPath = io.path('fault-fixtures', 'semantic-invalid.json')
    await io.writeJson('fault-fixtures/semantic-invalid.json', semanticInvalid)
    await io.flush()
    await page.locator('input[type="file"]').setInputFiles(semanticPath)
    await page.waitForTimeout(500)
    const semanticToast = await page.locator('[role="status"]').textContent().catch(() => '')
    const semanticDialogVisible = await page.getByRole('dialog', { name: '确认替换当前进度？' }).isVisible().catch(() => false)
    const semanticAccepted = semanticDialogVisible || (semanticToast?.includes('进度已导入') ?? false)
    const semanticResult = {
      timestamp: nowIso(),
      kind: 'semantic-invalid-import',
      accepted: semanticAccepted,
      previewOpened: semanticDialogVisible,
      toast: semanticToast,
      pass: !semanticAccepted,
    }
    results.push(semanticResult)
    await io.appendJsonl('faults.jsonl', semanticResult)
    if (semanticAccepted) {
      await onFinding('P0', 'semantic_invalid_import_accepted', '语义非法进度被导入', semanticResult)
    }

    await page.evaluate(() => localStorage.clear())
    await page.reload({ waitUntil: 'domcontentloaded' })
    const largeInvalid = {
      schemaVersion: 2,
      appVersion: '1.1.0',
      datasetVersion: catalog.data.datasetVersion ?? 'unknown',
      contentRevision: 'soak-oversized',
      cards: {},
      history: [],
      daily: {},
      streakDays: 0,
      lastStudyDate: null,
      settings: { level: 'province', mode: 'map-city', selectedProvinceId: '330000' },
      padding: 'x'.repeat(2 * 1024 * 1024 + 1),
    }
    const largePath = io.path('fault-fixtures', 'oversized-invalid.json')
    await io.writeText('fault-fixtures/oversized-invalid.json', JSON.stringify(largeInvalid))
    await io.flush()
    await page.locator('input[type="file"]').setInputFiles(largePath)
    await page.waitForTimeout(700)
    const largeToast = await page.locator('[role="status"]').textContent().catch(() => '')
    const largeDialogVisible = await page.getByRole('dialog', { name: '确认替换当前进度？' }).isVisible().catch(() => false)
    const largeAccepted = largeDialogVisible || (largeToast?.includes('进度已导入') ?? false)
    const largeResult = {
      timestamp: nowIso(),
      kind: 'oversized-import',
      bytes: Buffer.byteLength(JSON.stringify(largeInvalid), 'utf8'),
      accepted: largeAccepted,
      previewOpened: largeDialogVisible,
      toast: largeToast,
      pass: !largeAccepted,
    }
    results.push(largeResult)
    await io.appendJsonl('faults.jsonl', largeResult)
    if (largeAccepted) {
      await onFinding('P1', 'oversized_import_accepted', '超过2MiB的进度文件未被拒绝', largeResult)
    }

    const writeFaultPage = await context.newPage()
    await writeFaultPage.addInitScript(() => {
      const originalSetItem = Storage.prototype.setItem
      window.__jingweijiSoakThrowOnSave = false
      Storage.prototype.setItem = function patchedSetItem(key, value) {
        if (window.__jingweijiSoakThrowOnSave && key === 'jingweiji.progress.v2') {
          throw new DOMException('Synthetic quota failure', 'QuotaExceededError')
        }
        return originalSetItem.call(this, key, value)
      }
    })
    await navigateAndMeasure(writeFaultPage, fileUrl)
    await configureTraining(writeFaultPage, catalog, 2)
    await writeFaultPage.evaluate(() => {
      window.__jingweijiSoakThrowOnSave = true
    })
    const writeResult = await answerCurrentTask(writeFaultPage, catalog)
    await writeFaultPage.waitForTimeout(500)
    const saveFailureVisible = await writeFaultPage
      .getByText(/保存失败|尚未保存/)
      .count()
      .then((count) => count > 0)
      .catch(() => false)
    const writeFaultResult = {
      timestamp: nowIso(),
      kind: 'storage-write-failure',
      interactionPass: writeResult.pass,
      saveFailureVisible,
      pass: saveFailureVisible,
    }
    results.push(writeFaultResult)
    await io.appendJsonl('faults.jsonl', writeFaultResult)
    if (!saveFailureVisible) {
      await onFinding('P0', 'save_failure_not_visible', '存储写入失败没有用户可见恢复状态', writeFaultResult)
    }
    await writeFaultPage.close()
  } finally {
    await runtime.browser.close()
  }
  return results
}
