import { pinyin } from 'pinyin-pro'

/**
 * 输入题判定：用户键入的答案是否正确。
 *
 * 四选一即使蒙对也会被记成答对，所以输入题必须判得准，
 * 否则用户会因为「明明记得却判错」而失去信任。
 *
 * 判定分级：
 *   1. 精确匹配（忽略空白与大小写）
 *   2. 忽略后缀匹配（"石家庄" 对 "石家庄市"）
 *   3. 拼音全拼匹配（"shijiazhuang" 对 "石家庄市"）
 *   4. 拼音首字母匹配（"sjzs" 对 "石家庄市"）
 *
 * 只接受「足够接近」的答案。太宽松会把错误答案判对，
 * 那比判错更糟——它会污染间隔复习的调度。
 */

const PINYIN_CACHE = new Map<string, string>()
const INITIALS_CACHE = new Map<string, string>()

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '')
}

/** 取字符串的拼音串（无声调，小写，无空格）。 */
export function toPinyin(value: string): string {
  const cached = PINYIN_CACHE.get(value)
  if (cached !== undefined) return cached
  const result = pinyin(value, { toneType: 'none', type: 'array' })
    .join('')
    .toLowerCase()
  PINYIN_CACHE.set(value, result)
  return result
}

/** 取每个汉字的首字母。 */
export function toPinyinInitials(value: string): string {
  const cached = INITIALS_CACHE.get(value)
  if (cached !== undefined) return cached
  const result = pinyin(value, { pattern: 'first', toneType: 'none', type: 'array' })
    .join('')
    .toLowerCase()
  INITIALS_CACHE.set(value, result)
  return result
}

/**
 * 行政单位后缀，按长度降序排列。
 *
 * 「自治州」必须排在「州」前面，「特别行政区」排在「区」前面，
 * 否则「西双版纳傣族自治州」会被剥成「西双版纳傣族自治」，
 * 剥不干净就会与「西双版纳傣族县」互相误判。
 */
const SUFFIXES = [
  '特别行政区',
  '自治州',
  '自治县',
  '地区',
  '盟',
  '市',
  '县',
  '区',
  '省',
] as const

/**
 * 去掉行政单位后缀，得到核心地名。
 *
 * 只剥一次最长的匹配后缀，不循环剥——「石家庄县」剥成「石家庄」后
 * 就停下，而不是继续剥成「石家」。继续剥会让「石家庄县」与
 * 「石家庄市」被判为同一个地名，这是错的。
 */
export function stripSuffix(value: string): string {
  for (const suffix of SUFFIXES) {
    if (value.length > suffix.length && value.endsWith(suffix)) {
      return value.slice(0, value.length - suffix.length)
    }
  }
  return value
}

/** 取出名字末尾的行政单位后缀，没有则返回空串。 */
function suffixOf(value: string): string {
  for (const suffix of SUFFIXES) {
    if (value.length > suffix.length && value.endsWith(suffix)) return suffix
  }
  return ''
}

/**
 * 后缀是否兼容。
 *
 * 「石家庄」对「石家庄市」：一边没后缀一边有，属于省略写法，兼容。
 * 「石家庄县」对「石家庄市」：县与市是不同层级，不兼容。
 */
function suffixesCompatible(inputSuffix: string, candidateSuffix: string): boolean {
  if (!inputSuffix || !candidateSuffix) return true
  if (inputSuffix === candidateSuffix) return true
  // 「自治州」与「州」、「自治县」与「县」这类包含关系视为兼容。
  return candidateSuffix.includes(inputSuffix) || inputSuffix.includes(candidateSuffix)
}

/**
 * 判断输入是否可接受。
 *
 * @param input 用户键入
 * @param accepted 可接受的标准答案集合
 */
export function matchesAccepted(input: string, accepted: string[]): boolean {
  const normalizedInput = normalize(input)
  if (!normalizedInput) return false

  const inputCore = stripSuffix(normalizedInput)
  const inputSuffix = suffixOf(normalizedInput)
  const inputPinyin = normalize(toPinyin(normalizedInput))
  const inputInitials = normalize(toPinyinInitials(normalizedInput))

  for (const candidate of accepted) {
    const normalizedCandidate = normalize(candidate)
    if (!normalizedCandidate) continue

    // 1. 精确匹配
    if (normalizedCandidate === normalizedInput) return true

    // 2. 忽略后缀：核心名相同且后缀兼容才算对。
    //    县与市因此不会混同。
    const candidateCore = stripSuffix(normalizedCandidate)
    const candidateSuffix = suffixOf(normalizedCandidate)
    if (
      inputCore &&
      inputCore === candidateCore &&
      suffixesCompatible(inputSuffix, candidateSuffix)
    ) {
      return true
    }

    // 3. 拼音全拼：允许省略行政后缀后再比，
    //    因此「shijiazhuang」对「石家庄市」成立。
    const candidatePinyin = normalize(toPinyin(candidate))
    const candidateCorePinyin = normalize(toPinyin(stripSuffix(normalizedCandidate)))
    if (
      inputPinyin &&
      (inputPinyin === candidatePinyin || inputPinyin === candidateCorePinyin)
    ) {
      return true
    }

    // 4. 拼音首字母：同样允许省略后缀。
    //    「sjz」对「石家庄市」成立，因为核心名「石家庄」的首字母是 sjz。
    const candidateInitials = normalize(toPinyinInitials(candidate))
    const candidateCoreInitials = normalize(toPinyinInitials(stripSuffix(normalizedCandidate)))
    if (inputInitials.length >= 2) {
      if (
        inputInitials === candidateInitials ||
        inputInitials === candidateCoreInitials
      ) {
        return true
      }
    }
  }

  return false
}
