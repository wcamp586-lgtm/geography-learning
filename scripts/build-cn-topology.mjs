#!/usr/bin/env node
/**
 * 从采集到的原始几何构建县级几何与三级邻接。
 *
 * 为什么用 TopoJSON 而不是原始 GeoJSON：
 *   1. 体积。96 万个坐标点在 GeoJSON 下约 18 MB，转成共享弧的
 *      TopoJSON 后降到三分之一左右，且单文件可直接内嵌进 HTML。
 *   2. 邻接。topojson-server 的 topology() 会推断共享弧，
 *      相邻单位在拓扑上是同一条弧，邻接关系由拓扑直接给出，
 *      不依赖浮点比较，也不需要额外的边段哈希。
 *
 * 省市两级的邻接另走行政隶属关系：省级几何来自 cn-atlas，
 * 地级几何来自 DataV，两者顶点切分方式不同，边界不重合，
 * 靠坐标匹配会得到错误结果。
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { topology } from 'topojson-server'
import { feature } from 'topojson-client'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rawDir = path.join(projectRoot, 'raw', 'cn-districts')
const outputPath = path.join(projectRoot, 'src', 'data', 'counties.generated.json')

const SOURCE_URL = 'https://geo.datav.aliyun.com/areas_v3/bound'
/** 量化精度：1e5 约等于 1 米，足够贴合行政边界又不会因浮点误差断开。 */
const QUANTIZATION = 1e5

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

/** 坐标保留 6 位小数：约 0.1 米，足够定位又不会给文件添乱。 */
function round6(value) {
  return Math.round(value * 1e6) / 1e6
}

const regions = readJson(path.join(projectRoot, 'src', 'data', 'regions.generated.json'))
const provinceById = new Map(regions.provinces.map((province) => [province.id, province]))
const prefectureById = new Map(regions.regions.map((region) => [region.id, region]))

/**
 * 直辖市名称表。
 *
 * 直辖市是省级单元，333 地级名录里没有它们，但它们的区是县级单位，
 * 需要知道父级名称才能标注归属。
 */
const municipalityNameById = new Map(
  regions.specialRegions
    .filter((region) => region.kind === '省级单元')
    .map((region) => [region.id, region.name]),
)

// 省级响应里是地级单位，市级响应里是县级单位，分层收集。
const prefectureFeatures = new Map()
const countyFeatures = new Map()

for (const file of readdirSync(rawDir)) {
  if (!file.endsWith('.json')) continue
  const parsed = readJson(path.join(rawDir, file))
  const target = file.endsWith('_province.json') ? prefectureFeatures : countyFeatures
  for (const item of parsed.features ?? []) {
    const code = String(item.properties?.adcode ?? '')
    if (!code || target.has(code)) continue
    target.set(code, item)
  }
}

/**
 * 从 TopoJSON 的共享弧反推邻接。
 *
 * 一个几何对象用到的弧若同时被另一个对象用到，两者接壤。
 * 这比比较坐标精确：共享弧是拓扑层面的同一段边界。
 */
/**
 * 从 TopoJSON 的共享弧反推邻接。
 *
 * 一个几何对象用到的弧若同时被另一个对象用到，两者接壤。
 * 这比比较坐标精确：共享弧是拓扑层面的同一段边界。
 *
 * arcs 的结构随几何类型而变：
 *   Polygon     → [arcIndex, ...]
 *   MultiPolygon → [[arcIndex, ...], ...]
 * 因此要递归收集到所有弧索引。
 */
function collectArcIndexes(arcs, sink) {
  if (typeof arcs[0] === 'number') {
    for (const arc of arcs) sink.push(arc)
    return
  }
  for (const entry of arcs) collectArcIndexes(entry, sink)
}

