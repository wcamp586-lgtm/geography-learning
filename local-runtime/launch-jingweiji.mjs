#!/usr/bin/env node
/**
 * 跨平台启动器（安装目录内使用）。
 *
 * 与 local-runtime/launch-jingweiji.ps1 做同样的事：
 *   1. 探测本机数据服务是否已在运行
 *   2. 未运行则用安装目录内固定的 Node 运行时启动它
 *   3. 打开系统默认浏览器
 *
 * Windows 继续使用原 .ps1（保留既有入口），其他平台走本脚本。
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openBrowser, platformInfo } from './platform.mjs'

const APP_ID = 'jingweiji-local-vault'
const PORT = '17688'
const APP_URL = `http://127.0.0.1:${PORT}/`
const HEALTH_URL = `${APP_URL}api/health`

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

function resolveNodeRuntime() {
  const candidates = platformInfo.isWindows
    ? [path.join(moduleDir, 'runtime', 'node.exe')]
    : [
        path.join(moduleDir, 'runtime', 'node'),
        path.join(moduleDir, 'runtime', 'node.exe'),
      ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

async function isHealthy() {
  try {
    const response = await fetch(HEALTH_URL, {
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

async function main() {
  const nodeRuntime = resolveNodeRuntime()
  if (!nodeRuntime) {
    throw new Error('安装目录内缺少 Node 运行时，请重新执行安装脚本。')
  }

  if (!(await isHealthy())) {
    const server = spawn(nodeRuntime, [path.join(moduleDir, 'server.mjs')], {
      cwd: moduleDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        JINGWEIJI_DATA_DIR: path.join(moduleDir, '个人数据'),
        JINGWEIJI_APP_HTML: path.join(moduleDir, '经纬记.html'),
        JINGWEIJI_PORT: PORT,
      },
    })
    server.unref()

    const deadline = Date.now() + 10_000
    while (Date.now() < deadline && !(await isHealthy())) {
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }

  if (!(await isHealthy())) {
    throw new Error('本地数据服务未能启动，端口 17688 可能已被占用。')
  }

  openBrowser(APP_URL)
}

main().catch((error) => {
  console.error(`启动失败：${error?.message || error}`)
  process.exitCode = 1
})
