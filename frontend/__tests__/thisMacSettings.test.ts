import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { createApp, defineComponent, h, nextTick, ref, type Component } from 'vue'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { transform } from 'esbuild'

const COMPONENT = fileURLToPath(new URL('../components/ThisMacSettings.vue', import.meta.url))

async function loadComponent(): Promise<Component> {
  const { descriptor } = parse(readFileSync(COMPONENT, 'utf8'), { filename: COMPONENT })
  const script = compileScript(descriptor, { id: 'this-mac-settings' })
  const template = compileTemplate({
    source: descriptor.template!.content,
    filename: COMPONENT,
    id: 'this-mac-settings',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  const vueUrl = await import.meta.resolve('vue')
  const support = [
    'const useApi = () => (globalThis as any).__tmsApi',
    'const useConnectionStatus = () => (globalThis as any).__tmsConnection',
    'const useConfirm = () => ({ ask: async () => true })',
    'const useTheme = () => ({ mode: (globalThis as any).__tmsTheme, setMode: () => {} })',
  ].join('\n')
  const code = `${support}\n${script.content.replace('export default', 'const __sfc__ =')}\n${template.code}\n__sfc__.render = render\nexport default __sfc__`
  const out = await transform(code, { loader: 'ts', format: 'esm' })
  return (await import(`data:text/javascript;base64,${Buffer.from(
    out.code.replaceAll('"vue"', JSON.stringify(vueUrl)),
  ).toString('base64')}`)).default
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

async function mount(options: {
  url?: string
  defaultUrl?: string
  urlSource?: 'saved' | 'discovered' | 'default'
  hasKey?: boolean
  keyMasked?: string
  tone?: 'online' | 'offline' | 'unknown'
  label?: string
  hint?: string
  queuePaused?: boolean
  admissionFallback?: boolean
  admissionFallbackReason?: string | null
  binding?: Record<string, any>
  testResult?: Record<string, any>
} = {}) {
  const posts: Array<{ path: string; body: any }> = []
  const connRef = ref({
    tone: options.tone ?? 'online',
    label: options.label ?? 'Gateway connected',
    hint: options.hint ?? '',
  })
  const queuePausedRef = ref(options.queuePaused ?? false)
  const fallbackRef = ref(options.admissionFallback ?? false)
  const fallbackReasonRef = ref<string | null>(options.admissionFallbackReason ?? null)
  ;(globalThis as any).__tmsTheme = ref('system')
  ;(globalThis as any).__tmsConnection = {
    connection: connRef,
    gatewayDown: ref(connRef.value.tone === 'offline'),
    queuePaused: queuePausedRef,
    admissionFallback: fallbackRef,
    admissionFallbackReason: fallbackReasonRef,
    refresh: () => {},
  }
  ;(globalThis as any).__tmsApi = {
    get: async (path: string) => {
      if (path === '/app-settings/genstudio') {
        return {
          url: options.url ?? 'http://127.0.0.1:8787',
          default_url: options.defaultUrl ?? 'http://127.0.0.1:8787',
          url_source: options.urlSource ?? 'default',
        }
      }
      if (path === '/app-settings/api-keys') {
        return {
          providers: [{
            providerId: 'genstudio',
            hasKey: options.hasKey ?? false,
            keyMasked: options.keyMasked ?? 'gsk_••••1234',
          }],
        }
      }
      if (path === '/app-settings/private-final-render/binding') {
        return options.binding ?? { bound: false }
      }
      throw new Error(`unexpected GET ${path}`)
    },
    put: async (_path: string, body: any) => body,
    del: async () => ({ ok: true }),
    post: async (path: string, body: any) => {
      posts.push({ path, body })
      if (path === '/app-settings/api-keys/genstudio/test') {
        return options.testResult ?? {
          valid: true,
          reachable: true,
          message: 'Connected — Gateway Studio KH accepted this key for writing, voice, images, music, video and subtitles.',
        }
      }
      if (path === '/app-settings/private-final-render/binding/reset') {
        return {
          ok: true,
          reset: true,
          re_paired: true,
          binding: { bound: true, origin: 'http://127.0.0.1:8787', matches_configured_gateway: true },
        }
      }
      throw new Error(`unexpected POST ${path}`)
    },
  }

  document.body.innerHTML = ''
  const host = document.body.appendChild(document.createElement('div'))
  const app = createApp(await loadComponent(), { section: 'connections', embedded: true })
  const stub = defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) })
  for (const name of [
    'DefaultModelsSettings', 'AppFilesSettings', 'BackupPanel', 'AppNotificationSettings',
    'PerformanceSettings', 'DuplicateScreeningSettings', 'CostSettings', 'ServerModeSettingsPanel',
    'YouTubeConnectionSettings', 'SocialPublishingSettings', 'SceneAnalysisSettings',
    'GenStudioCatalogSettings', 'AdvancedDisclosure',
  ]) {
    app.component(name, stub)
  }
  app.mount(host)
  await flush()
  return {
    host,
    posts,
    unmount: () => app.unmount(),
  }
}

