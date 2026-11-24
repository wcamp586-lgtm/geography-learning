import { describe, expect, it } from 'vitest'
import { prefectureItems, regionData, regions, regionsById } from '../data/catalog'
import type { PlateAssignmentRole } from '../data/types'
import { DATASET_VERSION } from '../lib/progress'

const platePattern = /^\p{Script=Han}[A-Z]$/u

const goldenMultiCodeMappings: Record<
  string,
  { codes: string[]; roles: PlateAssignmentRole[] }
> = {
  '230100': { codes: ['黑A', '黑L'], roles: ['primary', 'parallel'] },
  '320500': { codes: ['苏E', '苏U'], roles: ['primary', 'parallel'] },
  '330100': { codes: ['浙A', '浙M'], roles: ['primary', 'parallel'] },
  '350100': { codes: ['闽A', '闽K'], roles: ['primary', 'territorial'] },
  '360100': { codes: ['赣A', '赣M'], roles: ['primary', 'parallel'] },
  '370100': { codes: ['鲁A', '鲁S'], roles: ['primary', 'legacy'] },
  '370200': { codes: ['鲁B', '鲁U'], roles: ['primary', 'parallel'] },
  '370600': { codes: ['鲁F', '鲁Y'], roles: ['primary', 'parallel'] },
  '370700': { codes: ['鲁G', '鲁V'], roles: ['primary', 'parallel'] },
  '430100': { codes: ['湘A', '湘S'], roles: ['primary', 'legacy'] },
  '440600': { codes: ['粤E', '粤X', '粤Y'], roles: ['primary', 'legacy', 'legacy'] },
  '450300': { codes: ['桂C', '桂H'], roles: ['primary', 'legacy'] },
  '510100': { codes: ['川A', '川G'], roles: ['primary', 'parallel'] },
  '654000': { codes: ['新F', '新D'], roles: ['primary', 'territorial'] },
}

describe('region catalog schema v2', () => {
  it('contains the locked 333-unit administrative scope', () => {
    expect(regionData.schemaVersion).toBe(2)
    expect(regionData.datasetVersion).toBe(DATASET_VERSION)
    expect(regionData.summary).toMatchObject({
      total: 333,
      地级市: 293,
      地区: 7,
      自治州: 30,
      盟: 3,
    })
    expect(new Set(regions.map((region) => region.id))).toHaveLength(333)
    expect(regions.every((region) => Boolean(region.primaryPlate))).toBe(true)
  })

  it('stores every plate as one legal independent province-plus-letter code', () => {
    const invalidCodes: string[] = []

    for (const region of regions) {
      const expectedCodes = [region.primaryPlate, ...region.supplementaryPlates]
      const assignmentCodes = region.plateAssignments.map((assignment) => assignment.code)

      expect(assignmentCodes).toEqual(expectedCodes)
      expect(region.plateAssignments.filter((assignment) => assignment.role === 'primary')).toHaveLength(1)
      expect(region.plateAssignments[0]).toMatchObject({
        code: region.primaryPlate,
        role: 'primary',
      })

      for (const code of assignmentCodes) {
        if (!platePattern.test(code)) invalidCodes.push(`${region.name}:${code}`)
      }
    }

    expect(invalidCodes).toEqual([])
  })

  it('locks all 14 audited multi-code mappings and their semantic roles', () => {
    expect(Object.keys(goldenMultiCodeMappings)).toHaveLength(14)

    for (const [id, expected] of Object.entries(goldenMultiCodeMappings)) {
      const region = regionsById.get(id)
      expect(region, `missing golden region ${id}`).toBeDefined()
      expect([region?.primaryPlate, ...(region?.supplementaryPlates ?? [])]).toEqual(expected.codes)
      expect(region?.plateAssignments.map((assignment) => assignment.role)).toEqual(expected.roles)
    }

    expect(regionsById.get('330200')?.primaryPlate).toBe('浙B')
  })

  it('keeps Sansha on the map but outside every basic plate-training pool', () => {
    const sansha = regionsById.get('460300')
    expect(sansha).toMatchObject({
      name: '三沙市',
      primaryPlate: '琼C',
      confidence: 'reference',
      plateTrainingEligible: false,
    })

    const eligiblePlateItems = prefectureItems.filter(
      (item) => item.plateTrainingEligible !== false,
    )
    expect(eligiblePlateItems.map((item) => item.id)).not.toContain('460300')
    expect(regions.map((region) => region.id)).toContain('460300')
  })
})
