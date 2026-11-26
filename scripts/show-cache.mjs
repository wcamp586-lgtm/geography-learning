#!/usr/bin/env node
/**
 * 打印某个来源页的缓存正文（写内容时的取材依据）。
 * 用法：node scripts/show-cache.mjs <url 片段>
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const cacheDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'work', 'source-cache')
const needle = process.argv[2]
for (const file of readdirSync(cacheDir)) {
  if (file.includes(needle)) {
    console.log(`##### ${file}`)
    console.log(readFileSync(path.join(cacheDir, file), 'utf8'))
  }
}