function adjacencyFromTopology(geometries) {
  const arcOwners = new Map()
  for (const geometry of geometries) {
    const code = String(geometry.properties.adcode)
    const indexes = []
    collectArcIndexes(geometry.arcs ?? [], indexes)
    for (const arc of indexes) {
      // TopoJSON 约定：负索引表示反向弧，其绝对弧号为 -arc-1。
      const index = arc < 0 ? -arc - 1 : arc
      if (!arcOwners.has(index)) arcOwners.set(index, new Set())
      arcOwners.get(index).add(code)
    }
  }

  const adjacency = new Map()
  for (const geometry of geometries) {
    adjacency.set(String(geometry.properties.adcode), new Set())
  }
  // 共享弧按「一对单位」归拢，后面用它算共享边界的中点。
  const sharedArcPairs = new Map()
  let sharedArcs = 0
  for (const [index, owners] of arcOwners) {
    if (owners.size < 2) continue
    sharedArcs += 1
    for (const left of owners) {
      for (const right of owners) {
        if (left === right) continue
        adjacency.get(left)?.add(right)
        const key = left < right ? `${left}|${right}` : `${right}|${left}`
        if (!sharedArcPairs.has(key)) sharedArcPairs.set(key, [])
        sharedArcPairs.get(key).push(index)
      }
    }
  }
  return { adjacency, sharedArcs, sharedArcPairs }
}

/**
 * 共享边界的中点与方位。
 *
 * 为什么不用形心连线：形心连线对狭长形体不准。丽水包含西南的遂昌、
 * 景宁、庆元，形心被拉到西南，算出来的方位与人的直觉对不上。
 *
 * 共享边界的中点才是「对方在我这一侧的哪边」的直接证据：
 * 上海金山区与嘉兴嘉善县的共享边界落在嘉兴的北侧，
 * 所以上海在嘉兴的北边。
 *
 * 判定方式：把共享边界中点落在目标包围盒的哪个三分区，
 * 得出东西南北，再按八方位合并。落在正中时退回形心连线。
 */
function arcPoints(arc, transform) {
  const points = []
  let x = 0
  let y = 0
  for (const [dx, dy] of arc) {
    x += dx
    y += dy
    points.push([
      x * transform.scale[0] + transform.translate[0],
      y * transform.scale[1] + transform.translate[1],
    ])
  }
  return points
}

function arcMidpoint(arc, transform) {
  const points = arcPoints(arc, transform)
  const middle = points[Math.floor(points.length / 2)]
  return middle
}

function bboxOf(points) {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minX, maxX, minY, maxY }
}

/** 由共享边界中点在目标包围盒中的位置推出方位。 */
function directionFromBorder(midpoint, bbox) {
  const width = bbox.maxX - bbox.minX
  const height = bbox.maxY - bbox.minY
  const thirdX = width / 3
  const thirdY = height / 3

  let vertical = ''
  if (midpoint[1] < bbox.minY + thirdY) vertical = 'north'
  else if (midpoint[1] > bbox.maxY - thirdY) vertical = 'south'

  let horizontal = ''
  if (midpoint[0] < bbox.minX + thirdX) horizontal = 'west'
  else if (midpoint[0] > bbox.maxX - thirdX) horizontal = 'east'

  if (!vertical && !horizontal) return null
  if (vertical === 'north' && horizontal === 'west') return 'northwest'
  if (vertical === 'north' && horizontal === 'east') return 'northeast'
  if (vertical === 'south' && horizontal === 'west') return 'southwest'
  if (vertical === 'south' && horizontal === 'east') return 'southeast'
  return vertical || horizontal
}

// 县级：逐市构建拓扑，保证同城各县共享弧。
const counties = []
let totalSharedArcs = 0

/**
 * 环方向。
 *
 * d3-geo 约定：外环顺时针（负有向面积），洞逆时针（正有向面积）。
 * DataV 的原始数据是逆时针的，直接用会被当成「洞」，
 * 渲染出「整个画布减去这个区」的补集——看起来就是一个大矩形。
 *
 * 注意：TopoJSON 的 arcs 是量化后的整数坐标，判断方向必须用还原后的坐标。
 */
function signedArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return sum / 2
}

/** 把一个环的方向规范为指定方向。 */
function orientRing(ring, clockwise) {
  const area = signedArea(ring)
  const isClockwise = area < 0
  if (isClockwise === clockwise) return ring
  return [...ring].reverse()
}

/**
 * 规范化一组几何的环方向：外环顺时针，洞逆时针。
 *
 * 输入是 GeoJSON 几何（坐标已还原），输出是同结构的新几何。
 */
function orientGeometry(geometry) {
  if (geometry.type === 'Polygon') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((ring, index) =>
        orientRing(ring, index === 0),
      ),
    }
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((polygon) =>
        polygon.map((ring, index) => orientRing(ring, index === 0)),
      ),
    }
  }
  return geometry
}

/**
 * 环的有向面积与形心。
 *
 * 形心用来算方位：内容里的记忆锚点会写「北邻苏州」，
 * 门禁要能验证这句话对不对，就必须有每个单位的几何中心。
 * 洞的面积是负的，用带符号面积加权求和，洞自然被扣掉。
 */
function ringArea(ring) {
  let sum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    sum += ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
  }
  return sum / 2
}

function ringCentroid(ring) {
  let cx = 0
  let cy = 0
  let crossSum = 0
  for (let index = 0; index < ring.length - 1; index += 1) {
    const cross = ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
    crossSum += cross
    cx += (ring[index][0] + ring[index + 1][0]) * cross
    cy += (ring[index][1] + ring[index + 1][1]) * cross
  }
  const area = crossSum / 2
  if (Math.abs(area) < 1e-12) return { x: ring[0][0], y: ring[0][1], area: 0 }
  return { x: cx / (6 * area), y: cy / (6 * area), area }
}

/** 几何的面积加权形心，跨多边形合并。 */
function geometryCentroid(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  let x = 0
  let y = 0
  let area = 0
  for (const polygon of polygons) {
    for (const ring of polygon) {
      const centroid = ringCentroid(ring)
      x += centroid.x * centroid.area
      y += centroid.y * centroid.area
      area += centroid.area
    }
  }
  if (Math.abs(area) < 1e-12) return null
  return { x: x / area, y: y / area, area: Math.abs(area) }
}

const countyByCity = new Map()
for (const item of countyFeatures.values()) {
  const parentCode = String(item.properties?.parent?.adcode ?? '')
  if (!countyByCity.has(parentCode)) countyByCity.set(parentCode, [])
  countyByCity.get(parentCode).push(item)
}

/**
 * 全国县级拓扑。
 *
 * 为什么是「全国一张」而不是「逐市一张」：
 *   1. 跨市邻接。逐市建拓扑时，一个县只能看到同市邻居，
 *      新郑市（郑州）就看不到隔壁许昌的长葛市。跨市邻接是真实地理，
 *      邻接题必须反映它。
 *   2. 直辖市与省界。直辖市是省级单元，没有下级地级，
 *      因此 333 地级名录里没有它们。逐市建拓扑就永远算不出
 *      「上海金山区与浙江嘉善县接壤」，省际邻接就会漏掉上海。
 *
 * topojson-server 的 topology() 会重新切弧，因此跨来源文件的边界
 * 也能对齐——实测嘉善县与金山区虽只共享 1 个顶点，仍被判为接壤。
 *
 * 实测：2814 个要素，0.74 秒，峰值内存 412 MB，产物 7.5 MB。
 */
const countyCollection = {
  type: 'FeatureCollection',
  features: [...countyFeatures.values()].map((item) => ({
    ...item,
    geometry: orientGeometry(item.geometry),
  })),
}
const countyTopology = topology({ counties: countyCollection }, QUANTIZATION)
const countyGeometriesRaw = countyTopology.objects.counties.geometries
const countyCentroidArea = new Map()
const countyArcs = adjacencyFromTopology(countyGeometriesRaw)
totalSharedArcs = countyArcs.sharedArcs

