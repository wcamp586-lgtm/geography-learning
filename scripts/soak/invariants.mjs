import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const MODES = new Set(['map-city', 'shape-name', 'city-plate', 'plate-city', 'triple'])
const PROVINCE_MODES = new Set(['map-city', 'shape-name'])
const LEVELS = new Set(['province', 'prefecture'])
const TASK_REASONS = new Set(['new', 'due', 'relearn', 'manual'])

function finiteNonNegative(value) {
  return Number.isFinite(value) && value >= 0
}

function validDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

export async function loadCatalog(projectRoot) {
  const [dataText, topologyText] = await Promise.all([
    readFile(join(projectRoot, 'src', 'data', 'regions.generated.json'), 'utf8'),
    readFile(join(projectRoot, 'node_modules', 'cn-atlas', 'cn-atlas.json'), 'utf8'),
  ])
  const data = JSON.parse(dataText)
  const topology = JSON.parse(topologyText)
  const regionIds = new Set(data.regions.map((item) => item.id))
  const provinceIds = new Set(data.provinces.map((item) => item.id))
  const specialIds = new Set(data.specialRegions.map((item) => item.id))
  const prefectureProvinceIds = new Set(data.regions.map((item) => item.provinceId))
  const primaryPlates = data.regions.map((item) => item.primaryPlate)
  const plateEntries = []
  const geometryIds = topology.objects.prefectures.geometries.map(
    (geometry) => String(geometry.properties.id),
  )
  const expectedGeometryIds = new Set([...regionIds, ...specialIds])
  const errors = []

  const expectedSummary = { total: 333, 地级市: 293, 地区: 7, 自治州: 30, 盟: 3 }
  for (const [key, expected] of Object.entries(expectedSummary)) {
    if (data.summary[key] !== expected) {
      errors.push(`summary.${key}: expected ${expected}, got ${data.summary[key]}`)
    }
  }
  if (data.provinces.length !== 34) errors.push(`provinces: expected 34, got ${data.provinces.length}`)
  if (data.specialRegions.length !== 39) {
    errors.push(`specialRegions: expected 39, got ${data.specialRegions.length}`)
  }
  if (regionIds.size !== 333) errors.push(`unique region ids: expected 333, got ${regionIds.size}`)
  if (new Set(primaryPlates).size !== 333 || primaryPlates.some((plate) => !plate)) {
    errors.push('333 个主车牌必须全部非空且唯一')
  }
  if (geometryIds.length !== 372 || new Set(geometryIds).size !== 372) {
    errors.push(`geometry ids: expected 372 unique, got ${geometryIds.length}/${new Set(geometryIds).size}`)
  }
  const missingGeometry = [...expectedGeometryIds].filter((id) => !geometryIds.includes(id))
  const unclassifiedGeometry = geometryIds.filter((id) => !expectedGeometryIds.has(id))
  if (missingGeometry.length) errors.push(`missing geometry ids: ${missingGeometry.join(',')}`)
  if (unclassifiedGeometry.length) errors.push(`unclassified geometry ids: ${unclassifiedGeometry.join(',')}`)
  for (const region of data.regions) {
    if (!provinceIds.has(region.provinceId)) errors.push(`${region.id} 引用未知省份 ${region.provinceId}`)
    if (!/^https?:\/\//.test(region.sourceUrl)) errors.push(`${region.id} 来源地址非法`)
    if (region.verifiedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(region.verifiedAt)) {
      errors.push(`${region.id} 核验日期非法`)
    }
    if (region.supplementaryPlates?.includes(region.primaryPlate)) {
      errors.push(`${region.id} 补充代码与主代码重复`)
    }
    if (!Array.isArray(region.plateAssignments) || !region.plateAssignments.length) {
      errors.push(`${region.id} 缺少 plateAssignments`)
    } else {
      const assignmentCodes = new Set()
      for (const assignment of region.plateAssignments) {
        if (!assignment || typeof assignment.code !== 'string' || !assignment.code) {
          errors.push(`${region.id} 存在非法 plateAssignments.code`)
          continue
        }
        if (assignmentCodes.has(assignment.code)) {
          errors.push(`${region.id} 重复声明车牌 ${assignment.code}`)
        }
        assignmentCodes.add(assignment.code)
        plateEntries.push([assignment.code, region])
      }
      if (!assignmentCodes.has(region.primaryPlate)) {
        errors.push(`${region.id} 的主车牌 ${region.primaryPlate} 未出现在 plateAssignments`)
      }
    }
  }

  const plateOwners = new Map()
  for (const [code, region] of plateEntries) {
    const owner = plateOwners.get(code)
    if (owner && owner.id !== region.id) {
      errors.push(`车牌 ${code} 同时映射 ${owner.id}/${region.id}`)
    } else {
      plateOwners.set(code, region)
    }
  }

  if (errors.length) throw new Error(`静态数据不变量失败：\n- ${errors.join('\n- ')}`)

  return {
    data,
    topology,
    regionIds,
    provinceIds,
    specialIds,
    prefectureProvinceIds,
    regionByName: new Map(data.regions.map((item) => [item.name, item])),
    // plate-city 的进阶变体会抽取并行、地域和历史代码，不能只索引主代码。
    regionByPlate: plateOwners,
    provinceByName: new Map(data.provinces.map((item) => [item.name, item])),
    staticStats: {
      regions: data.regions.length,
      provinces: data.provinces.length,
      specialRegions: data.specialRegions.length,
      geometries: geometryIds.length,
      primaryPlateUnique: new Set(primaryPlates).size,
      plateCodes: plateOwners.size,
    },
  }
}

export function validateProgress(progress, catalog) {
  const errors = []
  const warnings = []
  if (!progress || typeof progress !== 'object') {
    return { valid: false, errors: ['进度不是对象'], warnings, stats: {} }
  }
  if (progress.schemaVersion !== 1 && progress.schemaVersion !== 2) {
    errors.push(`schemaVersion=${progress.schemaVersion}`)
  }
  if (progress.schemaVersion === 2) {
    for (const field of ['appVersion', 'datasetVersion', 'contentRevision']) {
      if (typeof progress[field] !== 'string' || !progress[field]) errors.push(`${field}非法`)
    }
  }
  if (!progress.cards || typeof progress.cards !== 'object' || Array.isArray(progress.cards)) {
    errors.push('cards 不是对象')
  }
  if (!Array.isArray(progress.history)) errors.push('history 不是数组')
  if (!progress.daily || typeof progress.daily !== 'object' || Array.isArray(progress.daily)) {
    errors.push('daily 不是对象')
  }
  if (!progress.settings || typeof progress.settings !== 'object') errors.push('settings 不是对象')
  if (errors.length) return { valid: false, errors, warnings, stats: {} }

  const { level, mode, selectedProvinceId } = progress.settings
  if (!LEVELS.has(level)) errors.push(`未知学习层级 ${level}`)
  if (!MODES.has(mode)) errors.push(`未知训练模式 ${mode}`)
  if (level === 'province' && !PROVINCE_MODES.has(mode)) errors.push(`省级阶段不允许模式 ${mode}`)
  if (!catalog.provinceIds.has(selectedProvinceId)) errors.push(`未知选中省份 ${selectedProvinceId}`)
  if (level === 'prefecture' && !catalog.prefectureProvinceIds.has(selectedProvinceId)) {
    errors.push(`地级阶段省份没有题库 ${selectedProvinceId}`)
  }

  let cardAttempts = 0
  let cardCorrect = 0
  let cardResponseMs = 0
  for (const [key, card] of Object.entries(progress.cards)) {
    const parts = key.split(':')
    if (parts.length !== 3) {
      errors.push(`非法卡片键 ${key}`)
      continue
    }
    const [cardLevel, cardMode, itemId] = parts
    if (!LEVELS.has(cardLevel)) errors.push(`${key}: 非法层级`)
    if (!MODES.has(cardMode)) errors.push(`${key}: 非法模式`)
    if (cardLevel === 'province' && !PROVINCE_MODES.has(cardMode)) errors.push(`${key}: 省级非法模式`)
    if (cardLevel === 'province' && !catalog.provinceIds.has(itemId)) errors.push(`${key}: 未知省级ID`)
    if (cardLevel === 'prefecture' && !catalog.regionIds.has(itemId)) errors.push(`${key}: 未知地级ID`)
    if (!card || typeof card !== 'object') {
      errors.push(`${key}: 卡片不是对象`)
      continue
    }
    if (!Number.isInteger(card.stage) || card.stage < 0 || card.stage > 5) errors.push(`${key}: stage越界`)
    for (const field of ['attempts', 'correct', 'lapses', 'responseMsTotal', 'consecutiveSessions']) {
      if (!finiteNonNegative(card[field])) errors.push(`${key}: ${field}非法`)
    }
    if (card.correct > card.attempts) errors.push(`${key}: correct > attempts`)
    if (card.lapses !== card.attempts - card.correct) errors.push(`${key}: lapses不守恒`)
    if (!validDate(card.dueAt)) errors.push(`${key}: dueAt非法`)
    if (card.lastAnsweredAt !== null && !validDate(card.lastAnsweredAt)) errors.push(`${key}: lastAnsweredAt非法`)
    if (card.lastCorrectDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(card.lastCorrectDate)) {
      errors.push(`${key}: lastCorrectDate非法`)
    }
    if (
      progress.schemaVersion === 2 &&
      card.lastAnswerCorrect !== null &&
      typeof card.lastAnswerCorrect !== 'boolean'
    ) {
      errors.push(`${key}: lastAnswerCorrect非法`)
    }
    cardAttempts += Number(card.attempts) || 0
    cardCorrect += Number(card.correct) || 0
    cardResponseMs += Number(card.responseMsTotal) || 0
  }

  if (progress.history.length > 500) errors.push(`history超过500：${progress.history.length}`)
  for (const [index, entry] of progress.history.entries()) {
    if (!entry || typeof entry !== 'object') {
      errors.push(`history[${index}]不是对象`)
      continue
    }
    if (typeof entry.cardKey !== 'string' || entry.cardKey.split(':').length !== 3) {
      errors.push(`history[${index}].cardKey非法`)
    }
    if (!validDate(entry.date)) errors.push(`history[${index}].date非法`)
    if (typeof entry.correct !== 'boolean') errors.push(`history[${index}].correct非法`)
    if (progress.schemaVersion === 2 && !TASK_REASONS.has(entry.reason)) {
      errors.push(`history[${index}].reason非法`)
    }
    if (progress.schemaVersion === 1 && typeof entry.wasReview !== 'boolean') {
      errors.push(`history[${index}].wasReview非法`)
    }
    if (!finiteNonNegative(entry.responseMs)) errors.push(`history[${index}].responseMs非法`)
  }

  let dailyAttempts = 0
  let dailyCorrect = 0
  for (const [date, daily] of Object.entries(progress.daily)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push(`daily日期非法 ${date}`)
    if (!daily || typeof daily !== 'object') {
      errors.push(`daily.${date}不是对象`)
      continue
    }
    for (const field of ['attempts', 'correct', 'seconds']) {
      if (!finiteNonNegative(daily[field])) errors.push(`daily.${date}.${field}非法`)
    }
    if (daily.correct > daily.attempts) errors.push(`daily.${date}: correct > attempts`)
    dailyAttempts += Number(daily.attempts) || 0
    dailyCorrect += Number(daily.correct) || 0
  }
  if (dailyAttempts !== cardAttempts) errors.push(`作答数不守恒 cards=${cardAttempts} daily=${dailyAttempts}`)
  if (dailyCorrect !== cardCorrect) errors.push(`正确数不守恒 cards=${cardCorrect} daily=${dailyCorrect}`)
  if (!Number.isInteger(progress.streakDays) || progress.streakDays < 0) errors.push('streakDays非法')
  if (progress.lastStudyDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(progress.lastStudyDate)) {
    errors.push('lastStudyDate非法')
  }
  if (cardResponseMs > 0 && cardResponseMs < cardAttempts * 250) {
    warnings.push('累计反应时间小于每题250ms下限')
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      cards: Object.keys(progress.cards).length,
      history: progress.history.length,
      daily: Object.keys(progress.daily).length,
      attempts: cardAttempts,
      correct: cardCorrect,
      responseMsTotal: cardResponseMs,
    },
  }
}
