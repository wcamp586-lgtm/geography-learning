#!/usr/bin/env node
/**
 * 一键启动入口。
 *
 * 目标是「在这台电脑上敲一条命令就能用」：
 *   1. 若 dist/index.html 缺失或源码更新，则先构建
 *   2. 启动本机数据服务（127.0.0.1:17688）
 *   3. 用系统默认浏览器打开应用
 *
 * 服务在后台运行，日志写入 个人数据/运行日志/。
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openBrowser, platformInfo } from '../local-runtime/platform.mjs'

const APP_ID = 'jingweiji-local-vault'
const PORT = '17688'
const APP_URL = `http://127.0.0.1:${PORT}/`

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataRoot = path.join(projectRoot, '个人数据')
const logDir = path.join(dataRoot, '运行日志')
const htmlPath = path.join(projectRoot, 'dist', 'index.html')

async function appendLog(message) {
  await mkdir(logDir, { recursive: true })
  await writeFile(
    path.join(logDir, `启动-${new Date().toISOString().slice(0, 10)}.log`),
    `${new Date().toISOString()} ${message}\n`,
    { flag: 'a' },
  )
}

/**
 * 探测本机服务是否可用。
 *
 * 除了健康状态，还要核对数据目录是否一致：端口上如果跑着另一个实例
 * （比如旧安装目录留下的进程），复用它会让进度写进错误的保险箱。
 */
async function isHealthy() {
  try {
    const response = await fetch(`${APP_URL}api/health`, {
      signal: AbortSignal.timeout(1_000),
      cache: 'no-store',
    })
    if (!response.ok) return false
    const payload = await response.json()
    if (payload.ok !== true || payload.appId !== APP_ID) return false
    if (payload.dataRoot && path.resolve(payload.dataRoot) !== path.resolve(dataRoot)) {
      return false
    }
    return true
  } catch {
    return false
  }
}

function needsRebuild() {
  if (!existsSync(htmlPath)) return true
  // 源码比产物新就重建，避免用户改了内容却还在用旧版本。
  const builtAt = statSync(htmlPath).mtimeMs
  const sources = [
    path.join(projectRoot, 'src'),
    path.join(projectRoot, 'vite.config.ts'),
    path.join(projectRoot, 'package.json'),
  ]
  return sources.some((source) => newestMtime(source) > builtAt)
}

function newestMtime(target) {
  let newest = 0
  const visit = (absolute) => {
    let stats
    try {
      stats = statSync(absolute)
    } catch {
      return
    }
    if (stats.isDirectory()) {
      for (const entry of readdirSync(absolute)) {
        if (entry === 'node_modules' || entry === '.git') continue
        visit(path.join(absolute, entry))
      }
    } else {
      newest = Math.max(newest, stats.mtimeMs)
    }
  }
  visit(target)
  return newest
}

function runBuild() {
  console.log('正在构建单文件应用……')
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: platformInfo.isWindows,
  })
  if (result.status !== 0) {
    throw new Error('构建失败，请检查上面的错误信息。')
  }
}

/** 端口上是否有任何监听者（不区分是不是本项目）。 */
async function portInUse() {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/health`, {
      signal: AbortSignal.timeout(800),
      cache: 'no-store',
    })
    // 有响应说明端口上确实有服务在跑（不论是不是经纬记）。
    return response.status > 0
  } catch {
    // 连不上可能只是没启动，也可能是别的协议占用。交给后面的启动尝试判定。
    return false
  }
}

async function main() {
  if (needsRebuild()) {
    runBuild()
  }

  if (!(await isHealthy())) {
    // 端口被占用可能是另一个实例，也可能是别的程序。先分清情况再报错。
    if (await portInUse()) {
      throw new Error(
        `端口 ${PORT} 已被占用。若是另一个经纬记实例在运行，请先停止它；`
        + '否则请换一个端口：JINGWEIJI_PORT=17700 npm start',
      )
    }

    const server = spawn(process.execPath, [path.join(projectRoot, 'local-runtime', 'server.mjs')], {
      cwd: projectRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        JINGWEIJI_DATA_DIR: dataRoot,
        JINGWEIJI_APP_HTML: htmlPath,
        JINGWEIJI_PORT: PORT,
      },
    })
    server.unref()

    const deadline = Date.now() + 15_000
    while (Date.now() < deadline && !(await isHealthy())) {
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }

  if (!(await isHealthy())) {
    throw new Error('本地数据服务未能在 15 秒内启动。')
  }

  openBrowser(APP_URL)
  await appendLog(`opened ${APP_URL}`)
  console.log(`经纬记已启动：${APP_URL}`)
  console.log(`学习数据保存在：${dataRoot}`)
  console.log('关闭这个终端窗口不会停止服务；如需停止，在另一个终端运行 pkill -f "local-runtime/server.mjs"。')
}

main().catch(async (error) => {
  await appendLog(`failed ${error?.stack || error}`).catch(() => undefined)
  console.error(`启动失败：${error?.message || error}`)
  process.exitCode = 1
})
