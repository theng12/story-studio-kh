import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import express from 'express'
import request from 'supertest'
import { after, before, describe, test } from 'node:test'
import { useTempDataDir } from './_helpers.js'
import { OWNER_WINDOW_HEADER, ownerWindowSecret } from '../lib/auth-session.js'
import { humanizeBackendError } from '../lib/humanize-backend-error.js'
import { refreshGenStudioAdmission } from '../lib/genstudio-client.js'
import { router as appSettingsRouter } from '../routes/app-settings.js'
import { router as healthRouter } from '../routes/health.js'
import { setApiKey } from '../services/app-secrets-store.js'
import {
  DEFAULT_GENSTUDIO_URL,
  getGenStudioUrl,
  getGenStudioUrlSync,
  setGenStudioUrl,
} from '../services/app-settings.js'
import { areBootJobsLoaded, resumeInterruptedJobsAtBoot } from '../services/job-queue.js'
import { getGatewayBindingStatus, pinGatewayBinding } from '../services/private-render-identity.js'

const STORY_GATEWAY_ID = '22222222-2222-4222-8222-222222222222'
const STORY_OWNER_SCOPE = '33333333-3333-4333-8333-333333333333'

let retained: Awaited<ReturnType<typeof useTempDataDir>> | undefined

async function inCase<T>(name: string, run: (dir: string) => Promise<T>): Promise<T> {
  if (!retained) throw new Error('retained fixture was not created')
  const dir = path.join(retained.dir, name)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const previous = process.env.STORY_STUDIO_DATA_DIR
  process.env.STORY_STUDIO_DATA_DIR = dir
  try {
    return await run(dir)
  } finally {
    if (previous === undefined) delete process.env.STORY_STUDIO_DATA_DIR
    else process.env.STORY_STUDIO_DATA_DIR = previous
  }
}

async function withMockGateway(
  handler: http.RequestListener,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP address')
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(err => (err ? reject(err) : resolve()))
    }),
  }
}

function buildTestApp() {
  const app = express()
  app.use(express.json())
  app.use('/api', appSettingsRouter)
  app.use('/api', healthRouter)
  return app
}

