#!/usr/bin/env node
/**
 * 打印某单位（或全部）的邻接与实测方位，写锚点时按它填方向。
 *
 * 邻接关系来自拓扑计算，方向按形心连线取 8 扇区，与 check-content.mjs
 * 门禁同一套算法（容差 ±1 扇区）。
 *
 * 用法：
 *   node scripts/anchor-directions.mjs 370000
 *   node scripts/anchor-directions.mjs --province 370000
 *   node scripts/anchor-directions.mjs --all
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const topology = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/counties.generated.json'), 'utf8'))

const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
const ZH = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']

const provinceById = new Map(regions.provinces.map((p) => [p.id, p]))
const prefectureById = new Map(regions.regions.map((r) => [r.id, r]))
const countyById = new Map(topology.counties.map((c) => [c.id, c]))

const nameOf = (id) => provinceById.get(id)?.name ?? prefectureById.get(id)?.name ?? countyById.get(id)?.name ?? id
const levelOf = (id) => (provinceById.has(id) ? 'province' : prefectureById.has(id) ? 'prefecture' : countyById.has(id) ? 'county' : null)
const centroidOf = (id) =>
  provinceById.get(id)?.centroid ?? prefectureById.get(id)?.centroid ?? countyById.get(id)?.centroid ?? null
const neighborsOf = (id) =>
  provinceById.get(id)?.neighbors ?? prefectureById.get(id)?.neighbors ?? countyById.get(id)?.neighbors ?? []

function sector(fromId, toId) {
  const a = centroidOf(fromId)
  const b = centroidOf(toId)
  if (!a || !b) return null
  const deg = ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360
  const index = Math.round(deg / 45) % 8
  return { dir: DIRS[index], zh: ZH[index], deg: Math.round(deg) }
}

function show(id) {
  const level = levelOf(id)
  const unit = level === 'province' ? provinceById.get(id) : level === 'prefecture' ? prefectureById.get(id) : countyById.get(id)
  console.log(`\n${nameOf(id)}（${id}） ${level}`)
  const neighbors = neighborsOf(id)
  for (const nid of neighbors) {
    const s = sector(id, nid)
    const cross =
      level === 'prefecture' && levelOf(nid) === 'province' ? '  ← 跨省' : ''
    console.log(`  ${nameOf(nid)}（${nid}）${s ? `${s.zh} ${s.dir} ${s.deg}°` : '无方位'}${cross}`)
  }
  if (level === 'prefecture') {
    console.log(`  所属省：${unit.provinceId} ${nameOf(unit.provinceId)}`)
  }
}

const arg = process.argv[2]
if (!arg || arg === '--help') {
  console.log('用法：node scripts/anchor-directions.mjs <id> | --province <省id> | --all')
  process.exit(0)
}
if (arg === '--all') {
  for (const p of regions.provinces) show(p.id)
  for (const r of regions.regions) show(r.id)
} else if (arg === '--province') {
  const pid = process.argv[3]
  for (const r of regions.regions.filter((r) => r.provinceId === pid)) show(r.id)
  show(pid)
} else {
  show(arg)
}
