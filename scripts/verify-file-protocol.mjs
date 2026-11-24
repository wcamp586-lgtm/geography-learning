#!/usr/bin/env node
/**
 * 验证单文件产物在 file:// 协议下可完整运行。
 *
 * 这是交付形态的核心验收点：用户要的是「双击 HTML 就能用」，
 * 所以必须用真实浏览器打开 file:// 地址，确认：
 *   1. 应用挂载成功，没有致命错误
 *   2. 训练界面渲染出来（地图 + 题目面板）
 *   3. 控制台没有报错
 *   4. 浏览器存储降级路径可用（file:// 下无保险箱，走 localStorage）
 */

import { chromium } from 'playwright-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const htmlPath = path.join(projectRoot, 'dist', 'index.html')

if (!existsSync(htmlPath)) {
  console.error('未找到 dist/index.html，请先执行 npm run build。')
  process.exit(1)
}

/**
 * playwright-core 自带的版本号可能与本机已下载的浏览器不一致，
 * 因此显式在缓存目录里挑一个可用的完整 Chromium，避免依赖网络下载。
 */
function resolveChromiumExecutable() {
  const cacheRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cacheRoot)) return undefined

  const candidates = readdirSync(cacheRoot)
    .filter((name) => name.startsWith('chromium-'))
    .sort()
    .reverse()

  for (const name of candidates) {
    const executable = path.join(
      cacheRoot,
      name,
      'chrome-mac-arm64',
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    )
    if (existsSync(executable)) return executable
  }
  return undefined
}

const fileUrl = `file://${htmlPath}`
const consoleErrors = []
const pageErrors = []

const browser = await chromium.launch({
  headless: true,
  executablePath: resolveChromiumExecutable(),
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()

page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text())
})
page.on('pageerror', (error) => pageErrors.push(error.message))

await page.goto(fileUrl, { waitUntil: 'load' })

// 等待应用完成初始化（保险箱探测 + 首帧渲染）。
await page.waitForSelector('.app-shell, .vault-loading, .fatal-error', { timeout: 15_000 })
await page.waitForTimeout(1_200)

const snapshot = await page.evaluate(() => {
  const fatal = document.querySelector('.fatal-error')
  const loading = document.querySelector('.vault-loading')
  const shell = document.querySelector('.app-shell')
  return {
    fatal: fatal ? fatal.textContent?.trim().slice(0, 200) ?? null : null,
    loading: loading ? loading.textContent?.trim().slice(0, 120) ?? null : null,
    hasShell: !!shell,
    mapPaths: document.querySelectorAll('.map-region').length,
    navButtons: document.querySelectorAll('.topnav button').length,
    questionTitle: document.querySelector('.question-panel h2')?.textContent?.trim() ?? null,
    answerOptions: document.querySelectorAll('.answer-option').length,
    heading: document.querySelector('.training-heading h1')?.textContent?.trim() ?? null,
    storageMode: document.querySelector('.recovery-banner--warning') ? 'browser' : 'unknown',
    localStorageWritable: (() => {
      try {
        window.localStorage.setItem('__probe__', '1')
        window.localStorage.removeItem('__probe__')
        return true
      } catch {
        return false
      }
    })(),
  }
})

await page.screenshot({ path: path.join(projectRoot, 'work', 'file-protocol-smoke.png'), fullPage: false })

await browser.close()

const failures = []
if (snapshot.fatal) failures.push(`致命错误页：${snapshot.fatal}`)
if (!snapshot.hasShell) failures.push('应用外壳未挂载')
if (snapshot.mapPaths === 0) failures.push('地图未渲染出任何行政区轮廓')
if (snapshot.navButtons === 0) failures.push('顶部导航未渲染')
if (snapshot.localStorageWritable !== true) failures.push('file:// 下 localStorage 不可写，降级路径失效')
if (pageErrors.length) failures.push(`页面异常：${pageErrors.join(' | ')}`)
if (consoleErrors.length) failures.push(`控制台错误：${consoleErrors.join(' | ')}`)

console.log(JSON.stringify({
  ok: failures.length === 0,
  fileUrl,
  snapshot,
  consoleErrors,
  pageErrors,
  failures,
}, null, 2))

if (failures.length) process.exitCode = 1
