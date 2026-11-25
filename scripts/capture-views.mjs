#!/usr/bin/env node
/**
 * 截取界面各主要视图，用于人工审计与改造前后对比。
 *
 * 用法：node scripts/capture-views.mjs [输出目录]
 */

import { chromium } from 'playwright-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const htmlPath = path.join(projectRoot, 'dist', 'index.html')
const outputDir = path.resolve(process.argv[2] || path.join(projectRoot, 'work', 'views'))

function resolveChromiumExecutable() {
  const cacheRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cacheRoot)) return undefined
  const candidates = readdirSync(cacheRoot)
    .filter((name) => name.startsWith('chromium-'))
    .sort()
    .reverse()
  for (const name of candidates) {
    const executable = path.join(
      cacheRoot, name, 'chrome-mac-arm64',
      'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing',
    )
    if (existsSync(executable)) return executable
  }
  return undefined
}

if (!existsSync(htmlPath)) {
  console.error('未找到 dist/index.html，请先执行 npm run build。')
  process.exit(1)
}

mkdirSync(outputDir, { recursive: true })

const browser = await chromium.launch({
  headless: true,
  executablePath: resolveChromiumExecutable(),
})
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
})
const page = await context.newPage()
await page.goto(`file://${htmlPath}`, { waitUntil: 'load' })
await page.waitForSelector('.app-shell', { timeout: 15_000 })
await page.waitForTimeout(900)

const views = [
  { name: '01-today', nav: null },
  { name: '02-atlas', nav: '全国图谱' },
  { name: '03-mistakes', nav: '错题' },
  { name: '04-progress', nav: '进度' },
]

const captured = []

for (const view of views) {
  if (view.nav) {
    const button = page.locator('.topnav button', { hasText: view.nav })
    if (await button.count()) {
      await button.first().click()
      await page.waitForTimeout(700)
    }
  }
  const file = path.join(outputDir, `${view.name}.png`)
  await page.screenshot({ path: file })
  captured.push(file)
}

// 移动端视口
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
})
const mobilePage = await mobile.newPage()
await mobilePage.goto(`file://${htmlPath}`, { waitUntil: 'load' })
await mobilePage.waitForSelector('.app-shell', { timeout: 15_000 })
await mobilePage.waitForTimeout(900)
await mobilePage.screenshot({ path: path.join(outputDir, '05-mobile.png') })
captured.push(path.join(outputDir, '05-mobile.png'))

await browser.close()
console.log(JSON.stringify({ ok: true, captured }, null, 2))