/**
 * 县界几何。
 *
 * 全局弧只存一份，各市只引用弧索引。逐市复制弧数组会让文件膨胀
 * 到几百 MB——引用全局弧，产物大小与逐市存储持平。
 */
const countyGeometries = {}
for (const [cityCode, items] of countyByCity) {
  countyGeometries[cityCode] = {
    geometries: items.map((item) => {
      const code = String(item.properties.adcode)
      const geometry = countyGeometriesRaw.find((candidate) => String(candidate.properties.adcode) === code)
      return {
        type: geometry.type,
        arcs: geometry.arcs,
        properties: {
          adcode: code,
          name: geometry.properties.name,
          地名: geometry.properties.name,
        },
      }
    }),
  }
}

for (const [cityCode, items] of countyByCity) {
  const parentRegion = prefectureById.get(cityCode)
  for (const item of items) {
    const code = String(item.properties.adcode)
    const neighbors = [...(countyArcs.adjacency.get(code) ?? [])].sort()
    const centroid = geometryCentroid(item.geometry)
    if (centroid) countyCentroidArea.set(code, { lon: centroid.x, lat: centroid.y, area: centroid.area })
    counties.push({
      id: code,
      name: item.properties.name,
      // 直辖市的区没有下级地级，父级就是直辖市本身。
      provinceId: parentRegion ? parentRegion.provinceId : municipalityNameById.has(cityCode) ? cityCode : '',
      province: parentRegion ? parentRegion.province : municipalityNameById.get(cityCode) ?? '',
      prefectureId: cityCode,
      prefecture: parentRegion ? parentRegion.name : municipalityNameById.get(cityCode) ?? '',
      type: item.properties.level === 'district' ? '县级' : item.properties.level ?? '县级',
      // 岛屿与飞地型政区没有陆上邻居，属于地理事实，显式标注而不是填成空。
      isolated: neighbors.length === 0,
      neighbors,
      centroid: centroid ? [round6(centroid.x), round6(centroid.y)] : null,
    })
  }
}

counties.sort((a, b) => a.id.localeCompare(b.id))

// 地级：同样用拓扑算相邻地级。
const prefectureCollection = { type: 'FeatureCollection', features: [...prefectureFeatures.values()] }
const prefectureTopology = topology({ prefectures: prefectureCollection }, QUANTIZATION)
const prefectureArcs = adjacencyFromTopology(prefectureTopology.objects.prefectures.geometries)

// 地级形心：DataV 的省级响应里带着地级几何，直接算。
const prefectureCentroids = new Map()
for (const [code, feature] of prefectureFeatures) {
  const centroid = geometryCentroid(feature.geometry)
  if (centroid) {
    prefectureCentroids.set(code, {
      lon: round6(centroid.x),
      lat: round6(centroid.y),
      area: Math.round(centroid.area * 1e6) / 1e6,
    })
  }
}

// 省级形心：省界来自 cn-atlas，与 DataV 的地级几何顶点切分方式不同，
// 靠坐标匹配会得到错误结果。改用地级形心按面积加权——
// 省就是它的地级之和，这样算出来的方位与地级邻接关系自洽。
const provinceCentroids = new Map()
for (const province of regions.provinces) {
  let x = 0
  let y = 0
  let area = 0
  for (const region of regions.regions) {
    if (region.provinceId !== province.id) continue
    const centroid = prefectureCentroids.get(region.id)
    if (!centroid) continue
    x += centroid.lon * centroid.area
    y += centroid.lat * centroid.area
    area += centroid.area
  }
  // 直辖市没有下级地级，用它各区的形心加权。
  for (const county of counties) {
    if (county.prefectureId !== province.id) continue
    const centroid = countyCentroidArea.get(county.id)
    if (!centroid) continue
    x += centroid.lon * centroid.area
    y += centroid.lat * centroid.area
    area += centroid.area
  }
  if (area > 0) {
    provinceCentroids.set(province.id, {
      lon: round6(x / area),
      lat: round6(y / area),
      area: Math.round(area * 1e6) / 1e6,
    })
  }
}

