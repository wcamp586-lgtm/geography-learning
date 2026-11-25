import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const topology = JSON.parse(
  readFileSync(resolve(projectRoot, 'node_modules/cn-atlas/cn-atlas.json'), 'utf8'),
)
const plateRows = readFileSync(resolve(projectRoot, 'src/data/plate-codes.csv'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const separator = line.indexOf(',')
    return { code: line.slice(0, separator), area: line.slice(separator + 1) }
  })

/**
 * 内容库。
 *
 * 内容是人工撰写并逐条核验过的，单独放在 src/data/content/ 下，
 * 与行政事实、车牌事实分开——三者来源不同、核验方式不同、更新频率也不同。
 */
function readContentLibrary() {
  const dir = resolve(projectRoot, 'src', 'data', 'content')
  const entries = new Map()
  let revision = ''
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue
    const parsed = JSON.parse(readFileSync(resolve(dir, file), 'utf8'))
    revision = parsed.revision ?? revision
    for (const entry of parsed.entries ?? []) {
      entries.set(entry.id, entry.content)
    }
  }
  return { entries, revision }
}

const contentLibrary = readContentLibrary()

/**
 * 县级数据集与邻接拓扑。
 *
 * 由 scripts/build-cn-topology.mjs 产出。若尚未构建则跳过县级部分，
 * 让「只重建行政与车牌事实」的轻量流程仍然可用。
 */
