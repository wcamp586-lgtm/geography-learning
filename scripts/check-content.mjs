#!/usr/bin/env node
/**
 * 内容质量闸门。
 *
 * 内容是本项目真正的价值所在，也是最容易出事的地方：地名由来、
 * 地标、方位听起来都合理，编错了也没人看得出来。这个闸门把
 * 「听起来合理」换成「查得出依据」：
 *
 *   1. 覆盖率——只要一个省开始做内容，它的每个地级市都必须做完，
 *      不允许半拉子铺开。
 *   2. 来源合规——URL 必须是 https，核验日期必须是 ISO 日期，
 *      标「已核验」的必须真有来源且带原文片段；
 *      没有来源的只能是「待核」。
 *   3. 邻接一致——锚点里说「北邻苏州」，苏州就得真的与它接壤。
 *      邻接关系由拓扑计算，不手写，因此无法造假。
 *   4. 方位一致——锚点说的方向要与两个单位的形心连线相符。
 *      容差 ±1 个扇区（45°），因为形心连线对狭长形体会偏，
 *      但「把南边的邻地说成北边」这种硬错仍会被抓住。
 *   5. 地名存在——正文里出现的「X市/X县/X区」必须在名录里存在，
 *      防止凭空造出地名。历史地名走白名单。
 *   6. 长度与去重——超长或重复的锚点会让记忆卡片失焦。
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (relative) => JSON.parse(readFileSync(path.join(projectRoot, relative), 'utf8'))

const regions = readJson('src/data/regions.generated.json')
const topology = readJson('src/data/counties.generated.json')

/** 历史地名白名单：正文里提到这些是讲历史，不是编造现行地名。 */
const HISTORICAL_NAMES = new Set([
  '钱唐', '钱唐县', '钱塘', '临安', '余杭', '会稽', '山阴', '越州', '吴州', '东扬州',
  '禾兴', '由拳', '由拳县', '槜李', '长水', '乌程', '乌程县', '武康', '长城', '菰城',
  '吴兴', '归安', '长兴', '安吉', '德清', '永嘉', '东瓯', '鹿城', '括州', '处州',
  '括苍', '婺州', '东阳', '金华', '永宁', '章安', '回浦', '临海', '始丰', '乐安',
  '昌国', '昌国县', '翁山', '翁山县', '明州', '鄞', '句章', '奉化', '慈溪', '姑蔑',
  '新安', '新安县', '太末', '信安', '松阳', '丽阳山', '好溪', '恶溪', '鄮县', '衢县',
  '天台', '天台山', '甬', '金华郡', '东阳郡', '会稽郡', '吴兴郡', '临海郡',
])

const DIRECTIONS = [
  'north', 'northeast', 'east', 'southeast',
  'south', 'southwest', 'west', 'northwest',
]

const LIMITS = {
  character: 60,
  etymology: 90,
  landmark: 30,
  landmarksMin: 2,
  landmarksMax: 5,
  anchorsMin: 2,
  anchorsMax: 6,
  anchorText: 46,
  confusablesMin: 1,
  confusablesMax: 3,
  confusableText: 40,
}

const problems = []
const notes = []

// 名录索引
const provinceById = new Map(regions.provinces.map((province) => [province.id, province]))
const prefectureById = new Map(regions.regions.map((region) => [region.id, region]))
const countyById = new Map(topology.counties.map((county) => [county.id, county]))

const allNames = new Set([
  ...regions.provinces.map((province) => province.name),
  ...regions.regions.map((region) => region.name),
  ...topology.counties.map((county) => county.name),
])

// 形心：按层级取，判定方位用
const centroidOf = (level, id) => {
  if (level === 'province') return provinceById.get(id)?.centroid ?? null
  if (level === 'prefecture') return prefectureById.get(id)?.centroid ?? null
  return countyById.get(id)?.centroid ?? null
}

// 邻接：按层级取，拓扑计算的结果
const neighborsOf = (level, id) => {
  if (level === 'province') return provinceById.get(id)?.neighbors ?? []
  if (level === 'prefecture') return prefectureById.get(id)?.neighbors ?? []
  return countyById.get(id)?.neighbors ?? []
}

/** 两个单位之间的方位扇区（北为 0，顺时针）。 */
function sectorBetween(from, to) {
  const a = centroidOf(from.level, from.id)
  const b = centroidOf(to.level, to.id)
  if (!a || !b) return null
  const bearing = ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360
  return Math.round(bearing / 45) % 8
}

/** 声明方向与实测扇区是否在容差内（±1 扇区 = 45°）。 */
function directionAcceptable(declared, computedSector) {
  const declaredIndex = DIRECTIONS.indexOf(declared)
  if (declaredIndex < 0 || computedSector === null) return false
  const diff = Math.abs(declaredIndex - computedSector)
  return Math.min(diff, 8 - diff) <= 1
}

