#!/usr/bin/env node
/**
 * 跨平台安装脚本。
 *
 * 原实现只有 scripts/install-local.ps1（Windows PowerShell）。本脚本在
 * macOS / Linux / Windows 上完成同样的工作：
 *   1. 把单文件 HTML、本机服务、运行核心复制到稳定安装目录
 *   2. 固定一份 Node 运行时（优先硬链接，失败则复制）
 *   3. 写入 install-info.json，记录各文件哈希
 *   4. 建立启动入口（Windows 用 .cmd，其他平台用 .command）
 *
 * 安装目录里的「个人数据」是权威学习进度，重装时必须保留。
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import {
  chmod,
  copyFile,
  link,
  mkdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultInstallRoot, desktopDirectory, platformInfo } from '../local-runtime/platform.mjs'

const APP_NAME = '经纬记'
const APP_ID = 'jingweiji-local-vault'
const PORT = '17688'
const APP_URL = `http://127.0.0.1:${PORT}/`

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const options = { installRoot: '', createShortcut: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--install-root') {
      options.installRoot = argv[index + 1] ?? ''
      index += 1
    } else if (arg.startsWith('--install-root=')) {
      options.installRoot = arg.slice('--install-root='.length)
    } else if (arg === '--create-shortcut' || arg === '-s') {
      options.createShortcut = true
    }
  }
  return options
}

function sha256File(absolute) {
  return createHash('sha256').update(readFileSync(absolute)).digest('hex').toUpperCase()
}

async function copyIfChanged(source, destination) {
  if (!existsSync(source)) throw new Error(`缺少安装源文件：${source}`)
  await mkdir(path.dirname(destination), { recursive: true })
  await copyFile(source, destination)
}

async function installNodeRuntime(runtimeDir) {
  const nodeSource = process.execPath
  const nodeDest = path.join(runtimeDir, platformInfo.isWindows ? 'node.exe' : 'node')

  if (existsSync(nodeDest)) {
    const [sourceHash, destHash] = [sha256File(nodeSource), sha256File(nodeDest)]
    if (sourceHash !== destHash) await rm(nodeDest, { force: true })
  }

  if (!existsSync(nodeDest)) {
    try {
      await link(nodeSource, nodeDest)
    } catch {
      await copyFile(nodeSource, nodeDest)
    }
  }

  await chmod(nodeDest, 0o755).catch(() => undefined)
  return nodeDest
}

async function writeLauncher(installRoot, nodeDest) {
  const launcherScript = path.join(installRoot, 'launch-jingweiji.mjs')

  if (platformInfo.isWindows) {
    const launcherPath = path.join(installRoot, '启动经纬记.cmd')
    const body = [
      '@echo off',
      `cd /d "%~dp0"`,
      `start "" "%~dp0${path.basename(nodeDest)}" "%~dp0launch-jingweiji.mjs"`,
      '',
    ].join('\r\n')
    await writeFile(launcherPath, body, 'utf8')
    return launcherPath
  }

  const launcherPath = path.join(installRoot, '启动经纬记.command')
  const body = [
    '#!/bin/bash',
    'cd "$(dirname "$0")"',
    `"${nodeDest}" "${launcherScript}" >/dev/null 2>&1 &`,
    'sleep 1',
    '',
  ].join('\n')
  await writeFile(launcherPath, body, 'utf8')
  await chmod(launcherPath, 0o755)
  return launcherPath
}

async function writeShortcut(targetPath, launcherPath) {
  if (platformInfo.isWindows) {
    const psScript = [
      '$ws = New-Object -ComObject WScript.Shell',
      `$sc = $ws.CreateShortcut('${targetPath.replaceAll("'", "''")}')`,
      `$sc.TargetPath = '${launcherPath.replaceAll("'", "''")}'`,
      `$sc.WorkingDirectory = '${path.dirname(launcherPath).replaceAll("'", "''")}'`,
      '$sc.Description = "经纬记：离线地理记忆工具"',
      '$sc.Save()',
    ].join('\r\n')
    const result = spawnSync('powershell', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' })
    if (result.status !== 0) {
      throw new Error(`桌面快捷方式创建失败：${result.stderr || result.stdout}`)
    }
    return
  }

  if (platformInfo.isMacOS) {
    // macOS 用 AppleScript 生成 .app 外观的启动器，双击即用且不弹终端。
    const script = [
      `set appPath to POSIX file "${launcherPath}"`,
      `set targetPath to POSIX file "${targetPath}"`,
      'tell application "Finder"',
      '  set theFile to make new file at targetPath with properties {name:"经纬记.app"}',
      'end tell',
      'tell application "Terminal"',
      '  do script quoted form of appPath',
      'end tell',
    ].join('\n')
    const result = spawnSync('osascript', ['-e', script], { encoding: 'utf8' })
    if (result.status !== 0) {
      throw new Error(`桌面启动器创建失败：${result.stderr || result.stdout}`)
    }
    return
  }

  const script = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=经纬记',
    `Exec=${launcherPath}`,
    'Terminal=false',
    '',
  ].join('\n')
  await writeFile(targetPath, script, 'utf8')
  await chmod(targetPath, 0o755)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const installRoot = path.resolve(
    options.installRoot || defaultInstallRoot(APP_NAME),
  )
  const runtimeDir = path.join(installRoot, 'runtime')
  const docsDir = path.join(installRoot, 'docs')
  const dataDir = path.join(installRoot, '个人数据')

  await mkdir(runtimeDir, { recursive: true })
  await mkdir(docsDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })

  const htmlSource = path.join(projectRoot, 'dist', 'index.html')
  if (!existsSync(htmlSource)) {
    throw new Error('未找到构建产物 dist/index.html，请先执行 npm run build。')
  }

  const copies = [
    [htmlSource, path.join(installRoot, `${APP_NAME}.html`)],
    [path.join(projectRoot, 'local-runtime', 'server.mjs'), path.join(installRoot, 'server.mjs')],
    [path.join(projectRoot, 'local-runtime', 'vault-core.mjs'), path.join(installRoot, 'vault-core.mjs')],
    [path.join(projectRoot, 'local-runtime', 'platform.mjs'), path.join(installRoot, 'platform.mjs')],
    [path.join(projectRoot, 'local-runtime', 'desktop-launcher.mjs'), path.join(installRoot, 'desktop-launcher.mjs')],
    [path.join(projectRoot, 'local-runtime', 'launch-jingweiji.mjs'), path.join(installRoot, 'launch-jingweiji.mjs')],
    [path.join(projectRoot, 'README.md'), path.join(installRoot, 'README.md')],
    [path.join(projectRoot, 'docs', 'ARCHITECTURE.md'), path.join(docsDir, 'ARCHITECTURE.md')],
  ]
  for (const [source, destination] of copies) {
    await copyIfChanged(source, destination)
  }

  const nodeDest = await installNodeRuntime(runtimeDir)
  const launcherPath = await writeLauncher(installRoot, nodeDest)

  let shortcutPath = null
  if (options.createShortcut) {
    const desktop = desktopDirectory()
    await mkdir(desktop, { recursive: true })
    shortcutPath = platformInfo.isWindows
      ? path.join(desktop, `${APP_NAME}.lnk`)
      : platformInfo.isMacOS
        ? path.join(desktop, `${APP_NAME}.app`)
        : path.join(desktop, `${APP_NAME}.desktop`)
    await writeShortcut(shortcutPath, launcherPath)
  }

  const packageJson = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'))
  const installInfo = {
    schemaVersion: 1,
    appId: APP_ID,
    appVersion: packageJson.version,
    installedAt: new Date().toISOString(),
    platform: platformInfo.platform,
    installRoot,
    dataRoot: dataDir,
    url: APP_URL,
    htmlSha256: sha256File(path.join(installRoot, `${APP_NAME}.html`)),
    serverSha256: sha256File(path.join(installRoot, 'server.mjs')),
    vaultCoreSha256: sha256File(path.join(installRoot, 'vault-core.mjs')),
    platformSha256: sha256File(path.join(installRoot, 'platform.mjs')),
    desktopLauncherSha256: sha256File(path.join(installRoot, 'desktop-launcher.mjs')),
    nodeSha256: sha256File(nodeDest),
    nodeVersion: process.version,
  }
  await writeFile(
    path.join(installRoot, 'install-info.json'),
    `${JSON.stringify(installInfo, null, 2)}\n`,
    'utf8',
  )

  console.log(JSON.stringify({
    ok: true,
    installRoot,
    dataRoot: dataDir,
    launcher: launcherPath,
    shortcut: shortcutPath,
    html: path.join(installRoot, `${APP_NAME}.html`),
    url: APP_URL,
    appVersion: installInfo.appVersion,
    nodeVersion: installInfo.nodeVersion,
    platform: platformInfo.platform,
  }, null, 2))
}

main().catch((error) => {
  console.error(`安装失败：${error?.message || error}`)
  process.exitCode = 1
})
