#!/usr/bin/env node
/**
 * 逐句支撑映射（D2）。
 *
 * 把每条内容的正文拆成句，标出每句由哪条来源片段支撑。
 * 支撑 = 句中的年代/数字/专名/行政区名/地标词组，都能在该条目的
 * keywords 里逐字找到。没有支撑的句子单独列出。
 *
 * 用法：node scripts/claim-support-map.mjs
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const topology = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/counties.generated.json'), 'utf8'))

const registryNames = [
  ...regions.provinces.map((p) => p.name),
  ...regions.regions.map((r) => r.name),
  ...topology.counties.map((c) => c.name),
]
const NORMALIZE = (s) => s.replace(/[\s　“”"'「」『』《》〈〉〔〕［］\[\]()（）]/g, '')

function claimsOf(sentence, section) {
  const out = []
  const push = (v) => { if (v && !out.includes(v)) out.push(v) }
  for (const m of sentence.matchAll(/公元前\s*\d+\s*年|\d{1,4}\s*年/g)) push(m[0])
  for (const m of sentence.matchAll(/\d[\d,.]*\s*(?:平方公里|公里|千米|米|户|人|万亩|亩|亿吨|万吨|条|处|座|级|所|个|家|%|％|年|余)/g)) push(m[0])
  for (const m of sentence.matchAll(/《([^》]+)》/g)) push(m[1])
  for (const m of sentence.matchAll(/[“"]([^”"]{2,})[”"]/g)) push(m[1])
  for (const m of sentence.matchAll(/「([^」]{2,})」/g)) push(m[1])
  if (!section.startsWith('易混')) {
    for (const name of registryNames) {
      if (name.length >= 2 && sentence.includes(name)) push(name)
    }
  }
  if (section.startsWith('地标')) {
    // 与 audit-claims.mjs 保持同一套分词规则：连接词也要切开
    for (const m of sentence.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
      let rest = m[0]
      for (const sep of ['与', '和', '及', '等']) rest = rest.split(sep).join(',')
      for (const piece of rest.split(/[、，：；。—,]/)) {
        const t = piece.trim()
        if (t.length >= 2) push(t)
      }
    }
  }
  return out
}

function sentencesOf(content) {
  const out = []
  const add = (section, text) => {
    if (!text) return
    for (const s of text.split(/(?<=[。；！？])/)) {
      const t = s.trim()
      if (t) out.push({ section, text: t })
    }
  }
  add('性格', content.character)
  add('由来', content.etymology)
  for (const [i, l] of (content.landmarks ?? []).entries()) add(`地标${i + 1}`, l)
  for (const [i, a] of (content.anchors ?? []).entries()) add(`锚点${i + 1}`, a.text)
  for (const [i, cf] of (content.confusables ?? []).entries()) add(`易混${i + 1}`, cf)
  return out
}

const entries = JSON.parse(readFileSync(path.join(contentDir, 'anhui-shanghai.json'), 'utf8')).entries ?? []
const NAMES = {
  '340000': '安徽省', '340100': '合肥市', '340200': '芜湖市', '340300': '蚌埠市',
  '340400': '淮南市', '340500': '马鞍山市', '340600': '淮北市', '340700': '铜陵市',
  '340800': '安庆市', '341000': '黄山市', '341100': '滁州市', '341200': '阜阳市',
  '341300': '宿州市', '341500': '六安市', '341600': '亳州市', '341700': '池州市',
  '341800': '宣城市', '310000': '上海市',
}

let total = 0
let unsupported = 0
const gaps = []

for (const entry of entries) {
  const c = entry.content
  const keywords = (c.sources ?? []).flatMap((s) => s.keywords ?? [])
  const poolNorm = NORMALIZE(keywords.join('\n'))
  console.log(`\n${'═'.repeat(76)}`)
  console.log(`${NAMES[entry.id]}（${entry.id}）  status=${c.status}  来源 ${c.sources.length} 个`)
  console.log('═'.repeat(76))
  for (const s of sentencesOf(c)) {
    const claims = claimsOf(s.text, s.section)
    const missing = claims.filter((v) => !poolNorm.includes(NORMALIZE(v)))
    total += 1
    if (missing.length) {
      unsupported += 1
      gaps.push({ id: entry.id, name: NAMES[entry.id], section: s.section, text: s.text, missing })
    }
    const tag = missing.length ? '✗' : '✓'
    console.log(`  ${tag} [${s.section}] ${s.text}`)
    if (missing.length) console.log(`      无支撑: ${missing.join(' / ')}`)
  }
}

console.log(`\n${'═'.repeat(76)}`)
console.log(`正文句子共 ${total} 句；全部有来源片段支撑 ${total - unsupported} 句；无支撑 ${unsupported} 句`)
if (gaps.length) {
  console.log('\n无支撑的句子：')
  for (const g of gaps) console.log(`  ${g.name} [${g.section}] ${g.text}  → ${g.missing.join(' / ')}`)
} else {
  console.log('无支撑的句子：无')
}