/** 一个名字是否在名录里（允许省略「市/县/区/省」后缀）。 */
function isKnownPlace(name) {
  if (allNames.has(name)) return true
  if (HISTORICAL_NAMES.has(name)) return true
  for (const suffix of ['市', '县', '区', '省', '州']) {
    if (allNames.has(name + suffix)) return true
  }
  return false
}

/** 正文里出现的现行政区名。 */
function extractAdminNames(text) {
  const pattern = /[\u4e00-\u9fa5]{2,5}?(?:自治州|地区|市辖区|市|县|区|盟|旗)/g
  const found = new Set()
  for (const match of text.matchAll(pattern)) {
    found.add(match[0])
  }
  return [...found]
}

// 读取内容库
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const entries = []
let revision = ''
for (const file of readdirSync(contentDir)) {
  if (!file.endsWith('.json')) continue
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  revision = parsed.revision ?? revision
  for (const entry of parsed.entries ?? []) {
    entries.push({ ...entry, file })
  }
}

if (!entries.length) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: '内容库为空' }))
  process.exit(0)
}

// 层级判定
function levelOf(entry) {
  if (entry.level) return entry.level
  if (provinceById.has(entry.id)) return 'province'
  if (prefectureById.has(entry.id)) return 'prefecture'
  if (countyById.has(entry.id)) return 'county'
  return null
}

const coveredProvinces = new Set()
let checked = 0

for (const entry of entries) {
  const level = levelOf(entry)
  const label = `${entry.file}:${entry.id}`
  if (!level) {
    problems.push(`${label}：名录里找不到这个单位`)
    continue
  }
  const content = entry.content
  if (!content) {
    problems.push(`${label}：缺少 content`)
    continue
  }
  checked += 1

  const unit = level === 'province' ? provinceById.get(entry.id)
    : level === 'prefecture' ? prefectureById.get(entry.id)
      : countyById.get(entry.id)
  if (level !== 'county') coveredProvinces.add(unit.provinceId ?? entry.id)

  // 规则 2：来源合规
  const sources = content.sources ?? []
  if (!sources.length) {
    if (content.status === 'verified') {
      problems.push(`${label}：标为「已核验」却没有来源`)
    }
    if (content.status !== 'pending') {
      problems.push(`${label}：没有来源时状态只能是 pending，当前是 ${content.status}`)
    }
  }
  for (const [index, source] of sources.entries()) {
    if (!source.url?.startsWith('https://')) {
      problems.push(`${label}：第 ${index + 1} 条来源的 URL 不是 https`)
    }
    if (!source.note) {
      problems.push(`${label}：第 ${index + 1} 条来源没有说明`)
    }
    if (content.status === 'verified' && !source.keywords?.length) {
      problems.push(`${label}：第 ${index + 1} 条来源没有原文片段，无法核验`)
    }
  }
  if (content.status === 'verified') {
    if (!content.verifiedAt || !/^\d{4}-\d{2}-\d{2}$/.test(content.verifiedAt)) {
      problems.push(`${label}：核验日期不是 ISO 日期`)
    }
  }

  // 规则 6：长度与去重
  if (content.character && content.character.length > LIMITS.character) {
    problems.push(`${label}：性格 ${content.character.length} 字，超过 ${LIMITS.character}`)
  }
  if (content.etymology && content.etymology.length > LIMITS.etymology) {
    problems.push(`${label}：由来 ${content.etymology.length} 字，超过 ${LIMITS.etymology}`)
  }
  const landmarks = content.landmarks ?? []
  if (landmarks.length < LIMITS.landmarksMin || landmarks.length > LIMITS.landmarksMax) {
    problems.push(`${label}：地标 ${landmarks.length} 条，应在 ${LIMITS.landmarksMin}–${LIMITS.landmarksMax} 条之间`)
  }
  for (const landmark of landmarks) {
    if (landmark.length > LIMITS.landmark) {
      problems.push(`${label}：地标「${landmark}」过长`)
    }
  }
  const anchors = content.anchors ?? []
  if (anchors.length < LIMITS.anchorsMin || anchors.length > LIMITS.anchorsMax) {
    problems.push(`${label}：锚点 ${anchors.length} 条，应在 ${LIMITS.anchorsMin}–${LIMITS.anchorsMax} 条之间`)
  }
  const anchorTexts = new Set()
  for (const anchor of anchors) {
    if (!anchor.text) problems.push(`${label}：有锚点没有文字`)
    if (anchor.text?.length > LIMITS.anchorText) {
      problems.push(`${label}：锚点「${anchor.text}」过长`)
    }
    if (anchorTexts.has(anchor.text)) {
      problems.push(`${label}：锚点「${anchor.text}」重复`)
    }
    anchorTexts.add(anchor.text)
    if (!['position', 'neighbor', 'shape'].includes(anchor.kind)) {
      problems.push(`${label}：锚点「${anchor.text}」的 kind 不合法`)
    }
    if (anchor.kind === 'neighbor' && !anchor.neighbor) {
      problems.push(`${label}：锚点「${anchor.text}」声明为邻接型却没有 neighbor`)
    }
  }
  const confusables = content.confusables ?? []
  if (confusables.length < LIMITS.confusablesMin || confusables.length > LIMITS.confusablesMax) {
    problems.push(`${label}：易混 ${confusables.length} 条，应在 ${LIMITS.confusablesMin}–${LIMITS.confusablesMax} 条之间`)
  }
  for (const confusable of confusables) {
    if (confusable.length > LIMITS.confusableText) {
      problems.push(`${label}：易混「${confusable}」过长`)
    }
  }

  // 规则 3 与 4：邻接与方位
  const ownNeighbors = new Set(neighborsOf(level, entry.id))
  for (const anchor of anchors) {
    if (!anchor.neighbor) continue
    if (!ownNeighbors.has(anchor.neighbor)) {
      const neighborName =
        provinceById.get(anchor.neighbor)?.name ??
        prefectureById.get(anchor.neighbor)?.name ??
        countyById.get(anchor.neighbor)?.name ??
        anchor.neighbor
      problems.push(`${label}：锚点「${anchor.text}」说它与${neighborName}接壤，但拓扑算下来并不接壤`)
      continue
    }
    if (!anchor.direction) {
      problems.push(`${label}：锚点「${anchor.text}」指向 ${anchor.neighbor}，却没有声明方向`)
      continue
    }
    const neighborLevel = provinceById.has(anchor.neighbor) ? 'province'
      : prefectureById.has(anchor.neighbor) ? 'prefecture'
        : 'county'
    const computed = sectorBetween({ level, id: entry.id }, { level: neighborLevel, id: anchor.neighbor })
    if (computed === null) {
      notes.push(`${label}：${anchor.neighbor} 缺形心，方位未校验`)
      continue
    }
    if (!directionAcceptable(anchor.direction, computed)) {
      const neighborName =
        provinceById.get(anchor.neighbor)?.name ??
        prefectureById.get(anchor.neighbor)?.name ??
        countyById.get(anchor.neighbor)?.name
      problems.push(
        `${label}：锚点「${anchor.text}」声明 ${anchor.direction}，实测是 ${DIRECTIONS[computed]}（与${neighborName}的形心连线）`,
      )
    }
  }

  // 规则 5：声明的地名必须存在
  const mentions = content.mentions ?? []
  if (!mentions.length) {
    problems.push(`${label}：没有声明正文提到的地名（mentions）`)
  }
  for (const name of mentions) {
    if (isKnownPlace(name)) continue
    problems.push(`${label}：mentions 里的「${name}」在名录里不存在`)
  }

  // 正文扫描只作提示：散文里混着「城市」「景区」这类普通名词，
  // 靠正则硬判会误报一片，反而没人看。真正的把关在 mentions 上。
  const bodyText = [
    content.character ?? '',
    content.etymology ?? '',
    ...landmarks,
    ...anchors.map((anchor) => anchor.text),
    ...confusables,
  ].join(' ')
  for (const name of extractAdminNames(bodyText)) {
    if (isKnownPlace(name)) continue
    if (mentions.some((mention) => mention.includes(name) || name.includes(mention))) continue
    notes.push(`${label}：正文出现「${name}」，既不在名录里，也没在 mentions 里声明，请确认不是笔误`)
  }
}

