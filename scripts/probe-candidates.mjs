#!/usr/bin/env node
/**
 * 探测候选来源页是否可被浏览器渲染。
 *
 * 用与 scripts/verify-sources.mjs 完全一致的配置（默认 headless、不设 UA），
 * 因为只有这种配置能打开的页面才能当来源。
 */

import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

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

const URLS = [
  ['tgq', 'https://www.tgq.gov.cn/'],
  ['tunxi', 'https://www.tunxi.gov.cn/'],
  ['shexian', 'https://www.shexian.gov.cn/'],
  ['qiaocheng', 'https://www.qiaocheng.gov.cn/'],
  ['jinghu', 'https://www.jinghu.gov.cn/'],
  ['luyang', 'https://www.luyang.gov.cn/'],
  ['shushan', 'https://www.shushan.gov.cn/'],
  ['yaohai', 'https://www.yaohai.gov.cn/'],
  ['zhangzhou-hf', 'https://www.zhangzhou.gov.cn/'],
  ['guoyang', 'https://www.guoyang.gov.cn/'],
  ['mengcheng', 'https://www.mengcheng.gov.cn/'],
  ['susong', 'https://www.susong.gov.cn/'],
]

const browser = await chromium.launch({ headless: true, executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })

for (const [name, url] of URLS) {
  const page = await context.newPage()
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 })
    await page.waitForTimeout(3000)
    const text = await page.evaluate(() => document.body?.innerText ?? '')
    const blocked = /疑似攻击行为|Method Not Allowed|安全防护/.test(text.slice(0, 400))
    console.log(
      `${name.padEnd(16)} ${String(response?.status()).padEnd(5)} ${String(text.length).padStart(7)} 字符 ${blocked ? '⛔被拦截' : '✓可用'}`,
    )
  } catch (error) {
    console.log(`${name.padEnd(16)} ERR  ${error.message.slice(0, 45)}`)
  }
  await page.close()
  await new Promise((r) => setTimeout(r, 1500))
}

await context.close()
await browser.close()
