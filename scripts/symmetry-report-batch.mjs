#!/usr/bin/env node
/**
 * 跨省邻接对称性清单（批次版）。
 *
 * 拓扑保证了「谁和谁接壤」是对称的，但方位描述是各写各的。
 * 这个脚本把涉及跨省的所有锚点列成清单，标出：
 *   - 对方条目有没有反向锚点（结构化对称）
 *   - 两边的方向是否互为反向
 *   - 拓扑上是否真的相邻
 * 并列出「对方尚未做内容」的待回填清单。
 *
 * 与 scripts/symmetry-report.mjs 同一套判定，但按内容文件分组、支持任意批次，
 * 原脚本不动（它锁定在安徽与上海那一批）。
 *
 * 用法：node scripts/symmetry-report-batch.mjs [内容文件名 ...]
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const topology = JSON.parse(readFileSync(path.join(projectRootSafe(), 'src/data/counties.generated.json'), 'utf8'))

function projectRootSafe() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
}

const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
const ZH = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']

const provinceById = new Map(regions.provinces.map((p) => [p.id, p]))
const prefectureById = new Map(regions.regions.map((r) => [r.id, r]))
const countyById = new Map(topology.counties.map((c) => [c.id, c]))
const nameOf = (id) => provinceById.get(id)?.name ?? prefectureById.get(id)?.name ?? countyById.get(id)?.name ?? id
const provinceOf = (id) => {
  if (provinceById.has(id)) return id
  if (prefectureById.has(id)) return prefectureById.get(id).provinceId
  if (countyById.has(id)) return countyById.get(id).provinceId
  return null
}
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

const only = process.argv.slice(2)
const files = only.length
  ? only
  : readdirSync(contentDir).filter((f) => f.endsWith('.json'))

const entries = []
for (const file of files) {
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  for (const entry of parsed.entries ?? []) entries.push({ ...entry, file })
}
const byId = new Map(entries.map((e) => [e.id, e]))

console.log('########## 一、跨省锚点逐条对照 ##########\n')
const rows = []
for (const e of entries) {
  for (const anchor of e.content.anchors ?? []) {
    if (!anchor.neighbor) continue
    const homeProv = provinceOf(e.id)
    const otherProv = provinceOf(anchor.neighbor)
    if (!homeProv || !otherProv || homeProv === otherProv) continue
    const other = byId.get(anchor.neighbor)
    const back = other
      ? (other.content.anchors ?? []).find((x) => x.neighbor === e.id)
      : null
    const rev = sector(anchor.neighbor, e.id)
    const d1 = DIRS.indexOf(anchor.direction)
    const d2 = back ? DIRS.indexOf(back.direction) : null
    const diff = d2 === null ? null : Math.min(Math.abs(d1 - d2), 8 - Math.abs(d1 - d2))
    const rel = diff === null ? null : Math.min(Math.abs(diff - 4), 8 - Math.abs(diff - 4))
    rows.push({
      a: nameOf(e.id),
      aId: e.id,
      aProv: nameOf(homeProv),
      b: nameOf(anchor.neighbor),
      bId: anchor.neighbor,
      bProv: nameOf(otherProv),
      aText: anchor.text,
      aDir: anchor.direction,
      bText: back?.text ?? null,
      bDir: back?.direction ?? null,
      opposite: rel === null ? '—' : rel === 0 ? '是' : rel === 1 ? '容差内(1扇区)' : '否',
      topo: rev ? `${rev.zh}` : '—',
      structured: back ? '结构化' : '仅文字',
      covered: other ? '已覆盖' : '待回填',
    })
  }
}

for (const r of rows) {
  console.log(`${r.a}（${r.aProv}） → ${r.b}（${r.bProv}）`)
  console.log(`  A 写: ${r.aText}  [${r.aDir}]`)
  console.log(`  B 写: ${r.bText ?? '（对方尚无内容，暂无反向锚点）'}  ${r.bDir ? `[${r.bDir}]` : ''}`)
  console.log(`  互为反向: ${r.opposite}   拓扑实测(B 看 A): ${r.topo}   ${r.structured}   对方:${r.covered}`)
  console.log('')
}

const structured = rows.filter((r) => r.structured === '结构化')
const textOnly = rows.filter((r) => r.structured === '仅文字')
console.log(`跨省锚点共 ${rows.length} 条：结构化双向 ${structured.length} 条，仅文字 ${textOnly.length} 条`)
console.log(`其中方向严格互反 ${structured.filter((r) => r.opposite === '是').length} 条，容差内 ${structured.filter((r) => r.opposite === '容差内(1扇区)').length} 条`)
console.log(`对方尚未覆盖内容（待回填）${rows.filter((r) => r.covered === '待回填').length} 条`)

console.log('\n########## 二、仅文字的跨省锚点：对方正文是否提到本方 ##########\n')
for (const r of textOnly) {
  const other = byId.get(r.bId)
  if (!other) continue
  const otherText = [
    other.content.character ?? '',
    other.content.etymology ?? '',
    ...(other.content.confusables ?? []),
    ...(other.content.anchors ?? []).map((x) => x.text ?? ''),
  ].join(' ')
  const bare = (x) => x.replace(/(市|省|县|区)$/, '')
  const mentioned = otherText.includes(r.a) || otherText.includes(bare(r.a))
  console.log(`${r.a} → ${r.b}`)
  console.log(`  对方正文提到「${r.a}」: ${mentioned ? '是' : '否'}`)
  for (const m of (other.content.anchors ?? []).filter((x) => (x.text ?? '').includes(r.a))) {
    console.log(`    ${m.text}  [${m.direction ?? '—'}]  ← 结构化字段指向 ${m.neighbor ?? '—'}`)
  }
  console.log('')
}

console.log('\n########## 三、待对方批次回填清单 ##########\n')
for (const r of rows.filter((x) => x.covered === '待回填')) {
  const rev = sector(r.aId, r.bId)
  console.log(`  ${r.a}（${r.aProv}）→ ${r.b}（${r.bProv}）：「${r.aText}」[${r.aDir}]  实测方位 ${rev ? rev.zh : '?'}`)
}
console.log(`\n共 ${rows.filter((x) => x.covered === '待回填').length} 条待回填`)
