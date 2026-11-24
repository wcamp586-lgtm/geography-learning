import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'

const targetUrl = process.env.JINGWEIJI_TEST_URL || 'http://127.0.0.1:17688/'
const progressKey = 'jingweiji.progress.v2'
const browsers = [
  {
    name: 'Chrome',
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    clearAndReload: true,
  },
  {
    name: 'Edge',
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    clearAndReload: false,
  },
]

function countAttempts(progress) {
  return Object.values(progress?.cards ?? {}).reduce((sum, card) => sum + (card.attempts ?? 0), 0)
}

async function readServerState() {
  const response = await fetch(new URL('/api/state', targetUrl))
  assert.equal(response.status, 200)
  return response.json()
}

async function waitForVault(page) {
  await page.getByRole('button', { name: '进度', exact: true }).first().click()
  await page.getByText('电脑数据保险箱', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 })
  await page.getByText(/电脑文件(保存正常|已保存)/).waitFor({
    state: 'visible',
    timeout: 10_000,
  })
}

async function cachedAttempts(page) {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const progress = JSON.parse(raw)
    return Object.values(progress.cards ?? {}).reduce((sum, card) => sum + (card.attempts ?? 0), 0)
  }, progressKey)
}

const baseline = await readServerState()
const baselineAttempts = countAttempts(baseline.progress)
assert.ok(baselineAttempts > 0, 'Cross-browser test requires at least one committed answer.')

const results = []
for (const specification of browsers) {
  assert.equal(existsSync(specification.executablePath), true, `${specification.name} executable is missing.`)
  const browser = await chromium.launch({
    executablePath: specification.executablePath,
    headless: true,
  })
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 10_000 })
    await waitForVault(page)
    const firstAttempts = await cachedAttempts(page)
    assert.equal(firstAttempts, baselineAttempts, `${specification.name} did not hydrate the computer progress.`)

    let afterClearAttempts = null
    if (specification.clearAndReload) {
      await page.evaluate(() => {
        window.localStorage.clear()
        window.sessionStorage.clear()
      })
      await context.clearCookies()
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 })
      await waitForVault(page)
      afterClearAttempts = await cachedAttempts(page)
      assert.equal(afterClearAttempts, baselineAttempts, 'Clearing browser data lost the computer progress.')
    }

    assert.deepEqual(errors, [], `${specification.name} emitted console or page errors.`)
    results.push({
      browser: specification.name,
      freshBrowserAttempts: firstAttempts,
      afterClearAttempts,
      consoleErrors: errors.length,
    })
    await context.close()
  } finally {
    await browser.close()
  }
}

const finalState = await readServerState()
assert.equal(countAttempts(finalState.progress), baselineAttempts)
assert.equal(finalState.auditIntegrity.valid, true)

console.log(JSON.stringify({
  ok: true,
  targetUrl,
  baselineAttempts,
  browsers: results,
  authoritativeAttemptsAfterAllBrowsers: countAttempts(finalState.progress),
  auditIntegrity: finalState.auditIntegrity.valid,
}))
