import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

import {
  browserVersion,
  captureAfterGcHeap,
  captureProbe,
  fileUrl,
  launchPrimaryRuntime,
  loadPlaywright,
  locateBrowser,
  navigateAndMeasure,
  startStaticServer,
} from './browser-runtime.mjs'
import { parseConfig, usage } from './config.mjs'
import { loadCatalog } from './invariants.mjs'
import { publicConfig, RunIO, sha256File, sha256Text } from './io.mjs'
import {
  answerCurrentTask,
  clearAndImport,
  configureTraining,
  exportThroughUi,
  hardReload,
  rapidSwitchBurst,
  readProgress,
  runIsolatedProvinceCoverage,
  runFaultIsolation,
  saveCheckpoint,
  takeScreenshot,
  testFilePathIsolation,
} from './scenarios.mjs'
import { ProcessSampler } from './process-metrics.mjs'
import { evaluateProbeThresholds, percentile, THRESHOLDS } from './thresholds.mjs'

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
const PRIMARY_SOAK_PROVINCE_ID = '440000'
const MODE_NAMES = ['map-city', 'shape-name', 'city-plate', 'plate-city', 'triple']
const LEGAL_COMPLETION_HEADINGS = new Set([
  '先让旧知识站稳',
  '今天先守住一个省',
  '今天的新坐标已经够了',
  '今天这一组已经清空',
])

function phaseFor(elapsedSec, durationSec) {
  const ratio = elapsedSec / durationSec
  if (ratio < 600 / 7_800) return 'cold-and-five-modes'
  if (ratio < 2_100 / 7_800) return 'steady-training'
  if (ratio < 3_000 / 7_800) return 'persistence-export-import'
  if (ratio < 4_200 / 7_800) return 'recovery-and-wrong-drills'
  if (ratio < 4_500 / 7_800) return 'background-pause'
  if (ratio < 5_700 / 7_800) return 'rapid-switch-stress'
  if (ratio < 6_600 / 7_800) return 'isolated-faults'
  return 'final-steady-state'
}

function scaledSecond(referenceSecond, durationSec) {
  return (referenceSecond / 7_800) * durationSec
}

function metricRow(probe) {
  return {
    timestamp: probe.timestamp,
    elapsedSec: probe.elapsedSec,
    surface: probe.surface,
    phase: probe.phase,
    readyState: probe.readyState,
    healthy: probe.healthy,
    domNodes: probe.domNodes,
    svgPaths: probe.svgPaths,
    storageBytes: probe.storageBytes,
    heapUsedBytes: probe.heapUsedBytes,
    heapTotalBytes: probe.heapTotalBytes,
    documents: probe.documents,
    nodes: probe.nodes,
    layoutCount: probe.layoutCount,
    recalcStyleCount: probe.recalcStyleCount,
    taskDurationSec: probe.taskDurationSec,
    bodyScrollWidth: probe.bodyScrollWidth,
    viewportWidth: probe.viewportWidth,
  }
}

function maxTimestampGapSec(samples) {
  if (samples.length < 2) return null
  let maxGap = 0
  for (let index = 1; index < samples.length; index += 1) {
    const gap = (Date.parse(samples[index].timestamp) - Date.parse(samples[index - 1].timestamp)) / 1_000
    if (Number.isFinite(gap)) maxGap = Math.max(maxGap, gap)
  }
  return maxGap
}

async function visibilitySnapshot(page, label) {
  return page.evaluate((snapshotLabel) => ({
    label: snapshotLabel,
    timestamp: new Date().toISOString(),
    performanceNowMs: performance.now(),
    visibilityState: document.visibilityState,
    hidden: document.hidden,
    hasFocus: document.hasFocus(),
  }), label)
}

async function waitForVisibility(page, expected, timeout = 2_000) {
  try {
    await page.waitForFunction(
      (state) => document.visibilityState === state,
      expected,
      { timeout },
    )
    return { reached: true, snapshot: await visibilitySnapshot(page, `wait-${expected}-reached`) }
  } catch (error) {
    return {
      reached: false,
      snapshot: await visibilitySnapshot(page, `wait-${expected}-timed-out`).catch(() => null),
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function beginSyntheticHidden(page) {
  return page.evaluate(() => {
    const markerName = '__JINGWEIJI_SOAK_VISIBILITY_OVERRIDE__'
    if (globalThis[markerName]?.active) throw new Error('synthetic visibility override is already active')
    const controller = {
      active: true,
      state: 'hidden',
      originalVisibilityState: Object.getOwnPropertyDescriptor(document, 'visibilityState') ?? null,
      originalHidden: Object.getOwnPropertyDescriptor(document, 'hidden') ?? null,
    }
    globalThis[markerName] = controller
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => controller.state,
    })
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => controller.state === 'hidden',
    })
    const after = {
      visibilityState: document.visibilityState,
      hidden: document.hidden,
      hasFocus: document.hasFocus(),
    }
    document.dispatchEvent(new Event('visibilitychange'))
    return {
      method: 'synthetic-visibility-override',
      isRealBrowserTransition: false,
      claim: 'synthetic event-path only; not a real background-tab transition',
      eventDispatched: 'visibilitychange',
      after,
    }
  })
}

async function endSyntheticHidden(page) {
  return page.evaluate(async () => {
    const markerName = '__JINGWEIJI_SOAK_VISIBILITY_OVERRIDE__'
    const controller = globalThis[markerName]
    if (!controller?.active) throw new Error('synthetic visibility override is not active')
    controller.state = 'visible'
    const beforeCleanup = {
      visibilityState: document.visibilityState,
      hidden: document.hidden,
      hasFocus: document.hasFocus(),
    }
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    if (controller.originalVisibilityState) {
      Object.defineProperty(document, 'visibilityState', controller.originalVisibilityState)
    } else {
      delete document.visibilityState
    }
    if (controller.originalHidden) {
      Object.defineProperty(document, 'hidden', controller.originalHidden)
    } else {
      delete document.hidden
    }
    controller.active = false
    delete globalThis[markerName]
    return {
      method: 'synthetic-visibility-override',
      isRealBrowserTransition: false,
      claim: 'synthetic event-path only; not a real background-tab transition',
      eventDispatched: 'visibilitychange',
      beforeCleanup,
      afterCleanup: {
        visibilityState: document.visibilityState,
        hidden: document.hidden,
        hasFocus: document.hasFocus(),
      },
    }
  })
}

async function hashHarness(projectRoot) {
  const soakDir = join(projectRoot, 'scripts', 'soak')
  const entries = await readdir(soakDir, { withFileTypes: true })
  const paths = [
    join(projectRoot, 'scripts', 'soak.ps1'),
    ...entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
      .map((entry) => join(soakDir, entry.name)),
  ].sort()
  const files = {}
  for (const path of paths) {
    const key = relative(projectRoot, path).replaceAll('\\', '/')
    files[key] = await sha256File(path)
  }
  const aggregate = sha256Text(
    Object.entries(files)
      .map(([path, hash]) => `${path}:${hash}`)
      .join('\n'),
  )
  return { aggregate, files }
}

function markdownSummary(summary) {
  const lines = [
    '# 经纬记 Soak 报告',
    '',
    `- 状态：${summary.status}`,
    `- Run ID：${summary.runId}`,
    `- 开始：${summary.startedAt}`,
    `- 结束：${summary.endedAt}`,
    `- 真实持续：${summary.elapsedSec.toFixed(3)} 秒`,
    `- 资格运行：${summary.qualificationRun ? '是' : '否'}`,
    `- 探针：${summary.probes.total}（健康 ${summary.probes.healthy}）`,
    `- 交互：${summary.interactions.total}（通过 ${summary.interactions.passed}）`,
    `- 延迟：P95 ${summary.interactions.p95Ms ?? 'n/a'} ms / P99 ${summary.interactions.p99Ms ?? 'n/a'} ms`,
    `- Findings：P0=${summary.findings.P0}，P1=${summary.findings.P1}，P2=${summary.findings.P2}`,
    `- 后台暂停：${summary.backgroundPause?.method ?? '未执行'} / ${summary.backgroundPause?.outcome ?? '未知'}`,
    `- Renderer RSS：峰值 ${summary.processMetrics?.rendererRssMaxBytes ?? 'n/a'} bytes；连续分钟高值 ${summary.processMetrics?.rendererRssLongestConsecutiveMinuteSamples ?? 0}`,
    '',
    '## Findings',
    '',
  ]
  if (!summary.findingList.length) lines.push('- 无')
  for (const finding of summary.findingList) {
    lines.push(`- ${finding.severity} ${finding.code}：${finding.message}`)
  }
  lines.push('', '## 制品', '', `- 开始哈希：${summary.artifactHashStart}`, `- 结束哈希：${summary.artifactHashEnd}`)
  return `${lines.join('\n')}\n`
}

