import data from '../src/data/regions.generated.json' with { type: 'json' }
import atlas from '../node_modules/cn-atlas/cn-atlas.json' with { type: 'json' }
import { checkCountyTopology } from './check-county-topology.mjs'

const regionIds = new Set(data.regions.map((region) => region.id))
const missingPlate = data.regions.filter((region) => !region.primaryPlate)
const duplicateIds = data.regions.filter(
  (region, index, regions) => regions.findIndex((candidate) => candidate.id === region.id) !== index,
)
const platePattern = /^\p{Script=Han}[A-Z]$/u
const invalidPrimaryPlates = data.regions.filter((region) => !platePattern.test(region.primaryPlate))
const invalidSupplementaryPlates = data.regions.flatMap((region) =>
  region.supplementaryPlates
    .filter((code) => !platePattern.test(code) || code === region.primaryPlate)
    .map((code) => `${region.name}:${code}`),
)
const duplicatePrimaryPlates = data.regions.filter(
  (region, index, regions) =>
    regions.findIndex((candidate) => candidate.primaryPlate === region.primaryPlate) !== index,
)
const provinceIds = new Set(data.provinces.map((province) => province.id))
const invalidProvinceLinks = data.regions.filter((region) => !provinceIds.has(region.provinceId))
const invalidSources = data.regions.filter((region) => {
  try {
    return new URL(region.sourceUrl).protocol !== 'https:'
  } catch {
    return true
  }
})
const invalidVerifiedDates = data.regions.filter(
  (region) => region.verifiedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(region.verifiedAt),
)
const validRoles = new Set(['primary', 'parallel', 'territorial', 'legacy', 'special'])
const validIssueStatuses = new Set(['open', 'stopped', 'unknown'])
const validConfidences = new Set(['official', 'credible-secondary', 'dataset', 'reference'])
const invalidAssignments = data.regions.flatMap((region) => {
  const assignmentCodes = region.plateAssignments.map((item) => item.code)
  const expectedCodes = [region.primaryPlate, ...region.supplementaryPlates]
  const primaryCount = region.plateAssignments.filter((item) => item.role === 'primary').length
  const shapeInvalid =
    JSON.stringify(assignmentCodes) !== JSON.stringify(expectedCodes) ||
    primaryCount !== 1 ||
    region.plateAssignments[0]?.code !== region.primaryPlate
  const badDetails = region.plateAssignments.some((item) =>
    !platePattern.test(item.code) ||
    !validRoles.has(item.role) ||
    !validIssueStatuses.has(item.newIssueStatus) ||
    !validConfidences.has(item.confidence) ||
    typeof item.scope !== 'string' ||
    typeof item.note !== 'string' ||
    !item.sourceUrl.startsWith('https://') ||
    (item.verifiedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(item.verifiedAt)),
  )
  return shapeInvalid || badDetails ? [`${region.id}:${region.name}`] : []
})
const assignmentOwners = new Map()
for (const region of data.regions) {
  for (const item of region.plateAssignments) {
    const previous = assignmentOwners.get(item.code)
    if (previous && previous !== region.id) {
      throw new Error(`Plate assignment conflict: ${item.code} belongs to ${previous} and ${region.id}`)
    }
    assignmentOwners.set(item.code, region.id)
  }
}

const expectedMultiCode = {
  '230100': ['黑A', '黑L'],
  '350100': ['闽A', '闽K'],
  '360100': ['赣A', '赣M'],
  '370100': ['鲁A', '鲁S'],
  '370200': ['鲁B', '鲁U'],
  '370600': ['鲁F', '鲁Y'],
  '370700': ['鲁G', '鲁V'],
  '430100': ['湘A', '湘S'],
  '440600': ['粤E', '粤X', '粤Y'],
  '450300': ['桂C', '桂H'],
  '510100': ['川A', '川G'],
  '654000': ['新F', '新D'],
  '320500': ['苏E', '苏U'],
  '330100': ['浙A', '浙M'],
}

