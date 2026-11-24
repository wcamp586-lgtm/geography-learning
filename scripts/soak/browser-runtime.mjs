import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

import { canonicalJson, sha256Text } from './io.mjs'
import { validateProgress } from './invariants.mjs'

const require = createRequire(import.meta.url)

export function loadPlaywright(explicitModule = '') {
  const candidates = [explicitModule, 'playwright-core', 'playwright'].filter(Boolean)
  const failures = []
  for (const candidate of candidates) {
    try {
      const loaded = require(candidate)
      if (loaded?.chromium) return { chromium: loaded.chromium, source: candidate }
      failures.push(`${candidate}: 没有 chromium 导出`)
    } catch (error) {
      failures.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const detail = failures.length ? `\n尝试结果：\n- ${failures.join('\n- ')}` : ''
  throw new Error(
    `未找到 playwright-core/playwright。请执行 npm.cmd install --save-dev playwright-core；它只安装驱动，不下载浏览器。${detail}`,
  )
}

export function locateBrowser(explicitPath = '') {
  const candidates = [
    explicitPath,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) {
    throw new Error(
      `未找到本机 Chrome/Edge。请用 --browser 指定可执行文件。已检查：\n- ${candidates.join('\n- ')}`,
    )
  }
  return found
}

export async function startStaticServer(artifactPath) {
  const artifact = await readFile(artifactPath)
  const server = createServer((request, response) => {
    if (request.url === '/' || request.url === '/index.html') {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': artifact.length,
      })
      response.end(artifact)
      return
    }
    // Chromium requests a favicon even when the single-file artifact does not
    // declare one.  Keep the artifact response byte-exact while making that
    // browser-generated auxiliary request intentionally empty instead of a
    // product-looking 404 console error.
    if (request.url === '/favicon.ico') {
      response.writeHead(204, { 'Cache-Control': 'no-store' })
      response.end()
      return
    }
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('not found')
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : null
  if (!port) throw new Error('无法取得本地对照服务端口')
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  }
}

function launchOptions(config) {
  return {
    executablePath: config.browserExecutable,
    headless: !config.headed,
    acceptDownloads: true,
    viewport: { width: 1_536, height: 1_024 },
    args: [
      '--allow-file-access-from-files',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-sync',
      '--enable-precise-memory-info',
      '--no-default-browser-check',
      '--no-first-run',
    ],
  }
}

export async function launchPrimaryRuntime(chromium, config, io, onFinding) {
  const context = await chromium.launchPersistentContext(
    io.path('profile-primary'),
    launchOptions(config),
  )
  context.setDefaultTimeout(12_000)
  const pages = context.pages()
  const primaryPage = pages[0] ?? (await context.newPage())
  const contrastPage = await context.newPage()
  const primaryCdp = await context.newCDPSession(primaryPage)
  const contrastCdp = await context.newCDPSession(contrastPage)
  const browser = context.browser()
  const browserCdp = browser?.newBrowserCDPSession
    ? await browser.newBrowserCDPSession()
    : null
  await Promise.all([
    primaryCdp.send('Performance.enable'),
    contrastCdp.send('Performance.enable'),
  ])
  attachTelemetry(primaryPage, 'file', io, onFinding)
  attachTelemetry(contrastPage, 'localhost', io, onFinding)
  return { context, primaryPage, contrastPage, primaryCdp, contrastCdp, browserCdp }
}

export async function launchFaultRuntime(chromium, config, io, onFinding) {
  const browser = await launchIsolatedBrowser(chromium, config)
  const isolated = await createIsolatedPage(browser, config, io, onFinding, 'fault-isolated')
  return { browser, ...isolated }
}

export async function launchIsolatedBrowser(chromium, config) {
  return chromium.launch({
    executablePath: config.browserExecutable,
    headless: !config.headed,
    args: launchOptions(config).args,
  })
}

export async function createIsolatedPage(browser, config, io, onFinding, surface) {
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1_280, height: 800 },
  })
  context.setDefaultTimeout(8_000)
  const page = await context.newPage()
  attachTelemetry(page, surface, io, onFinding)
  return { context, page }
}

