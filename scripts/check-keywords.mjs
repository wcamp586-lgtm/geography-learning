#!/usr/bin/env node
/**
 * 关键词是否真的在源页上（用缓存正文核对）。
 *
 * verify-sources.mjs 是联网核验，动辄几十秒；这个脚本直接读
 * work/source-cache/ 里已缓存的页面正文，先本地把「自造片段」筛掉，
 * 再去跑联网核验，避免把时间浪费在必然失败的轮次上。
 *
 * 用法：node scripts/check-keywords.mjs [内容文件名]
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentDir = path.join(projectRoot, 'src', 'data', 'content')
const cacheDir = path.join(projectRoot, 'work', 'source-cache')

function cachePath(url) {
  const slug = url.replace(/[^a-z0-9]+/gi, '_').slice(-120)
  return path.join(cacheDir, `${slug}.txt`)
}
function pageText(url) {
  const file = cachePath(url)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

const only = process.argv[2]
const files = only
  ? [only]
  : readdirSync(contentDir).filter((f) => f.endsWith('.json'))

let missing = 0
let uncached = 0
let total = 0

for (const file of files) {
  const parsed = JSON.parse(readFileSync(path.join(contentDir, file), 'utf8'))
  console.log(`\n=== ${file} ===`)
  for (const entry of parsed.entries ?? []) {
    for (const source of entry.content?.sources ?? []) {
      const text = pageText(source.url)
      if (text === null) {
        console.log(`  ⚠ 未缓存 ${source.url}`)
        uncached += 1
        continue
      }
      const flat = text.replace(/\s+/g, '')
      for (const keyword of source.keywords ?? []) {
        total += 1
        if (!flat.includes(keyword.replace(/\s+/g, ''))) {
          missing += 1
          console.log(`  ✗ ${entry.id} 「${keyword}」← 不在 ${source.url}`)
        }
      }
    }
  }
}

console.log(`\n关键词共 ${total} 条：不在页面 ${missing} 条，来源未缓存 ${uncached} 条`)
if (missing || uncached) process.exitCode = 1
