#!/usr/bin/env node
/**
 * 采集县级行政区划几何。
 *
 * DataV 的 areas_v3/bound 接口语义已核实：
 *   {省码}_full.json → 该省直接下辖的地级单位
 *   {市码}_full.json → 该市直接下辖的县级单位
 * 因此采集路径是 34（省）+ 333（市）= 367 次请求。
 *
 * 注意：省直管县级市（如济源 419001）没有自己的 _full 接口，
 * 它们的县级几何要从所属省的响应里按 level === 'district' 提取。
 *
 * 全部结果缓存到 raw/cn-districts/，重复运行不会重新请求。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rawDir = path.join(projectRoot, 'raw', 'cn-districts')
const BASE_URL = 'https://geo.datav.aliyun.com/areas_v3/bound'
const CONCURRENCY = 6
const RETRIES = 3
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

mkdirSync(rawDir, { recursive: true })

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

/** 读取已有的地级名录（来自 build-regions 产出的数据集）。 */
function loadPrefectureRegions() {
  const data = readJson(path.join(projectRoot, 'src', 'data', 'regions.generated.json'))
  return data.regions.map((region) => ({
    id: region.id,
    name: region.name,
    provinceId: region.provinceId,
    province: region.province,
  }))
}

/**
 * 直辖市。
 *
 * 直辖市是省级单元，没有下级地级，因此在 333 地级名录里缺席。
 * 但它们与邻省是陆地接壤的（上海金山区与浙江嘉善县接壤），
 * 要算出完整的省际邻接，就必须把直辖市的区界也采下来。
 *
 * 只取四个直辖市。香港、澳门虽是省级单元，但区划是「无实际管治」，
 * 与内陆省份没有陆地接壤；台湾的县级区划在这套数据源里没有。
 */
function loadMunicipalities() {
  const data = readJson(path.join(projectRoot, 'src', 'data', 'regions.generated.json'))
  const municipalityIds = new Set(
    data.provinces.filter((province) => province.category === '直辖市').map((province) => province.id),
  )
  return data.specialRegions
    .filter((region) => region.kind === '省级单元' && municipalityIds.has(region.id))
    .map((region) => ({ id: region.id, name: region.name }))
}

async function fetchWithRetry(code, kind) {
  const file = path.join(rawDir, `${code}_${kind}.json`)
  if (existsSync(file)) {
    try {
      const parsed = readJson(file)
      if (parsed?.features?.length) return { code, kind, cached: true, features: parsed.features.length }
    } catch {
      // 缓存损坏则重新下载。
    }
  }

  const url = `${BASE_URL}/${code}_full.json`
  let lastError = null

  for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      })
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status}`)
        // 404 是确定性的，不重试。
        if (response.status === 404) break
        await new Promise((resolve) => setTimeout(resolve, 800 * attempt))
        continue
      }
      const text = await response.text()
      const parsed = JSON.parse(text)
      if (!parsed?.features?.length) {
        lastError = new Error('响应为空')
        break
      }
      writeFileSync(file, JSON.stringify(parsed), 'utf8')
      return { code, kind, cached: false, features: parsed.features.length }
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt))
    }
  }

  return { code, kind, cached: false, features: 0, error: lastError?.message ?? '未知错误' }
}

async function mapLimit(items, limit, worker) {
  const results = []
  let index = 0
  async function run() {
    while (index < items.length) {
      const current = index
      index += 1
      results[current] = await worker(items[current])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return results
}

const regions = loadPrefectureRegions()
const provinceIds = [...new Set(regions.map((region) => region.provinceId))].sort()
const cityIds = regions.map((region) => region.id)
const municipalities = loadMunicipalities()

/**
 * 不设区的地级市：本身没有下级县级单位，接口 404 是预期结果。
 * 东莞、中山、儋州、嘉峪关是这四个，其余省直管县级市已在地级层。
 */
const NO_COUNTY_CITIES = new Set(['441900', '442000', '460400', '620200'])

const tasks = [
  ...provinceIds.map((code) => ({ code, kind: 'province' })),
  ...cityIds.map((code) => ({ code, kind: 'city' })),
  ...municipalities.map((region) => ({ code: region.id, kind: 'municipality' })),
]

console.log(
  `准备采集：${provinceIds.length} 个省 + ${cityIds.length} 个市 + ${municipalities.length} 个直辖市 = ${tasks.length} 次请求`,
)
console.log(`其中 ${NO_COUNTY_CITIES.size} 个为不设区地级市，无下级，预期返回 404`)

const progress = { done: 0, total: tasks.length }
const failures = []
const expectedEmpty = []

const results = await mapLimit(tasks, CONCURRENCY, async (task) => {
  const result = await fetchWithRetry(task.code, task.kind)
  progress.done += 1
  if (result.features === 0) {
    const expected = task.kind === 'city' && NO_COUNTY_CITIES.has(task.code)
    if (expected) expectedEmpty.push(task.code)
    else failures.push(result)
    process.stdout.write(`\r[${progress.done}/${progress.total}] ${expected ? '—' : '✗'} ${task.code} ${result.error ?? '空'}      `)
  } else {
    process.stdout.write(`\r[${progress.done}/${progress.total}] ✓ ${task.code} ${result.features} 个${result.cached ? '（缓存）' : ''}          `)
  }
  return result
})

console.log('\n')
console.log(JSON.stringify({
  ok: failures.length === 0,
  requested: progress.total,
  succeeded: results.filter((result) => result.features > 0).length,
  expectedEmpty,
  failed: failures.length,
  failures: failures.map((failure) => `${failure.code}(${failure.kind}): ${failure.error}`),
}, null, 2))

if (failures.length) process.exitCode = 1
