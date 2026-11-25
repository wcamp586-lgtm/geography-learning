#!/usr/bin/env node
/**
 * 发现县级单位的官方来源。
 *
 * 为什么需要这个：2814 个县的内容要靠官方页面支撑，但「县名拼音 + .gov.cn」
 * 只能命中约 31%——大量县已改设市辖区，或域名另有构词（淳安县不是
 * chunan.gov.cn）。剩下的只能靠搜索发现。
 *
 * 为什么用百度而不是搜狗：搜狗的 WAF 会把脚本请求换成备案提示页，
 * 抽不出任何结果；百度的结果里带完整 URL，且与浏览器里看到的同一条。
 *
 * 用法：
 *   node scripts/discover-county-sources.mjs --limit 20
 *   node scripts/discover-county-sources.mjs --province 330000 --limit 20
 *   node scripts/discover-county-sources.mjs --out work/county-sources.json
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin } from 'pinyin-pro'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const limit = Number(arg('limit', '20'))
const provinceFilter = arg('province', '')
const outPath = arg('out', path.join(projectRoot, 'work', 'county-sources.json'))
/**
 * 并发与间隔。
 *
 * 百度对密集请求会返回「结果变少」的降级页——同样的查询，
 * 隔几秒再问一次能拿到完整结果，密集地问就只剩寥寥几条。
 * 并发 1 + 间隔 1.2 秒是实测能稳定拿全的节奏；2814 个县跑完约一小时。
 */
const CONCURRENCY = Number(arg('concurrency', '1'))
const INTERVAL_MS = Number(arg('interval', '1200'))

/** 县级单位名 → 域名主体用的拼音（去掉行政后缀）。 */
function slugOf(name) {
  const clean = name.replace(/(自治县|自治旗|县|市|旗)$/, '')
  return pinyin(clean, { toneType: 'none', type: 'array' }).join('').toLowerCase()
}

/**
 * 从搜索结果里抽出官方站点链接。
 *
 * 百度结果里同一个 URL 会出现多次（一次在可见链接里，一次在
 * `urlSign` 的 JSON 里），而且带 `&quot;` 转义，要先清洗。
 */
function extractGovUrls(html) {
  const urls = new Set()
  for (const match of html.matchAll(/https?:\/\/[a-z0-9.-]+\.gov\.cn[a-z0-9\-._~:/?#[\]@!$&'()*+,;=%]*/gi)) {
    const cleaned = match[0]
      .replace(/&quot;.*$/, '')
      .replace(/["'<>].*$/, '')
      .replace(/[",;]+$/, '')
    urls.add(cleaned)
  }
  return [...urls]
}

/** 链接像不像「县情概况 / 历史沿革」页。 */
function scoreUrl(url, slug, countyName) {
  let score = 0
  const host = (url.match(/https?:\/\/([^/]+)/)?.[1] ?? '').toLowerCase()
  const hostSlug = host.replace(/^www\./, '').replace(/\.gov\.cn$/, '')

  // 域名主体必须与县名拼音吻合，否则是别的县或别的单位。
  if (hostSlug !== slug) {
    if (!hostSlug.includes(slug) && !slug.includes(hostSlug)) return -1
    score -= 2
  }
  if (host.startsWith('www.')) score += 1

  const path = url.replace(/https?:\/\/[^/]+/, '')
  // 栏目页 / 图文页都是承载正文的形式
  if (/\/col\/col\d+/.test(path)) score += 2
  if (/\/art\/\d{4}\//.test(path)) score += 2
  if (/(index|list)\.html?$/.test(path)) score += 1
  // 明显不是概况类的
  if (/(news|tongzhi|zhengwu|govxx|zwgk)/i.test(path)) score -= 1
  void countyName
  return score
}

async function searchBaidu(query) {
  const url = `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`
  const response = await fetch(url, {
    headers: {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    },
    signal: AbortSignal.timeout(25000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}

const counties = JSON.parse(
  readFileSync(path.join(projectRoot, 'src', 'data', 'counties.generated.json'), 'utf8'),
).counties

// 市辖区没有独立政府门户，跳过。
let candidates = counties.filter((county) => !county.name.endsWith('区'))
if (provinceFilter) {
  candidates = candidates.filter((county) => county.provinceId === provinceFilter)
}
candidates = candidates.slice(0, limit)

console.log(`为 ${candidates.length} 个县级单位发现官方来源…\n`)

const results = []
let index = 0

async function worker() {
  while (index < candidates.length) {
    const county = candidates[index++]
    const slug = slugOf(county.name)
    const entry = {
      id: county.id,
      name: county.name,
      provinceId: county.provinceId,
      prefectureId: county.prefectureId,
      prefecture: county.prefecture,
      slug,
      candidates: [],
      error: null,
    }
    // 查询词试两种：一种带「县情」，一种不带。
    // 降级页只影响部分查询，换个词往往就正常了。
    const queries = [
      `${county.name} 人民政府 历史沿革 县情`,
      `${county.name} 人民政府 历史沿革`,
      `${county.name}人民政府 概况 简介`,
    ]
    for (const [attempt, query] of queries.entries()) {
      try {
        const html = await searchBaidu(query)
        const scored = extractGovUrls(html)
          .map((url) => ({ url, score: scoreUrl(url, slug, county.name) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score)
        // 同一站点只留分最高的一条，避免一堆子栏目。
        const seenHosts = new Set()
        for (const item of scored) {
          const host = new URL(item.url).host
          if (seenHosts.has(host)) continue
          seenHosts.add(host)
          entry.candidates.push(item)
          if (entry.candidates.length >= 3) break
        }
        if (entry.candidates.length) break
        entry.error = null
      } catch (error) {
        entry.error = error.message
      }
      if (attempt < queries.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
    }
    results.push(entry)
    const found = entry.candidates.length
    process.stdout.write(
      `\r[${results.length}/${candidates.length}] ${county.name.padEnd(8)} ${found ? `✓ ${found} 个候选` : '✗ 未找到'}${entry.error ? ` (${entry.error})` : ''}          `,
    )
    // 慢一点，别把百度打出风控。
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS))
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker))

const found = results.filter((entry) => entry.candidates.length)
results.sort((a, b) => a.id.localeCompare(b.id))

if (!existsSync(path.dirname(outPath))) mkdirSync(path.dirname(outPath), { recursive: true })
writeFileSync(
  outPath,
  `${JSON.stringify({
    generatedAt: new Date().toISOString().slice(0, 10),
    engine: 'baidu',
    total: results.length,
    found: found.length,
    results,
  }, null, 2)}\n`,
  'utf8',
)

console.log(`\n\n发现率：${found.length}/${results.length} (${((found.length / results.length) * 100).toFixed(0)}%)`)
console.log(`产物：${path.relative(projectRoot, outPath)}`)
for (const entry of found.slice(0, 8)) {
  console.log(`  ${entry.name.padEnd(10)} ${entry.candidates[0].url}`)
}
