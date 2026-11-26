#!/usr/bin/env node
/**
 * 列出一个页面里的链接，用来顺着官网栏目往下找各市页面。
 *
 * 官网首页的链接大多挂在栏目页（col/colXXXX）上，人工点开找太慢。
 * 这个脚本把链接连同锚文本打印出来，锚文本还能顺带告诉我们该去哪个栏目。
 *
 * 用法：
 *   node scripts/list-links.mjs <url> [过滤关键字] [最大条数]
 */

import { readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function findChromium() {
  const cacheRoot = path.join(process.env.HOME ?? '', 'Library', 'Caches', 'ms-playwright')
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

const url = process.argv[2]
if (!url) {
  console.error('用法：node scripts/list-links.mjs <url> [过滤关键字] [最大条数]')
  process.exit(1)
}
const filter = process.argv[3] ?? ''
const limit = Number(process.argv[4] ?? 200)

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
const page = await context.newPage()
let links = []
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await page.waitForTimeout(3000)
  links = await page.evaluate(() =>
    [...document.querySelectorAll('a')]
      .map((a) => ({ href: a.href, text: (a.innerText || a.textContent || '').trim().replace(/\s+/g, ' ') }))
      .filter((l) => l.href && /^https?:/.test(l.href)),
  )
} catch (error) {
  console.error(`打开失败：${error.message}`)
}

const seen = new Set()
let count = 0
for (const link of links) {
  if (filter && !link.href.includes(filter) && !link.text.includes(filter)) continue
  if (seen.has(link.href)) continue
  seen.add(link.href)
  console.log(`${link.text.slice(0, 40).padEnd(42)} ${link.href}`)
  count += 1
  if (count >= limit) break
}
console.log(`\n共 ${count} 条链接（页面总链接 ${links.length} 条）`)

await context.close()
await browser.close()
