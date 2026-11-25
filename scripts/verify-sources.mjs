#!/usr/bin/env node
/**
 * 核验内容来源。
 *
 * 为什么需要真实浏览器：市政府门户的「历史沿革」「市情概况」页面走的是
 * `col/colXXXX` 这种栏目页，正文由前端异步加载。curl 拿到的 HTTP 200
 * 只是一段空壳，里面没有任何正文——但搜索引擎能索引到渲染后的内容。
 * 用 curl 核验会得到「页面有事实」的假象，用浏览器才能验到真东西。
 *
 * 这一步是「绝不编造来源」的兜底：每个被引用的 URL 都必须真的能打开，
 * 而且页面上必须真的写着我们引用的那些话（content.sources[].keywords）。
 * 页面改了、话被删了，这一关就过不去。
 *
 * 用法：node scripts/verify-sources.mjs [--json]
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')

function findChromium() {
  const cacheRoot = path.join(process.env.HOME ?? '', 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cacheRoot)) throw new Error('未找到 playwright 浏览器缓存目录')
  const candidates = readdirSync(cacheRoot)
    .filter((name) => name.startsWith('chromium-'))
    .sort()
    .reverse()
  for (const candidate of candidates) {
    const executable = path.join(
      cacheRoot,
      candidate,
      'chrome-mac-arm64',
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    )
    if (existsSync(executable)) return executable
  }
  throw new Error('未找到可用的 Chromium')
}

// 汇总所有内容条目引用到的来源
const sources = new Map()
for (const file of readdirSync(contentDir)) {
  if (!file.endsWith('.json')) continue
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  for (const entry of parsed.entries ?? []) {
    for (const source of entry.content?.sources ?? []) {
      if (!source.url) continue
      if (!sources.has(source.url)) {
        sources.set(source.url, { url: source.url, note: source.note ?? '', keywords: new Set(), units: [] })
      }
      const record = sources.get(source.url)
      for (const keyword of source.keywords ?? []) record.keywords.add(keyword)
      record.units.push(entry.id)
    }
  }
}

if (!sources.size) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: '内容库没有引用任何来源' }))
  process.exit(0)
}

const asJson = process.argv.includes('--json')
const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  locale: 'zh-CN',
})

const results = []

for (const source of sources.values()) {
  const page = await context.newPage()
  const problems = []
  let text = ''
  try {
    const response = await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    if (!response || response.status() >= 400) {
      problems.push(`HTTP ${response ? response.status() : '无响应'}`)
    } else {
      // 栏目页正文异步加载。等到关键词出现为止，比固定等待更可靠。
      const keywords = [...source.keywords]
      try {
        await page.waitForFunction(
          (needles) => {
            const body = document.body?.innerText ?? ''
            return needles.length === 0 || needles.every((needle) => body.includes(needle))
          },
          keywords,
          { timeout: 20000 },
        )
      } catch {
        // 超时后仍读一次正文，看看到底缺哪句。
      }
      text = await page.evaluate(() => document.body?.innerText ?? '')
      for (const keyword of keywords) {
        if (!text.includes(keyword)) problems.push(`页面未见「${keyword}」`)
      }
    }
  } catch (error) {
    problems.push(`打开失败：${error.message}`)
  } finally {
    await page.close()
  }

  results.push({
    url: source.url,
    note: source.note,
    keywords: [...source.keywords],
    units: [...new Set(source.units)],
    ok: problems.length === 0,
    problems,
    chars: text.length,
  })
  process.stdout.write(
    problems.length === 0
      ? `✓ ${source.note || source.url}（${[...source.keywords].length} 处原文，${text.length} 字符）\n`
      : `✗ ${source.note || source.url}：${problems.join('；')}\n`,
  )
}

await context.close()
await browser.close()

const failed = results.filter((result) => !result.ok)
if (asJson) {
  console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2))
} else {
  console.log(`\n来源核验：${results.length - failed.length}/${results.length} 个来源通过`)
}
if (failed.length) process.exitCode = 1
