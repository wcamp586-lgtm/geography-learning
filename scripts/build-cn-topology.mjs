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

const regions = readJson(path.join(projectRoot, 'src', 'data', 'regions.generated.json'))
const provinceById = new Map(regions.provinces.map((province) => [province.id, province]))
const prefectureById = new Map(regions.regions.map((region) => [region.id, region]))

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
  let sharedArcs = 0
  for (const owners of arcOwners.values()) {
    if (owners.size < 2) continue
    sharedArcs += 1
    for (const left of owners) {
      for (const right of owners) {
        if (left !== right) adjacency.get(left)?.add(right)
      }
    }
  }
  return { adjacency, sharedArcs }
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

const countyByCity = new Map()
for (const item of countyFeatures.values()) {
  const parentCode = String(item.properties?.parent?.adcode ?? '')
  if (!countyByCity.has(parentCode)) countyByCity.set(parentCode, [])
  countyByCity.get(parentCode).push(item)
}

/**
 * 市级县界拓扑。
 *
 * 按市分开存储，地图进入某个市时才需要那份数据。
 * 全量 7.9 MB，平均每市 24 KB，内嵌进单 HTML 后完全可接受。
 */
const countyGeometries = {}

for (const [cityCode, items] of countyByCity) {
  // 先把环方向规范好，再送进 topology()。
  // 这样共享弧与方向都正确，d3-geo 才能正确填充。
  const oriented = items.map((item) => ({
    ...item,
    geometry: orientGeometry(item.geometry),
  }))
  const collection = { type: 'FeatureCollection', features: oriented }
  const built = topology({ counties: collection }, QUANTIZATION)
  const geometries = built.objects.counties.geometries
  const { adjacency, sharedArcs } = adjacencyFromTopology(geometries)
  totalSharedArcs += sharedArcs

  countyGeometries[cityCode] = {
    arcs: built.arcs,
    transform: built.transform,
    // 每个几何体只保留渲染需要的属性，避免把 DataV 的冗余字段带进来。
    geometries: geometries.map((geometry) => ({
      type: geometry.type,
      arcs: geometry.arcs,
      properties: {
        adcode: geometry.properties.adcode,
        name: geometry.properties.name,
        地名: geometry.properties.name,
      },
    })),
  }

  const parentRegion = prefectureById.get(cityCode)
  for (const item of items) {
    const code = String(item.properties.adcode)
    const neighbors = [...(adjacency.get(code) ?? [])].sort()
    counties.push({
      id: code,
      name: item.properties.name,
      provinceId: parentRegion ? parentRegion.provinceId : String(item.properties.acroutes?.[1] ?? ''),
      province: parentRegion ? parentRegion.province : '',
      prefectureId: cityCode,
      prefecture: parentRegion ? parentRegion.name : '',
      type: item.properties.level === 'district' ? '县级' : item.properties.level ?? '县级',
      // 岛屿与飞地型政区没有陆上邻居，属于地理事实，显式标注而不是填成空。
      isolated: neighbors.length === 0,
      neighbors,
    })
  }
}

counties.sort((a, b) => a.id.localeCompare(b.id))

// 地级：同样用拓扑算相邻地级。
const prefectureCollection = { type: 'FeatureCollection', features: [...prefectureFeatures.values()] }
const prefectureTopology = topology({ prefectures: prefectureCollection }, QUANTIZATION)
const prefectureArcs = adjacencyFromTopology(prefectureTopology.objects.prefectures.geometries)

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
}

writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8')

// 县界几何单独成文件：它有 7.9 MB，与邻接表混在一起会让数据文件难读。
const geometryPath = path.join(projectRoot, 'src', 'data', 'county-geometry.generated.json')
writeFileSync(
  geometryPath,
  `${JSON.stringify({
    schemaVersion: 1,
    quantization: QUANTIZATION,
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