const expected = { total: 333, 地级市: 293, 地区: 7, 自治州: 30, 盟: 3 }
for (const [key, value] of Object.entries(expected)) {
  if (data.summary[key] !== value) throw new Error(`${key}: expected ${value}, got ${data.summary[key]}`)
}
if (regionIds.size !== 333) throw new Error(`Expected 333 unique region ids, got ${regionIds.size}`)
if (missingPlate.length) throw new Error(`Missing plates: ${missingPlate.map((item) => item.name).join(', ')}`)
if (duplicateIds.length) throw new Error(`Duplicate ids: ${duplicateIds.map((item) => item.id).join(', ')}`)
if (data.provinces.length !== 34) throw new Error(`Expected 34 province-level units, got ${data.provinces.length}`)
if (invalidPrimaryPlates.length) {
  throw new Error(`Invalid primary plates: ${invalidPrimaryPlates.map((item) => `${item.name}:${item.primaryPlate}`).join(', ')}`)
}
if (invalidSupplementaryPlates.length) {
  throw new Error(`Invalid supplementary plates: ${invalidSupplementaryPlates.join(', ')}`)
}
if (duplicatePrimaryPlates.length) {
  throw new Error(`Duplicate primary plates: ${duplicatePrimaryPlates.map((item) => item.primaryPlate).join(', ')}`)
}
if (invalidProvinceLinks.length) throw new Error(`Invalid province links: ${invalidProvinceLinks.map((item) => item.id).join(', ')}`)
if (invalidSources.length) throw new Error(`Invalid source URLs: ${invalidSources.map((item) => item.id).join(', ')}`)
if (invalidVerifiedDates.length) throw new Error(`Invalid verified dates: ${invalidVerifiedDates.map((item) => item.id).join(', ')}`)
if (invalidAssignments.length) throw new Error(`Invalid plate assignments: ${invalidAssignments.join(', ')}`)

for (const [id, expectedCodes] of Object.entries(expectedMultiCode)) {
  const region = data.regions.find((candidate) => candidate.id === id)
  const actualCodes = region ? [region.primaryPlate, ...region.supplementaryPlates] : []
  if (JSON.stringify(actualCodes) !== JSON.stringify(expectedCodes)) {
    throw new Error(`${id}: expected ${expectedCodes.join('/')}, got ${actualCodes.join('/') || 'missing'}`)
  }
}

const mapIds = new Set(atlas.objects.prefectures.geometries.map((geometry) => geometry.properties.id))
const catalogIds = new Set([
  ...data.regions.map((region) => region.id),
  ...data.specialRegions.map((region) => region.id),
])
const missingMapIds = [...mapIds].filter((id) => !catalogIds.has(id))
const extraCatalogIds = [...catalogIds].filter((id) => !mapIds.has(id))
if (mapIds.size !== 372 || catalogIds.size !== 372 || missingMapIds.length || extraCatalogIds.length) {
  throw new Error(`Map/catalog mismatch: map=${mapIds.size} catalog=${catalogIds.size} missing=${missingMapIds.join(',')} extra=${extraCatalogIds.join(',')}`)
}

const sansha = data.regions.find((region) => region.id === '460300')
if (!sansha || sansha.confidence !== 'reference' || sansha.plateTrainingEligible !== false) {
  throw new Error('Sansha must remain reference-only for plate training')
}

/**
 * 人工核对过的邻接样本。
 *
 * 邻接关系由共享边段自动算出，看不出错误；这些样本是拿地图比过的，
 * 一旦算法回退或数据源出错，这里会立刻失败。
 */
const knownAdjacencies = [
  // 郑州市区：中原区夹在二七与金水之间，惠济在其北。
  ['中原区', '二七区'],
  ['中原区', '金水区'],
  ['金水区', '惠济区'],
  ['二七区', '管城回族区'],
  // 跨地级边界：荥阳属郑州，中牟属郑州，登封属郑州。
  ['荥阳市', '中原区'],
  ['巩义市', '登封市'],
  ['新郑市', '中牟县'],
  // 河南省内几个地级市接壤。
  ['开封市', '郑州市'],
  ['洛阳市', '郑州市'],
  ['平顶山市', '郑州市'],
  ['新乡市', '郑州市'],
  ['焦作市', '郑州市'],
  ['许昌市', '郑州市'],
  // 浙江省内。
  ['杭州市', '绍兴市'],
  ['宁波市', '绍兴市'],
  ['嘉兴市', '杭州市'],
]

const countyCheck = checkCountyTopology(data, { knownAdjacencies })
if (countyCheck.problems.length) {
  throw new Error(`County topology problems:\n- ${countyCheck.problems.join('\n- ')}`)
}

console.log(
  JSON.stringify({
    ok: true,
    summary: data.summary,
    provinces: data.provinces.length,
    specialRegions: data.specialRegions.length,
    mapIds: mapIds.size,
    legalPlateCodes: data.regions.length + data.regions.reduce((sum, region) => sum + region.supplementaryPlates.length, 0),
    counties: countyCheck.skipped ? 0 : countyCheck.stats.counties,
    countyIsolated: countyCheck.skipped ? 0 : countyCheck.stats.isolated,
    countyAverageNeighbors: countyCheck.skipped ? 0 : countyCheck.stats.averageNeighbors,
  }),
)
