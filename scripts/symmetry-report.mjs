#!/usr/bin/env node
/**
 * 跨省邻接对称性清单。
 *
 * 拓扑保证了「谁和谁接壤」是对称的，但方向描述是各写各的。
 * 这个脚本把涉及跨省的所有锚点列成清单，标出：
 *   - 对方条目有没有反向锚点（结构化对称）
 *   - 两边的方向是否互为反向
 *   - 拓扑上是否真的相邻
 *
 * 用法：node scripts/symmetry-report.mjs
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const topology = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/counties.generated.json'), 'utf8'))

const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
const ZH = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']

const nameOf = new Map([
  ...regions.provinces.map((p) => [p.id, p.name]),
  ...regions.regions.map((r) => [r.id, r.name]),
  ...topology.counties.map((c) => [c.id, c.name]),
])
const cent = new Map([...Object.entries(topology.prefectureCentroids), ...Object.entries(topology.provinceCentroids)])

function sector(from, to) {
  const a = cent.get(from), b = cent.get(to)
  if (!a || !b) return null
  const deg = ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360
  return { s: DIRS[Math.round(deg / 45) % 8], zh: ZH[Math.round(deg / 45) % 8], deg: Math.round(deg) }
}

// 载入所有内容条目
const entries = []
for (const file of readdirSync(contentDir)) {
  if (!file.endsWith('.json')) continue
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  for (const entry of parsed.entries ?? []) entries.push({ ...entry, file })
}
const byId = new Map(entries.map((e) => [e.id, e]))

// 安徽与上海的 id
const AH_SH = new Set([
  '340000', '340100', '340200', '340300', '340400', '340500', '340600', '340700',
  '340800', '341000', '341100', '341200', '341300', '341500', '341600', '341700',
  '341800', '310000',
])
// 邻省（本批之外的省，等对方批次回填）
const NEIGHBOR_PROVINCES = new Set(['320000', '330000', '310000', '360000', '370000', '410000', '420000', '411500', '360400', '321300', '330800'])

console.log('########## 一、跨省锚点逐条对照 ##########\n')
const rows = []
for (const e of entries) {
  if (!AH_SH.has(e.id)) continue
  for (const anchor of e.content.anchors ?? []) {
    if (!anchor.neighbor) continue
    const other = byId.get(anchor.neighbor)
    if (!other) continue
    // 跨省 = 对方是省级（32/33/31 开头），或对方是与本省接壤的外省地级
    const crossProvince = /^(32|33|31)\d{4}$/.test(anchor.neighbor)
    if (!crossProvince) continue

    const back = (other.content.anchors ?? []).find((x) => x.neighbor === e.id)
    const rev = sector(anchor.neighbor, e.id)
    const d1 = DIRS.indexOf(anchor.direction)
    const d2 = back ? DIRS.indexOf(back.direction) : null
    const diff = d2 === null ? null : Math.min(Math.abs(d1 - d2), 8 - Math.abs(d1 - d2))
    const ideal = 4
    const rel = diff === null ? null : Math.min(Math.abs(diff - ideal), 8 - Math.abs(diff - ideal))
    rows.push({
      a: nameOf.get(e.id),
      aId: e.id,
      b: nameOf.get(anchor.neighbor),
      bId: anchor.neighbor,
      aText: anchor.text,
      aDir: anchor.direction,
      bText: back?.text ?? null,
      bDir: back?.direction ?? null,
      opposite: rel === null ? '—' : rel === 0 ? '是' : rel === 1 ? '容差内(1扇区)' : '否',
      topo: rev ? `${rev.zh}` : '—',
      structured: back ? '结构化' : '仅文字',
    })
  }
}

for (const r of rows) {
  console.log(`${r.a} → ${r.b}`)
  console.log(`  A 写: ${r.aText}  [${r.aDir}]`)
  console.log(`  B 写: ${r.bText ?? '（无反向锚点）'}  ${r.bDir ? `[${r.bDir}]` : ''}`)
  console.log(`  互为反向: ${r.opposite}   拓扑实测(B 看 A): ${r.topo}   ${r.structured}`)
  console.log('')
}

const structured = rows.filter((r) => r.structured === '结构化')
const textOnly = rows.filter((r) => r.structured === '仅文字')
console.log(`跨省锚点共 ${rows.length} 条：结构化双向 ${structured.length} 条，仅文字 ${textOnly.length} 条`)
console.log(`其中方向严格互反 ${structured.filter((r) => r.opposite === '是').length} 条，容差内 ${structured.filter((r) => r.opposite === '容差内(1扇区)').length} 条`)

// 对「仅文字」的那些：检查对方正文是否提到了本方
console.log('\n########## 二、仅文字的跨省锚点：对方正文是否提到本方 ##########\n')
for (const r of textOnly) {
  const other = byId.get(r.bId)
  // 对方正文提到本方：所有锚点（含 position 型）+ 易混 + 性格 + 由来
  const otherText = [
    other.content.character ?? '',
    other.content.etymology ?? '',
    ...(other.content.confusables ?? []),
    ...(other.content.anchors ?? []).map((x) => x.text ?? ''),
  ].join(' ')
  // 比较时去掉「市/省/县/区」后缀：对方正文常写「安徽」而非「安徽省」
  const bare = (x) => x.replace(/(市|省|县|区)$/, '')
  const mentioned = otherText.includes(r.a) || otherText.includes(bare(r.a))
  const otherMentions = (other.content.anchors ?? []).filter((x) => (x.text ?? '').includes(r.a))
  console.log(`${r.a} → ${r.b}`)
  console.log(`  对方正文提到「${r.a}」: ${mentioned ? '是' : '否'}`)
  for (const m of otherMentions) console.log(`    ${m.text}  [${m.direction ?? '—'}]  ← 结构化字段指向 ${m.neighbor ?? '—'}`)
  console.log('')
}

// 待对方批次回填
console.log('\n########## 三、待对方批次回填清单 ##########\n')
console.log('以下锚点指向本批尚未覆盖的省，其反向描述要等对方批次做完才能核对。')
console.log('本批只写自己这一侧，不为凑对称而删锚点、也不改拓扑。\n')
const pending = []
const seenPending = new Set()
for (const e of entries) {
  if (!AH_SH.has(e.id)) continue
  for (const anchor of e.content.anchors ?? []) {
    // 一、带结构化 neighbor 但对方还没做内容的
    if (anchor.neighbor && !byId.has(anchor.neighbor)) {
      const other = regions.provinces.find((p) => p.id === anchor.neighbor)
      const otherRegion = regions.regions.find((r) => r.id === anchor.neighbor)
      const label = other?.name ?? otherRegion?.name ?? anchor.neighbor
      const key = `${e.id}|${anchor.neighbor}`
      if (!seenPending.has(key)) {
        seenPending.add(key)
        pending.push({ a: nameOf.get(e.id), aId: e.id, b: label, bId: anchor.neighbor, text: anchor.text, dir: anchor.direction })
      }
      continue
    }
    // 二、锚点正文里提到、但本批还没覆盖内容的省或地级
    const text = anchor.text ?? ''
    const bareProvince = (x) => x.replace(/(市|省|县|区)$/, '')
    for (const province of regions.provinces) {
      if (byId.has(province.id)) continue
      if (!text.includes(province.name) && !text.includes(bareProvince(province.name))) continue
      const key = `${e.id}|${province.id}`
      if (seenPending.has(key)) continue
      seenPending.add(key)
      pending.push({ a: nameOf.get(e.id), aId: e.id, b: province.name, bId: province.id, text: anchor.text, dir: anchor.direction })
    }
  }
}
for (const p of pending) {
  const rev = sector(p.aId, p.bId)
  console.log(`  ${p.a} → ${p.b}（${p.bId}）：「${p.text}」[${p.dir}]  实测方位 ${rev ? rev.zh : '?'}`)
}
console.log(`\n共 ${pending.length} 条待回填`)