function readTopology() {
  const file = resolve(projectRoot, 'src/data/counties.generated.json')
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const countyTopology = readTopology()

const provinceGeometries = topology.objects.provinces.geometries
const prefectureGeometries = topology.objects.prefectures.geometries
const provincesByPrefix = new Map(
  provinceGeometries.map((geometry) => [geometry.properties.id.slice(0, 2), geometry.properties]),
)

const assignment = (
  code,
  role,
  sourceUrl,
  {
    scope = '当地登记车辆',
    newIssueStatus = 'unknown',
    note = '',
    confidence = 'official',
    verifiedAt = '2026-08-08',
  } = {},
) => ({ code, role, scope, newIssueStatus, note, sourceUrl, verifiedAt, confidence })

const platePolicies = {
  '230100': {
    primary: '黑A',
    note: '黑A为基础主代码；黑L源自原松花江地区，现作为哈尔滨本地并行识别代码。',
    assignments: [
      assignment('黑A', 'primary', 'https://m.gmw.cn/2023-09/28/content_1303526840.htm', { confidence: 'credible-secondary' }),
      assignment('黑L', 'parallel', 'https://ihlj.ifeng.com/5752644/news.shtml', { confidence: 'credible-secondary', note: '原松花江地区代码；当地曾明确黑A、黑L不再按市区与县市区分。' }),
    ],
  },
  '320500': {
    primary: '苏E',
    note: '苏E为主代码；苏U为苏州并行发牌机关代号，只在反向识别题中出现。',
    assignments: [
      assignment('苏E', 'primary', 'https://jjzd.gonganju.suzhou.gov.cn/cgggcl/50942.jhtml', { newIssueStatus: 'open' }),
      assignment('苏U', 'parallel', 'https://jjzd.gonganju.suzhou.gov.cn/cgggcl/50942.jhtml', { newIssueStatus: 'open' }),
    ],
  },
  '330100': {
    primary: '浙A',
    note: '浙A为基础主代码；浙M为杭州小型汽车并行代码，其他车型按当地现行规则。',
    assignments: [
      assignment('浙A', 'primary', 'https://police.hangzhou.gov.cn/art/2024/10/18/art_1229436763_4306580.html', { newIssueStatus: 'open' }),
      assignment('浙M', 'parallel', 'https://police.hangzhou.gov.cn/art/2024/10/18/art_1229436763_4306580.html', { scope: '杭州小型汽车', newIssueStatus: 'open', note: '2024年10月29日起启用。' }),
    ],
  },
  '350100': {
    primary: '闽A',
    note: '闽A为福州主代码；闽K为平潭综合实验区地域代码，不作为福州市区容量补码。',
    assignments: [
      assignment('闽A', 'primary', 'https://www.fuzhou.gov.cn/zwgk/tzgg/202501/P020250117614435892134.pdf'),
      assignment('闽K', 'territorial', 'https://www.fuzhou.gov.cn/zwgk/tzgg/202501/P020250117614435892134.pdf', { scope: '平潭综合实验区', note: '平潭既有闽A车辆可保留，闽K按地域识别。' }),
    ],
  },
  '360100': {
    primary: '赣A',
    note: '赣A为基础主代码；赣M为南昌并行代码。',
    assignments: [
      assignment('赣A', 'primary', 'https://ncjj.nc.gov.cn/ncjtglj/jgdt/202207/2f3eed0f242c4a8eb7f8ba48a8041043.shtml', { newIssueStatus: 'open' }),
      assignment('赣M', 'parallel', 'https://ncjj.nc.gov.cn/ncjtglj/jgdt/201206/d334b22e20c94cb5969289859162d3a6.shtml', { newIssueStatus: 'open' }),
    ],
  },
  '370100': {
    primary: '鲁A',
    note: '鲁A为济南主代码；鲁S是原莱芜历史代码，既有车辆继续有效，但不作为普通开放补码教学。',
    assignments: [
      assignment('鲁A', 'primary', 'https://www.jinan.gov.cn/col/col118356/art/2026/art_04eb224df40847fab04954cbc32af341.html', { newIssueStatus: 'open' }),
      assignment('鲁S', 'legacy', 'https://jinan.dzwww.com/qcxw/201910/t20191017_17136024.htm', { scope: '原莱芜既有车辆', newIssueStatus: 'stopped', confidence: 'credible-secondary' }),
    ],
  },
  '370200': {
    primary: '鲁B',
    note: '鲁B为基础主代码；鲁U为青岛并行代码。',
    assignments: [
      assignment('鲁B', 'primary', 'https://www.qingdao.gov.cn/zwgk/xxgk/gaj/ywflxx_561/jtgl/202509/t20250923_10270328.shtml', { newIssueStatus: 'open' }),
      assignment('鲁U', 'parallel', 'https://www.qingdao.gov.cn/zwgk/xxgk/gaj/ywflxx_561/jtgl/202509/t20250923_10270328.shtml', { newIssueStatus: 'open' }),
    ],
  },
  '370600': {
    primary: '鲁F',
    note: '鲁F为基础主代码；鲁Y为烟台并行识别代码。',
    assignments: [
      assignment('鲁F', 'primary', 'https://gaj.yantai.gov.cn/col/col23593/art/2026/art_8c8ff459fbce48d8b9f98d07075f5eec.html'),
      assignment('鲁Y', 'parallel', 'https://gaj.yantai.gov.cn/col/col23593/art/2026/art_8c8ff459fbce48d8b9f98d07075f5eec.html'),
    ],
  },
  '370700': {
    primary: '鲁G',
    note: '鲁G为基础主代码；鲁V为潍坊并行识别代码。',
    assignments: [
      assignment('鲁G', 'primary', 'https://iapp.wfcmw.cn/share/YS02MzUtNDIwNTIzMzM.html', { confidence: 'credible-secondary' }),
      assignment('鲁V', 'parallel', 'https://iapp.wfcmw.cn/share/YS02MzUtNDIwNTIzMzM.html', { confidence: 'credible-secondary' }),
    ],
  },
  '430100': {
    primary: '湘A',
    note: '湘A为长沙主代码；湘S是已停止发放的历史特殊代码，只作历史识别。',
    assignments: [
      assignment('湘A', 'primary', 'https://www.hunan.gov.cn/hnyw/zwdt/201803/t20180302_4964303.html'),
      assignment('湘S', 'legacy', 'https://hunan.voc.com.cn/news/201312/26920077.html', { scope: '既有特殊号牌', newIssueStatus: 'stopped', confidence: 'credible-secondary' }),
    ],
  },
  '440600': {
    primary: '粤E',
    note: '粤E为佛山主代码；粤X、粤Y分别源自顺德、南海，2018年起停止新增，只作历史地域识别。',
    assignments: [
      assignment('粤E', 'primary', 'https://news.cnr.cn/native/city/20180119/t20180119_524105457.shtml', { newIssueStatus: 'open', confidence: 'credible-secondary' }),
      assignment('粤X', 'legacy', 'https://static.nfapp.southcn.com/content/201801/18/c916548.html', { scope: '原顺德既有车辆', newIssueStatus: 'stopped', confidence: 'credible-secondary' }),
      assignment('粤Y', 'legacy', 'https://static.nfapp.southcn.com/content/201801/18/c916548.html', { scope: '原南海既有车辆', newIssueStatus: 'stopped', confidence: 'credible-secondary' }),
    ],
  },
  '450300': {
    primary: '桂C',
    note: '桂C为桂林主代码；桂H源自原桂林地区，停止新增的官方原文尚未补齐，暂作历史参考识别。',
    assignments: [
      assignment('桂C', 'primary', 'https://ywtb.mps.gov.cn/gabzh/portal/stdDetail/315218'),
      assignment('桂H', 'legacy', 'https://epaper.guilinlife.com/glrb/images/2020-11/17/07/RB07.pdf', { scope: '原桂林地区既有车辆', confidence: 'credible-secondary', note: '停止新增状态仍需桂林公安原始通告复核。' }),
    ],
  },
  '510100': {
    primary: '川A',
    note: '川A为基础主代码；川G为有车型范围的并行代码，不适用于所有成都车辆。',
    assignments: [
      assignment('川A', 'primary', 'https://sc.people.com.cn/n2/2022/0406/c345509-35210247.html', { newIssueStatus: 'open', confidence: 'credible-secondary' }),
      assignment('川G', 'parallel', 'https://sc.people.com.cn/n2/2022/0406/c345509-35210247.html', { scope: '中型以下非新能源载客、载货及专项作业车辆', newIssueStatus: 'open', confidence: 'credible-secondary' }),
    ],
  },
  '654000': {
    primary: '新F',
    note: '新F作为伊犁州基础主代码；新D按奎屯地域识别，地域划分仍等待当地公安原始页面补证。',
    assignments: [
      assignment('新F', 'primary', 'https://www.xjyl.gov.cn/xjylz/c112882/202512/536e353224fc422ba93436eb5157c9b3/files/%E6%94%BF%E5%BA%9C%E4%BB%A45%E5%8F%B7.pdf', { newIssueStatus: 'open' }),
      assignment('新D', 'territorial', 'https://ywtb.mps.gov.cn/gabzh/portal/stdDetail/315218', { scope: '奎屯地域', confidence: 'credible-secondary', note: '地域划分有稳定资料支持，但仍需伊犁公安原始页面补证。' }),
    ],
  },
  '460300': {
    primary: '琼C',
    plateTrainingEligible: false,
    note: '三沙车辆登记场景特殊；琼C仅作参考展示，不进入基础车牌训练。',
    assignments: [
      assignment('琼C', 'primary', 'https://github.com/yescallop/areacodes/blob/master/plate-codes.csv', { scope: '三沙参考口径', confidence: 'reference', verifiedAt: null, note: '特殊登记场景，仅作参考展示。' }),
    ],
  },
}

const SINGLE_PLATE_PATTERN = /^\p{Script=Han}[A-Z]$/u

function expandPlatePattern(rawCode) {
  if (SINGLE_PLATE_PATTERN.test(rawCode)) return [rawCode]

  const grouped = rawCode.match(/^(\p{Script=Han})\[([A-Z]+|[A-Z]-[A-Z])\]$/u)
  if (!grouped) throw new Error(`Unsupported plate code pattern: ${rawCode}`)

  const [, prefix, body] = grouped
  const letters = body.includes('-')
    ? Array.from(
        { length: body.charCodeAt(2) - body.charCodeAt(0) + 1 },
        (_, index) => String.fromCharCode(body.charCodeAt(0) + index),
      )
    : [...body]

  return letters.map((letter) => `${prefix}${letter}`)
}

const typeOf = (name) => {
  if (name.endsWith('自治州')) return '自治州'
  if (name.endsWith('地区')) return '地区'
  if (name.endsWith('盟')) return '盟'
  return '地级市'
}

const prefectureRegions = prefectureGeometries
  .filter((geometry) => /^[0-9]{4}00$/.test(geometry.properties.id))
  .filter((geometry) => !geometry.properties.id.endsWith('0000'))
  .map((geometry) => {
    const { id, 地名: name } = geometry.properties
    const province = provincesByPrefix.get(id.slice(0, 2))
    const matches = plateRows.filter(
      (row) => row.area.startsWith(province.地名) && row.area.endsWith(name),
    )
    const fallback = id === '460300' ? '琼C' : null
    const rawPlate = matches[0]?.code ?? fallback
    const policy = platePolicies[id]

    if (!rawPlate) throw new Error(`Missing plate mapping for ${id} ${name}`)

    const expandedCodes = expandPlatePattern(rawPlate)
    if (expandedCodes.length > 1 && !policy) {
      throw new Error(`Grouped plate pattern requires an explicit policy: ${id} ${rawPlate}`)
    }
    const primaryPlate = policy?.primary ?? expandedCodes[0]
    const policyAssignments = policy?.assignments ?? []
    const allCodes = Array.from(new Set([
      primaryPlate,
      ...expandedCodes.filter((code) => code !== primaryPlate),
      ...policyAssignments.map((item) => item.code).filter((code) => code !== primaryPlate),
    ]))
    const plateAssignments = allCodes.map((code) => {
      const configured = policyAssignments.find((item) => item.code === code)
      if (configured) return configured
      return assignment(
        code,
        code === primaryPlate ? 'primary' : 'parallel',
        'https://github.com/yescallop/areacodes/blob/master/plate-codes.csv',
        { confidence: 'dataset', verifiedAt: null },
      )
    })
    const primaryAssignment = plateAssignments.find((item) => item.code === primaryPlate)
    if (!primaryAssignment || primaryAssignment.role !== 'primary') {
      throw new Error(`Missing primary plate policy for ${id} ${primaryPlate}`)
    }
    const supplementaryPlates = allCodes.filter((code) => code !== primaryPlate)

    return {
      id,
      name,
      type: typeOf(name),
      provinceId: province.id,
      province: province.地名,
      primaryPlate,
      supplementaryPlates,
      plateAssignments,
      note: policy?.note ?? '',
      sourceUrl: primaryAssignment.sourceUrl,
      verifiedAt: primaryAssignment.verifiedAt,
      confidence: primaryAssignment.confidence,
      plateTrainingEligible: policy?.plateTrainingEligible !== false,
      // 邻接关系由拓扑精确计算，不手写。
      neighbors: countyTopology?.prefectureNeighbors?.[id] ?? [],
      // 形心：记忆锚点写「北邻苏州」时，门禁拿它验证方位。
      ...(countyTopology?.prefectureCentroids?.[id]
        ? { centroid: countyTopology.prefectureCentroids[id] }
        : {}),
      // 内容来自人工撰写并核验过的内容库。没有就不写这个键，
      // 免得 JSON 里躺着一堆 null。
      ...(contentLibrary.entries.has(id) ? { content: contentLibrary.entries.get(id) } : {}),
    }
  })
  .sort((a, b) => a.id.localeCompare(b.id))

const provinces = provinceGeometries
  .map((geometry) => {
    const { id, 地名: name } = geometry.properties
    return {
      id,
      name,
      category:
        name.endsWith('特别行政区')
          ? '特别行政区'
          : name.endsWith('自治区')
            ? '自治区'
            : name.endsWith('市')
              ? '直辖市'
              : '省',
      // 地理邻接的省级单位：由地级邻接推得，直辖市从县级邻接推得。
      neighbors: countyTopology?.provinceAdjacency?.[id] ?? [],
      // 下辖的地级单位。
      members: countyTopology?.provinceNeighbors?.[id] ?? [],
      ...(countyTopology?.provinceCentroids?.[id]
        ? { centroid: countyTopology.provinceCentroids[id] }
        : {}),
      ...(contentLibrary.entries.has(id) ? { content: contentLibrary.entries.get(id) } : {}),
    }
  })
  .sort((a, b) => a.id.localeCompare(b.id))

const specialRegions = prefectureGeometries
  .filter((geometry) => !prefectureRegions.some((region) => region.id === geometry.properties.id))
  .map((geometry) => {
    const { id, 地名: name } = geometry.properties
    const isProvinceLevel = id.endsWith('0000')
    return {
      id,
      name,
      provinceId: isProvinceLevel ? id : `${id.slice(0, 2)}0000`,
      kind: isProvinceLevel ? '省级单元' : '省直管县级单元',
    }
  })
  .sort((a, b) => a.id.localeCompare(b.id))

const counts = prefectureRegions.reduce((groups, region) => {
  groups[region.type] ??= []
  groups[region.type].push(region)
  return groups
}, {})
const summary = Object.fromEntries(
  Object.entries(counts).map(([type, values]) => [type, values.length]),
)

if (
  prefectureRegions.length !== 333 ||
  summary['地级市'] !== 293 ||
  summary['地区'] !== 7 ||
  summary['自治州'] !== 30 ||
  summary['盟'] !== 3
) {
  throw new Error(`Unexpected administrative counts: ${JSON.stringify(summary)}`)
}

const output = {
  schemaVersion: 3,
  datasetVersion: '2026-08-08.1',
  generatedAt: '2026-08-08',
  sourceRetrievedAt: '2026-08-07',
  sources: {
    divisions: 'https://github.com/BarbarossaWang/cn-atlas',
    administrativeReference: 'https://dmfw.mca.gov.cn/',
    map: 'https://github.com/BarbarossaWang/cn-atlas',
    plates: 'https://github.com/yescallop/areacodes/blob/master/plate-codes.csv',
    standardMap: 'https://bzdt.tianditu.gov.cn/',
    counties: countyTopology?.source?.url ?? null,
  },
  contentRevision: contentLibrary.revision,
  summary: {
    total: prefectureRegions.length,
    ...summary,
    ...(countyTopology
      ? {
          counties: countyTopology.counties.length,
          countyIsolated: countyTopology.summary.countyIsolated,
        }
      : {}),
  },
  provinces,
  regions: prefectureRegions,
  specialRegions,
  // 县级条目。阶段 1 采集后填充。
  counties: countyTopology?.counties ?? [],
}

writeFileSync(
  resolve(projectRoot, 'src/data/regions.generated.json'),
  `${JSON.stringify(output, null, 2)}\n`,
  'utf8',
)

console.log(JSON.stringify(output.summary))
console.log(
  `provinces=${provinces.length} specialRegions=${specialRegions.length} counties=${output.counties.length}`,
)
