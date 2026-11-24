import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'vitest'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function read(relativePath: string): string {
  return readFileSync(path.join(projectRoot, relativePath), 'utf8')
}

/**
 * 平台相关的外壳调用必须收敛到 platform.mjs。
 *
 * 这些调用散落在各处时，macOS 与 Linux 上会静默失败（用户看不到浏览器打开、
 * 数据目录打不开），而 CI 通常不覆盖到，因此用静态检查把它们钉死。
 */
describe('跨平台外壳调用', () => {
  const guardedFiles = [
    'local-runtime/server.mjs',
    'local-runtime/desktop-launcher.mjs',
    'local-runtime/launch-jingweiji.mjs',
  ]

  it('不得在运行时代码里直接调用 Windows 专用命令', () => {
    for (const file of guardedFiles) {
      const source = read(file)
      assert.doesNotMatch(source, /explorer\.exe/, `${file} 不应直接调用 explorer.exe`)
      assert.doesNotMatch(source, /rundll32\.exe/, `${file} 不应直接调用 rundll32.exe`)
      assert.doesNotMatch(source, /powershell/i, `${file} 不应直接依赖 PowerShell`)
      assert.doesNotMatch(source, /cmd\.exe/, `${file} 不应直接调用 cmd.exe`)
    }
  })

  it('server.mjs 通过 platform.mjs 打开数据目录', () => {
    const source = read('local-runtime/server.mjs')
    assert.match(source, /import \{ openFolder \} from '\.\/platform\.mjs'/)
    assert.match(source, /openFolder\(dataRoot\)/)
  })

  it('platform.mjs 覆盖三大平台的打开方式', () => {
    const source = read('local-runtime/platform.mjs')
    assert.match(source, /'open'/, 'macOS 应使用 open')
    assert.match(source, /'xdg-open'/, 'Linux 应使用 xdg-open')
    assert.match(source, /explorer\.exe/, 'Windows 分支应保留 explorer.exe')
  })

  it('平台模块导出安装所需的辅助函数', () => {
    const source = read('local-runtime/platform.mjs')
    for (const name of ['openBrowser', 'openFolder', 'desktopDirectory', 'defaultInstallRoot']) {
      assert.match(source, new RegExp(`export function ${name}\\(`), `缺少导出：${name}`)
    }
  })
})

/**
 * 单文件交付形态是本项目的核心承诺：用户双击 HTML 就能用。
 * 下面的检查防止有人引入外部资源引用或把脚本改成外链。
 */
describe('单文件交付形态', () => {
  const sourceFiles = [
    'index.html',
    'src/main.tsx',
  ]

  it('入口页面不引用外部资源', () => {
    const html = read('index.html')
    assert.doesNotMatch(html, /<script[^>]+src="https?:/, '入口页不得引用外部脚本')
    assert.doesNotMatch(html, /<link[^>]+href="https?:/, '入口页不得引用外部样式')
  })

  it('源码不引入运行时依赖的外部字体或 CDN', () => {
    for (const file of sourceFiles) {
      const source = read(file)
      assert.doesNotMatch(source, /https?:\/\/(cdn|unpkg|jsdelivr)/, `${file} 不得引用 CDN`)
    }
  })

  it('保险箱探测按 origin 判定，file:// 会正确降级', () => {
    const source = read('src/lib/local-vault.ts')
    assert.match(source, /window\.location\.protocol === 'http:'/)
    assert.match(source, /computerVaultAvailableAtCurrentOrigin/)
  })
})

describe('启动与安装脚本', () => {
  it('安装脚本为跨平台 Node 实现', () => {
    const source = read('scripts/install-local.mjs')
    assert.match(source, /from '\.\.\/local-runtime\/platform\.mjs'/)
    assert.match(source, /installNodeRuntime/, '必须固定一份 Node 运行时')
    assert.match(source, /personal|个人数据/, '必须创建并保留个人数据目录')
  })

  it('安装脚本不会覆盖既有个人数据', () => {
    const source = read('scripts/install-local.mjs')
    // 个人数据目录只创建，不清空。
    assert.doesNotMatch(source, /rm\(.*个人数据/, '不得删除既有个人数据')
    assert.doesNotMatch(source, /rm\(.*dataDir/, '不得删除既有数据目录')
  })

  it('启动脚本存在且会先检查构建产物', () => {
    const source = read('scripts/start-local.mjs')
    assert.match(source, /needsRebuild/, '启动前应判断是否需要重新构建')
    assert.match(source, /api\/health/, '启动前应探测服务健康状态')
  })

  it('发布脚本保留确定性构建校验', () => {
    const source = read('scripts/release-local.mjs')
    assert.match(source, /firstBuildHash/, '必须连续构建两次并比对哈希')
    assert.match(source, /deterministicBuild/)
  })
})

/**
 * 端口复用必须核对数据目录。
 *
 * 端口上若跑着另一个实例（不同安装目录、不同项目副本），复用它会让学习进度
 * 写进错误的保险箱 —— 用户以为在记 A，实际上记进了 B。这类问题在界面上
 * 完全看不出来，所以要在启动阶段就挡住。
 */
describe('本机服务实例识别', () => {
  it('健康检查会暴露数据目录', () => {
    const source = read('local-runtime/server.mjs')
    assert.match(source, /dataRoot: path\.resolve\(dataRoot\)/, '健康检查需返回 dataRoot')
  })

  it('启动器比对 dataRoot 再决定是否复用', () => {
    const source = read('scripts/start-local.mjs')
    assert.match(source, /payload\.dataRoot/, '必须读取服务返回的 dataRoot')
    assert.match(source, /path\.resolve\(payload\.dataRoot\) !== path\.resolve\(dataRoot\)/)
  })

  it('端口被占用时给出可操作的提示', () => {
    const source = read('scripts/start-local.mjs')
    assert.match(source, /端口 .* 已被占用|端口.*已被占用/)
    assert.match(source, /JINGWEIJI_PORT/, '提示应给出换端口的方式')
  })

  it('安装目录内的启动器同样校验数据目录', () => {
    const source = read('local-runtime/launch-jingweiji.mjs')
    assert.match(source, /JINGWEIJI_DATA_DIR/, '必须指向安装目录内的个人数据')
  })
})
