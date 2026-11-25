#!/usr/bin/env node
/**
 * 邻接质量诊断。
 *
 * 在建数据集之前，先确认「共享边段哈希」这个算法在全国范围内
 * 是否可靠：有没有三方共点造成的误判、有没有孤立单元、
 * 跨省边界的县是否也能接上。
 *
 * 这是一道只读的体检脚本，不产出数据。
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rawDir = path.join(projectRoot, 'raw', 'cn-districts')

/** 坐标量化：6 位小数约等于 0.1 米，足够精确且能吸收浮点误差。 */
function quantize(value) {
  return Math.round(value * 1e6) / 1e6
}

function segmentKey(a, b) {
  const left = `${quantize(a[0])},${quantize(a[1])}`
  const right = `${quantize(b[0])},${quantize(b[1])}`
  return left < right ? `${left}|${right}` : `${right}|${left}`
}

function ringsOf(geometry) {
  if (!geometry) return []
  if (geometry.type === 'Polygon') return geometry.coordinates
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.flat()
  return []
}

/** 收集一个 feature 的所有环。 */
function featureRings(feature) {
  return ringsOf(feature.geometry)
}

const files = readdirSync(rawDir).filter((name) => name.endsWith('.json'))

/**
 * 分层收集特征。
 *
 * 「省」响应里是地级单位，「市」响应里是县级单位。两者必须分开，
 * 否则地级会混进县级池子里 —— 舟山市既是 333 地级之一，又是
 * 4 个区的上级，混在一起算邻接会得到荒谬的隔离结果。
 */
const featuresByLevel = { prefecture: new Map(), county: new Map() }

function collect(fileName, level) {
  const parsed = JSON.parse(readFileSync(path.join(rawDir, fileName), 'utf8'))
  for (const feature of parsed.features ?? []) {
    const code = String(feature.properties?.adcode ?? '')
    if (!code) continue
    if (featuresByLevel[level].has(code)) continue
    featuresByLevel[level].set(code, feature)
  }
}

for (const file of files) {
  if (file.endsWith('_province.json')) collect(file, 'prefecture')
  else if (file.endsWith('_city.json')) collect(file, 'county')
}

function analyze(level) {
  const features = featuresByLevel[level]
  const segmentOwners = new Map()
  let totalSegments = 0

  for (const feature of features.values()) {
    for (const ring of featureRings(feature)) {
      for (let index = 1; index < ring.length; index += 1) {
        const a = ring[index - 1]
        const b = ring[index]
        if (a[0] === b[0] && a[1] === b[1]) continue
        const key = segmentKey(a, b)
        totalSegments += 1
        if (!segmentOwners.has(key)) segmentOwners.set(key, new Set())
        segmentOwners.get(key).add(String(feature.properties.adcode))
      }
    }
  }

  const ownerSizes = new Map()
  const ambiguous = []
  for (const owners of segmentOwners.values()) {
    if (owners.size < 2) continue
    ownerSizes.set(owners.size, (ownerSizes.get(owners.size) ?? 0) + 1)
    if (owners.size > 2) ambiguous.push([...owners])
  }

  const adjacency = new Map()
  for (const code of features.keys()) adjacency.set(code, new Set())
  for (const owners of segmentOwners.values()) {
    if (owners.size < 2) continue
    for (const left of owners) {
      for (const right of owners) {
        if (left !== right) adjacency.get(left)?.add(right)
      }
    }
  }

  const isolated = [...adjacency.entries()].filter(([, set]) => set.size === 0).map(([code]) => code)
  const degrees = [...adjacency.values()].map((set) => set.size).sort((a, b) => a - b)
  const nameOf = (code) => features.get(code)?.properties?.name ?? code

  return {
    level,
    featureCount: features.size,
    totalSegments,
    ownerSizeDistribution: Object.fromEntries([...ownerSizes.entries()].sort((a, b) => a[0] - b[0])),
    ambiguousCount: ambiguous.length,
    ambiguousSample: ambiguous.slice(0, 8).map((owners) => owners.map(nameOf)),
    isolatedCount: isolated.length,
    isolatedSample: isolated.map(nameOf),
    degree: {
      min: degrees[0],
      max: degrees[degrees.length - 1],
      median: degrees[Math.floor(degrees.length / 2)],
      mean: Number((degrees.reduce((sum, n) => sum + n, 0) / degrees.length).toFixed(2)),
    },
  }
}

console.log(JSON.stringify({
  prefecture: analyze('prefecture'),
  county: analyze('county'),
}, null, 2))
