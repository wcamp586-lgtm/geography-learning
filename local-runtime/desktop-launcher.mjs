import { spawn } from 'node:child_process'
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_ID = 'jingweiji-local-vault'
const APP_URL = 'http://127.0.0.1:17688/'
const moduleDir = path.dirname(fileURLToPath(import.meta.url))
const logDir = path.join(moduleDir, '个人数据', '运行日志')

async function log(message) {
  await mkdir(logDir, { recursive: true })
  await appendFile(path.join(logDir, '启动.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
}

async function isHealthy() {
  try {
    const response = await fetch(`${APP_URL}api/health`, {
      signal: AbortSignal.timeout(1_000),
      cache: 'no-store',
    })
    if (!response.ok) return false
    const payload = await response.json()
    return payload.ok === true && payload.appId === APP_ID
  } catch {
    return false
  }
}

function openDefaultBrowser() {
  const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', APP_URL], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
}

async function main() {
  if (!(await isHealthy())) {
    const server = spawn(process.execPath, [path.join(moduleDir, 'server.mjs')], {
      cwd: moduleDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        JINGWEIJI_DATA_DIR: path.join(moduleDir, '个人数据'),
        JINGWEIJI_APP_HTML: path.join(moduleDir, '经纬记.html'),
        JINGWEIJI_PORT: '17688',
      },
    })
    server.unref()

    const deadline = Date.now() + 10_000
    while (Date.now() < deadline && !(await isHealthy())) {
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }

  if (!(await isHealthy())) throw new Error('本地数据服务未能在10秒内启动。')
  openDefaultBrowser()
  await log('opened')
}

try {
  await main()
} catch (error) {
  await log(`failed ${error?.stack || error}`)
  process.exitCode = 1
}
