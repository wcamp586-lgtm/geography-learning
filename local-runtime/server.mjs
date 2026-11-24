import { appendFile, mkdir, readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createVaultStore, VaultConflictError } from './vault-core.mjs'
import { openFolder } from './platform.mjs'

export const APP_ID = 'jingweiji-local-vault'
export const APP_VERSION = '1.2.0'
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 17688

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

function jsonResponse(response, status, payload) {
  const body = Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8')
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  response.end(body)
}

function securityHeaders(contentType, contentLength) {
  return {
    'Content-Type': contentType,
    'Content-Length': contentLength,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  }
}

function isLoopbackHost(request) {
  const host = request.headers.host?.split(':')[0]?.toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
}

function isAllowedOrigin(request, port) {
  const origin = request.headers.origin
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    return (
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)) === port
    )
  } catch {
    return false
  }
}

async function readJsonBody(request, limitBytes) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > limitBytes) {
      const error = new Error('请求数据超过允许大小。')
      error.code = 'body_too_large'
      throw error
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    const error = new Error('请求不是有效JSON。')
    error.code = 'invalid_json'
    throw error
  }
}

async function appendServiceLog(dataRoot, message) {
  const logDir = path.join(dataRoot, '运行日志')
  await mkdir(logDir, { recursive: true })
  await appendFile(path.join(logDir, '服务.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
}

export async function createLocalServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  dataRoot = path.join(moduleDir, '个人数据'),
  appHtmlPath = path.join(moduleDir, '经纬记.html'),
  allowOpenFolder = true,
} = {}) {
  const store = createVaultStore({ dataRoot })
  await store.initialize()
  const initialStoreStatus = await store.status()
  const appHtml = await readFile(appHtmlPath)
  const startedAt = new Date().toISOString()
  let actualPort = port

  const server = http.createServer(async (request, response) => {
    try {
      if (!isLoopbackHost(request)) {
        jsonResponse(response, 403, { ok: false, error: 'host_not_allowed' })
        return
      }
      if (!isAllowedOrigin(request, actualPort)) {
        jsonResponse(response, 403, { ok: false, error: 'origin_not_allowed' })
        return
      }

      const url = new URL(request.url || '/', `http://${request.headers.host}`)
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        response.writeHead(200, securityHeaders('text/html; charset=utf-8', appHtml.length))
        response.end(appHtml)
        return
      }
      if (request.method === 'GET' && url.pathname === '/favicon.ico') {
        response.writeHead(204, { 'Cache-Control': 'public, max-age=86400' })
        response.end()
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/health') {
        const status = await store.status()
        jsonResponse(response, 200, {
          ok: true,
          appId: APP_ID,
          version: APP_VERSION,
          startedAt,
          dataPath: status.dataPath,
          dataRoot: path.resolve(dataRoot),
          stateHash: status.stateHash,
          auditIntegrity: status.auditIntegrity,
        })
        return
      }
      if (request.method === 'GET' && (url.pathname === '/api/state' || url.pathname === '/api/vault')) {
        jsonResponse(response, 200, { ok: true, ...(await store.status()) })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/commit') {
        const body = await readJsonBody(request, 2_200_000)
        const result = await store.commit({
          progress: body.progress,
          operation: body.operation,
          expectedStateHash: body.expectedStateHash ?? null,
        })
        jsonResponse(response, 200, { ok: true, ...result })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/event') {
        const body = await readJsonBody(request, 64_000)
        const event = await store.recordEvent(body.operation)
        jsonResponse(response, 200, { ok: true, event })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/restore') {
        const body = await readJsonBody(request, 64_000)
        const result = await store.restore({
          backupId: body.backupId,
          expectedStateHash: body.expectedStateHash ?? null,
        })
        jsonResponse(response, 200, { ok: true, ...result })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/open-data-folder') {
        if (!allowOpenFolder) {
          jsonResponse(response, 403, { ok: false, error: 'folder_open_disabled' })
          return
        }
        try {
          openFolder(dataRoot)
        } catch (error) {
          jsonResponse(response, 400, {
            ok: false,
            error: 'folder_open_failed',
            message: error instanceof Error ? error.message : '无法打开数据目录。',
          })
          return
        }
        jsonResponse(response, 200, { ok: true, dataPath: path.resolve(dataRoot) })
        return
      }
      jsonResponse(response, 404, { ok: false, error: 'not_found' })
    } catch (error) {
      if (error instanceof VaultConflictError) {
        jsonResponse(response, 409, {
          ok: false,
          error: error.code,
          message: error.message,
          currentStateHash: error.currentStateHash,
        })
        return
      }
      await appendServiceLog(dataRoot, `request-error ${error?.stack || error}`)
      jsonResponse(response, error?.code === 'body_too_large' ? 413 : 400, {
        ok: false,
        error: error?.code || 'request_failed',
        message: error instanceof Error ? error.message : '请求处理失败。',
      })
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  actualPort = server.address().port
  if (initialStoreStatus.auditIntegrity.valid) {
    await store.recordEvent({
      kind: 'service-started',
      details: { version: APP_VERSION, port: actualPort },
    })
    await appendServiceLog(dataRoot, `started host=${host} port=${actualPort} version=${APP_VERSION}`)
  } else {
    await appendServiceLog(
      dataRoot,
      `started-readonly host=${host} port=${actualPort} version=${APP_VERSION} audit=${initialStoreStatus.auditIntegrity.reason}`,
    )
  }

  return {
    server,
    store,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}/`,
    async close() {
      try {
        await store.recordEvent({ kind: 'service-stopped', details: { version: APP_VERSION } })
      } catch (error) {
        await appendServiceLog(dataRoot, `stop-event-skipped ${error?.code || error}`)
      }
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      await appendServiceLog(dataRoot, 'stopped')
    },
  }
}

async function runCli() {
  const dataRoot = process.env.JINGWEIJI_DATA_DIR || path.join(moduleDir, '个人数据')
  const appHtmlPath = process.env.JINGWEIJI_APP_HTML || path.join(moduleDir, '经纬记.html')
  const port = Number(process.env.JINGWEIJI_PORT || DEFAULT_PORT)
  const runtime = await createLocalServer({ dataRoot, appHtmlPath, port })
  console.log(JSON.stringify({
    ok: true,
    appId: APP_ID,
    version: APP_VERSION,
    url: runtime.url,
    dataRoot: path.resolve(dataRoot),
  }))

  let closing = false
  const shutdown = async () => {
    if (closing) return
    closing = true
    try {
      await runtime.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('uncaughtException', async (error) => {
    await appendServiceLog(dataRoot, `uncaughtException ${error?.stack || error}`)
    process.exitCode = 1
  })
  process.on('unhandledRejection', async (error) => {
    await appendServiceLog(dataRoot, `unhandledRejection ${error?.stack || error}`)
    process.exitCode = 1
  })
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null
if (invokedPath === import.meta.url) await runCli()