export async function navigateAndMeasure(page, url) {
  const started = performance.now()
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  await page.locator('main').first().waitFor({ state: 'visible', timeout: 15_000 })
  await page.waitForTimeout(250)
  return performance.now() - started
}

export function fileUrl(artifactPath) {
  return pathToFileURL(artifactPath).href
}

export function attachTelemetry(page, surface, io, onFinding) {
  page.on('console', (message) => {
    const event = {
      timestamp: new Date().toISOString(),
      surface,
      kind: 'console',
      level: message.type(),
      text: message.text(),
    }
    void io.appendJsonl('console.jsonl', event)
    if (message.type() === 'error') {
      void onFinding('P0', 'console_error', `${surface}: ${message.text()}`, event)
    } else if (message.type() === 'warning' || message.type() === 'warn') {
      void onFinding('P2', 'console_warning', `${surface}: ${message.text()}`, event)
    }
  })
  page.on('pageerror', (error) => {
    const event = {
      timestamp: new Date().toISOString(),
      surface,
      kind: 'pageerror',
      message: error.message,
      stack: error.stack,
    }
    void io.appendJsonl('console.jsonl', event)
    void onFinding('P0', 'page_error', `${surface}: ${error.message}`, event)
  })
  page.on('requestfailed', (request) => {
    const event = {
      timestamp: new Date().toISOString(),
      surface,
      kind: 'requestfailed',
      url: request.url(),
      method: request.method(),
      failure: request.failure()?.errorText ?? 'unknown',
    }
    void io.appendJsonl('console.jsonl', event)
    void onFinding('P1', 'request_failed', `${surface}: ${event.url}`, event)
  })
}

function metricMap(result) {
  return new Map(result.metrics.map((metric) => [metric.name, metric.value]))
}

