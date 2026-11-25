#!/usr/bin/env node
/**
 * 验证县级训练在真实浏览器里可用。
 *
 * 阶段 1 的关键交付点：县级题目出的确实是县级单位，
 * 且地图上真的画出了县级轮廓——不是地级轮廓充数。
 */

import { chromium } from 'playwright-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const htmlPath = path.join(projectRoot, 'dist', 'index.html')
const outputDir = path.join(projectRoot, 'work', 'verify-county')
mkdirSync(outputDir, { recursive: true })

function resolveChromiumExecutable() {
  const cacheRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cacheRoot)) return undefined
  for (const name of readdirSync(cacheRoot).filter((n) => n.startsWith('chromium-')).sort().reverse()) {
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

const results = []
const browser = await chromium.launch({
  headless: true,
  executablePath: resolveChromiumExecutable(),
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})

await page.goto(`file://${htmlPath}`, { waitUntil: 'load' })
await page.waitForSelector('.app-shell', { timeout: 20_000 })
await page.waitForTimeout(1000)

// 1. 切到县级纵深
await page.locator('.level-switch button', { hasText: '县级纵深' }).click()
await page.waitForTimeout(900)

const levelButtons = await page.locator('.level-switch button').allTextContents()
const countyModes = await page.locator('.mode-tabs button').allTextContents()

// 2. 聚焦到具体地级市，验证地图画出县界
// 桌面与移动端各有一个同名选择器，取最后一个（桌面版）。
const citySelect = page.locator('select[aria-label="聚焦地级市"]').last()
const cityOptions = await citySelect.locator('option').allTextContents()
const hasCitySelector = cityOptions.length > 1

let mapPaths = 0
let mapTitle = ''
let questionTitle = ''
let countyNames = []

if (hasCitySelector) {
  // 选一个县较多的市（杭州 13 个区）
  const hangzhouIndex = cityOptions.findIndex((name) => name.includes('杭州'))
  const targetIndex = hangzhouIndex >= 0 ? hangzhouIndex : 1
  await citySelect.selectOption({ index: targetIndex })
  await page.waitForTimeout(1200)

  mapPaths = await page.locator('.atlas-map__detail .map-region').count()
  mapTitle = await page.locator('.atlas-map__topline strong').textContent()
  questionTitle = await page.locator('.question-panel h2').textContent()

  // 打开名称显示，读取实际渲染的县名
  const toggle = page.locator('.map-text-toggle')
  if (await toggle.count()) {
    await toggle.click()
    await page.waitForTimeout(600)
    countyNames = await page.locator('.atlas-map__detail .map-label').allTextContents()
  }
  await page.screenshot({ path: path.join(outputDir, 'county-map.png') })
}

// 3. 县级邻接题
let neighborOptions = 0
const neighborTab = page.locator('.mode-tabs button', { hasText: '邻接题' })
if (await neighborTab.count()) {
  await neighborTab.click()
  await page.waitForTimeout(900)
  neighborOptions = await page.locator('.answer-option').count()
  await page.screenshot({ path: path.join(outputDir, 'county-neighbor.png') })
}

await browser.close()

const checks = [
  { name: '县级层级可见', ok: levelButtons.includes('县级纵深'), detail: levelButtons.join('/') },
  { name: '县级模式不含车牌题', ok: !countyModes.some((m) => m.includes('车牌')), detail: countyModes.join('/') },
  { name: '可选择聚焦地级市', ok: hasCitySelector, detail: `${cityOptions.length} 个选项` },
  { name: '地图画出县级轮廓', ok: mapPaths >= 5, detail: `${mapPaths} 个轮廓` },
  { name: '地图标题为县级', ok: (mapTitle ?? '').includes('县'), detail: mapTitle },
  { name: '县级邻接题有选项', ok: neighborOptions === 4, detail: `${neighborOptions} 个选项` },
  { name: '无运行时错误', ok: errors.length === 0, detail: errors.slice(0, 3).join(' | ') },
]

const ok = checks.every((check) => check.ok)
console.log(JSON.stringify({
  ok,
  checks,
  detail: {
    mapPaths,
    mapTitle,
    questionTitle,
    countyNames: countyNames.slice(0, 14),
    cityOptions: cityOptions.slice(0, 8),
  },
}, null, 2))

if (!ok) process.exitCode = 1
