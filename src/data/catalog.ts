import generated from './regions.generated.json'
import type { CountyRecord, Province, Region, RegionData, StudyItem, StudyLevel } from './types'

export const regionData = generated as unknown as RegionData
export const provinces = regionData.provinces
export const regions = regionData.regions
export const specialRegions = regionData.specialRegions

export const regionsById = new Map(regions.map((region) => [region.id, region]))
export const provincesById = new Map(provinces.map((province) => [province.id, province]))

export const provinceItems: StudyItem[] = provinces.map((province) => ({
  id: province.id,
  name: province.name,
  level: 'province',
  provinceId: province.id,
  province: province.name,
  neighbors: province.neighbors,
  centroid: province.centroid,
  content: province.content,
}))

export const prefectureItems: StudyItem[] = regions.map((region) => ({
  id: region.id,
  name: region.name,
  level: 'prefecture',
  provinceId: region.provinceId,
  province: region.province,
  primaryPlate: region.primaryPlate,
  supplementaryPlates: region.supplementaryPlates,
  plateAssignments: region.plateAssignments,
  note: region.note,
  sourceUrl: region.sourceUrl,
  verifiedAt: region.verifiedAt,
  confidence: region.confidence,
  plateTrainingEligible: region.plateTrainingEligible,
  neighbors: region.neighbors,
  centroid: region.centroid,
  content: region.content,
}))

export const prefectureProvinceIds = Array.from(
  new Set(regions.map((region) => region.provinceId)),
).sort()

/**
 * 县级条目。
 *
 * 阶段 1 采集县级几何后填充；此前数据集里没有县级字段，
 * 因此保持为空数组，界面不会因为空数据报错。
 */
const countyRecords = Array.isArray((regionData as unknown as { counties?: CountyRecord[] }).counties)
  ? (regionData as unknown as { counties: CountyRecord[] }).counties
  : []

export const countyItems: StudyItem[] = countyRecords.map((county) => ({
  id: county.id,
  name: county.name,
  level: 'county',
  provinceId: county.provinceId,
  province: county.province,
  prefectureId: county.prefectureId,
  prefecture: county.prefecture,
  neighbors: county.neighbors,
  centroid: county.centroid,
}))

export function itemsForProvince(provinceId: string): StudyItem[] {
  return prefectureItems.filter((item) => item.provinceId === provinceId)
}

export function itemsForLevel(level: StudyLevel): StudyItem[] {
  if (level === 'province') return provinceItems
  if (level === 'county') return countyItems
  return prefectureItems
}

export function getItem(level: StudyLevel, id: string): StudyItem | undefined {
  return itemsForLevel(level).find((item) => item.id === id)
}

export function getProvince(id: string): Province | undefined {
  return provincesById.get(id)
}

export function getRegion(id: string): Region | undefined {
  return regionsById.get(id)
}
