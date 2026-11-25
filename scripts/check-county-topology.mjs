/**
 * 县级数据集与邻接拓扑的校验。
 *
 * 这些检查是阶段 1 的核心门禁：邻接关系一旦出错，
 * 邻接题就会给出地理上荒谬的选项，而且用户看不出来。
 */

export function checkCountyTopology(data, options = {}) {
  const counties = data.counties ?? []
  const problems = []

  if (!counties.length) {
    // 县级数据是可选的：未构建拓扑时跳过检查。
    return { skipped: true, problems }
  }

  const regionIds = new Set(data.regions.map((region) => region.id))
  const provinceIds = new Set(data.provinces.map((province) => province.id))
  const countyIds = new Set(counties.map((county) => county.id))

  /**
   * 直辖市是省级单元，不是地级。
   *
   * 它们的区是县级单位，父级就是直辖市自己（110000、120000……）。
   * 所以「县级父级必须有效地级」这条规则要为直辖市开一个口子，
   * 否则北京的东城区、西城区会被判成孤儿。
   */
  const municipalityIds = new Set(
    data.specialRegions
      .filter((item) => item.kind === '省级单元')
      .map((item) => item.id),
  )
  const validParents = new Set([...regionIds, ...municipalityIds])

  // 1. 三级 ID 全局唯一。
  const allIds = [...regionIds, ...countyIds, ...data.specialRegions.map((item) => item.id)]
  const uniqueIds = new Set(allIds)
  if (allIds.length !== uniqueIds.size) {
    const seen = new Set()
    const duplicates = allIds.filter((id) => (seen.has(id) ? true : (seen.add(id), false)))
    problems.push(`ID 重复: ${[...new Set(duplicates)].slice(0, 10).join(', ')}`)
  }

  // 2. 每个县都有父级，且父级是有效地级或直辖市。
  const orphanCounties = counties.filter(
    (county) => !county.prefectureId || !validParents.has(county.prefectureId),
  )
  if (orphanCounties.length) {
    problems.push(`父级无效的县: ${orphanCounties.slice(0, 8).map((c) => `${c.id}:${c.name}`).join(', ')}`)
  }

  // 3. 每个县的省份存在，且与父级地级的省份一致。
  const provinceMismatch = counties.filter((county) => {
    const parent = data.regions.find((region) => region.id === county.prefectureId)
    if (parent) return county.provinceId !== parent.provinceId
    // 直辖市的区，省份就是直辖市本身。
    if (municipalityIds.has(county.prefectureId)) return county.provinceId !== county.prefectureId
    return false
  })
  if (provinceMismatch.length) {
    problems.push(
      `省属不一致: ${provinceMismatch.slice(0, 8).map((c) => `${c.name}(${c.provinceId}≠${c.prefectureId})`).join(', ')}`,
    )
  }
  const unknownProvince = counties.filter((county) => !provinceIds.has(county.provinceId))
  if (unknownProvince.length) {
    problems.push(`省份不存在的县: ${unknownProvince.slice(0, 8).map((c) => c.name).join(', ')}`)
  }

  // 4. 邻接对称性：A 的邻居含 B，则 B 的邻居必须含 A。
  const countyById = new Map(counties.map((county) => [county.id, county]))
  const asymmetric = []
  for (const county of counties) {
    for (const neighborId of county.neighbors ?? []) {
      const neighbor = countyById.get(neighborId)
      if (!neighbor) {
        asymmetric.push(`${county.name}→${neighborId}(不存在)`)
        continue
      }
      if (!(neighbor.neighbors ?? []).includes(county.id)) {
        asymmetric.push(`${county.name}⇄${neighbor.name}`)
      }
    }
  }
  if (asymmetric.length) {
    problems.push(`邻接不对称: ${asymmetric.slice(0, 8).join(', ')}`)
  }

  // 5. 无自环。
  const selfLoops = counties.filter((county) => (county.neighbors ?? []).includes(county.id))
  if (selfLoops.length) {
    problems.push(`自环: ${selfLoops.slice(0, 8).map((c) => c.name).join(', ')}`)
  }

  // 6. 无重复邻居。
  const duplicateNeighbors = counties.filter((county) => {
    const list = county.neighbors ?? []
    return new Set(list).size !== list.length
  })
  if (duplicateNeighbors.length) {
    problems.push(`重复邻居: ${duplicateNeighbors.slice(0, 8).map((c) => c.name).join(', ')}`)
  }

  // 7. 孤立单元只能是岛屿或飞地。
  //    这些政区在地理上本就不与任何陆上单位接壤，属于事实而非缺陷，
  //    但必须显式标注为 isolated，不能靠留空蒙混过去。
  const isolated = counties.filter((county) => (county.neighbors ?? []).length === 0)
  const unmarkedIsolated = isolated.filter((county) => county.isolated !== true)
  if (unmarkedIsolated.length) {
    problems.push(`孤立但未标记: ${unmarkedIsolated.slice(0, 8).map((c) => c.name).join(', ')}`)
  }
  const falselyIsolated = counties.filter(
    (county) => (county.neighbors ?? []).length > 0 && county.isolated === true,
  )
  if (falselyIsolated.length) {
    problems.push(`有邻居却标为孤立: ${falselyIsolated.slice(0, 8).map((c) => c.name).join(', ')}`)
  }

  // 8. 地级邻接同样要对称。
  //
  //    直辖市是省级单元，不是地级，它不会出现在地级邻接表里。
  //    所以「唐山接天津」这种关系，对称性要在省级层面查：
  //    天津的省际邻接里必须含河北。
  const regionById = new Map(data.regions.map((region) => [region.id, region]))
  const provinceById = new Map(data.provinces.map((province) => [province.id, province]))
  const prefectureAsymmetric = []
  for (const region of data.regions) {
    for (const neighborId of region.neighbors ?? []) {
      const neighbor = regionById.get(neighborId)
      if (!neighbor) {
        if (municipalityIds.has(neighborId)) {
          const municipality = provinceById.get(neighborId)
          const back = (municipality?.neighbors ?? []).includes(region.provinceId)
          if (!back) {
            prefectureAsymmetric.push(`${region.name}→${municipality?.name ?? neighborId}(省级未对称)`)
          }
          continue
        }
        prefectureAsymmetric.push(`${region.name}→${neighborId}(不存在)`)
        continue
      }
      if (!(neighbor.neighbors ?? []).includes(region.id)) {
        prefectureAsymmetric.push(`${region.name}⇄${neighbor.name}`)
      }
    }
  }
  if (prefectureAsymmetric.length) {
    problems.push(`地级邻接不对称: ${prefectureAsymmetric.slice(0, 8).join(', ')}`)
  }

  // 9. 地级邻接是地理事实，允许跨省。
  //     石家庄确实接阳泉，邯郸确实接长治——省界从这里穿过。
  //     邻接不能被行政层级约束，否则就把真实地理关系改错了。
  //     这里只统计数量，供人工核对时参考，不作为失败条件。
  const crossProvincePairs = []
  for (const region of data.regions) {
    for (const neighborId of region.neighbors ?? []) {
      const neighbor = regionById.get(neighborId)
      if (neighbor && neighbor.provinceId !== region.provinceId) {
        crossProvincePairs.push(`${region.name}(${region.province})⇄${neighbor.name}(${neighbor.province})`)
      }
    }
  }

  // 10. 县级邻接是地理事实，允许跨地级。
  //     新郑市（郑州）与长葛市（许昌）确实接壤——省界从这里穿过。
  //     邻接不能被行政层级约束，否则就把真实地理关系改错了。
  //     这里只统计数量，供人工核对时参考，不作为失败条件。
  const crossPrefecturePairs = []
  for (const county of counties) {
    for (const neighborId of county.neighbors ?? []) {
      const neighbor = countyById.get(neighborId)
      if (neighbor && neighbor.prefectureId !== county.prefectureId) {
        crossPrefecturePairs.push(`${county.name}(${county.prefecture})⇄${neighbor.name}(${neighbor.prefecture})`)
      }
    }
  }

  // 11. 已知地理事实的抽样核对。
  //     这些是人工核对过的邻接，算法一旦回退就会在这里暴露。
  const knownAdjacencies = options.knownAdjacencies ?? []
  for (const [a, b] of knownAdjacencies) {
    const left = counties.find((county) => county.name === a)
    const right = counties.find((county) => county.name === b)
    if (!left || !right) continue
    if (!(left.neighbors ?? []).includes(right.id)) {
      problems.push(`已知邻接缺失: ${a} 应与 ${b} 相邻`)
    }
  }

  return {
    skipped: false,
    problems,
    stats: {
      counties: counties.length,
      isolated: isolated.length,
      isolatedNames: isolated.map((county) => county.name),
      crossPrefecturePairs,
      crossProvincePairs,
      averageNeighbors: Number(
        (counties.reduce((sum, county) => sum + (county.neighbors?.length ?? 0), 0) / counties.length).toFixed(2),
      ),
    },
  }
}
