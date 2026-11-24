import { describe, expect, it } from 'vitest'
import { itemsForProvince, prefectureItems } from '../data/catalog'
import { buildQuestion, effectiveMode } from '../lib/questions'

const multiCodeIds = [
  '230100',
  '320500',
  '330100',
  '350100',
  '360100',
  '370100',
  '370200',
  '370600',
  '370700',
  '430100',
  '440600',
  '450300',
  '510100',
  '654000',
]

describe('question generation', () => {
  const zhejiang = itemsForProvince('330000')
  const ningbo = zhejiang.find((item) => item.id === '330200')!

  it('uses only the primary code for city-to-plate questions', () => {
    for (const id of multiCodeIds) {
      const item = prefectureItems.find((candidate) => candidate.id === id)!
      const provinceItems = itemsForProvince(item.provinceId)

      for (let variation = 0; variation < 8; variation += 1) {
        const question = buildQuestion(item, provinceItems, 'city-plate', 0, variation)
        expect(question.answer).toBe(item.primaryPlate)
        expect(question.options).toContain(item.primaryPlate)
        for (const supplementary of item.supplementaryPlates ?? []) {
          expect(question.options).not.toContain(supplementary)
        }
      }
    }
  })

  it('uses every supplementary, territorial and legacy code only in plate-to-city recognition', () => {
    for (const id of multiCodeIds) {
      const item = prefectureItems.find((candidate) => candidate.id === id)!
      const provinceItems = itemsForProvince(item.provinceId)
      const questions = (item.plateAssignments ?? []).map((_, variation) =>
        buildQuestion(item, provinceItems, 'plate-city', 0, variation),
      )

      expect(questions.map((question) => question.title)).toEqual(
        item.plateAssignments?.map((assignment) => assignment.code),
      )
      for (const question of questions) {
        expect(question.answer).toBe(item.name)
        expect(question.options).toContain(item.name)
      }
    }
  })

  it('moves the correct answer through every option position across variations', () => {
    const positions = Array.from({ length: 8 }, (_, variation) => {
      const question = buildQuestion(ningbo, zhejiang, 'city-plate', 0, variation)
      expect(question.options).toHaveLength(4)
      return question.options.indexOf(question.answer)
    })

    expect([...new Set(positions)].sort()).toEqual([0, 1, 2, 3])
  })

  it('turns a triple question into plate, city, then map steps', () => {
    expect(effectiveMode('triple', 0)).toBe('plate-city')
    expect(effectiveMode('triple', 1)).toBe('city-plate')
    expect(effectiveMode('triple', 2)).toBe('map-city')
  })
})