describe('Settings Wave 2 regressions', () => {
  before(async () => {
    retained = await useTempDataDir({ retain: true, settle: async () => {} })
  })

  after(async () => {
    await retained?.cleanup()
  })

  test('getGenStudioUrl discovers ~/.kh/gateway-endpoint.json after explicit setting and before default', async () => {
    await inCase('gateway-discovery', async dir => {
      const homeDir = path.join(dir, 'fake-home')
      const khDir = path.join(homeDir, '.kh')
      await fs.mkdir(khDir, { recursive: true })
      const previousHome = process.env.HOME
      process.env.HOME = homeDir
      try {
        assert.equal(await getGenStudioUrl(), DEFAULT_GENSTUDIO_URL)
        assert.equal(getGenStudioUrlSync(), DEFAULT_GENSTUDIO_URL)

        await fs.writeFile(
          path.join(khDir, 'gateway-endpoint.json'),
          JSON.stringify({ url: 'http://127.0.0.1:9797/' }),
          'utf8',
        )
        assert.equal(await getGenStudioUrl(), 'http://127.0.0.1:9797')
        assert.equal(getGenStudioUrlSync(), 'http://127.0.0.1:9797')

        // Explicit setting wins over ~/.kh/gateway-endpoint.json.
        await setGenStudioUrl('http://127.0.0.1:8888')
        assert.equal(await getGenStudioUrl(), 'http://127.0.0.1:8888')
        assert.equal(getGenStudioUrlSync(), 'http://127.0.0.1:8888')

        // Clearing explicit setting falls back to ~/.kh/gateway-endpoint.json again,
        // and invalid JSON falls back safely to DEFAULT_GENSTUDIO_URL.
        await setGenStudioUrl('')
        await fs.writeFile(path.join(khDir, 'gateway-endpoint.json'), '{not-json', 'utf8')
        assert.equal(await getGenStudioUrl(), DEFAULT_GENSTUDIO_URL)
        assert.equal(getGenStudioUrlSync(), DEFAULT_GENSTUDIO_URL)
      } finally {
        if (previousHome === undefined) delete process.env.HOME
        else process.env.HOME = previousHome
      }
    })
  })

  test('humanizeBackendError directs FFmpeg issues to Settings -> Files & maintenance', () => {
    const enoent = humanizeBackendError(Object.assign(new Error('spawn ffmpeg ENOENT'), {
      syscall: 'spawn',
      code: 'ENOENT',
    }))
    assert.match(enoent.hint || '', /Settings → Files & maintenance/)
    assert.doesNotMatch(enoent.hint || '', /Settings → FFmpeg/)

    const eacces = humanizeBackendError(Object.assign(new Error('spawn ffmpeg EACCES'), {
      syscall: 'spawn',
      code: 'EACCES',
    }))
    assert.match(eacces.hint || '', /Settings → Files & maintenance/)

    const missing = humanizeBackendError(new Error('FFmpeg not found on PATH'))
    assert.match(missing.hint || '', /Settings → Files & maintenance/)
  })

  test('desktop mode owner window can toggle private-final-render and reset Gateway binding', async () => {
    await inCase('private-final-render-owner', async () => {
      if (!areBootJobsLoaded()) await resumeInterruptedJobsAtBoot()
      const app = buildTestApp()

      // Anonymous request without server-mode credentials or owner secret is rejected with 503.
      const unauthPut = await request(app)
        .put('/api/app-settings/private-final-render')
        .send({ enabled: true })
      assert.equal(unauthPut.status, 503)

      // Electron owner window passes with OWNER_WINDOW_HEADER.
      const ownerPut = await request(app)
        .put('/api/app-settings/private-final-render')
        .set(OWNER_WINDOW_HEADER, ownerWindowSecret())
        .send({ enabled: true })
      assert.equal(ownerPut.status, 200)
      assert.deepEqual(ownerPut.body, { enabled: true })

      await setGenStudioUrl('http://127.0.0.1:8787')
      await pinGatewayBinding({
        origin: 'http://127.0.0.1:8787',
        owner_scope: STORY_OWNER_SCOPE,
        gateway_instance_id: STORY_GATEWAY_ID,
      })
      assert.equal((await getGatewayBindingStatus()).bound, true)

      const unauthReset = await request(app)
        .post('/api/app-settings/private-final-render/binding/reset')
        .send({})
      assert.equal(unauthReset.status, 503)

      const ownerReset = await request(app)
        .post('/api/app-settings/private-final-render/binding/reset')
        .set(OWNER_WINDOW_HEADER, ownerWindowSecret())
        .send({})
      assert.equal(ownerReset.status, 200)
      assert.equal(ownerReset.body.ok, true)
      assert.equal(ownerReset.body.reset, true)
      assert.equal(ownerReset.body.binding.bound, false)
      assert.equal((await getGatewayBindingStatus()).bound, false)
    })
  })

  test('GET /api/gateway/status surfaces SAFE_FALLBACK and POST api-keys test runs probes concurrently', async () => {
    await inCase('gateway-probes-and-fallback', async () => {
      let inFlight = 0
      let maxConcurrent = 0
      const mock = await withMockGateway((req, res) => {
        const reqPath = (req.url || '').split('?')[0] || ''
        if (reqPath === '/health') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
          return
        }
        inFlight += 1
        maxConcurrent = Math.max(maxConcurrent, inFlight)
        setTimeout(() => {
          inFlight -= 1
          if (reqPath === '/v1/account/overview') {
            res.writeHead(500, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ detail: 'overview unavailable' }))
            return
          }
          if (reqPath === '/v1/tts/models') {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ models: [{ id: 'tts-1', display_name: 'TTS 1' }] }))
            return
          }
          if (reqPath.endsWith('-probe')) {
            res.writeHead(404, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ detail: 'not found' }))
            return
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ models: [], ok: true }))
        }, 15)
      })

      try {
        const key = 'gsk_wave2_probe_test_key'
        await setGenStudioUrl(mock.url)
        await setApiKey('genstudio', key)

        const app = buildTestApp()

        // Concurrent key probes finish cleanly with maxConcurrent > 1.
        const probeRes = await request(app)
          .post('/api/app-settings/api-keys/genstudio/test')
          .send({ apiKey: key })
        assert.equal(probeRes.status, 200)
        assert.equal(probeRes.body.valid, true)
        assert.match(probeRes.body.message || '', /Gateway Studio KH/)
        assert.equal(probeRes.body.usage_available, false)
        assert.ok(maxConcurrent > 1, `expected parallel probes, saw maxConcurrent=${maxConcurrent}`)

        // GET /app-settings/genstudio exposes url_source ('saved' when explicitly set).
        const genstudioGet = await request(app).get('/api/app-settings/genstudio')
        assert.equal(genstudioGet.status, 200)
        assert.equal(genstudioGet.body.url, mock.url)
        assert.equal(genstudioGet.body.url_source, 'saved')

        // Trigger SAFE_FALLBACK on account overview failure and inspect /api/gateway/status.
        await refreshGenStudioAdmission(key)
        const statusRes = await request(app).get('/api/gateway/status')
        assert.equal(statusRes.status, 200)
        assert.equal(statusRes.body.reachable, true)
        assert.equal(statusRes.body.admissionFallback, true)
        assert.match(statusRes.body.admissionFallbackReason || '', /throttling submissions to 1 concurrent \/ 5 per minute/)
      } finally {
        await mock.close()
      }
    })
  })
})
