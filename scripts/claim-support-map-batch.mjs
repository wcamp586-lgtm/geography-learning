#!/usr/bin/env node
/**
 * 逐句支撑映射（批次版）。
 *
 * 与 scripts/claim-support-map.mjs 同一套判定规则，但一次覆盖全部内容文件，
 * 并输出汇总计数。原脚本不动——它默认只处理 anhui-shanghai.json。
 *
 * 用法：node scripts/claim-support-map-batch.mjs
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const topology = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/counties.generated.json'), 'utf8'))

const registryNames = [
  ...regions.provinces.map((r) => r.name),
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
    if (!text || typeof text !== 'string') return
    for (const s of text.split(/(?<=[。；！？])/)) {
      const t = s.trim()
      if (t) out.push({ section, text: t })
    }
  }
  add('性格', content.character)
  add('由来', content.etymology)
  for (const [i, l] of (content.landmarks ?? []).entries()) add(`地标${i + 1}`, l)
  for (const [i, a] of (content.anchors ?? []).entries()) add(`锚点${i + 1}`, a)
  for (const [i, cf] of (content.confusables ?? []).entries()) add(`易混${i + 1}`, cf)
  return out
}

const only = process.argv[2]
const files = only ? [only] : readdirSync(contentDir).filter((f) => f.endsWith('.json'))

let total = 0
let unsupported = 0
const gaps = []

for (const file of files) {
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  for (const entry of parsed.entries ?? []) {
    const c = entry.content
    const poolNorm = NORMALIZE((c.sources ?? []).flatMap((s) => s.keywords ?? []).join('\n'))
    for (const s of sentencesOf(c)) {
      const missing = claimsOf(s.text, s.section).filter((v) => !poolNorm.includes(NORMALIZE(v)))
      total += 1
      if (missing.length) {
        unsupported += 1
        gaps.push({ file, id: entry.id, section: s.section, text: s.text, missing })
      }
    }
  }
}

console.log(`正文句子共 ${total} 句；全部有来源片段支撑 ${total - unsupported} 句；无支撑 ${unsupported} 句`)
if (gaps.length) {
  console.log('\n无支撑的句子：')
  for (const g of gaps) console.log(`  ${g.file} ${g.id} [${g.section}] ${g.text}  → ${g.missing.join(' / ')}`)
} else {
  console.log('无支撑的句子：无')
}
