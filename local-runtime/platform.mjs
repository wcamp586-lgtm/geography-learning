import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

/**
 * 跨平台外壳适配层。
 *
 * 原实现把「打开浏览器」和「打开数据文件夹」写死成 Windows 命令
 * （rundll32.exe / explorer.exe），导致 macOS 与 Linux 无法启动。
 * 这里统一收敛为按平台分派，并保留 Windows 分支不变。
 */

const IS_WINDOWS = process.platform === 'win32'
const IS_MACOS = process.platform === 'darwin'

/** 打开一个 URL 或路径，使用系统默认处理器。 */
export function openWithSystem(target) {
  let command
  let args

  if (IS_WINDOWS) {
    command = 'cmd.exe'
    args = ['/d', '/c', 'start', '', target]
  } else if (IS_MACOS) {
    command = 'open'
    args = [target]
  } else {
    command = 'xdg-open'
    args = [target]
  }

  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
  return child
}

/** 打开浏览器访问应用地址。 */
export function openBrowser(url) {
  return openWithSystem(url)
}

/** 在文件管理器中打开数据目录。 */
export function openFolder(directory) {
  const absolute = path.resolve(directory)
  if (!existsSync(absolute)) {
    throw new Error(`数据目录不存在：${absolute}`)
  }

  if (IS_WINDOWS) {
    const child = spawn('explorer.exe', [absolute], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    })
    child.unref()
    return child
  }

  return openWithSystem(absolute)
}

/**
 * 桌面快捷方式的落点。
 * Windows 用「桌面」目录；macOS 用用户目录（避免放到 iCloud 同步的桌面）；
 * Linux 用 XDG 桌面目录，未定义时退回用户目录。
 */
export function desktopDirectory() {
  if (IS_WINDOWS) {
    return path.join(os.homedir(), 'Desktop')
  }
  if (IS_MACOS) {
    return os.homedir()
  }
  const xdg = process.env.XDG_DESKTOP_DIR
  if (xdg) return xdg.replace(/^~(?=$|\/)/, os.homedir())
  const xdgConfig = process.env.XDG_CONFIG_HOME
    ? path.join(process.env.XDG_CONFIG_HOME, 'user-dirs.dirs')
    : path.join(os.homedir(), '.config', 'user-dirs.dirs')
  return os.homedir()
}

/** 应用安装根目录的默认位置。 */
export function defaultInstallRoot(appName) {
  if (IS_MACOS) {
    return path.join(os.homedir(), 'Documents', appName)
  }
  if (IS_WINDOWS) {
    return path.join(os.homedir(), 'Documents', appName)
  }
  const xdgData = process.env.XDG_DATA_HOME
    ? path.join(process.env.XDG_DATA_HOME, appName)
    : path.join(os.homedir(), '.local', 'share', appName)
  return xdgData
}

export const platformInfo = {
  isWindows: IS_WINDOWS,
  isMacOS: IS_MACOS,
  isLinux: !IS_WINDOWS && !IS_MACOS,
  platform: process.platform,
}
