import { execFile } from 'node:child_process'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

function finite(value) {
  return Number.isFinite(value) ? value : null
}

function cpuPercent(currentSec, previousSec, elapsedSec) {
  if (!Number.isFinite(currentSec) || !Number.isFinite(previousSec) || elapsedSec <= 0) return null
  return Math.max(0, ((currentSec - previousSec) / elapsedSec) * 100)
}

async function windowsWorkingSets(processIds) {
  if (process.platform !== 'win32') {
    throw new Error(`进程RSS采样当前只实现Windows，实际平台=${process.platform}`)
  }
  if (!processIds.length) throw new Error('CDP没有返回Chrome进程ID')
  const windowsRoot = process.env.SystemRoot ?? 'C:\\Windows'
  const powershell = join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const idList = processIds.join(',')
  const command = [
    `$ids=@(${idList})`,
    '@(Get-Process -Id $ids -ErrorAction SilentlyContinue | ForEach-Object {',
    '[pscustomobject]@{id=$_.Id;name=$_.ProcessName;rssBytes=[int64]$_.WorkingSet64;cpuTotalSec=[double]$_.CPU}',
    '}) | ConvertTo-Json -Compress',
  ].join(';')
  const { stdout } = await execFileAsync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  })
  const text = stdout.trim()
  if (!text) return new Map()
  const parsed = JSON.parse(text)
  const rows = Array.isArray(parsed) ? parsed : [parsed]
  return new Map(rows.map((row) => [Number(row.id), row]))
}

export class ProcessSampler {
  constructor() {
    this.previousAt = null
    this.previousChromeCpu = new Map()
    this.previousNodeCpu = null
    this.logicalCores = Math.max(1, cpus().length)
  }

  async sample({ browserCdp, elapsedSec, phase, idleEligible }) {
    if (!browserCdp) throw new Error('Playwright未提供browser级CDP会话')
    const sampledAtMono = performance.now()
    const processResult = await browserCdp.send('SystemInfo.getProcessInfo')
    const cdpRows = processResult.processInfo ?? []
    const processIds = [...new Set(cdpRows.map((row) => Number(row.id)).filter(Number.isInteger))]
    const workingSets = await windowsWorkingSets(processIds)
    const intervalSec = this.previousAt === null ? null : (sampledAtMono - this.previousAt) / 1_000
    const timestamp = new Date().toISOString()
    const rows = []

    for (const cdpRow of cdpRows) {
      const pid = Number(cdpRow.id)
      const osRow = workingSets.get(pid)
      if (!osRow) continue
      const totalCpu = finite(Number(cdpRow.cpuTime)) ?? finite(Number(osRow.cpuTotalSec))
      rows.push({
        timestamp,
        elapsedSec: Number(elapsedSec.toFixed(3)),
        phase,
        idleEligible,
        role: String(cdpRow.type ?? osRow.name ?? 'chrome'),
        pid,
        rssBytes: finite(Number(osRow.rssBytes)),
        cpuTotalSec: totalCpu,
        cpuPercentOfOneCore:
          intervalSec === null
            ? null
            : cpuPercent(totalCpu, this.previousChromeCpu.get(pid), intervalSec),
      })
    }

    const nodeUsage = process.cpuUsage()
    const nodeTotalSec = (nodeUsage.user + nodeUsage.system) / 1_000_000
    const nodeMemory = process.memoryUsage()
    rows.push({
      timestamp,
      elapsedSec: Number(elapsedSec.toFixed(3)),
      phase,
      idleEligible,
      role: 'node-runner',
      pid: process.pid,
      rssBytes: nodeMemory.rss,
      cpuTotalSec: nodeTotalSec,
      cpuPercentOfOneCore:
        intervalSec === null
          ? null
          : cpuPercent(nodeTotalSec, this.previousNodeCpu, intervalSec),
    })

    this.previousAt = sampledAtMono
    this.previousChromeCpu = new Map(
      cdpRows.map((row) => [Number(row.id), finite(Number(row.cpuTime))]),
    )
    this.previousNodeCpu = nodeTotalSec

    const chromeRows = rows.filter((row) => row.role !== 'node-runner')
    const rendererRows = chromeRows.filter((row) => row.role === 'renderer')
    const chromeCpuOneCore = chromeRows.reduce(
      (sum, row) => sum + (row.cpuPercentOfOneCore ?? 0),
      0,
    )
    return {
      timestamp,
      elapsedSec: Number(elapsedSec.toFixed(3)),
      phase,
      idleEligible,
      logicalCores: this.logicalCores,
      rows,
      aggregate: {
        chromeProcessCount: chromeRows.length,
        rendererCount: rendererRows.length,
        chromeRssBytes: chromeRows.reduce((sum, row) => sum + (row.rssBytes ?? 0), 0),
        rendererRssMaxBytes: rendererRows.length
          ? Math.max(...rendererRows.map((row) => row.rssBytes ?? 0))
          : 0,
        chromeCpuPercentOfOneCore: chromeCpuOneCore,
        chromeCpuPercentOfSystem: chromeCpuOneCore / this.logicalCores,
        nodeRssBytes: nodeMemory.rss,
        nodeCpuPercentOfOneCore: rows.at(-1).cpuPercentOfOneCore,
      },
    }
  }
}

