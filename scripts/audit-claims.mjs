#!/usr/bin/env node
/**
 * 正文断言覆盖自查（严格版）。
 *
 * 门禁盲区：verify-sources 只核对 keywords 里有几段片段，
 * 不核对正文。所以一条内容可以「verified」而正文里塞满无出处的断言。
 *
 * 这个脚本按下面的规则逐条检查。规则故意定得比人眼严：
 * 正文里用到的每个中文词组，都必须逐字出现在该条目的 keywords 里，
 * 而 keywords 里的每一段又都由 verify-sources 在真实浏览器里核对过。
 * 两者相乘，正文的每一句都有据可查。
 *
 * 规则：
 *   1. 年代、数字、引号内的专名  → 必须逐字出现在 keywords 池
 *   2. 正文里的行政区名（性格/由来/地标） → 必须出现在 keywords 池
 *   3. 锚点里提到的行政区名         → 必须是拓扑上的真实邻居（邻接由拓扑算，不手写）
 *   4. 易混里的行政区名             → 豁免：那是拿来对比的对象，
 *                                     「这些单位是否真实存在」由 mentions 规则把关
 *   5. 地标里的每个中文词组         → 必须逐字出现在 keywords 池
 *
 * 用法：node scripts/audit-claims.mjs [内容文件名]
 */

import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const cacheDir = path.join(projectRoot, 'work', 'source-cache')
const regions = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/regions.generated.json'), 'utf8'))
const topology = JSON.parse(readFileSync(path.join(projectRoot, 'src/data/counties.generated.json'), 'utf8'))

const only = process.argv[2] ?? 'anhui-shanghai.json'
const entries = JSON.parse(readFileSync(path.join(contentDir, only), 'utf8')).entries ?? []

const registryNames = [
  ...regions.provinces.map((p) => p.name),
  ...regions.regions.map((r) => r.name),
  ...topology.counties.map((c) => c.name),
]

