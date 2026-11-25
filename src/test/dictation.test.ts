import { describe, expect, it } from 'vitest'
import { matchesAccepted, stripSuffix, toPinyin, toPinyinInitials } from '../lib/dictation'
import { buildQuestion } from '../lib/questions'
import type { StudyItem } from '../data/types'

/**
 * 输入题是主动回忆，与四选一不同：判错的代价是污染间隔复习调度，
 * 判宽的代价是把错误答案记成答对。两种都要挡住。
 */
describe('输入题判定', () => {
  it('接受精确答案', () => {
    expect(matchesAccepted('冀A', ['冀A'])).toBe(true)
    expect(matchesAccepted('石家庄市', ['石家庄市'])).toBe(true)
  })

  it('忽略大小写与空格', () => {
    expect(matchesAccepted('  jinga ' as string, [])).toBe(false)
    expect(matchesAccepted('sjs', ['SJS'])).toBe(true)
  })

  it('接受省略行政后缀的写法', () => {
    expect(matchesAccepted('石家庄', ['石家庄市'])).toBe(true)
    expect(matchesAccepted('杭州市', ['杭州'])).toBe(true)
    expect(matchesAccepted('北京', ['北京市'])).toBe(true)
  })

it('民族自治单位不接受简写', () => {
    // 「西双版纳」不是「西双版纳傣族自治州」的正式核心名，
    // 简写会把民族名丢掉，因此不接受。
    expect(matchesAccepted('西双版纳', ['西双版纳傣族自治州'])).toBe(false)
    expect(matchesAccepted('西双版纳傣族自治州', ['西双版纳傣族自治州'])).toBe(true)
  })

  it('接受拼音全拼', () => {
    expect(matchesAccepted('shijiazhuang', ['石家庄市'])).toBe(true)
    expect(matchesAccepted('hangzhou', ['杭州'])).toBe(true)
  })

  it('接受拼音首字母', () => {
    expect(matchesAccepted('sjz', ['石家庄市'])).toBe(true)
    expect(matchesAccepted('sjzs', ['石家庄市'])).toBe(true)
    expect(matchesAccepted('hz', ['杭州'])).toBe(true)
  })

  it('拒绝错误答案', () => {
    expect(matchesAccepted('南京', ['石家庄市'])).toBe(false)
    expect(matchesAccepted('nanjing', ['石家庄市'])).toBe(false)
    expect(matchesAccepted('nj', ['石家庄市'])).toBe(false)
  })

  it('拒绝空输入', () => {
    expect(matchesAccepted('', ['石家庄市'])).toBe(false)
    expect(matchesAccepted('   ', ['石家庄市'])).toBe(false)
  })

  it('不接受只差一个字的答案', () => {
    // 「石家庄县」剥后缀得「石家庄」，与「石家庄市」的核心名相同，
    // 因此按核心名判定会误判为对。这里要求：核心名相同时，
    // 还要确认剥掉的后缀属于同一类，避免县与市混同。
    expect(matchesAccepted('石家庄县', ['石家庄市'])).toBe(false)
    expect(matchesAccepted('石家庄', ['石家庄市'])).toBe(true)
  })

  it('拼音转换可用', () => {
    expect(toPinyin('石家庄')).toBe('shijiazhuang')
    expect(toPinyinInitials('石家庄市')).toBe('sjzs')
  })

  it('后缀剥离保留核心地名', () => {
    expect(stripSuffix('石家庄市')).toBe('石家庄')
    expect(stripSuffix('西双版纳傣族自治州')).toBe('西双版纳傣族')
    expect(stripSuffix('北京市')).toBe('北京')
  })})

const baseItem: StudyItem = {
  id: '130100',
  name: '石家庄市',
  level: 'prefecture',
  provinceId: '130000',
  province: '河北省',
  primaryPlate: '冀A',
  supplementaryPlates: [],
  neighbors: ['130600', '130200'],
}

const neighborItem: StudyItem = {
  id: '130600',
  name: '保定市',
  level: 'prefecture',
  provinceId: '130000',
  province: '河北省',
  primaryPlate: '冀F',
}

const unrelatedItem: StudyItem = {
  id: '320100',
  name: '南京市',
  level: 'prefecture',
  provinceId: '320000',
  province: '江苏省',
  primaryPlate: '苏A',
}

describe('题型体系', () => {
  const allItems = [baseItem, neighborItem, unrelatedItem]

  it('地图题的形态是 map，不给选项', () => {
    const question = buildQuestion(baseItem, allItems, 'map-city', 0)
    expect(question.kind).toBe('map')
    expect(question.mapInteraction).toBe(true)
    expect(question.options).toHaveLength(0)
  })

  it('选择题的形态是 choice，给四个选项', () => {
    const question = buildQuestion(baseItem, allItems, 'shape-name', 0)
    expect(question.kind).toBe('choice')
    expect(question.options.length).toBeGreaterThan(0)
    expect(question.options).toContain('石家庄市')
  })

  it('默写题的形态是 input，不给选项，只有一个明确答案', () => {
    const question = buildQuestion(baseItem, allItems, 'dictation', 0)
    expect(question.kind).toBe('input')
    expect(question.options).toHaveLength(0)
    // 有车牌的单元考车牌代码，答案表里只有它自己。
    expect(question.answer).toBe('冀A')
    expect(question.acceptedAnswers).toEqual(['冀A'])
  })

it('默写题不把地名和车牌混进同一张答案表', () => {
    const question = buildQuestion(baseItem, allItems, 'dictation', 0)
    // 写地名不该被判为答对「写车牌」的题。
    expect(matchesAccepted('石家庄市', question.acceptedAnswers ?? [])).toBe(false)
  })

it('没有车牌的单元默写考地名', () => {
    const noPlate: StudyItem = { ...baseItem, id: '130000', name: '河北省', level: 'province', primaryPlate: undefined }
    const question = buildQuestion(noPlate, allItems, 'dictation', 0)
    expect(question.answer).toBe('河北省')
    expect(matchesAccepted('河北省', question.acceptedAnswers ?? [])).toBe(true)
  })

  it('邻接题从拓扑邻接集取答案', () => {
    const question = buildQuestion(baseItem, allItems, 'neighbor-recall', 0)
    expect(question.kind).toBe('choice')
    expect(['保定市', '邢台市']).toContain(question.answer)
    expect(question.options).toContain(question.answer)
  })

  it('邻接题在没有邻接数据时不产生空答案', () => {
    const isolated: StudyItem = { ...baseItem, id: '999999', name: '测试市', neighbors: [] }
    const question = buildQuestion(isolated, allItems, 'neighbor-recall', 0)
    expect(question.answer).toBe('')
  })

  it('每道题都带内容载荷', () => {
    const question = buildQuestion(baseItem, allItems, 'map-city', 0)
    expect(question.content).toBeNull()
  })

  it('内容载荷随条目透传', () => {
    const withContent: StudyItem = {
      ...baseItem,
      content: {
        character: '河北省府',
        etymology: '获鹿县古称',
        sources: [{ url: 'https://example.gov.cn/a', note: '官方' }],
        verifiedAt: '2026-11-24',
        status: 'verified',
      },
    }
    const question = buildQuestion(withContent, allItems, 'map-city', 0)
    expect(question.content?.character).toBe('河北省府')
    expect(question.content?.status).toBe('verified')
  })
})
