export const THRESHOLDS = Object.freeze({
  coldLoadMs: 2_000,
  interactionP95Ms: 250,
  interactionP99Ms: 750,
  heapUsedBytes: 100 * 1024 * 1024,
  heapSlopeBytesPerHour: 5 * 1024 * 1024,
  rendererRssBytes: 350 * 1024 * 1024,
  rendererRssSustainedMinuteSamples: 3,
  idleChromeCpuPercentOfOneCore: 3,
  domNodes: 2_000,
  domGrowthPerHour: 100,
  storageWarningBytes: 1 * 1024 * 1024,
  storageFailureBytes: 2 * 1024 * 1024,
  horizontalOverflowPx: 1,
  backgroundResponseMs: 30_000,
})

export function evaluateProbeThresholds(probe) {
  const findings = []
  if (!probe.healthy) {
    findings.push({ severity: 'P0', code: 'health_probe_failed', message: probe.healthReason })
  }
  if (probe.progressValid === false) {
    findings.push({
      severity: 'P0',
      code: 'progress_invariant_failed',
      message: probe.progressErrors.join('; '),
    })
  }
  if (probe.storageBytes > THRESHOLDS.storageFailureBytes) {
    findings.push({ severity: 'P1', code: 'storage_over_2mib', message: `${probe.storageBytes} bytes` })
  } else if (probe.storageBytes > THRESHOLDS.storageWarningBytes) {
    findings.push({ severity: 'P2', code: 'storage_over_1mib', message: `${probe.storageBytes} bytes` })
  }
  if (probe.heapUsedBytes > THRESHOLDS.heapUsedBytes) {
    findings.push({ severity: 'P1', code: 'heap_over_100mib', message: `${probe.heapUsedBytes} bytes` })
  }
  if (probe.domNodes > THRESHOLDS.domNodes) {
    findings.push({ severity: 'P1', code: 'dom_nodes_over_2000', message: `${probe.domNodes}` })
  }
  if (probe.bodyScrollWidth - probe.viewportWidth > THRESHOLDS.horizontalOverflowPx) {
    findings.push({
      severity: 'P2',
      code: 'horizontal_overflow',
      message: `${probe.bodyScrollWidth - probe.viewportWidth}px`,
    })
  }
  return findings
}

export function percentile(values, percentileValue) {
  if (!values.length) return null
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.ceil(percentileValue * sorted.length) - 1)
  return sorted[Math.max(0, index)]
}
