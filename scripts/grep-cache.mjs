#!/usr/bin/env node
/**
 * 在已缓存的来源页正文里搜词，用来确认某句话到底在不在线上。
 *
 * 用法：node scripts/grep-cache.mjs <关键词> [文件过滤]
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cacheDir = path.join(projectRoot, 'work', 'source-cache')
const needle = process.argv[2]
const filter = process.argv[3] ?? ''

if (!needle) {
  console.error('用法：node scripts/grep-cache.mjs <关键词> [文件过滤]')
  process.exit(1)
}

for (const file of readdirSync(cacheDir)) {
  if (!file.endsWith('.txt')) continue
  if (filter && !file.includes(filter)) continue
  const text = readFileSync(path.join(cacheDir, file), 'utf8')
  const normalized = text.replace(/\s+/g, '')
  const target = needle.replace(/\s+/g, '')
  let count = 0
  let index = normalized.indexOf(target)
  while (index !== -1) {
    count += 1
    if (count <= 3) {
      const start = Math.max(0, index - 60)
      console.log(`  …${normalized.slice(start, index + target.length + 60)}…`)
    }
    index = normalized.indexOf(target, index + target.length)
  }
  if (count) console.log(`✓ ${file}  命中 ${count} 次\n`)
}