export async function captureProbe({ page, cdp, surface, phase, elapsedSec, catalog }) {
  let dom
  let cdpMetrics
  let probeError = null
  try {
    ;[dom, cdpMetrics] = await Promise.all([
      page.evaluate((storageKeys) => {
        let progressRaw = null
        let progressKey = null
        const progressSlots = []
        let storageError = null
        try {
          for (const key of storageKeys) {
            const candidate = window.localStorage.getItem(key)
            if (candidate !== null) progressSlots.push({ key, raw: candidate })
          }
        } catch (error) {
          storageError = error instanceof Error ? error.message : String(error)
        }
        const root = document.getElementById('root')
        const bodyText = document.body?.innerText ?? ''
        const memory = performance.memory
        return {
          readyState: document.readyState,
          title: document.title,
          url: location.href,
          mainCount: document.querySelectorAll('main').length,
          rootChildren: root?.childElementCount ?? 0,
          bodyTextLength: bodyText.trim().length,
          domNodes: document.getElementsByTagName('*').length,
          svgPaths: document.querySelectorAll('svg path').length,
          bodyScrollWidth: document.body?.scrollWidth ?? 0,
          viewportWidth: document.documentElement.clientWidth,
          progressRaw,
          progressKey,
          progressSlots,
          storageError,
          heapUsedBytes: memory?.usedJSHeapSize ?? null,
          heapTotalBytes: memory?.totalJSHeapSize ?? null,
        }
      }, [
        'jingweiji.progress.v2.candidate',
        'jingweiji.progress.v2',
        'jingweiji.progress.v2.backup',
        'jingweiji.progress.v1',
      ]),
      cdp.send('Performance.getMetrics'),
    ])
  } catch (error) {
    probeError = error instanceof Error ? error.message : String(error)
    dom = {
      readyState: 'unknown',
      title: '',
      url: page.url(),
      mainCount: 0,
      rootChildren: 0,
      bodyTextLength: 0,
      domNodes: 0,
      svgPaths: 0,
      bodyScrollWidth: 0,
      viewportWidth: 0,
      progressRaw: null,
      progressKey: null,
      progressSlots: [],
      storageError: probeError,
      heapUsedBytes: null,
      heapTotalBytes: null,
    }
    cdpMetrics = { metrics: [] }
  }
  const metrics = metricMap(cdpMetrics)
  let progress = null
  let progressParseError = null
  let validation = null
  const slotDiagnostics = []
  for (const slot of dom.progressSlots ?? []) {
    try {
      const candidate = JSON.parse(slot.raw)
      const candidateValidation = validateProgress(candidate, catalog)
      slotDiagnostics.push({
        key: slot.key,
        bytes: Buffer.byteLength(slot.raw, 'utf8'),
        valid: candidateValidation.valid,
        errors: candidateValidation.errors,
      })
      if (!progress && candidateValidation.valid) {
        progress = candidate
        validation = candidateValidation
        dom.progressRaw = slot.raw
        dom.progressKey = slot.key
      }
    } catch (error) {
      progressParseError = error instanceof Error ? error.message : String(error)
      slotDiagnostics.push({
        key: slot.key,
        bytes: Buffer.byteLength(slot.raw, 'utf8'),
        valid: false,
        errors: [progressParseError],
      })
    }
  }
  validation = progress
    ? validation ?? validateProgress(progress, catalog)
    : { valid: false, errors: [progressParseError ?? dom.storageError ?? 'localStorage没有进度'], warnings: [], stats: {} }
  const healthy =
    !probeError &&
    ['interactive', 'complete'].includes(dom.readyState) &&
    dom.title.includes('经纬记') &&
    dom.mainCount === 1 &&
    dom.rootChildren > 0 &&
    dom.bodyTextLength > 50
  const healthReason = healthy
    ? 'ok'
    : probeError ??
      `ready=${dom.readyState} title=${dom.title} main=${dom.mainCount} root=${dom.rootChildren} text=${dom.bodyTextLength}`
  const canonical = progress ? canonicalJson(progress) : ''

  return {
    timestamp: new Date().toISOString(),
    elapsedSec: Number(elapsedSec.toFixed(3)),
    surface,
    phase,
    readyState: dom.readyState,
    url: dom.url,
    title: dom.title,
    healthy,
    healthReason,
    domNodes: dom.domNodes,
    svgPaths: dom.svgPaths,
    bodyScrollWidth: dom.bodyScrollWidth,
    viewportWidth: dom.viewportWidth,
    // Quota pressure comes from every A/B slot, not just the active snapshot.
    storageBytes: (dom.progressSlots ?? []).reduce(
      (total, slot) => total + Buffer.byteLength(slot.raw, 'utf8'),
      0,
    ),
    activeStorageBytes: dom.progressRaw ? Buffer.byteLength(dom.progressRaw, 'utf8') : 0,
    storageKey: dom.progressKey,
    storageSlots: slotDiagnostics,
    stateHash: canonical ? sha256Text(canonical) : null,
    progressValid: validation.valid,
    progressErrors: validation.errors,
    progressWarnings: validation.warnings,
    progressStats: validation.stats,
    heapUsedBytes: dom.heapUsedBytes ?? metrics.get('JSHeapUsedSize') ?? null,
    heapTotalBytes: dom.heapTotalBytes ?? metrics.get('JSHeapTotalSize') ?? null,
    documents: metrics.get('Documents') ?? null,
    nodes: metrics.get('Nodes') ?? null,
    layoutCount: metrics.get('LayoutCount') ?? null,
    recalcStyleCount: metrics.get('RecalcStyleCount') ?? null,
    taskDurationSec: metrics.get('TaskDuration') ?? null,
  }
}

export async function captureAfterGcHeap({ page, cdp, label, elapsedSec, runtimeGeneration }) {
  await cdp.send('HeapProfiler.enable')
  await cdp.send('HeapProfiler.collectGarbage')
  const heap = await cdp.send('Runtime.getHeapUsage')
  return {
    timestamp: new Date().toISOString(),
    elapsedSec: Number(elapsedSec.toFixed(3)),
    label,
    runtimeGeneration,
    url: page.url(),
    usedSize: heap.usedSize,
    totalSize: heap.totalSize,
    embedderHeapUsedSize: heap.embedderHeapUsedSize ?? null,
    backingStorageSize: heap.backingStorageSize ?? null,
  }
}

export async function browserVersion(cdp, page) {
  try {
    const version = await cdp.send('Browser.getVersion')
    return version
  } catch {
    return { userAgent: await page.evaluate(() => navigator.userAgent) }
  }
}
