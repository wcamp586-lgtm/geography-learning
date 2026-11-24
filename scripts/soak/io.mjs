import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

export async function sha256File(path) {
  const bytes = await readFile(path)
  return createHash('sha256').update(bytes).digest('hex').toUpperCase()
}

export function sha256Text(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').toUpperCase()
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortDeep(value[key])]),
  )
}

export function canonicalJson(value) {
  return JSON.stringify(sortDeep(value))
}

function csvCell(value) {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export class RunIO {
  constructor(runDir) {
    this.runDir = runDir
    this.tail = Promise.resolve()
  }

  static async create(outputRoot, runId) {
    const runDir = join(outputRoot, runId)
    await Promise.all([
      mkdir(join(runDir, 'screenshots'), { recursive: true }),
      mkdir(join(runDir, 'state-checkpoints'), { recursive: true }),
      mkdir(join(runDir, 'fault-fixtures'), { recursive: true }),
    ])
    const io = new RunIO(runDir)
    await writeFile(
      join(runDir, 'metrics.csv'),
      'timestamp,elapsedSec,surface,phase,readyState,healthy,domNodes,svgPaths,storageBytes,heapUsedBytes,heapTotalBytes,documents,nodes,layoutCount,recalcStyleCount,taskDurationSec,bodyScrollWidth,viewportWidth\n',
      'utf8',
    )
    await writeFile(
      join(runDir, 'process-metrics.csv'),
      'timestamp,elapsedSec,phase,sampleReason,idleEligible,role,pid,rssBytes,cpuTotalSec,cpuPercentOfOneCore\n',
      'utf8',
    )
    return io
  }

  path(...parts) {
    return join(this.runDir, ...parts)
  }

  queue(operation) {
    this.tail = this.tail.then(operation, operation)
    return this.tail
  }

  appendJsonl(name, value) {
    return this.queue(() =>
      appendFile(this.path(name), `${JSON.stringify(value)}\n`, 'utf8'),
    )
  }

  appendMetric(value) {
    const fields = [
      'timestamp',
      'elapsedSec',
      'surface',
      'phase',
      'readyState',
      'healthy',
      'domNodes',
      'svgPaths',
      'storageBytes',
      'heapUsedBytes',
      'heapTotalBytes',
      'documents',
      'nodes',
      'layoutCount',
      'recalcStyleCount',
      'taskDurationSec',
      'bodyScrollWidth',
      'viewportWidth',
    ]
    return this.queue(() =>
      appendFile(
        this.path('metrics.csv'),
        `${fields.map((field) => csvCell(value[field])).join(',')}\n`,
        'utf8',
      ),
    )
  }

  appendProcessMetric(value) {
    const fields = [
      'timestamp',
      'elapsedSec',
      'phase',
      'sampleReason',
      'idleEligible',
      'role',
      'pid',
      'rssBytes',
      'cpuTotalSec',
      'cpuPercentOfOneCore',
    ]
    return this.queue(() =>
      appendFile(
        this.path('process-metrics.csv'),
        `${fields.map((field) => csvCell(value[field])).join(',')}\n`,
        'utf8',
      ),
    )
  }

  writeJson(name, value) {
    return this.queue(() =>
      writeFile(this.path(name), `${JSON.stringify(value, null, 2)}\n`, 'utf8'),
    )
  }

  writeText(name, value) {
    return this.queue(() => writeFile(this.path(name), value, 'utf8'))
  }

  async flush() {
    await this.tail
  }
}

export function publicConfig(config) {
  return {
    runId: config.runId,
    dryRun: config.dryRun,
    qualificationRun: config.qualificationRun,
    durationSec: config.durationSec,
    probeIntervalSec: config.probeIntervalSec,
    interactionIntervalSec: config.interactionIntervalSec,
    headed: config.headed,
    faults: config.faults,
    failFast: config.failFast,
    artifact: basename(config.artifactPath),
  }
}
