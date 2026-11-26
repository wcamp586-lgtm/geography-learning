#!/usr/bin/env node
/**
 * 源页可达性前置检查。
 *
 * 目的：在大规模铺开内容之前，先把候选来源页「能不能用」摸清楚，
 * 避免写完内容才发现源页打不开、只有 http 可用、或被 WAF 拦截，返工成本极高。
 *
 * 为什么默认用纯 HTTP 而不是浏览器：
 *   HTTP 探测快、并发高、不吃资源，适合做前置筛查。但它只能回答
 *   「服务器有没有回我」，回答不了「页面上有没有正文」——本项目的
 *   市政府门户大量使用 col/colXXXX 异步加载栏目，正文是前端渲染的，
 *   HTTP 200 的响应里往往只有空壳。浏览器渲染才是本项目认定的
 *   「可用」标准（见 scripts/verify-sources.mjs）。
 *   所以本脚本默认给 HTTP 结论，另提供 --browser 复核开关，
 *   两者的差集就是「HTTP 说可用、实际不可用」的假阳性名单。
 *
 * 用法：
 *   node scripts/check-source-accessibility.mjs --candidates work/candidates.tsv
 *   node scripts/check-source-accessibility.mjs --from-content shandong.json fujian.json
 *   node scripts/check-source-accessibility.mjs --candidates f.txt --browser --out docs/x.json
 *
 * 选项：
 *   --candidates <file>   候选清单，TSV：名称<TAB>URL（同名可多行）
 *   --from-content <f..>  从内容库已记录的来源 URL 反推候选
 *   --out <file>           报告输出路径（默认 work/source-accessibility-report.json）
 *   --browser              追加真实浏览器渲染核验
 *   --force                忽略缓存，全部重探
 *   --timeout <ms>         单次请求超时，默认 10000
 *   --concurrency <n>      并发数，默认 5
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const workDir = path.join(projectRoot, 'work')
if (!existsSync(workDir)) mkdirSync(workDir, { recursive: true })

// ── 参数解析 ────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const opt = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const candidatesFile = opt('--candidates')
const fromContent = (opt('--from-content', '') || '').split(',').filter(Boolean)
const outFile = opt('--out', path.join(workDir, 'source-accessibility-report.json'))
const cacheFile = path.join(workDir, 'source-accessibility-cache.json')
const logFile = path.join(workDir, 'source-check.log')
const issuesFile = path.join(workDir, 'issues.json')
const timeoutMs = Number(opt('--timeout', 10000))
const concurrency = Number(opt('--concurrency', 5))
const useBrowser = flag('--browser')
const force = flag('--force')

if (!candidatesFile && !fromContent.length) {
  console.error('用法：node scripts/check-source-accessibility.mjs --candidates <file> | --from-content <file,...>')
  process.exit(1)
}

// ── 候选清单 ────────────────────────────────────────────────────────────────
/** @type {{name: string, url: string, from: string}[]} */
const candidates = []

if (candidatesFile) {
  const lines = readFileSync(path.resolve(projectRoot, candidatesFile), 'utf8').split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const [name, url] = trimmed.split('\t').map((s) => s.trim())
    if (!name || !url) continue
    candidates.push({ name, url, from: candidatesFile })
  }
}

// 内容库里的 id 换成人读得懂的地名
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const nameById = new Map([
  ...regions.provinces.map((p) => [p.id, p.name]),
  ...regions.regions.map((r) => [r.id, r.name]),
])
for (const file of fromContent) {
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  for (const entry of parsed.entries ?? []) {
    for (const source of entry.content?.sources ?? []) {
      candidates.push({ name: nameById.get(entry.id) ?? entry.id, url: source.url, from: file })
    }
  }
}

// 同一 URL 只探一次
const seen = new Set()
const unique = candidates.filter((c) => {
  if (seen.has(c.url)) return false
  seen.add(c.url)
  return true
})

// ── 日志 ────────────────────────────────────────────────────────────────────
const logLines = []
const log = (line) => {
  logLines.push(line)
  console.log(line)
}

