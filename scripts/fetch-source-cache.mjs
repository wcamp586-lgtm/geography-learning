#!/usr/bin/env node
/**
 * 抓取来源页正文，缓存到 work/source-cache/。
 *
 * 用与 scripts/verify-sources.mjs 完全一致的浏览器配置（默认 headless、
 * 不设 UA），保证缓存里的正文就是核验脚本能读到的正文。
 * 抓不到就留空 —— 审计脚本会据此把该来源标为 noPage，不当成已核验。
 */

import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const cacheDir = path.join(projectRoot, 'work', 'source-cache')
if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true })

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

import { readdirSync } from 'node:fs'

const only = process.argv[2] ?? 'anhui-shanghai.json'
const parsed = JSON.parse(readFileSync(path.join(contentDir, only), 'utf8'))
const urls = []
for (const entry of parsed.entries ?? []) {
  for (const source of entry.content?.sources ?? []) {
    if (!urls.includes(source.url)) urls.push(source.url)
  }
}

// 本轮新找到的官方页：各市自有门户与上海各区页。
// 逐批追加，便于在正文改完后一次性刷新缓存。
const EXTRA = [
  'https://www.bengbu.gov.cn/zjbb/csgk/index.html',
  'https://www.huainan.gov.cn/zjhn/hngk/index.html',
  'https://www.mas.gov.cn/mlsc/csgk/masjj/index.html',
  'https://www.mas.gov.cn/zxzx/zwyw/21387281.html',
  'https://www.huaibei.gov.cn/ljhb/zrdl/57201591.html',
  'https://www.fy.gov.cn/Content/show/1076135.html',
  'https://www.luan.gov.cn/zjla/lasq/lsp/index.html',
  'https://szda.chuzhou.gov.cn/fzcz/czgk/index.html',
  'https://chizhou.gov.cn/News/show/702299.html',
  'https://www.shanghai.gov.cn/huangpu/index.html',
  'https://english.shanghai.gov.cn/en-%20PlacestoGo/index_2.html',
  'https://www.shanghai.gov.cn/chongming/index.html',
]
for (const url of EXTRA) {
  if (!urls.includes(url)) urls.push(url)
}

function cachePath(url) {
  const slug = url.replace(/[^a-z0-9]+/gi, '_').slice(-120)
  return path.join(cacheDir, `${slug}.txt`)
}

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })

for (const url of urls) {
  const target = cachePath(url)
  if (existsSync(target) && readFileSync(target, 'utf8').length > 300) {
    console.log(`= ${url.slice(0, 78)} （已有缓存）`)
    continue
  }
  const page = await context.newPage()
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    const status = response?.status()
    await page.waitForTimeout(3500)
    const text = await page.evaluate(() => document.body?.innerText ?? '')
    if (status && status >= 400) {
      console.log(`✗ ${String(status).padEnd(4)} ${url.slice(0, 74)} （HTTP ${status}）`)
    } else {
      writeFileSync(target, text, 'utf8')
      console.log(`✓ ${String(text.length).padStart(6)} ${url.slice(0, 74)}`)
    }
  } catch (error) {
    console.log(`✗ ERR  ${url.slice(0, 74)}  ${error.message.slice(0, 40)}`)
  } finally {
    await page.close()
  }
  await new Promise((r) => setTimeout(r, 1200))
}

await context.close()
await browser.close()
