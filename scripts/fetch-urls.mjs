#!/usr/bin/env node
/**
 * 批量探测候选来源页，并把正文缓存到 work/source-cache/。
 *
 * 与 scripts/verify-sources.mjs 使用完全一致的浏览器配置（默认 headless、
 * 不设 UA），只有这种配置能打开的页面才能当来源。抓到的正文落到缓存里，
 * 供写内容时逐句引用，也供 scripts/audit-claims.mjs 复核。
 *
 * 用法：
 *   node scripts/fetch-urls.mjs work/urls-batch.txt
 *
 * 输入文件每行一条 URL，可用「#」后写备注（备注不参与抓取）。
 * 已存在且长度足够的缓存会跳过，需要重抓请先删除对应缓存文件。
 */

import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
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

const listFile = process.argv[2]
if (!listFile) {
  console.error('用法：node scripts/fetch-urls.mjs <url 清单文件>')
  process.exit(1)
}

const force = process.argv.includes('--force')
const urls = readFileSync(path.resolve(projectRoot, listFile), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => line.split('#')[0].trim())

function cachePath(url) {
  const slug = url.replace(/[^a-z0-9]+/gi, '_').slice(-120)
  return path.join(cacheDir, `${slug}.txt`)
}

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })

let ok = 0
let bad = 0
for (const url of urls) {
  const target = cachePath(url)
  if (!force && existsSync(target) && readFileSync(target, 'utf8').length > 300) {
    console.log(`= ${url.slice(0, 76)} （已有缓存）`)
    ok += 1
    continue
  }
  const page = await context.newPage()
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    const status = response?.status()
    await page.waitForTimeout(3000)
    // 往下滚一遍，逼出懒加载的正文
    await page.evaluate(async () => {
      const step = window.innerHeight * 0.8
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y)
        await new Promise((r) => setTimeout(r, 400))
      }
      window.scrollTo(0, 0)
    })
    await page.waitForTimeout(2000)
    const text = await page.evaluate(() => document.body?.innerText ?? '')
    const blocked = /疑似攻击行为|Method Not Allowed|安全防护|请开启JavaScript|Access Denied/i.test(text.slice(0, 600))
    if (status && status >= 400) {
      console.log(`✗ ${String(status).padEnd(4)} ${url.slice(0, 72)} （HTTP ${status}）`)
      bad += 1
    } else if (blocked) {
      console.log(`⛔ ${String(status).padEnd(4)} ${url.slice(0, 72)} （疑似被拦截，${text.length} 字符）`)
      bad += 1
    } else {
      writeFileSync(target, text, 'utf8')
      console.log(`✓ ${String(text.length).padStart(6)} ${url.slice(0, 72)}`)
      ok += 1
    }
  } catch (error) {
    console.log(`✗ ERR  ${url.slice(0, 72)}  ${error.message.slice(0, 50)}`)
    bad += 1
  } finally {
    await page.close()
  }
  await new Promise((r) => setTimeout(r, 1200))
}

await context.close()
await browser.close()
console.log(`\n可用 ${ok} 条，不可用 ${bad} 条`)