// 省直管县级单位与地级同级地接壤，但不在 333 地级题库内，
// 因此从地级邻接表剔除，否则邻接题会给出无法作答的选项。
const directCountyIds = new Set(
  regions.specialRegions.filter((item) => item.kind === '省直管县级单元').map((item) => item.id),
)

const prefectureNeighbors = new Map()
const directCountyNeighbors = new Map()
for (const region of regions.regions) {
  const all = [...(prefectureArcs.adjacency.get(region.id) ?? [])]
  prefectureNeighbors.set(region.id, all.filter((id) => !directCountyIds.has(id)).sort())
  directCountyNeighbors.set(region.id, all.filter((id) => directCountyIds.has(id)).sort())
}

// 省际邻接。
//
// 省界几何来自 cn-atlas，地级几何来自 DataV，两者顶点切分方式不同，
// 边界不重合，直接比对坐标会漏掉或误判。但地级与地级之间是精确的：
// 只要甲省的一个地级与乙省的一个地级接壤，两省就接壤。
// 由此推出省际邻接，与地级邻接自洽，不需要另造一套坐标匹配。
const provinceIdByPrefecture = new Map(regions.regions.map((region) => [region.id, region.provinceId]))
const provinceAdjacency = new Map()
for (const province of regions.provinces) provinceAdjacency.set(province.id, new Set())
for (const [prefectureId, neighbors] of prefectureNeighbors) {
  const provinceId = provinceIdByPrefecture.get(prefectureId)
  if (!provinceId) continue
  for (const neighborId of neighbors) {
    const neighborProvinceId = provinceIdByPrefecture.get(neighborId)
    if (!neighborProvinceId || neighborProvinceId === provinceId) continue
    provinceAdjacency.get(provinceId)?.add(neighborProvinceId)
    provinceAdjacency.get(neighborProvinceId)?.add(provinceId)
  }
}

// 直辖市与邻省、邻地级的接壤。
//
// 直辖市是省级单元，没有下级地级，因此不在 333 地级名录里，
// 也就无法从地级拓扑里推出它们的邻接。只能从县级邻接推：
// 上海金山区与浙江嘉善县接壤，于是嘉兴与上海接壤，
// 浙江省与上海市接壤。两级一起推出来。
const municipalityAdjacency = new Map()
const countyById = new Map(counties.map((county) => [county.id, county]))
for (const [countyId, neighbors] of countyArcs.adjacency) {
  const county = countyById.get(countyId)
  if (!county) continue
  for (const neighborId of neighbors) {
    const neighbor = countyById.get(neighborId)
    if (!neighbor) continue
    const leftMunicipal = municipalityNameById.has(county.prefectureId) ? county.prefectureId : null
    const rightMunicipal = municipalityNameById.has(neighbor.prefectureId) ? neighbor.prefectureId : null
    if (leftMunicipal && !rightMunicipal) {
      municipalityAdjacency.set(leftMunicipal, neighbor.provinceId)
      provinceAdjacency.get(leftMunicipal)?.add(neighbor.provinceId)
      provinceAdjacency.get(neighbor.provinceId)?.add(leftMunicipal)
      // 地级层：嘉兴的县接着上海的区，嘉兴就接上海。
      const prefecture = prefectureById.get(county.prefectureId)
      if (prefecture) {
        if (!prefectureNeighbors.has(prefecture.id)) prefectureNeighbors.set(prefecture.id, [])
        prefectureNeighbors.get(prefecture.id).push(leftMunicipal)
      }
    } else if (rightMunicipal && !leftMunicipal) {
      municipalityAdjacency.set(rightMunicipal, county.provinceId)
      provinceAdjacency.get(rightMunicipal)?.add(county.provinceId)
      provinceAdjacency.get(county.provinceId)?.add(rightMunicipal)
      // 地级层：嘉善县接着上海的区，嘉兴就接上海。
      const prefecture = prefectureById.get(county.prefectureId)
      if (prefecture) {
        if (!prefectureNeighbors.has(prefecture.id)) prefectureNeighbors.set(prefecture.id, [])
        prefectureNeighbors.get(prefecture.id).push(rightMunicipal)
      }
    }
  }
}
// 补进直辖市后重新去重排序。
for (const [prefectureId, list] of prefectureNeighbors) {
  prefectureNeighbors.set(prefectureId, [...new Set(list)].sort())
}

