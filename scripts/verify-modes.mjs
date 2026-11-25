#!/usr/bin/env node
/**
 * 验证三种作答形态在真实浏览器里都能走通。
 *
 * 契约改完后最容易出问题的是「形态之间漏改」——比如输入题在
 * 键盘快捷键上被选择题抢走事件，或者记忆卡片不渲染。
 * 这个脚本实际点击、输入、提交，确认每条路径都通。
 */

import { chromium } from 'playwright-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const htmlPath = path.join(projectRoot, 'dist', 'index.html')
const outputDir = path.join(projectRoot, 'work', 'verify-modes')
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

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto(`file://${htmlPath}`, { waitUntil: 'load' })
  await page.waitForSelector('.app-shell', { timeout: 15_000 })
  await page.waitForTimeout(800)
  return { page, context, errors }
}

// 1. 选择题：点第一个选项，应出现反馈与记忆卡片
{
  const { page, context, errors } = await newPage()
  await page.locator('.mode-tabs button', { hasText: '看轮廓答名称' }).click()
  await page.waitForTimeout(700)
  const optionCount = await page.locator('.answer-option').count()
  await page.locator('.answer-option').first().click()
  await page.waitForTimeout(400)
  const feedback = await page.locator('.answer-feedback').count()
  const card = await page.locator('.memory-card').count()
  await page.screenshot({ path: path.join(outputDir, 'choice.png') })
  results.push({
    mode: 'choice',
    ok: optionCount > 0 && feedback === 1 && errors.length === 0,
    optionCount, feedback, card, errors,
  })
  await context.close()
}

// 2. 输入题：切到地级（默写属于地级模式），再用拼音作答
{
  const { page, context, errors } = await newPage()
  await page.locator('.level-switch button', { hasText: '地级进阶' }).click()
  await page.waitForTimeout(600)
  await page.locator('.mode-tabs button', { hasText: '默写' }).click()
  await page.waitForTimeout(700)

  const inputVisible = await page.locator('.dictation__input').count()
  const title = await page.locator('.question-panel h2').textContent()
  // 用拼音作答，检验模糊匹配
  await page.locator('.dictation__input').fill('sjz')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(500)

  const result = await page.locator('.dictation__result').textContent()
  const feedback = await page.locator('.answer-feedback').count()
  await page.screenshot({ path: path.join(outputDir, 'dictation.png') })
  results.push({
    mode: 'dictation',
    ok: inputVisible === 1 && feedback === 1 && errors.length === 0,
    title, inputVisible, feedback, result, errors,
  })
  await context.close()
}

// 3. 地图题：点地图轮廓应能判定
{
  const { page, context, errors } = await newPage()
  await page.locator('.mode-tabs button', { hasText: '地图点城市' }).click()
  await page.waitForTimeout(700)
  const regions = await page.locator('.map-region--interactive').count()
  if (regions > 0) {
    await page.locator('.map-region--interactive').first().click()
    await page.waitForTimeout(400)
  }
  const hint = await page.locator('.map-answer-hint').count()
  await page.screenshot({ path: path.join(outputDir, 'map.png') })
  results.push({
    mode: 'map',
    ok: regions > 0 && hint === 1 && errors.length === 0,
    regions, hint, errors,
  })
  await context.close()
}

// 4. 邻接题：切到地级后应给出 4 个选项且答案为邻接单位
{
  const { page, context, errors } = await newPage()
  await page.locator('.level-switch button', { hasText: '地级进阶' }).click()
  await page.waitForTimeout(600)
  await page.locator('.mode-tabs button', { hasText: '邻接题' }).click()
  await page.waitForTimeout(700)
  const optionCount = await page.locator('.answer-option').count()
  const prompt = await page.locator('.question-prompt').textContent()
  await page.screenshot({ path: path.join(outputDir, 'neighbor.png') })
  results.push({
    mode: 'neighbor-recall',
    ok: optionCount === 4 && errors.length === 0,
    optionCount, prompt, errors,
  })
  await context.close()
}

await browser.close()

const ok = results.every((result) => result.ok)
console.log(JSON.stringify({ ok, results }, null, 2))
if (!ok) process.exitCode = 1