// ── HTTP 探测 ───────────────────────────────────────────────────────────────
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 一次 HTTP 探测，返回状态、耗时、正文长度。 */
async function probe(url) {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    })
    const body = await response.text()
    return {
      status: response.status,
      ok: response.ok,
      protocol: url.startsWith('https') ? 'https' : 'http',
      responseTime: Date.now() - started,
      contentLength: body.length,
      title: (body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '').trim().slice(0, 60),
      error: null,
    }
  } catch (error) {
    const message = error?.message ?? String(error)
    return {
      status: 0,
      ok: false,
      protocol: url.startsWith('https') ? 'https' : 'http',
      responseTime: Date.now() - started,
      contentLength: 0,
      title: '',
      error: /abort|timeout/i.test(message) ? 'timeout' : message.slice(0, 120),
    }
  } finally {
    clearTimeout(timer)
  }
}

/** 先试 https，再试 http。 */
async function probeBoth(url) {
  const httpsUrl = url.replace(/^http:/, 'https:')
  const httpUrl = url.replace(/^https:/, 'http:')
  const first = await probe(httpsUrl)
  if (first.ok) return { chosen: httpsUrl, ...first, httpsTried: true, httpTried: false }
  const second = await probe(httpUrl)
  if (second.ok) return { chosen: httpUrl, ...second, httpsTried: true, httpTried: true }
  return {
    chosen: null,
    status: first.status || second.status,
    ok: false,
    protocol: null,
    responseTime: Math.max(first.responseTime, second.responseTime),
    contentLength: Math.max(first.contentLength, second.contentLength),
    title: first.title || second.title,
    error: first.error === 'timeout' || second.error === 'timeout' ? 'timeout' : second.error || first.error,
    httpsError: first.error,
    httpError: second.error,
    httpsTried: true,
    httpTried: true,
  }
}

// ── 浏览器渲染核验（可选） ─────────────────────────────────────────────────
async function renderCheck(urls) {
  const { chromium } = await import('playwright-core')
  const cacheRoot = path.join(process.env.HOME ?? '', 'Library', 'Caches', 'ms-playwright')
  const candidates = readdirSync(cacheRoot).filter((n) => n.startsWith('chromium-')).sort().reverse()
  let executablePath = null
  for (const c of candidates) {
    const exe = path.join(cacheRoot, c, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing')
    if (existsSync(exe)) { executablePath = exe; break }
  }
  if (!executablePath) throw new Error('未找到可用的 Chromium')

  const browser = await chromium.launch({ headless: true, executablePath })
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
  const results = new Map()
  for (const url of urls) {
    const page = await context.newPage()
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await page.waitForTimeout(3000)
      const text = await page.evaluate(() => document.body?.innerText ?? '')
      const blocked = /疑似攻击行为|Method Not Allowed|安全防护|Access Denied|your request has been intercepted/i.test(text.slice(0, 600))
      results.set(url, {
        status: response?.status() ?? 0,
        chars: text.length,
        blocked,
        ok: !blocked && text.length >= 500,
      })
    } catch (error) {
      results.set(url, { status: 0, chars: 0, blocked: false, ok: false, error: error.message.slice(0, 100) })
    } finally {
      await page.close()
    }
  }
  await context.close()
  await browser.close()
  return results
}

// ── 主流程 ──────────────────────────────────────────────────────────────────
const cache = existsSync(cacheFile) && !force ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {}
log(`[${new Date().toISOString()}] 候选 ${unique.length} 条（去重后），并发 ${concurrency}，超时 ${timeoutMs}ms`)

const results = new Map()
let cursor = 0
async function worker() {
  while (cursor < unique.length) {
    const candidate = unique[cursor++]
    const cached = cache[candidate.url]
    if (cached && !force) {
      results.set(candidate.url, cached)
      log(`= ${candidate.name}  ${candidate.url}  （用缓存）`)
      continue
    }
    const probeResult = await probeBoth(candidate.url)
    results.set(candidate.url, probeResult)
    cache[candidate.url] = probeResult
    if (probeResult.ok) {
      log(`✓ ${candidate.name}  ${probeResult.protocol}  状态 ${probeResult.status}  ${probeResult.responseTime}ms  ${probeResult.contentLength} 字符  ${candidate.url}`)
    } else if (probeResult.error === 'timeout') {
      log(`⏱ ${candidate.name}  超时  ${candidate.url}`)
    } else {
      log(`✗ ${candidate.name}  ${probeResult.error}  ${candidate.url}`)
    }
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, () => worker()))
writeFileSync(cacheFile, JSON.stringify(cache, null, 2), 'utf8')