// 省—地级邻接走行政隶属：地级知道自己的省。
const provinceNeighbors = new Map()
for (const province of regions.provinces) provinceNeighbors.set(province.id, new Set())
for (const region of regions.regions) {
  provinceNeighbors.get(region.provinceId)?.add(region.id)
}
for (const special of regions.specialRegions) {
  if (special.kind !== '省直管县级单元') continue
  provinceNeighbors.get(special.provinceId)?.add(special.id)
}

const output = {
  schemaVersion: 1,
  datasetVersion: regions.datasetVersion,
  generatedAt: new Date().toISOString().slice(0, 10),
  source: {
    name: 'DataV.GeoAtlas 行政区划边界',
    url: SOURCE_URL,
    note: '省级响应含地级单位，市级响应含县级单位。几何经 topojson-server 量化为共享弧拓扑，邻接关系由共享弧直接给出。',
    quantization: QUANTIZATION,
  },
  summary: {
    counties: counties.length,
    countyIsolated: counties.filter((county) => county.isolated).length,
    countySharedArcs: totalSharedArcs,
    prefectureSharedArcs: prefectureArcs.sharedArcs,
  },
  counties,
  prefectureNeighbors: Object.fromEntries(prefectureNeighbors),
  directCountyNeighbors: Object.fromEntries(directCountyNeighbors),
  provinceNeighbors: Object.fromEntries(
    [...provinceNeighbors.entries()].map(([id, set]) => [id, [...set].sort()]),
  ),
  // 省际邻接：由地级邻接推出，与地级邻接自洽。
  provinceAdjacency: Object.fromEntries(
    [...provinceAdjacency.entries()].map(([id, set]) => [id, [...set].sort()]),
  ),
  // 形心：记忆锚点写「北邻苏州」时，门禁要用它验证方位。
  prefectureCentroids: Object.fromEntries(
    [...prefectureCentroids.entries()].map(([id, centroid]) => [id, [centroid.lon, centroid.lat]]),
  ),
  provinceCentroids: Object.fromEntries(
    [...provinceCentroids.entries()].map(([id, centroid]) => [id, [centroid.lon, centroid.lat]]),
  ),
  // 直辖市与邻省的接壤，直辖市没有下级地级，只能从县级邻接推。
  municipalityAdjacency: Object.fromEntries(municipalityAdjacency),
}

writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8')

// 县界几何单独成文件：它有 7.9 MB，与邻接表混在一起会让数据文件难读。
const geometryPath = path.join(projectRoot, 'src', 'data', 'county-geometry.generated.json')
writeFileSync(
  geometryPath,
  `${JSON.stringify({
    schemaVersion: 2,
    quantization: QUANTIZATION,
    transform: countyTopology.transform,
    arcs: countyTopology.arcs,
    cities: countyGeometries,
  })}\n`,
  'utf8',
)

console.log(JSON.stringify({
  ok: true,
  output: path.relative(projectRoot, outputPath),
  geometry: path.relative(projectRoot, geometryPath),
  counties: counties.length,
  isolated: output.summary.countyIsolated,
  countySharedArcs: totalSharedArcs,
  prefectureSharedArcs: prefectureArcs.sharedArcs,
  geometrySizeMB: Number((Buffer.byteLength(JSON.stringify(countyGeometries)) / 1024 / 1024).toFixed(2)),
}, null, 2))
