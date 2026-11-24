#!/usr/bin/env node
/**
 * 跨平台发布脚本。
 *
 * 原实现只有 scripts/release.ps1（Windows PowerShell）。本脚本做同样的事：
 *   1. 跑全门禁（check:data / test / lint / build / file 协议验证）
 *   2. 连续构建两次，校验产物哈希一致（确定性构建）
 *   3. 复制单文件 HTML 为交付物，校验哈希与 dist 一致
 *   4. 打包离线 zip，生成 RELEASE-SHA256.json 清单
 */

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { platformInfo } from '../local-runtime/platform.mjs'

const APP_NAME = '经纬记'
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distPath = path.join(projectRoot, 'dist', 'index.html')
const deliverableName = `${APP_NAME}.html`
const deliverablePath = path.join(projectRoot, deliverableName)
const zipName = `${APP_NAME}-离线版.zip`
const zipPath = path.join(projectRoot, zipName)
const manifestPath = path.join(projectRoot, 'RELEASE-SHA256.json')
const stagingPath = path.join(projectRoot, '.release-staging')

const runtimeFiles = [
  'server.mjs',
  'vault-core.mjs',
  'platform.mjs',
  'desktop-launcher.mjs',
  'launch-jingweiji.mjs',
]

function sha256(absolute) {
  return createHash('sha256').update(readFileSync(absolute)).digest('hex').toUpperCase()
}

function run(command, args, label) {
  console.log(`\n▶ ${label}`)
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: platformInfo.isWindows,
  })
  if (result.status !== 0) {
    throw new Error(`${label} 失败（退出码 ${result.status}）`)
  }
}

async function main() {
  run('npm', ['run', 'verify'], '全门禁校验')

  const firstBuildHash = sha256(distPath)
  run('npm', ['run', 'build'], '第二次构建（确定性校验）')
  const secondBuildHash = sha256(distPath)
  if (firstBuildHash !== secondBuildHash) {
    throw new Error(`构建不确定：${firstBuildHash} != ${secondBuildHash}`)
  }

  await cp(distPath, deliverablePath)
  const deliverableHash = sha256(deliverablePath)
  if (deliverableHash !== secondBuildHash) {
    throw new Error('交付物哈希与 dist/index.html 不一致')
  }

  await rm(stagingPath, { recursive: true, force: true })
  await mkdir(path.join(stagingPath, 'docs'), { recursive: true })
  await mkdir(path.join(stagingPath, 'scripts'), { recursive: true })
  await mkdir(path.join(stagingPath, 'local-runtime'), { recursive: true })

  await cp(deliverablePath, path.join(stagingPath, deliverableName))
  await cp(path.join(projectRoot, 'README.md'), path.join(stagingPath, 'README.md'))
  await cp(
    path.join(projectRoot, 'docs', 'ARCHITECTURE.md'),
    path.join(stagingPath, 'docs', 'ARCHITECTURE.md'),
  )
  await cp(
    path.join(projectRoot, 'scripts', 'install-local.mjs'),
    path.join(stagingPath, 'scripts', 'install-local.mjs'),
  )
  await cp(
    path.join(projectRoot, 'scripts', 'install-local.ps1'),
    path.join(stagingPath, 'scripts', 'install-local.ps1'),
  )
  for (const file of runtimeFiles) {
    await cp(
      path.join(projectRoot, 'local-runtime', file),
      path.join(stagingPath, 'local-runtime', file),
    )
  }

  run('zip', ['-r', '-q', zipPath, '.'], '打包离线 zip')
  const zipHash = sha256(zipPath)

  const runtimeManifest = {}
  for (const file of runtimeFiles) {
    const absolute = path.join(projectRoot, 'local-runtime', file)
    runtimeManifest[file] = {
      bytes: statSync(absolute).size,
      sha256: sha256(absolute),
    }
  }

  const packageJson = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'))
  const manifest = {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    appVersion: packageJson.version,
    platform: platformInfo.platform,
    html: {
      file: deliverableName,
      bytes: statSync(deliverablePath).size,
      sha256: deliverableHash,
    },
    zip: {
      file: zipName,
      bytes: statSync(zipPath).size,
      sha256: zipHash,
    },
    installer: {
      file: 'scripts/install-local.mjs',
      bytes: statSync(path.join(projectRoot, 'scripts', 'install-local.mjs')).size,
      sha256: sha256(path.join(projectRoot, 'scripts', 'install-local.mjs')),
    },
    localRuntime: runtimeManifest,
    packageLockSha256: sha256(path.join(projectRoot, 'package-lock.json')),
    deterministicBuild: true,
  }

  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  await rm(stagingPath, { recursive: true, force: true })

  console.log(JSON.stringify(manifest, null, 2))
}

main().catch((error) => {
  console.error(`发布失败：${error?.message || error}`)
  process.exitCode = 1
})