// 可选：浏览器渲染复核
let renderResults = null
if (useBrowser) {
  const usable = [...results.values()].filter((r) => r.ok).map((r) => r.chosen)
  log(`[浏览器] 开始复核 ${usable.length} 个 HTTP 可达页面…`)
  renderResults = await renderCheck(usable)
  for (const [url, r] of renderResults) {
    log(`   ${r.ok ? '✓' : '✗'} ${url}  状态 ${r.status}  正文 ${r.chars} 字符${r.blocked ? '  ⛔被拦截' : ''}`)
  }
}

// ── 分类 ────────────────────────────────────────────────────────────────────
const byName = new Map()
for (const candidate of unique) {
  const record = results.get(candidate.url)
  if (!byName.has(candidate.name)) {
    byName.set(candidate.name, { name: candidate.name, urls: [], best: null, httpOk: false, httpOnly: false })
  }
  const entry = byName.get(candidate.name)
  entry.urls.push(candidate.url)
  if (record?.ok) {
    entry.httpOk = true
    if (record.protocol === 'http') entry.httpOnly = true
    if (!entry.best || record.contentLength > (entry.best.contentLength ?? 0)) {
      entry.best = { url: candidate.url, ...record }
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  mode: useBrowser ? 'http+browser' : 'http',
  candidateCount: unique.length,
  accessible: [],
  needsHttpFallback: [],
  needsAlternative: [],
  timeout: [],
  details: {},
}

for (const [, entry] of byName) {
  const best = entry.best
  const render = best && renderResults ? renderResults.get(best.url) : null
  const timeouted = entry.urls.some((u) => results.get(u)?.error === 'timeout')
  let bucket
  if (best) {
    bucket = entry.httpOnly ? 'needsHttpFallback' : 'accessible'
  } else if (timeouted) {
    bucket = 'timeout'
  } else {
    bucket = 'needsAlternative'
  }
  // 浏览器复核：HTTP 200 但渲染不出正文 → 降级为 needsAlternative
  if (render && !render.ok && bucket === 'accessible') bucket = 'needsAlternative'
  if (render && !render.ok && bucket === 'needsHttpFallback') bucket = 'needsAlternative'

  report[bucket].push(entry.name)
  report.details[entry.name] = {
    url: best?.url ?? entry.urls[0],
    status: best?.status ?? 0,
    protocol: best?.protocol ?? null,
    responseTime: best?.responseTime ?? null,
    contentLength: best?.contentLength ?? 0,
    httpOk: entry.httpOk,
    httpOnly: entry.httpOnly,
    render: render ?? null,
    allUrls: entry.urls,
    error: best ? null : (results.get(entry.urls[0])?.error ?? 'unknown'),
  }
}

report.falsePositives = useBrowser
  ? Object.entries(report.details)
      .filter(([, d]) => d.httpOk && d.render && !d.render.ok)
      .map(([name, d]) => ({ name, url: d.url, chars: d.render.chars, blocked: d.render.blocked }))
  : []

writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8')
writeFileSync(logFile, logLines.join('\n') + '\n', 'utf8')

// issues.json：需要人工决策的条目
const issues = []
for (const name of report.needsAlternative) {
  const d = report.details[name]
  issues.push({
    type: 'source-unreachable',
    name,
    urls: d.allUrls,
    error: d.error,
    render: d.render,
    note: 'HTTP 与浏览器均不可用，需另找官方替代来源',
  })
}
for (const name of report.timeout) {
  const d = report.details[name]
  issues.push({ type: 'source-timeout', name, urls: d.allUrls, error: d.error, note: '超时，可能是暂时性网络问题，重试后再判定' })
}
for (const fp of report.falsePositives) {
  issues.push({ type: 'http-false-positive', name: fp.name, url: fp.url, note: `HTTP 可达但浏览器渲染不出正文（${fp.chars} 字符${fp.blocked ? '，疑似被拦截' : ''}），不能当来源` })
}
writeFileSync(issuesFile, JSON.stringify(issues, null, 2), 'utf8')

log('')
log(`报告：${path.relative(projectRoot, outFile)}`)
log(`  可直接用（https）      ${report.accessible.length}`)
log(`  仅 http 可用          ${report.needsHttpFallback.length}`)
log(`  需另找替代源          ${report.needsAlternative.length}`)
log(`  超时                  ${report.timeout.length}`)
if (useBrowser) log(`  HTTP 假阳性（不可当来源）${report.falsePositives.length}`)
log(`问题清单：${path.relative(projectRoot, issuesFile)}（${issues.length} 条）`)
