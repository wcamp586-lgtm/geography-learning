#!/usr/bin/env node
/**
 * 验证记忆卡片在真实浏览器里的呈现。
 *
 * 内容层的价值全靠这张卡片承载：性格、由来、地标、锚点。
 * 单元测试能证明数据在，但证明不了「卡片上真的看得到、层次清楚」。
 *
 * 走图谱页而不是训练页：图谱可以点任意单位，
 * 训练页的抽题顺序由复习算法决定，想看某个省只能靠碰运气。
 */

import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputDir = path.join(projectRoot, 'work', 'verify-content')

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

if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true })

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
const page = await context.newPage()
const consoleErrors = []
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text())
})
page.on('pageerror', (error) => consoleErrors.push(String(error)))

await page.goto(`file://${path.join(projectRoot, 'dist', 'index.html')}`)
await page.waitForSelector('.app-shell')
await page.waitForTimeout(600)

const results = []

async function readCard() {
  const count = await page.locator('.region-inspector .memory-card').count()
  if (!count) return null
  return page.evaluate(() => {
    const card = document.querySelector('.region-inspector .memory-card')
    if (!card) return null
    const text = (selector) => card.querySelector(selector)?.textContent?.trim() ?? ''
    return {
      title: text('.memory-card__title'),
      character: text('.memory-card__character'),
      etymology: text('.memory-card__block .memory-card__text'),
      blocks: [...card.querySelectorAll('.memory-card__label')].map((node) => node.textContent?.trim()),
      landmarks: [...card.querySelectorAll('.memory-card__list:not(.memory-card__anchors) li')]
        .map((node) => node.textContent?.trim()),
      anchors: [...card.querySelectorAll('.memory-card__anchor')].map((node) => node.textContent?.trim()),
      arrows: [...card.querySelectorAll('.memory-card__anchor-arrow')].map((node) => node.textContent?.trim()),
      sources: text('.memory-card__foot'),
    }
  })
}

// 1. 进入图谱页，搜「浙江」，选省级
await page.locator('.topnav button', { hasText: '全国图谱' }).click()
await page.waitForTimeout(900)

await page.locator('input[aria-label="搜索城市或车牌"]').fill('浙江')
await page.waitForTimeout(700)
await page.locator('.atlas-search__results button', { hasText: '浙江省' }).first().click()
await page.waitForTimeout(900)

const provinceCard = await readCard()
await page.screenshot({ path: path.join(outputDir, 'province-card.png'), fullPage: true })

results.push({
  label: '省级记忆卡片',
  ok: !!provinceCard?.character
    && !!provinceCard?.etymology
    && (provinceCard?.landmarks.length ?? 0) > 0
    && (provinceCard?.anchors.length ?? 0) > 0,
  title: provinceCard?.title,
  characterLength: provinceCard?.character?.length ?? 0,
  blocks: provinceCard?.blocks,
  landmarks: provinceCard?.landmarks.length ?? 0,
  anchors: provinceCard?.anchors.length ?? 0,
  arrows: provinceCard?.arrows.length ?? 0,
  sources: provinceCard?.sources,
})

// 2. 从下辖清单下钻到地级市
await page.locator('.province-members button', { hasText: '杭州市' }).click()
await page.waitForTimeout(900)

const prefectureCard = await readCard()
await page.screenshot({ path: path.join(outputDir, 'prefecture-card.png'), fullPage: true })

results.push({
  label: '地级记忆卡片',
  ok: !!prefectureCard?.character
    && !!prefectureCard?.etymology
    && (prefectureCard?.landmarks.length ?? 0) > 0
    && (prefectureCard?.anchors.length ?? 0) > 0,
  title: prefectureCard?.title,
  blocks: prefectureCard?.blocks,
  landmarks: prefectureCard?.landmarks.length ?? 0,
  anchors: prefectureCard?.anchors.length ?? 0,
  arrows: prefectureCard?.arrows.length ?? 0,
  sources: prefectureCard?.sources,
})

// 3. 回到省级视图
await page.locator('button.region-inspector__province').click()
await page.waitForTimeout(700)
results.push({
  label: '省级与地级可互相切换',
  ok: (await page.locator('.province-members').count()) === 1,
  members: await page.locator('.province-members li').count(),
})

await context.close()
await browser.close()

let failed = 0
for (const result of results) {
  if (result.ok) {
    console.log(
      `✓ ${result.label}：${result.title ?? ''} 地标 ${result.landmarks ?? 0} 条，锚点 ${result.anchors ?? 0} 条（箭头 ${result.arrows ?? 0}）`,
    )
  } else {
    failed += 1
    console.error(`✗ ${result.label}：${JSON.stringify(result)}`)
  }
}
if (consoleErrors.length) {
  failed += 1
  console.error(`\n控制台错误 ${consoleErrors.length} 条：`)
  for (const error of consoleErrors.slice(0, 5)) console.error(`  ${error}`)
}

console.log(`\n内容呈现验证：${results.length - failed}/${results.length} 通过`)
if (failed) process.exitCode = 1