describe('Settings → Connections Gateway card', () => {
  test('standardizes Gateway Studio KH copy, displays discovery source, and reflects Unconfigured vs Connected/Offline/Paused badges', async () => {
    const unconfigured = await mount({
      url: 'http://127.0.0.1:9797',
      urlSource: 'discovered',
      hasKey: false,
      tone: 'online',
    })
    try {
      assert.match(unconfigured.host.textContent || '', /Gateway Studio KH/)
      assert.doesNotMatch(unconfigured.host.textContent || '', /GatewayKH/)
      assert.equal(unconfigured.host.querySelector('[data-gateway-badge]')?.textContent?.trim(), 'Unconfigured')
      assert.equal(unconfigured.host.querySelector('[data-url-source]')?.textContent?.trim(), 'Source: ~/.kh/gateway-endpoint.json')
    } finally { unconfigured.unmount() }

    const connected = await mount({ urlSource: 'saved', hasKey: true, tone: 'online' })
    try {
      assert.equal(connected.host.querySelector('[data-gateway-badge]')?.textContent?.trim(), 'Connected')
      assert.equal(connected.host.querySelector('[data-url-source]')?.textContent?.trim(), 'Source: Saved setting')
    } finally { connected.unmount() }

    const offline = await mount({ urlSource: 'default', hasKey: true, tone: 'offline', label: 'Gateway not reachable' })
    try {
      assert.equal(offline.host.querySelector('[data-gateway-badge]')?.textContent?.trim(), 'Offline')
      assert.match(offline.host.querySelector('[data-url-source]')?.textContent || '', /Default localhost/)
    } finally { offline.unmount() }

    const paused = await mount({ hasKey: true, tone: 'online', queuePaused: true })
    try {
      assert.equal(paused.host.querySelector('[data-gateway-badge]')?.textContent?.trim(), 'Paused')
    } finally { paused.unmount() }
  })

  test('renders non-silent admissionFallback banner, primary Test Connection with latency & next-step hint, and Reset Pairing button', async () => {
    const m = await mount({
      hasKey: true,
      tone: 'online',
      admissionFallback: true,
      admissionFallbackReason: 'Could not verify Gateway account capacity; throttling submissions to 1 concurrent / 5 per minute.',
      binding: {
        bound: true,
        origin: 'http://127.0.0.1:8787',
        configured_origin: 'http://127.0.0.1:8787',
        matches_configured_gateway: true,
      },
      testResult: {
        valid: false,
        reachable: false,
        message: 'Could not reach the Gateway.',
      },
    })
    try {
      const banner = m.host.querySelector('[data-admission-fallback="true"][role="alert"]')
      assert.ok(banner, 'admissionFallback warning banner is visible')
      assert.match(banner!.textContent || '', /1 concurrent \/ 5 per minute/)

      const testBtn = [...m.host.querySelectorAll<HTMLButtonElement>('button')]
        .find(b => b.textContent?.trim() === 'Test Connection')!
      assert.ok(testBtn.classList.contains('btn-primary'), 'Test Connection is primary action')
      testBtn.click()
      await flush()
      assert.match(m.host.textContent || '', /\d+ ms/)
      assert.match(m.host.textContent || '', /open Gateway Studio KH.*:8787/i)

      const resetBtn = [...m.host.querySelectorAll<HTMLButtonElement>('button')]
        .find(b => b.textContent?.trim() === 'Reset Pairing')!
      assert.ok(resetBtn, 'Reset Pairing button is visible for bound same-origin Gateway')
      resetBtn.click()
      await flush()
      assert.equal(m.posts.some(p => p.path === '/app-settings/private-final-render/binding/reset'), true)
      assert.match(m.host.textContent || '', /Re-paired with Gateway Studio KH/)
    } finally { m.unmount() }
  })
})