async function main() {
  let config
  try {
    config = parseConfig()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error(usage())
    process.exitCode = 2
    return
  }
  if (config.help) {
    console.log(usage())
    return
  }

  const io = await RunIO.create(config.outputRoot, config.runId)
  const overallStartedAt = new Date().toISOString()
  const artifactHashStart = await sha256File(config.artifactPath)
  const harnessHashStart = await hashHarness(config.projectRoot)
  const packageLockPath = join(config.projectRoot, 'package-lock.json')
  const zipPath = join(config.projectRoot, '经纬记-离线版.zip')
  const packageLockHashStart = existsSync(packageLockPath) ? await sha256File(packageLockPath) : null
  const zipHashStart = existsSync(zipPath) ? await sha256File(zipPath) : null
  const manifest = {
    schemaVersion: 1,
    runId: config.runId,
    status: 'starting',
    startedAt: overallStartedAt,
    soakStartedAt: null,
    soakEndedAt: null,
    elapsedMonotonicMs: null,
    config: publicConfig(config),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      playwrightSource: null,
      browserExecutable: null,
      browserVersion: null,
    },
    hashes: {
      artifactStart: artifactHashStart,
      artifactEnd: null,
      harnessStart: harnessHashStart,
      harnessEnd: null,
      packageLockStart: packageLockHashStart,
      packageLockEnd: null,
      zipStart: zipHashStart,
      zipEnd: null,
    },
    staticData: null,
    capacityBudget: {
      primaryProvinceId: PRIMARY_SOAK_PROVINCE_ID,
      dailyUnits: 9,
      modes: 5,
      theoreticalNewAndRelearnTasks: 90,
      fileAnswerLimit: 80,
      perModeAnswerLimit: 18,
      fiveMinuteCycles: 'visibility-only; zero answers',
      rapidBurst: 'visibility-only; zero answers',
    },
    evidenceDirectory: io.runDir,
  }
  await io.writeJson('run-manifest.json', manifest)

  let runtime = null
  let staticServer = null
  let stopRequested = false
  let stoppedBySignal = null
  const findings = []
  const findingSignatures = new Set()
  const interactions = []
  const probes = []
  const afterGcSamples = []
  const processSamples = []
  const milestones = new Set()
  const processSampler = new ProcessSampler()
  const idleCpuGate = { currentHighSamples: 0, maxHighSamples: 0, alerted: false }
  const rendererRssGate = {
    thresholdBytes: THRESHOLDS.rendererRssBytes,
    requiredConsecutiveMinuteSamples: THRESHOLDS.rendererRssSustainedMinuteSamples,
    currentConsecutiveMinuteSamples: 0,
    longestConsecutiveMinuteSamples: 0,
    lastMinuteSampleElapsedSec: null,
    highSamples: [],
    transientFindingRecorded: false,
    severeFindingRecorded: false,
    severeReason: null,
  }
  const answerBudget = {
    file: { total: 0, byMode: Object.fromEntries(MODE_NAMES.map((mode) => [mode, 0])) },
    localhost: { total: 0, byMode: Object.fromEntries(MODE_NAMES.map((mode) => [mode, 0])) },
  }
  let exported = null
  let backgroundState = null
  let backgroundEvidence = {
    attempted: false,
    headed: config.headed,
    method: null,
    isRealBrowserTransition: null,
    precondition: null,
    hide: null,
    resume: null,
    measurement: null,
    outcome: 'not-run',
  }
  let chromium = null
  let catalog = null
  let soakStartMono = null
  let soakStartedAt = null
  let runtimeGeneration = 1
  let lastActivityMono = performance.now()
  let quietWindowStartedAtElapsedSec = null

  const requestStop = (signal) => {
    stopRequested = true
    stoppedBySignal = signal
  }
  process.once('SIGINT', () => requestStop('SIGINT'))
  process.once('SIGTERM', () => requestStop('SIGTERM'))

  const onFinding = async (severity, code, message, evidence = {}) => {
    const surface = evidence?.surface ?? evidence?.kind ?? ''
    const signature = `${severity}:${code}:${surface}:${message}`
    if (findingSignatures.has(signature)) return
    findingSignatures.add(signature)
    const finding = {
      timestamp: new Date().toISOString(),
      severity,
      code,
      message,
      evidence,
    }
    findings.push(finding)
    await io.appendJsonl('alerts.jsonl', finding)
    if (severity === 'P0' && config.failFast) stopRequested = true
  }

  const logInteraction = async (event) => {
    const entry = { timestamp: event.timestamp ?? new Date().toISOString(), ...event }
    interactions.push(entry)
    await io.appendJsonl('interactions.jsonl', entry)
    if (entry.pass === false && !entry.suppressGenericFinding) {
      await onFinding('P1', 'interaction_failed', entry.kind ?? 'UI交互失败', entry)
    }
  }

  const markActivity = () => {
    lastActivityMono = performance.now()
  }

  const prepareVisibleInteraction = async (page) => {
    await page.bringToFront()
    await page.waitForFunction(() => document.visibilityState === 'visible', null, { timeout: 5_000 })
    if (runtime && page === runtime.primaryPage) {
      const viewport = page.viewportSize()
      if (!viewport || viewport.width !== 1_536 || viewport.height !== 1_024) {
        await page.setViewportSize({ width: 1_536, height: 1_024 })
        await page.waitForTimeout(50)
      }
    }
    return page.evaluate(() => document.visibilityState)
  }

  const runInteractionOnce = async (page, surface, index, kind = 'scheduled-interaction') => {
    markActivity()
    const visibilityState = await prepareVisibleInteraction(page)
    const configuration = await configureTraining(page, catalog, index)
    configuration.visibilityState = visibilityState
    if (!configuration.available) {
      const pass = LEGAL_COMPLETION_HEADINGS.has(configuration.completionHeading)
      const result = {
        kind: 'legal-session-complete',
        requestedKind: kind,
        surface,
        configuration,
        index,
        pass,
      }
      await logInteraction(result)
      return result
    }
    const budget = answerBudget[surface]
    const modeCount = budget?.byMode[configuration.mode] ?? 0
    if (budget && (budget.total >= 80 || modeCount >= 18)) {
      const result = {
        kind: 'capacity-budget-skip',
        requestedKind: kind,
        surface,
        configuration,
        index,
        budget: { total: budget.total, mode: modeCount },
        pass: true,
      }
      await logInteraction(result)
      return result
    }
    const result = await answerCurrentTask(page, catalog, { forceWrong: index % 10 === 9 })
    if (budget) {
      budget.total += 1
      budget.byMode[configuration.mode] += 1
    }
    await logInteraction({ ...result, kind, surface, configuration, index })
    return result
  }

  const runInteraction = async (page, surface, index, kind = 'scheduled-interaction') => {
    try {
      return await runInteractionOnce(page, surface, index, kind)
    } catch (error) {
      const result = {
        kind: 'interaction-exception',
        requestedKind: kind,
        surface,
        index,
        error: error instanceof Error ? error.message : String(error),
        pass: false,
      }
      await io.appendJsonl('interaction-errors.jsonl', result)
      await takeScreenshot(page, io, `interaction-error-${surface}-${index}`).catch(() => null)
      await logInteraction(result)
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.locator('main').first().waitFor({ state: 'visible', timeout: 15_000 })
      return result
    }
  }

  const runFiveModeCycle = async (page, surface, cycleIndex) => {
    const visibilityState = await prepareVisibleInteraction(page)
    for (let modeIndex = 0; modeIndex < 5; modeIndex += 1) {
      markActivity()
      const configuration = await configureTraining(page, catalog, cycleIndex * 5 + modeIndex)
      configuration.visibilityState = visibilityState
      const pass = configuration.available || LEGAL_COMPLETION_HEADINGS.has(configuration.completionHeading)
      await logInteraction({
        kind: 'five-mode-visibility',
        surface,
        cycleIndex,
        modeIndex,
        configuration,
        pass,
      })
    }
  }

  const runProbe = async (page, cdp, surface, elapsedSec, phase) => {
    const probe = await captureProbe({ page, cdp, surface, elapsedSec, phase, catalog })
    probes.push(probe)
    await Promise.all([io.appendJsonl('probes.jsonl', probe), io.appendMetric(metricRow(probe))])
    for (const finding of evaluateProbeThresholds(probe)) {
      await onFinding(finding.severity, finding.code, finding.message, {
        surface,
        phase,
        elapsedSec,
      })
    }
    return probe
  }

  const runAfterGcSample = async (label, elapsedSec) => {
    const sample = await captureAfterGcHeap({
      page: runtime.primaryPage,
      cdp: runtime.primaryCdp,
      label,
      elapsedSec,
      runtimeGeneration,
    })
    afterGcSamples.push(sample)
    await io.appendJsonl('after-gc-heap.jsonl', sample)
    return sample
  }

  const runProcessSample = async (elapsedSec, phase, options = {}) => {
    const sampleReason = options.reason ?? 'scheduled-minute'
    const minuteCadenceRequested = options.minuteCadence !== false
    try {
      const idleEligible = performance.now() - lastActivityMono >= 60_000
      const sample = await processSampler.sample({
        browserCdp: runtime.browserCdp,
        elapsedSec,
        phase,
        idleEligible,
      })
      sample.sampleReason = sampleReason
      const idleCpuHigh = Boolean(
        idleEligible &&
        Number.isFinite(sample.aggregate.chromeCpuPercentOfOneCore) &&
        sample.aggregate.chromeCpuPercentOfOneCore > THRESHOLDS.idleChromeCpuPercentOfOneCore
      )
      idleCpuGate.currentHighSamples = idleCpuHigh ? idleCpuGate.currentHighSamples + 1 : 0
      idleCpuGate.maxHighSamples = Math.max(idleCpuGate.maxHighSamples, idleCpuGate.currentHighSamples)
      sample.idleCpuGate = {
        thresholdPercentOfOneCore: THRESHOLDS.idleChromeCpuPercentOfOneCore,
        high: idleCpuHigh,
        consecutiveHighSamples: idleCpuGate.currentHighSamples,
        longestConsecutiveHighSamples: idleCpuGate.maxHighSamples,
      }
      const rendererRssBytes = sample.aggregate.rendererRssMaxBytes
      const rendererRssHigh = rendererRssBytes > THRESHOLDS.rendererRssBytes
      const minuteCadenceEligible = Boolean(
        minuteCadenceRequested &&
        (rendererRssGate.lastMinuteSampleElapsedSec === null ||
          elapsedSec - rendererRssGate.lastMinuteSampleElapsedSec >= 45),
      )
      if (minuteCadenceEligible) {
        rendererRssGate.lastMinuteSampleElapsedSec = elapsedSec
        rendererRssGate.currentConsecutiveMinuteSamples = rendererRssHigh
          ? rendererRssGate.currentConsecutiveMinuteSamples + 1
          : 0
        rendererRssGate.longestConsecutiveMinuteSamples = Math.max(
          rendererRssGate.longestConsecutiveMinuteSamples,
          rendererRssGate.currentConsecutiveMinuteSamples,
        )
      }
      const quietHigh = Boolean(
        rendererRssHigh &&
        idleEligible &&
        elapsedSec >= scaledSecond(7_500, config.durationSec),
      )
      const postRecoveryHigh = Boolean(rendererRssHigh && options.postRecovery)
      const sustainedHigh =
        rendererRssGate.currentConsecutiveMinuteSamples >=
        THRESHOLDS.rendererRssSustainedMinuteSamples
      const severeReason = sustainedHigh
        ? 'sustained-consecutive-minute-samples'
        : quietHigh
          ? 'quiet-idle-sample'
          : postRecoveryHigh
            ? 'post-recovery-sample'
            : null
      if (rendererRssHigh) {
        rendererRssGate.highSamples.push({
          timestamp: sample.timestamp,
          elapsedSec: sample.elapsedSec,
          sampleReason,
          rendererRssBytes,
          minuteCadenceEligible,
          consecutiveMinuteSamples: rendererRssGate.currentConsecutiveMinuteSamples,
          quietHigh,
          postRecoveryHigh,
        })
      }
      sample.rendererRssGate = {
        thresholdBytes: THRESHOLDS.rendererRssBytes,
        high: rendererRssHigh,
        sampleReason,
        minuteCadenceRequested,
        minuteCadenceEligible,
        consecutiveMinuteSamples: rendererRssGate.currentConsecutiveMinuteSamples,
        longestConsecutiveMinuteSamples: rendererRssGate.longestConsecutiveMinuteSamples,
        quietHigh,
        postRecoveryHigh,
        severeReason,
      }
      processSamples.push(sample)
      await io.appendJsonl('process-metrics.jsonl', sample)
      await Promise.all(
        sample.rows.map((row) => io.appendProcessMetric({ ...row, sampleReason })),
      )
      if (severeReason && !rendererRssGate.severeFindingRecorded) {
        rendererRssGate.severeFindingRecorded = true
        rendererRssGate.severeReason = severeReason
        await onFinding('P1', 'renderer_rss_sustained', `${rendererRssBytes} bytes (${severeReason})`, {
          surface: 'process',
          elapsedSec,
          sampleReason,
          rendererRssMaxBytes: rendererRssBytes,
          severeReason,
          consecutiveMinuteSamples: rendererRssGate.currentConsecutiveMinuteSamples,
          requiredConsecutiveMinuteSamples: THRESHOLDS.rendererRssSustainedMinuteSamples,
        })
      } else if (rendererRssHigh && !rendererRssGate.transientFindingRecorded) {
        rendererRssGate.transientFindingRecorded = true
        await onFinding('P2', 'renderer_rss_transient', `${rendererRssBytes} bytes (single sample)`, {
          surface: 'process',
          elapsedSec,
          sampleReason,
          rendererRssMaxBytes: rendererRssBytes,
          note: 'A single RSS spike is retained as evidence but does not fail qualification.',
        })
      }
      if (idleCpuGate.currentHighSamples >= 5 && !idleCpuGate.alerted) {
        idleCpuGate.alerted = true
        await onFinding(
          'P1',
          'idle_chrome_cpu_sustained',
          `${sample.aggregate.chromeCpuPercentOfOneCore.toFixed(2)}% of one core for 5 minutes`,
          {
            surface: 'process',
            elapsedSec,
            aggregate: sample.aggregate,
            consecutiveHighSamples: idleCpuGate.currentHighSamples,
          },
        )
      }
      return sample
    } catch (error) {
      idleCpuGate.currentHighSamples = 0
      if (minuteCadenceRequested) {
        rendererRssGate.currentConsecutiveMinuteSamples = 0
        rendererRssGate.lastMinuteSampleElapsedSec = null
      }
      await onFinding(
        'P1',
        'process_metrics_unavailable',
        error instanceof Error ? error.message : String(error),
        { surface: 'process', elapsedSec, phase },
      )
      return null
    }
  }

  try {
    catalog = await loadCatalog(config.projectRoot)
    manifest.staticData = catalog.staticStats
    const playwright = loadPlaywright(config.playwrightModule)
    chromium = playwright.chromium
    config.browserExecutable = locateBrowser(config.browserExecutable)
    manifest.environment.playwrightSource = playwright.source
    manifest.environment.browserExecutable = config.browserExecutable
    staticServer = await startStaticServer(config.artifactPath)
    runtime = await launchPrimaryRuntime(chromium, config, io, onFinding)
    const primaryUrl = fileUrl(config.artifactPath)
    const [fileLoadMs, localhostLoadMs] = await Promise.all([
      navigateAndMeasure(runtime.primaryPage, primaryUrl),
      navigateAndMeasure(runtime.contrastPage, staticServer.url),
    ])
    manifest.environment.browserVersion = await browserVersion(runtime.primaryCdp, runtime.primaryPage)
    manifest.surfaces = { fileUrl: primaryUrl, localhostUrl: staticServer.url }
    await logInteraction({ kind: 'cold-load', surface: 'file', latencyMs: fileLoadMs, pass: fileLoadMs <= THRESHOLDS.coldLoadMs })
    await logInteraction({ kind: 'cold-load', surface: 'localhost', latencyMs: localhostLoadMs, pass: localhostLoadMs <= THRESHOLDS.coldLoadMs })
    if (fileLoadMs > THRESHOLDS.coldLoadMs) {
      await onFinding('P1', 'cold_load_slow', `file冷启动${fileLoadMs.toFixed(1)}ms`, { fileLoadMs })
    }
    if (localhostLoadMs > THRESHOLDS.coldLoadMs) {
      await onFinding('P1', 'cold_load_slow', `localhost冷启动${localhostLoadMs.toFixed(1)}ms`, { localhostLoadMs })
    }

    await takeScreenshot(runtime.primaryPage, io, 'T0-file')
    await takeScreenshot(runtime.contrastPage, io, 'T0-localhost')
    await saveCheckpoint(runtime.primaryPage, catalog, io, 'T0-file')

    const provinceCoverage = await runIsolatedProvinceCoverage({
      chromium,
      config,
      io,
      catalog,
      fileUrl: primaryUrl,
      onFinding,
      onInteraction: logInteraction,
    })
    manifest.isolatedProvinceCoverage = provinceCoverage

    soakStartMono = performance.now()
    soakStartedAt = new Date().toISOString()
    manifest.status = 'running'
    manifest.soakStartedAt = soakStartedAt
    await io.writeJson('run-manifest.json', manifest)

    await runAfterGcSample('T0', 0)
    await runProcessSample(0, phaseFor(0, config.durationSec), { reason: 'T0-startup' })

    let nextProbeSec = 0
    let nextProcessSec = 60
    let nextInteractionSec = Math.min(config.interactionIntervalSec, config.durationSec * 0.02)
    const cycleIntervalSec = config.qualificationRun ? 300 : Math.max(20, config.durationSec / 3)
    let nextCycleSec = Math.min(cycleIntervalSec, config.durationSec * 0.08)
    let interactionIndex = 0
    let cycleIndex = 0

    while (!stopRequested) {
      const elapsedSec = (performance.now() - soakStartMono) / 1_000
      if (elapsedSec >= config.durationSec) break
      const phase = phaseFor(elapsedSec, config.durationSec)
      const quietWindowStartSec = scaledSecond(7_500, config.durationSec)
      const inQuietWindow = elapsedSec >= quietWindowStartSec
      if (inQuietWindow && quietWindowStartedAtElapsedSec === null) {
        quietWindowStartedAtElapsedSec = elapsedSec
        await io.appendJsonl('quiet-window.jsonl', {
          timestamp: new Date().toISOString(),
          kind: 'quiet-window-start',
          elapsedSec,
          targetEndSec: config.durationSec,
        })
      }

      const viewportMilestones = [
        { key: 'viewport-390', referenceSec: 600, width: 390, height: 844, label: 'T10-390' },
        { key: 'viewport-320', referenceSec: 1_200, width: 320, height: 720, label: 'T20-320' },
        { key: 'viewport-desktop', referenceSec: 1_800, width: 1_536, height: 1_024, label: 'T30-desktop' },
      ]
      for (const viewportAudit of viewportMilestones) {
        if (
          !milestones.has(viewportAudit.key) &&
          elapsedSec >= scaledSecond(viewportAudit.referenceSec, config.durationSec)
        ) {
          milestones.add(viewportAudit.key)
          markActivity()
          await runtime.primaryPage.bringToFront()
          await runtime.primaryPage.setViewportSize({
            width: viewportAudit.width,
            height: viewportAudit.height,
          })
          await runtime.primaryPage.waitForTimeout(100)
          const mobileControls = runtime.primaryPage.locator('.study-controls__mobile')
          const useMobileControls = await mobileControls.isVisible().catch(() => false)
          if (useMobileControls && (await mobileControls.getAttribute('open')) === null) {
            await mobileControls.locator('summary').click({ force: true })
          }
          const provinceControl = useMobileControls
            ? mobileControls.getByLabel('当前省份')
            : runtime.primaryPage.locator('.province-select select')
          const modeControl = useMobileControls
            ? mobileControls.getByLabel('训练模式')
            : runtime.primaryPage.locator('.mode-tabs button').first()
          const controlsReachable =
            (await provinceControl.isVisible().catch(() => false)) &&
            (await modeControl.isVisible().catch(() => false))
          if (controlsReachable) {
            await provinceControl.scrollIntoViewIfNeeded()
            await modeControl.scrollIntoViewIfNeeded()
          } else {
            await onFinding('P2', 'responsive_controls_unreachable', `${viewportAudit.width}px下训练控件不可达`, {
              surface: 'file',
              width: viewportAudit.width,
              height: viewportAudit.height,
            })
          }
          await takeScreenshot(runtime.primaryPage, io, `viewport-${viewportAudit.label}`)
          await runProbe(
            runtime.primaryPage,
            runtime.primaryCdp,
            'file',
            elapsedSec,
            `viewport-audit:${viewportAudit.width}`,
          )
          await logInteraction({
            kind: 'viewport-audit',
            surface: 'file',
            width: viewportAudit.width,
            height: viewportAudit.height,
            label: viewportAudit.label,
            controlsReachable,
            pass: true,
          })
        }
      }

      for (const referenceSec of [1_800, 3_600, 5_400, 7_200]) {
        const key = `after-gc-${referenceSec}`
        if (!milestones.has(key) && elapsedSec >= scaledSecond(referenceSec, config.durationSec)) {
          milestones.add(key)
          await runAfterGcSample(`T${referenceSec / 60}`, elapsedSec)
        }
      }

      if (!milestones.has('T60') && elapsedSec >= 3_600 && config.durationSec >= 3_600) {
        milestones.add('T60')
        await takeScreenshot(runtime.primaryPage, io, 'T60-file')
        await saveCheckpoint(runtime.primaryPage, catalog, io, 'T60-file')
      }

      if (!milestones.has('hard-reload') && elapsedSec >= scaledSecond(2_100, config.durationSec)) {
        milestones.add('hard-reload')
        const before = await readProgress(runtime.primaryPage, catalog)
        const latencyMs = await hardReload(runtime.primaryPage)
        const after = await readProgress(runtime.primaryPage, catalog)
        const pass = before.hash === after.hash
        await logInteraction({ kind: 'hard-reload-persistence', surface: 'file', latencyMs, beforeHash: before.hash, afterHash: after.hash, pass })
        if (!pass) await onFinding('P0', 'reload_lost_progress', '硬刷新后进度哈希变化', { beforeHash: before.hash, afterHash: after.hash })
      }

      if (!milestones.has('profile-reopen-T35') && elapsedSec >= scaledSecond(2_100, config.durationSec)) {
        milestones.add('profile-reopen-T35')
        markActivity()
        const before = await saveCheckpoint(runtime.primaryPage, catalog, io, 'T35-before-context-close')
        await runtime.context.close()
        runtimeGeneration += 1
        runtime = await launchPrimaryRuntime(chromium, config, io, onFinding)
        await Promise.all([
          navigateAndMeasure(runtime.primaryPage, primaryUrl),
          navigateAndMeasure(runtime.contrastPage, staticServer.url),
        ])
        const recoveryElapsedSec = (performance.now() - soakStartMono) / 1_000
        await runProcessSample(recoveryElapsedSec, phase, {
          reason: 'post-profile-recovery',
          minuteCadence: false,
          postRecovery: true,
        })
        const after = await readProgress(runtime.primaryPage, catalog)
        const pass = before.hash === after.hash
        await takeScreenshot(runtime.primaryPage, io, 'T35-after-context-reopen')
        await logInteraction({
          kind: 'T35-persistent-context-reopen',
          surface: 'file',
          runtimeGeneration,
          beforeHash: before.hash,
          afterHash: after.hash,
          pass,
        })
        if (!pass) {
          await onFinding('P0', 'T35_profile_reopen_lost_progress', 'T35同profile重开后进度不一致', {
            beforeHash: before.hash,
            afterHash: after.hash,
          })
        }
      }

      if (!milestones.has('export') && elapsedSec >= scaledSecond(2_400, config.durationSec)) {
        milestones.add('export')
        markActivity()
        await prepareVisibleInteraction(runtime.primaryPage)
        exported = await exportThroughUi(runtime.primaryPage, catalog, io, 'export-A')
        await logInteraction({ kind: 'ui-export', surface: 'file', hash: exported.hash, pass: exported.validation.valid })
      }

      if (!milestones.has('import') && elapsedSec >= scaledSecond(3_000, config.durationSec)) {
        milestones.add('import')
        markActivity()
        await prepareVisibleInteraction(runtime.primaryPage)
        if (!exported) exported = await exportThroughUi(runtime.primaryPage, catalog, io, 'export-A-late')
        const roundtrip = await clearAndImport(runtime.primaryPage, catalog, io, exported)
        if (!roundtrip.pass) {
          await onFinding('P0', 'import_roundtrip_mismatch', '清空后导入无法完整恢复', {
            expectedHash: exported.hash,
            actualHash: roundtrip.restored.hash,
          })
        }
      }

      if (!milestones.has('background-start') && elapsedSec >= scaledSecond(4_200, config.durationSec)) {
        milestones.add('background-start')
        markActivity()
        backgroundEvidence = {
          ...backgroundEvidence,
          attempted: true,
          outcome: 'preparing',
        }
        let visiblePrecondition = null
        try {
          await prepareVisibleInteraction(runtime.primaryPage)
          visiblePrecondition = await visibilitySnapshot(runtime.primaryPage, 'before-background-attempt')
          backgroundEvidence.precondition = visiblePrecondition
        } catch (error) {
          const evidence = {
            surface: 'file',
            headed: config.headed,
            stage: 'visible-precondition',
            error: error instanceof Error ? error.message : String(error),
          }
          backgroundEvidence.outcome = 'infrastructure-unavailable'
          backgroundEvidence.hide = evidence
          milestones.add('background-end')
          await onFinding(
            'P1',
            'background_visibility_infrastructure_unavailable',
            '无法建立后台测试的 visible 前置条件',
            evidence,
          )
          await logInteraction({
            kind: 'background-visibility-transition',
            surface: 'file',
            transitionPass: false,
            suppressGenericFinding: true,
            failureClassification: 'infrastructure',
            ...evidence,
            pass: false,
          })
        }
        // Use an option-based mode for the visibility pause check.  The map
        // pointer path is covered elsewhere; here the variable under test is
        // solely whether hidden time is excluded from responseMs.
        if (visiblePrecondition?.visibilityState === 'visible') {
          const backgroundIndex = 2
          const configuration = await configureTraining(runtime.primaryPage, catalog, backgroundIndex)
          if (configuration.available) {
            const before = await readProgress(runtime.primaryPage, catalog)
            const pendingState = {
              responseMsBefore: before.validation.stats.responseMsTotal,
              scenarioStartedAtElapsedSec: elapsedSec,
              configuration,
              title: (await runtime.primaryPage.locator('.question-panel h2').innerText()).trim(),
            }
            let bringToFrontError = null
            try {
              await runtime.contrastPage.bringToFront()
            } catch (error) {
              bringToFrontError = error instanceof Error ? error.message : String(error)
            }
            const realHidden = bringToFrontError
              ? { reached: false, snapshot: await visibilitySnapshot(runtime.primaryPage, 'real-hide-bring-to-front-failed').catch(() => null), error: bringToFrontError }
              : await waitForVisibility(runtime.primaryPage, 'hidden')
            backgroundEvidence.hide = {
              attemptedMethod: 'browser-tab-bring-to-front',
              precondition: visiblePrecondition,
              result: realHidden,
            }
            if (realHidden.reached) {
              backgroundEvidence.method = 'real-browser-tab-transition'
              backgroundEvidence.isRealBrowserTransition = true
              backgroundEvidence.outcome = 'hidden'
              backgroundState = {
                ...pendingState,
                method: backgroundEvidence.method,
                isRealBrowserTransition: true,
              }
            } else if (!config.headed) {
              try {
                const synthetic = await beginSyntheticHidden(runtime.primaryPage)
                backgroundEvidence.method = synthetic.method
                backgroundEvidence.isRealBrowserTransition = false
                backgroundEvidence.hide.syntheticFallback = synthetic
                backgroundEvidence.outcome = synthetic.after.visibilityState === 'hidden'
                  ? 'synthetic-hidden'
                  : 'infrastructure-unavailable'
                if (synthetic.after.visibilityState === 'hidden' && synthetic.after.hidden) {
                  backgroundState = {
                    ...pendingState,
                    method: synthetic.method,
                    isRealBrowserTransition: false,
                  }
                } else {
                  throw new Error(`合成 hidden 前置条件失败：${JSON.stringify(synthetic.after)}`)
                }
              } catch (error) {
                await endSyntheticHidden(runtime.primaryPage).catch(() => null)
                const evidence = {
                  surface: 'file',
                  headed: false,
                  stage: 'synthetic-hide-fallback',
                  realAttempt: realHidden,
                  error: error instanceof Error ? error.message : String(error),
                }
                backgroundEvidence.outcome = 'infrastructure-unavailable'
                backgroundEvidence.hide.syntheticFallbackError = evidence.error
                milestones.add('background-end')
                await onFinding(
                  'P1',
                  'background_visibility_infrastructure_unavailable',
                  '无头模式既未产生真实 hidden，也无法建立明确标注的合成 hidden',
                  evidence,
                )
              }
            } else {
              await runtime.primaryPage.bringToFront().catch(() => null)
              const evidence = {
                surface: 'file',
                headed: true,
                stage: 'real-hide-transition',
                realAttempt: realHidden,
                note: 'Headed mode requires a real visible-hidden-visible browser transition; synthetic fallback is forbidden.',
              }
              backgroundEvidence.outcome = 'infrastructure-unavailable'
              milestones.add('background-end')
              await onFinding(
                'P1',
                'background_visibility_infrastructure_unavailable',
                '有头模式未观察到真实 visible→hidden 转换',
                evidence,
              )
              await logInteraction({
                kind: 'background-visibility-transition',
                surface: 'file',
                transitionPass: false,
                suppressGenericFinding: true,
                failureClassification: 'infrastructure',
                evidence,
                pass: false,
              })
            }
            if (backgroundState) {
              backgroundState.hiddenStartedAtElapsedSec = (performance.now() - soakStartMono) / 1_000
              await logInteraction({
                kind: 'background-pause-start',
                surface: 'file',
                configuration,
                elapsedSec,
                hiddenStartedAtElapsedSec: backgroundState.hiddenStartedAtElapsedSec,
                method: backgroundState.method,
                isRealBrowserTransition: backgroundState.isRealBrowserTransition,
                precondition: visiblePrecondition,
                hideEvidence: backgroundEvidence.hide,
                pass: true,
              })
            }
          } else {
            milestones.add('background-end')
            backgroundEvidence.outcome = 'capacity-skip'
            await logInteraction({
              kind: 'background-pause-capacity-skip',
              surface: 'file',
              configuration,
              pass: LEGAL_COMPLETION_HEADINGS.has(configuration.completionHeading),
            })
          }
        }
      }

      if (
        backgroundState &&
        !milestones.has('background-end') &&
        elapsedSec >= scaledSecond(4_500, config.durationSec)
      ) {
        milestones.add('background-end')
        const resumeStartedAtElapsedSec = (performance.now() - soakStartMono) / 1_000
        let resumeReady = false
        let resumeEvidence = null
        try {
          if (backgroundState.method === 'synthetic-visibility-override') {
            resumeEvidence = await endSyntheticHidden(runtime.primaryPage)
            resumeReady =
              resumeEvidence.beforeCleanup.visibilityState === 'visible' &&
              resumeEvidence.afterCleanup.visibilityState === 'visible'
          } else {
            await runtime.primaryPage.bringToFront()
            const realVisible = await waitForVisibility(runtime.primaryPage, 'visible', 5_000)
            resumeEvidence = {
              method: 'real-browser-tab-transition',
              isRealBrowserTransition: true,
              result: realVisible,
            }
            resumeReady = realVisible.reached
          }
        } catch (error) {
          resumeEvidence = {
            method: backgroundState.method,
            isRealBrowserTransition: backgroundState.isRealBrowserTransition,
            error: error instanceof Error ? error.message : String(error),
          }
        }
        backgroundEvidence.resume = resumeEvidence
        if (!resumeReady) {
          backgroundEvidence.outcome = 'infrastructure-unavailable-on-resume'
          const evidence = {
            surface: 'file',
            headed: config.headed,
            method: backgroundState.method,
            resumeEvidence,
          }
          await onFinding(
            'P1',
            'background_visibility_infrastructure_unavailable',
            '后台测试未能完成 hidden→visible 恢复',
            evidence,
          )
          await logInteraction({
            kind: 'background-visibility-resume',
            surface: 'file',
            suppressGenericFinding: true,
            failureClassification: 'infrastructure',
            evidence,
            pass: false,
          })
          backgroundState = null
        }
        if (!backgroundState) continue
        await runtime.primaryPage.waitForTimeout(100)
        const resumedTitle = (await runtime.primaryPage.locator('.question-panel h2').innerText()).trim()
        if (resumedTitle !== backgroundState.title) {
          await onFinding('P1', 'background_question_changed', '后台恢复后题目发生变化', {
            before: backgroundState.title,
            after: resumedTitle,
          })
        }
        let result
        try {
          result = await answerCurrentTask(runtime.primaryPage, catalog)
        } catch (error) {
          await logInteraction({
            kind: 'background-response-exception',
            surface: 'file',
            error: error instanceof Error ? error.message : String(error),
            pass: false,
          })
          await takeScreenshot(runtime.primaryPage, io, 'background-response-error').catch(() => null)
          await runtime.primaryPage.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 })
          backgroundState = null
          continue
        }
        answerBudget.file.total += 1
        answerBudget.file.byMode[backgroundState.configuration.mode] += 1
        const after = await readProgress(runtime.primaryPage, catalog)
        const responseDeltaMs = after.validation.stats.responseMsTotal - backgroundState.responseMsBefore
        const expectedPauseSec = resumeStartedAtElapsedSec - backgroundState.hiddenStartedAtElapsedSec
        const scenarioElapsedSec = resumeStartedAtElapsedSec - backgroundState.scenarioStartedAtElapsedSec
        const qualifiesForThreshold = config.qualificationRun && expectedPauseSec >= 240
        const pass = !qualifiesForThreshold || responseDeltaMs <= THRESHOLDS.backgroundResponseMs
        backgroundEvidence.measurement = {
          method: backgroundState.method,
          isRealBrowserTransition: backgroundState.isRealBrowserTransition,
          responseDeltaMs,
          expectedPauseSec,
          scenarioElapsedSec,
          qualifiesForThreshold,
          thresholdMs: THRESHOLDS.backgroundResponseMs,
          productPass: result.pass && pass,
        }
        backgroundEvidence.outcome = result.pass && pass ? 'measured-pass' : 'measured-fail'
        await logInteraction({
          ...result,
          kind: 'background-response-time',
          surface: 'file',
          method: backgroundState.method,
          isRealBrowserTransition: backgroundState.isRealBrowserTransition,
          visibilityEvidence: backgroundEvidence,
          responseDeltaMs,
          expectedPauseSec,
          scenarioElapsedSec,
          pass: result.pass && pass,
        })
        if (!pass) {
          await onFinding('P1', 'background_time_counted', `后台停留被计入反应时间：${responseDeltaMs}ms`, {
            method: backgroundState.method,
            isRealBrowserTransition: backgroundState.isRealBrowserTransition,
            responseDeltaMs,
            expectedPauseSec,
            scenarioElapsedSec,
          })
        }
        backgroundState = null
      }

      if (!milestones.has('rapid-burst') && elapsedSec >= scaledSecond(4_800, config.durationSec)) {
        milestones.add('rapid-burst')
        await runProcessSample(elapsedSec, phase, {
          reason: 'rapid-burst-before',
          minuteCadence: false,
        })
        markActivity()
        await prepareVisibleInteraction(runtime.primaryPage)
        const burstCount = config.dryRun ? 20 : 100
        const burst = await rapidSwitchBurst(runtime.primaryPage, catalog, burstCount, logInteraction)
        await logInteraction({ kind: 'rapid-switch-burst', surface: 'file', ...burst, pass: burst.switches === burstCount })
        const afterBurstElapsedSec = (performance.now() - soakStartMono) / 1_000
        await runProcessSample(afterBurstElapsedSec, phaseFor(afterBurstElapsedSec, config.durationSec), {
          reason: 'rapid-burst-after',
          minuteCadence: false,
        })
      }

      if (
        config.faults &&
        !milestones.has('faults') &&
        elapsedSec >= scaledSecond(5_700, config.durationSec)
      ) {
        milestones.add('faults')
        await takeScreenshot(runtime.primaryPage, io, 'before-isolated-faults')
        await runFaultIsolation({ chromium, config, io, catalog, fileUrl: primaryUrl, onFinding })
        await takeScreenshot(runtime.primaryPage, io, 'after-isolated-faults')
      }

      if (!milestones.has('path-isolation') && elapsedSec >= scaledSecond(6_600, config.durationSec)) {
        milestones.add('path-isolation')
        await testFilePathIsolation(runtime.context, runtime.primaryPage, config.artifactPath, catalog, io)
      }

      if (elapsedSec >= nextProcessSec) {
        await runProcessSample(elapsedSec, phase, { reason: 'scheduled-minute' })
        nextProcessSec += 60
      }

      if (elapsedSec >= nextProbeSec) {
        await runProbe(runtime.primaryPage, runtime.primaryCdp, 'file', elapsedSec, phase)
        await runProbe(runtime.contrastPage, runtime.contrastCdp, 'localhost', elapsedSec, phase)
        nextProbeSec += config.probeIntervalSec
      }

      if (elapsedSec >= nextCycleSec && !backgroundState && !inQuietWindow) {
        const useContrast = cycleIndex % 4 === 3
        await runFiveModeCycle(
          useContrast ? runtime.contrastPage : runtime.primaryPage,
          useContrast ? 'localhost' : 'file',
          cycleIndex,
        )
        cycleIndex += 1
        nextCycleSec += cycleIntervalSec
      }

      if (elapsedSec >= nextInteractionSec && !inQuietWindow) {
        const useContrast = Boolean(backgroundState) || interactionIndex % 5 === 4
        await runInteraction(
          useContrast ? runtime.contrastPage : runtime.primaryPage,
          useContrast ? 'localhost' : 'file',
          interactionIndex,
        )
        interactionIndex += 1
        nextInteractionSec += config.interactionIntervalSec
      }

      await delay(250)
    }

    // A dry run compresses every 130-minute phase into 90 seconds.  Slow UI
    // transitions or a busy machine must not silently starve the two scenarios
    // whose purpose is to validate the harness itself.
    if (config.dryRun && config.faults && !milestones.has('faults')) {
      milestones.add('faults')
      await takeScreenshot(runtime.primaryPage, io, 'before-isolated-faults')
      await runFaultIsolation({ chromium, config, io, catalog, fileUrl: primaryUrl, onFinding })
      await takeScreenshot(runtime.primaryPage, io, 'after-isolated-faults')
    }
    if (config.dryRun && !milestones.has('path-isolation')) {
      milestones.add('path-isolation')
      await testFilePathIsolation(runtime.context, runtime.primaryPage, config.artifactPath, catalog, io)
    }

    const elapsedSec = (performance.now() - soakStartMono) / 1_000
    // This must precede every T130 UI/GC/export action: it is the fifth sample
    // closing the deliberate 125–130 minute idle CPU window.
    await runProcessSample(elapsedSec, phaseFor(elapsedSec, config.durationSec), {
      reason: 'final-pre-ui',
    })
    await runProbe(
      runtime.primaryPage,
      runtime.primaryCdp,
      'file',
      elapsedSec,
      'final-pre-ui',
    )
    await runProbe(
      runtime.contrastPage,
      runtime.contrastCdp,
      'localhost',
      elapsedSec,
      'final-pre-ui',
    )
    const quietWindowActualSec =
      quietWindowStartedAtElapsedSec === null ? 0 : elapsedSec - quietWindowStartedAtElapsedSec
    await io.appendJsonl('quiet-window.jsonl', {
      timestamp: new Date().toISOString(),
      kind: 'quiet-window-end',
      elapsedSec,
      actualSec: quietWindowActualSec,
      idleCpuLongestHighSamples: idleCpuGate.maxHighSamples,
    })
    markActivity()
    await prepareVisibleInteraction(runtime.primaryPage)
    await takeScreenshot(runtime.primaryPage, io, config.qualificationRun ? 'T130-file' : `Tend-${Math.round(elapsedSec)}s-file`)
    await runAfterGcSample(config.qualificationRun ? 'T130' : 'Tend', elapsedSec)
    const finalBeforeReopen = await saveCheckpoint(runtime.primaryPage, catalog, io, 'final-before-reopen')
    const exportedB = await exportThroughUi(runtime.primaryPage, catalog, io, 'export-B')
    const exportBPass = exportedB.validation.valid && exportedB.hash === finalBeforeReopen.hash
    await logInteraction({
      kind: 'ui-export-B-final',
      surface: 'file',
      exportHash: exportedB.hash,
      finalHash: finalBeforeReopen.hash,
      pass: exportBPass,
    })
    if (!exportBPass) {
      await onFinding('P0', 'export_B_final_mismatch', 'T130导出B与最终进度不一致', {
        exportHash: exportedB.hash,
        finalHash: finalBeforeReopen.hash,
        validation: exportedB.validation,
      })
    }
    const artifactHashEnd = await sha256File(config.artifactPath)
    const harnessHashEnd = await hashHarness(config.projectRoot)
    const packageLockHashEnd = existsSync(packageLockPath) ? await sha256File(packageLockPath) : null
    const zipHashEnd = existsSync(zipPath) ? await sha256File(zipPath) : null
    manifest.hashes.artifactEnd = artifactHashEnd
    manifest.hashes.harnessEnd = harnessHashEnd
    manifest.hashes.packageLockEnd = packageLockHashEnd
    manifest.hashes.zipEnd = zipHashEnd
    if (artifactHashEnd !== artifactHashStart) {
      await onFinding('P0', 'artifact_hash_changed', '运行期间离线交付件哈希发生变化', {
        start: artifactHashStart,
        end: artifactHashEnd,
      })
    }
    if (harnessHashEnd.aggregate !== harnessHashStart.aggregate) {
      await onFinding('P0', 'harness_hash_changed', '运行期间soak测试工具自身发生变化', {
        start: harnessHashStart,
        end: harnessHashEnd,
      })
    }
    if (packageLockHashEnd !== packageLockHashStart) {
      await onFinding('P0', 'package_lock_hash_changed', '运行期间package-lock.json发生变化', {
        start: packageLockHashStart,
        end: packageLockHashEnd,
      })
    }
    if (zipHashEnd !== zipHashStart) {
      await onFinding('P0', 'zip_hash_changed', '运行期间离线ZIP发生变化', {
        start: zipHashStart,
        end: zipHashEnd,
      })
    }

    await runtime.context.close()
    runtime = await launchPrimaryRuntime(chromium, config, io, onFinding)
    await navigateAndMeasure(runtime.primaryPage, primaryUrl)
    const afterReopen = await readProgress(runtime.primaryPage, catalog)
    const reopenPass = afterReopen.hash === finalBeforeReopen.hash
    await logInteraction({
      kind: 'persistent-profile-reopen',
      surface: 'file',
      beforeHash: finalBeforeReopen.hash,
      afterHash: afterReopen.hash,
      pass: reopenPass,
    })
    if (!reopenPass) {
      await onFinding('P0', 'profile_reopen_lost_progress', '关闭并重开浏览器后进度不一致', {
        beforeHash: finalBeforeReopen.hash,
        afterHash: afterReopen.hash,
      })
    }

    const finalElapsedSec = (performance.now() - soakStartMono) / 1_000
    if (config.qualificationRun && finalElapsedSec < 7_800) {
      await onFinding('P0', 'qualification_too_short', `资格运行不足7800秒：${finalElapsedSec}`, {
        finalElapsedSec,
      })
    }

    const latencyValues = interactions
      .map((interaction) => interaction.feedbackLatencyMs)
      .filter((value) => Number.isFinite(value))
    const p95Ms = percentile(latencyValues, 0.95)
    const p99Ms = percentile(latencyValues, 0.99)
    if (p95Ms !== null && p95Ms > THRESHOLDS.interactionP95Ms) {
      await onFinding('P1', 'interaction_p95_slow', `P95=${p95Ms.toFixed(1)}ms`, { p95Ms })
    }
    if (p99Ms !== null && p99Ms > THRESHOLDS.interactionP99Ms) {
      await onFinding('P1', 'interaction_p99_slow', `P99=${p99Ms.toFixed(1)}ms`, { p99Ms })
    }

    const primaryProbes = probes.filter((probe) => probe.surface === 'file')
    const afterGcAnalysis = []
    const generations = [...new Set(afterGcSamples.map((sample) => sample.runtimeGeneration))]
    for (const generation of generations) {
      const samples = afterGcSamples.filter((sample) => sample.runtimeGeneration === generation)
      if (samples.length < 2) continue
      const first = samples[0]
      const last = samples.at(-1)
      const hours = (last.elapsedSec - first.elapsedSec) / 3_600
      if (hours <= 0) continue
      const slopeBytesPerHour = (last.usedSize - first.usedSize) / hours
      const analysis = {
        runtimeGeneration: generation,
        firstLabel: first.label,
        lastLabel: last.label,
        hours,
        slopeBytesPerHour,
        eligibleForGate: hours >= 1,
      }
      afterGcAnalysis.push(analysis)
      if (
        config.qualificationRun &&
        analysis.eligibleForGate &&
        slopeBytesPerHour > THRESHOLDS.heapSlopeBytesPerHour
      ) {
        await onFinding('P1', 'after_gc_heap_slope_high', `${slopeBytesPerHour.toFixed(0)} bytes/hour`, analysis)
      }
    }
    if (primaryProbes.length >= 2 && finalElapsedSec > 0) {
      const first = primaryProbes[0]
      const last = primaryProbes.at(-1)
      const hours = finalElapsedSec / 3_600
      // Extrapolating a cold-to-active DOM delta from a 90-second harness run
      // creates huge false slopes.  Leak-rate gates belong to the 130-minute
      // qualification run; dry runs still retain every raw DOM sample.
      if (config.qualificationRun) {
        const domGrowthPerHour = (last.domNodes - first.domNodes) / hours
        if (domGrowthPerHour > THRESHOLDS.domGrowthPerHour) {
          await onFinding('P1', 'dom_growth_high', `${domGrowthPerHour.toFixed(1)} nodes/hour`, {
            domGrowthPerHour,
          })
        }
      }
    }

    const wallElapsedSec = (Date.now() - Date.parse(soakStartedAt)) / 1_000
    const continuity = {
      probeMaxGapSec: maxTimestampGapSec(primaryProbes),
      processMaxGapSec: maxTimestampGapSec(processSamples),
      wallElapsedSec,
      monotonicElapsedSec: finalElapsedSec,
      wallMonotonicDeltaSec: Math.abs(wallElapsedSec - finalElapsedSec),
    }

    if (config.qualificationRun) {
      if (continuity.probeMaxGapSec === null || continuity.probeMaxGapSec > 75) {
        await onFinding('P0', 'probe_continuity_gap', `max gap=${continuity.probeMaxGapSec ?? 'n/a'}s`, {
          surface: 'continuity',
          continuity,
        })
      }
      if (continuity.processMaxGapSec === null || continuity.processMaxGapSec > 120) {
        await onFinding('P1', 'process_continuity_gap', `max gap=${continuity.processMaxGapSec ?? 'n/a'}s`, {
          surface: 'continuity',
          continuity,
        })
      }
      if (continuity.wallMonotonicDeltaSec > 10) {
        await onFinding('P0', 'wall_monotonic_drift', `${continuity.wallMonotonicDeltaSec.toFixed(3)}s`, {
          surface: 'continuity',
          continuity,
        })
      }
      const expectedProcessSamples = Math.floor(finalElapsedSec / 60) + 1
      const quietIdleSamples = processSamples.filter(
        (sample) => sample.idleEligible && sample.elapsedSec >= 7_560,
      )
      if (processSamples.length < expectedProcessSamples * 0.9) {
        await onFinding(
          'P1',
          'process_metrics_coverage_low',
          `${processSamples.length}/${expectedProcessSamples} process samples`,
          { surface: 'process', actual: processSamples.length, expected: expectedProcessSamples },
        )
      }
      if (!processSamples.some((sample) => sample.idleEligible)) {
        await onFinding('P1', 'idle_cpu_sample_missing', '资格运行没有可判定的空闲CPU区间', {
          surface: 'process',
        })
      }
      if (quietIdleSamples.length < 5) {
        await onFinding('P1', 'quiet_window_cpu_samples_incomplete', `${quietIdleSamples.length}/5 idle samples`, {
          surface: 'process',
          samples: quietIdleSamples.map((sample) => sample.elapsedSec),
        })
      }
    }

    const findingCounts = { P0: 0, P1: 0, P2: 0 }
    for (const finding of findings) findingCounts[finding.severity] += 1
    const status =
      stoppedBySignal
        ? 'aborted'
        : findingCounts.P0 || findingCounts.P1
          ? 'failed'
          : config.qualificationRun
            ? 'qualified'
            : 'dry-run-passed'
    const summary = {
      schemaVersion: 1,
      runId: config.runId,
      status,
      startedAt: soakStartedAt,
      endedAt: new Date().toISOString(),
      elapsedSec: finalElapsedSec,
      qualificationRun: config.qualificationRun,
      stoppedBySignal,
      artifactHashStart,
      artifactHashEnd,
      artifactHashes: {
        html: { start: artifactHashStart, end: artifactHashEnd },
        packageLock: { start: packageLockHashStart, end: packageLockHashEnd },
        zip: { start: zipHashStart, end: zipHashEnd },
        harness: { start: harnessHashStart.aggregate, end: harnessHashEnd.aggregate },
      },
      progressHashes: {
        exportA: exported?.hash ?? null,
        exportB: exportedB.hash,
        finalBeforeReopen: finalBeforeReopen.hash,
        afterReopen: afterReopen.hash,
      },
      probes: {
        total: probes.length,
        healthy: probes.filter((probe) => probe.healthy).length,
        file: primaryProbes.length,
        localhost: probes.filter((probe) => probe.surface === 'localhost').length,
      },
      interactions: {
        total: interactions.length,
        passed: interactions.filter((interaction) => interaction.pass !== false).length,
        p95Ms,
        p99Ms,
      },
      capacityBudget: {
        configured: { ...manifest.capacityBudget },
        actual: answerBudget,
      },
      processMetrics: {
        samples: processSamples.length,
        idleEligible: processSamples.filter((sample) => sample.idleEligible).length,
        idleCpuThresholdPercentOfOneCore: THRESHOLDS.idleChromeCpuPercentOfOneCore,
        idleCpuLongestConsecutiveHighMinutes: idleCpuGate.maxHighSamples,
        quietWindowActualSec,
        quietWindowIdleSamples: processSamples.filter(
          (sample) => sample.idleEligible && sample.elapsedSec >= scaledSecond(7_560, config.durationSec),
        ).length,
        rendererRssMaxBytes: processSamples.length
          ? Math.max(...processSamples.map((sample) => sample.aggregate.rendererRssMaxBytes))
          : null,
        rendererRssThresholdBytes: THRESHOLDS.rendererRssBytes,
        rendererRssRequiredConsecutiveMinuteSamples: THRESHOLDS.rendererRssSustainedMinuteSamples,
        rendererRssLongestConsecutiveMinuteSamples: rendererRssGate.longestConsecutiveMinuteSamples,
        rendererRssTransientFindingRecorded: rendererRssGate.transientFindingRecorded,
        rendererRssSevereFindingRecorded: rendererRssGate.severeFindingRecorded,
        rendererRssSevereReason: rendererRssGate.severeReason,
        rendererRssHighSamples: rendererRssGate.highSamples,
        rapidBurstSamples: processSamples
          .filter((sample) => sample.sampleReason?.startsWith('rapid-burst-'))
          .map((sample) => ({
            timestamp: sample.timestamp,
            elapsedSec: sample.elapsedSec,
            sampleReason: sample.sampleReason,
            rendererRssMaxBytes: sample.aggregate.rendererRssMaxBytes,
          })),
      },
      backgroundPause: backgroundEvidence,
      continuity,
      afterGcHeap: {
        samples: afterGcSamples.length,
        analysis: afterGcAnalysis,
      },
      findings: findingCounts,
      findingList: findings,
      thresholds: THRESHOLDS,
    }
    manifest.status = status
    manifest.soakEndedAt = summary.endedAt
    manifest.elapsedMonotonicMs = finalElapsedSec * 1_000
    manifest.hashes.artifactEnd = artifactHashEnd
    manifest.capacityBudget.actual = answerBudget
    manifest.quietWindow = {
      referenceStartSec: 7_500,
      actualStartElapsedSec: quietWindowStartedAtElapsedSec,
      actualEndElapsedSec: elapsedSec,
      actualSec: quietWindowActualSec,
      finalProcessSampleBeforeUi: true,
      idleCpuLongestConsecutiveHighMinutes: idleCpuGate.maxHighSamples,
    }
    manifest.continuity = continuity
    manifest.backgroundPause = backgroundEvidence
    manifest.progressHashes = summary.progressHashes
    await Promise.all([
      io.writeJson('summary.json', summary),
      io.writeText('summary.md', markdownSummary(summary)),
      io.writeJson('run-manifest.json', manifest),
    ])
    await io.flush()
    console.log(JSON.stringify({ status, runId: config.runId, evidence: io.runDir, findings: findingCounts }, null, 2))
    process.exitCode = status === 'qualified' || status === 'dry-run-passed' ? 0 : 1
  } catch (error) {
    const failure = {
      timestamp: new Date().toISOString(),
      kind: 'runner-error',
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : null,
    }
    console.error(failure.message)
    await io.appendJsonl('console.jsonl', failure)
    manifest.status = 'infrastructure-error'
    manifest.endedAt = failure.timestamp
    manifest.error = failure
    await io.writeJson('run-manifest.json', manifest)
    await io.writeJson('summary.json', {
      schemaVersion: 1,
      runId: config.runId,
      status: 'infrastructure-error',
      error: failure,
      findings,
    })
    await io.flush()
    console.error(`证据目录：${io.runDir}`)
    process.exitCode = 2
  } finally {
    if (runtime?.context) await runtime.context.close().catch(() => {})
    if (staticServer) await staticServer.close().catch(() => {})
    await io.flush().catch(() => {})
  }
}

await main()