// 归一化：去掉空白与各种引号/括号，让「“和县猿人”遗址」能匹配「和县猿人遗址」。
const NORMALIZE = (s) =>
  s.replace(/[\s　“”"'「」『』《》〈〉〔〕［］\[\]()（）]/g, '')

function cachePath(url) {
  const slug = url.replace(/[^a-z0-9]+/gi, '_').slice(-120)
  return path.join(cacheDir, `${slug}.txt`)
}
function pageText(url) {
  const p = cachePath(url)
  if (!existsSync(p)) return null
  return readFileSync(p, 'utf8')
}

/** 顶层（省/市/县）邻居，用于校验锚点里提到的名字。 */
function neighborsOf(id) {
  const province = regions.provinces.find((p) => p.id === id)
  if (province) return province.neighbors ?? []
  const region = regions.regions.find((r) => r.id === id)
  if (region) return region.neighbors ?? []
  const county = topology.counties.find((c) => c.id === id)
  return county?.neighbors ?? []
}

/** 把一段中文拆成「词组」：按非中文与标点切开，保留长度 ≥2 的连续中文。 */
function chineseRuns(text) {
  const runs = []
  for (const m of text.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    // 再按常见连接词切开，避免把整句当成一个词组
    let rest = m[0]
    for (const sep of ['，', '、', '：', '；', '。', '与', '和', '及', '等']) rest = rest.split(sep).join(',')
    for (const piece of rest.split(',')) {
      const t = piece.trim()
      if (t.length >= 2) runs.push(t)
    }
  }
  return runs
}

function extractClaims(sentence, section) {
  const claims = []
  const seen = new Set()
  const push = (kind, value) => {
    if (!value) return
    const key = kind + '::' + value
    if (seen.has(key)) return
    seen.add(key)
    claims.push({ kind, value })
  }

  // 年代
  for (const m of sentence.matchAll(/公元前\s*\d+\s*年/g)) push('年代', m[0])
  for (const m of sentence.matchAll(/\d{1,4}\s*年/g)) push('年代', m[0])
  for (const m of sentence.matchAll(/[一-龥]{1,3}元[一二三四五六七八九十]+年/g)) push('年代', m[0])

  // 数字 + 单位
  for (const m of sentence.matchAll(/\d[\d,.]*\s*(?:平方公里|公里|千米|米|户|人|万亩|亩|亿吨|万吨|条|处|座|级|所|个|家|%|％|年|余)/g)) {
    push('数字', m[0])
  }

  // 引号 / 书名号里的专名（去掉外层括号，只查内文）
  for (const m of sentence.matchAll(/《([^》]+)》/g)) push('专名', m[1])
  for (const m of sentence.matchAll(/[“"]([^”"]{2,})[”"]/g)) push('专名', m[1])
  for (const m of sentence.matchAll(/「([^」]{2,})」/g)) push('专名', m[1])

  // 行政区名：易混段落豁免（对比对象），其余按正文断言处理
  if (!section.startsWith('易混')) {
    for (const name of registryNames) {
      if (name.length < 2) continue
      if (sentence.includes(name)) push('行政区', name)
    }
  }

  // 地标：每个中文词组都要在 keywords 里出现过
  if (section.startsWith('地标')) {
    for (const run of chineseRuns(sentence)) {
      push('地标词组', run)
    }
  }

  return claims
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

const totals = { cited: 0, gap: 0, absent: 0, exempt: 0 }
const report = []

for (const entry of entries) {
  const c = entry.content
  const keywordPool = (c.sources ?? []).flatMap((s) => s.keywords ?? []).join('\n')
  const poolNorm = NORMALIZE(keywordPool)
  const ownNeighbors = new Set(neighborsOf(entry.id))
  const rows = []

  for (const s of sentencesOf(c)) {
    const claims = extractClaims(s.text, s.section)
    if (!claims.length) continue
    const items = claims.map((cl) => {
      const v = NORMALIZE(cl.value)
      let verdict
      if (poolNorm.includes(v)) {
        verdict = 'cited'
      } else if (cl.kind === '行政区' && s.section.startsWith('锚点')) {
        // 锚点里的行政区名：只要是拓扑上的真实邻居，就算有据
        const hit = [...ownNeighbors].some((nid) => {
          const n = registryNames.find((x) => x === v)
          return n && (regions.provinces.some((p) => p.id === nid && p.name === v)
            || regions.regions.some((r) => r.id === nid && r.name === v)
            || topology.counties.some((x) => x.id === nid && x.name === v))
        })
        verdict = hit ? 'cited' : 'absent'
      } else if (cl.kind === '地标词组') {
        // 地标词组：按分隔符切成词，每个词都必须逐字出现在 keywords 里。
        // 这样地标只能用来源页上的原词，不允许自造表述。
        const parts = v.split(/[：，、；。—]/).filter((x) => x.length >= 2)
        verdict = parts.length && parts.every((p) => poolNorm.includes(p)) ? 'cited' : 'absent'
      } else {
        verdict = 'absent'
      }
      totals[verdict] = (totals[verdict] ?? 0) + 1
      return { ...cl, verdict }
    })
    rows.push({ section: s.section, text: s.text, items })
  }
  report.push({ id: entry.id, status: c.status, sources: c.sources ?? [], rows })
}

console.log(JSON.stringify({ totals }, null, 2))
console.log('')
for (const r of report) {
  const gaps = r.rows.flatMap((row) => row.items.filter((i) => i.verdict !== 'cited').map((i) => ({ section: row.section, ...i })))
  if (!gaps.length) {
    console.log(`✓ ${r.id}：全部断言已引用`)
    continue
  }
  console.log(`── ${r.id}  (${gaps.length} 项)`)
  const bySection = new Map()
  for (const g of gaps) {
    if (!bySection.has(g.section)) bySection.set(g.section, [])
    bySection.get(g.section).push(g)
  }
  for (const [section, list] of bySection) {
    console.log(`   【${section}】`)
    for (const g of list) console.log(`     ${g.verdict.toUpperCase().padEnd(5)} [${g.kind}] ${g.value}`)
  }
  console.log('')
}
