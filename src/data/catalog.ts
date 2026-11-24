import generated from './regions.generated.json'
import type { Province, Region, RegionData, StudyItem } from './types'

export const regionData = generated as RegionData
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
}))

export const prefectureProvinceIds = Array.from(
  new Set(regions.map((region) => region.provinceId)),
).sort()

export function itemsForProvince(provinceId: string): StudyItem[] {
  return prefectureItems.filter((item) => item.provinceId === provinceId)
}

export function getItem(level: 'province' | 'prefecture', id: string): StudyItem | undefined {
  return (level === 'province' ? provinceItems : prefectureItems).find((item) => item.id === id)
}

export function getProvince(id: string): Province | undefined {
  return provincesById.get(id)
}

export function getRegion(id: string): Region | undefined {
  return regionsById.get(id)
}