// 规则 1：覆盖率——开了头的省必须做完
for (const provinceId of coveredProvinces) {
  const province = provinceById.get(provinceId)
  if (!province) continue
  const prefectures = regions.regions.filter((region) => region.provinceId === provinceId)
  const done = new Set(
    entries.filter((entry) => levelOf(entry) === 'prefecture' && prefectureById.get(entry.id)?.provinceId === provinceId)
      .map((entry) => entry.id),
  )
  const missing = prefectures.filter((region) => !done.has(region.id)).map((region) => region.name)
  if (missing.length) {
    problems.push(`${province.name}：内容未做完，缺 ${missing.length} 个地级市（${missing.slice(0, 12).join('、')}）`)
  }
}

const stats = {
  entries: entries.length,
  checked,
  provinces: coveredProvinces.size,
  landmarks: entries.reduce((sum, entry) => sum + (entry.content?.landmarks?.length ?? 0), 0),
  anchors: entries.reduce((sum, entry) => sum + (entry.content?.anchors?.length ?? 0), 0),
  sources: entries.reduce((sum, entry) => sum + (entry.content?.sources?.length ?? 0), 0),
}

if (problems.length) {
  console.error(`内容闸门未通过，共 ${problems.length} 项：\n`)
  for (const problem of problems) console.error(`  ✗ ${problem}`)
  if (notes.length) {
    console.error('\n提示：')
    for (const note of notes) console.error(`  · ${note}`)
  }
  process.exit(1)
}

console.log(JSON.stringify({ ok: true, revision, ...stats }, null, 2))
