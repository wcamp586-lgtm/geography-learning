import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
export const projectRoot = resolve(scriptDir, '..', '..')

function readValue(args, name) {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}

function hasFlag(args, name) {
  return args.includes(name)
}

function positiveNumber(value, fallback, name) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${name} 必须是大于 0 的数字，收到：${value}`)
  }
  return number
}

function runId() {
  const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  return `${timestamp}-${Math.random().toString(16).slice(2, 8)}`
}

export function usage() {
  return `经纬记 130 分钟 soak runner

用法：
  node scripts/soak/run-soak.mjs [选项]

选项：
  --duration <秒>              持续时间，默认 7800（130 分钟）
  --probe-interval <秒>        健康探针间隔，默认 30
  --interaction-interval <秒>  UI 交互间隔，默认 90
  --dry-run                    90 秒验证模式；默认 5 秒探针、10 秒交互
  --headed                     显示浏览器窗口
  --browser <路径>             指定本机 Chrome/Edge 可执行文件
  --playwright-module <路径>   指定 playwright-core/playwright 模块
  --artifact <路径>            指定离线 HTML，默认项目根目录/经纬记.html
  --output <目录>              证据根目录，默认工作区 work/soak
  --no-faults                  跳过隔离故障注入
  --fail-fast                  P0 时立即停止（默认继续收集证据）
  --help                       显示帮助

环境变量：
  JINGWEIJI_PLAYWRIGHT_MODULE  与 --playwright-module 等价
  JINGWEIJI_BROWSER            与 --browser 等价
`
}

export function parseConfig(args = process.argv.slice(2)) {
  if (hasFlag(args, '--help') || hasFlag(args, '-h')) return { help: true }

  const dryRun = hasFlag(args, '--dry-run')
  const durationExplicit = readValue(args, '--duration') !== undefined
  const probeExplicit = readValue(args, '--probe-interval') !== undefined
  const interactionExplicit = readValue(args, '--interaction-interval') !== undefined
  const durationSec = positiveNumber(
    readValue(args, '--duration'),
    dryRun && !durationExplicit ? 90 : 7_800,
    '--duration',
  )
  const probeIntervalSec = positiveNumber(
    readValue(args, '--probe-interval'),
    dryRun && !probeExplicit ? 5 : 30,
    '--probe-interval',
  )
  const interactionIntervalSec = positiveNumber(
    readValue(args, '--interaction-interval'),
    dryRun && !interactionExplicit ? 10 : 90,
    '--interaction-interval',
  )
  const artifactPath = resolve(readValue(args, '--artifact') ?? resolve(projectRoot, '经纬记.html'))
  const outputRoot = resolve(
    readValue(args, '--output') ?? resolve(projectRoot, '..', '..', 'work', 'soak'),
  )

  if (!existsSync(artifactPath)) throw new Error(`找不到离线交付件：${artifactPath}`)

  return {
    help: false,
    runId: runId(),
    dryRun,
    qualificationRun: !dryRun && durationSec >= 7_800,
    durationSec,
    probeIntervalSec,
    interactionIntervalSec,
    headed: hasFlag(args, '--headed'),
    faults: !hasFlag(args, '--no-faults'),
    failFast: hasFlag(args, '--fail-fast'),
    browserExecutable:
      readValue(args, '--browser') ?? process.env.JINGWEIJI_BROWSER ?? '',
    playwrightModule:
      readValue(args, '--playwright-module') ??
      process.env.JINGWEIJI_PLAYWRIGHT_MODULE ??
      '',
    artifactPath,
    projectRoot,
    outputRoot,
  }
}

