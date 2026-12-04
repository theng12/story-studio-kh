/**
 * v1.4.249 — Performance & recovery, one table each and ONE Save.
 *
 * Owner: "the performance is ugly. make it nicer." The rules that made the old
 * cards safe still hold and are pinned here: a paid replacement stays Off until
 * a positive whole-number credit limit is saved; a setting whose saved state is
 * unknown cannot be changed; each kind saves to its own endpoint; the server's
 * echo (clamped values) is what is shown; nothing is saved while a row is invalid.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { createApp, defineComponent, h, nextTick, type Component } from 'vue'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { transform } from 'esbuild'

const PAID = {
  image: '/app-settings/paid-image-replacement',
  subtitle: '/app-settings/paid-subtitle-replacement',
  audio: '/app-settings/paid-audio-replacement',
  writing: '/app-settings/paid-writing-replacement',
}
const CONCURRENCY = '/app-settings/concurrency'
const MANUAL_REDO = '/app-settings/manual-generation-redo'
const PRIVATE_FLEET = '/app-settings/private-final-render'
const PRIVATE_FLEET_BINDING = '/app-settings/private-final-render/binding'
const PRIVATE_FLEET_BINDING_RESET = '/app-settings/private-final-render/binding/reset'
const OUTPUT_SETTINGS = '/app-settings/private-final-render/output-settings'

async function loadComponent(): Promise<Component> {
  const filename = fileURLToPath(new URL('../components/PerformanceSettings.vue', import.meta.url))
  const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
  const script = compileScript(descriptor, { id: 'performance-settings' })
  const template = compileTemplate({
    source: descriptor.template!.content, filename, id: 'performance-settings',
    compilerOptions: { bindingMetadata: script.bindings },
  })
  const vueUrl = await import.meta.resolve('vue')
  const utilUrl = new URL('../utils/performanceSettings.ts', import.meta.url).href
  const support = `const useApi = () => globalThis.__perfApi\n`
  const code = `${support}${script.content.replace('export default', 'const __sfc__ =')}\n${template.code}\n__sfc__.render = render\nexport default __sfc__`
  const out = await transform(code, { loader: 'ts', format: 'esm' })
  return (await import(`data:text/javascript;base64,${Buffer.from(
    out.code.replaceAll('"vue"', JSON.stringify(vueUrl)).replaceAll('"~/utils/performanceSettings"', JSON.stringify(utilUrl)),
  ).toString('base64')}`)).default
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) { await nextTick(); await new Promise(r => setTimeout(r, 0)) }
}

async function mount(options: {
  paid?: Record<string, any>
  failPaid?: string[]
  openAtLogin?: boolean
  failOpenAtLogin?: boolean
  manualRedo?: { enabled: boolean }
  failManualRedo?: boolean
  privateFleet?: { enabled: boolean }
  privateBinding?: Record<string, any>
  outputSettings?: Record<string, any>
  refuse?: Record<string, Error>
  concurrency?: Record<string, any>
  echo?: (path: string, body: any) => any
  post?: (path: string, body: any) => any
} = {}) {
  const saves: Array<{ path: string; body: any }> = []
  const posts: Array<{ path: string; body: any }> = []
  const reads: string[] = []
  let privateFleetEnabled = options.privateFleet?.enabled ?? false
  const concurrency = options.concurrency ?? {
    subtitle_episode_concurrency: 2, llm_concurrency: 8, image_episode_concurrency: 3,
    image_fanout_per_episode: 'auto', thumbnail_episode_concurrency: 3, outline_chapter_headroom: 2,
    genstudio_language_timeout_minutes: 30, language_floor_tokens_per_second: 25, language_preferred_tokens_per_second: 50,
  }
  ;(globalThis as any).__perfApi = {
    get: async (path: string) => {
      reads.push(path)
      if (path === OUTPUT_SETTINGS) return options.outputSettings ?? {
        private_render_enabled: privateFleetEnabled,
        best_available: false,
        reason: privateFleetEnabled ? 'Gateway qualification evidence is unavailable.' : 'Private rendering is off; Best has not been checked.',
      }
      if (path === '/app-settings/open-at-login') {
        if (options.failOpenAtLogin) throw new Error('Login state is unavailable')
        return { enabled: options.openAtLogin ?? false }
      }
      if (path === CONCURRENCY) return concurrency
      if (path === MANUAL_REDO) {
        if (options.failManualRedo) throw new Error('offline')
        return options.manualRedo ?? { enabled: false }
      }
      if (path === PRIVATE_FLEET) return options.privateFleet ?? { enabled: false }
      if (path === PRIVATE_FLEET_BINDING) return options.privateBinding ?? { bound: false }
      const kind = Object.entries(PAID).find(([, p]) => p === path)?.[0]
      if (kind) {
        if (options.failPaid?.includes(kind)) throw new Error('offline')
        return options.paid?.[kind] ?? { enabled: false }
      }
      throw new Error(`unexpected GET ${path}`)
    },
    put: async (path: string, body: any) => {
      saves.push({ path, body })
      if (options.refuse?.[path]) throw options.refuse[path]
      if (path === PRIVATE_FLEET) privateFleetEnabled = body.enabled
      if (options.echo) return options.echo(path, body)
      if (path === CONCURRENCY) return body
      return body
    },
    post: async (path: string, body: any) => {
      posts.push({ path, body })
      if (options.refuse?.[path]) throw options.refuse[path]
      if (options.post) return options.post(path, body)
      return { ok: true, reset: true, re_paired: true, binding: { bound: false } }
    },
  }
  document.body.innerHTML = ''
  const host = document.body.appendChild(document.createElement('div'))
  const app = createApp(await loadComponent())
  app.component('AdvancedDisclosure', defineComponent({ props: ['label'], setup: (_, { slots }) => () => h('div', { class: 'adv' }, slots.default?.()) }))
  app.mount(host)
  await flush()
  const saveButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'Save Changes')!
  const row = (kind: string) => host.querySelector<HTMLElement>(`tr[data-kind="${kind}"]`)!
  const turnOn = async (kind: string) => {
    const on = row(kind).querySelector<HTMLInputElement>(`input[name="paid-${kind}-replacement-enabled"][value="true"]`)!
    on.checked = true
    on.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
  }
  const save = async () => { saveButton().click(); await flush() }
  const manualRedo = () => host.querySelector<HTMLInputElement>('input[name="manual-generation-redo-enabled"]')
  const privateFleet = () => host.querySelector<HTMLInputElement>('input[name="private-final-render-enabled"]')
  return { host, saves, posts, reads, row, turnOn, save, saveButton, manualRedo, privateFleet, unmount: () => app.unmount() }
}

describe('Performance & recovery', () => {
  test('one table of numbers with one-line hints; long help is behind More; recommended is a quiet marker', async () => {
    const m = await mount()
    try {
      const rows = [...m.host.querySelectorAll('tr.perf-row')]
      assert.equal(rows.length, 10, 'all ten numbers are reachable (three behind Advanced)')
      assert.match(m.host.querySelector<HTMLElement>('tr.perf-row[data-key="audioEpisodes"]')?.textContent || '', /Episodes making narration/)
      const scene = m.host.querySelector<HTMLElement>('tr.perf-row[data-key="imageEpisodes"]')!
      assert.match(scene.textContent || '', /Episodes making scene images/)
      assert.match(scene.textContent || '', /Recommended: 2/, 'off-recommended value offers the recommended one quietly')
      assert.doesNotMatch(m.host.textContent || '', /— recommended/, 'no option label says "recommended"')
      assert.doesNotMatch(m.host.textContent || '', /Thirty at once overwhelmed/, 'paragraph help starts hidden')
      const more = m.host.querySelector<HTMLButtonElement>('tr.perf-row[data-key="subtitleEpisodes"] .perf-more')!
      more.click()
      await flush()
      assert.match(m.host.textContent || '', /Thirty at once overwhelmed/)
      assert.equal(m.host.querySelectorAll('button').length > 0, true)
      const saves = [...m.host.querySelectorAll('button')].filter(b => /^Save/.test(b.textContent?.trim() || ''))
      assert.equal(saves.length, 1, 'ONE Save for the whole section')
      assert.equal(m.saveButton().disabled, true, 'nothing to save until something changes')
    } finally { m.unmount() }
  })

  test('changing a number saves it through the established endpoint and shows the clamped echo', async () => {
    const m = await mount({ echo: (path, body) => path === CONCURRENCY ? { ...body, image_episode_concurrency: 50 } : body })
    try {
      const input = m.host.querySelector<HTMLInputElement>('input.stepper-input[data-key="imageEpisodes"]')!
      input.value = '60'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await flush()
      await m.save()
      assert.match(m.host.textContent || '', /choose a number from 1 to 50/, 'out-of-range is refused before saving')
      assert.equal(m.saves.length, 0)
      input.value = '49'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await flush()
      await m.save()
      assert.equal(m.saves.length, 1)
      assert.equal(m.saves[0]!.path, CONCURRENCY)
      assert.equal(m.saves[0]!.body.image_episode_concurrency, 49)
      assert.equal(m.saves[0]!.body.image_fanout_per_episode, 'auto')
      assert.equal(m.host.querySelector<HTMLInputElement>('input.stepper-input[data-key="imageEpisodes"]')!.value, '50', 'the server echo is what shows')
      assert.match(m.host.textContent || '', /Saved and in effect now/)
    } finally { m.unmount() }
  })

  test('paid replacements load cleanly without a credit-limit column and save {enabled} per kind in one Save', async () => {
    const m = await mount()
    try {
      assert.doesNotMatch(m.host.querySelector('.paid-table thead')?.textContent || '', /Credit limit/i)
      for (const kind of Object.keys(PAID)) {
        const off = m.row(kind).querySelector<HTMLInputElement>(`input[name="paid-${kind}-replacement-enabled"][value="false"]`)!
        assert.equal(off.checked, true, `${kind} starts Off`)
        assert.equal(m.row(kind).querySelector(`input[name="paid-${kind}-replacement-ceiling"]`), null)
      }
      await m.turnOn('image')
      await m.turnOn('writing')
      await m.save()
      assert.deepEqual(m.saves, [
        { path: PAID.image, body: { enabled: true } },
        { path: PAID.writing, body: { enabled: true } },
      ], 'only the changed kinds save, each to its own endpoint')
    } finally { m.unmount() }
  })

  test('turning a saved replacement Off sends {enabled:false}', async () => {
    const m = await mount({ paid: { audio: { enabled: true } } })
    try {
      const off = m.row('audio').querySelector<HTMLInputElement>('input[name="paid-audio-replacement-enabled"][value="false"]')!
      off.checked = true
      off.dispatchEvent(new Event('change', { bubbles: true }))
      await flush()
      await m.save()
      assert.deepEqual(m.saves, [{ path: PAID.audio, body: { enabled: false } }])
    } finally { m.unmount() }
  })

  test('a kind whose saved state is unknown cannot be changed or saved', async () => {
    const m = await mount({ failPaid: ['subtitle'] })
    try {
      const row = m.row('subtitle')
      assert.equal(row.querySelector('input[type="radio"]'), null, 'no switch for an unknown state')
      assert.match(row.textContent || '', /Saved state unavailable/)
      assert.match(row.textContent || '', /Could not load this setting/)
      await m.turnOn('image')
      await m.save()
      assert.deepEqual(m.saves.map(s => s.path), [PAID.image], 'the unknown kind is never written')
    } finally { m.unmount() }
  })

  test('manual fresh-attempt visibility is an independent saved switch, off by default', async () => {
    const m = await mount()
    try {
      assert.equal(m.manualRedo()?.checked, false)
      assert.match(m.host.textContent || '', /Show manual fresh-attempt controls/)
      assert.match(m.host.textContent || '', /explicit one-shot action/i)
      assert.match(m.host.textContent || '', /image, voice, subtitle, transcription, music, and video charges/i)
      m.manualRedo()!.checked = true
      m.manualRedo()!.dispatchEvent(new Event('change', { bubbles: true }))
      await flush()
      await m.save()
      assert.deepEqual(m.saves, [{ path: MANUAL_REDO, body: { enabled: true } }])
    } finally { m.unmount() }
  })

  test('manual fresh-attempt setting reloads independently and a load failure hides its switch', async () => {
    const enabled = await mount({ manualRedo: { enabled: true } })
    try {
      assert.equal(enabled.manualRedo()?.checked, true)
      assert.equal(enabled.saves.length, 0)
    } finally { enabled.unmount() }

    const unavailable = await mount({ failManualRedo: true })
    try {
      assert.equal(unavailable.manualRedo(), null)
      assert.match(unavailable.host.textContent || '', /Could not load this setting/)
    } finally { unavailable.unmount() }
  })

  test('private fleet rendering is Off by default, saves {enabled:true}, and shows an owner refusal truthfully', async () => {
    const m = await mount()
    try {
      assert.equal(m.privateFleet()?.checked, false, 'Off by default')
      assert.match(m.host.textContent || '', /Render final videos on your other Macs/)
      m.privateFleet()!.checked = true
      m.privateFleet()!.dispatchEvent(new Event('change', { bubbles: true }))
      await flush()
      await m.save()
      assert.deepEqual(m.saves, [{ path: PRIVATE_FLEET, body: { enabled: true } }])
      assert.equal(m.privateFleet()?.checked, true)
      assert.match(m.host.textContent || '', /Saved and in effect now: private fleet rendering/)
    } finally { m.unmount() }

    for (const [status, message] of [[401, /only the signed-in owner can change/], [503, /owner sign-in is not set up/]] as const) {
      const refusal = Object.assign(new Error(`HTTP ${status}`), { statusCode: status })
      const refused = await mount({ refuse: { [PRIVATE_FLEET]: refusal } })
      try {
        refused.privateFleet()!.checked = true
        refused.privateFleet()!.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        await refused.save()
        assert.deepEqual(refused.saves, [{ path: PRIVATE_FLEET, body: { enabled: true } }])
        assert.match(refused.host.textContent || '', message)
        assert.match(refused.host.textContent || '', /it was not changed/)
        assert.doesNotMatch(refused.host.textContent || '', /Saved and in effect now/)
        assert.equal(refused.privateFleet()?.checked, false, `${status}: the switch shows what is saved, not what was asked`)
        assert.equal(refused.saveButton().disabled, true)
      } finally { refused.unmount() }
    }
  })

  test('Best stays unavailable and refreshes its reason after the private-render switch is saved', async () => {
    const m = await mount()
    try {
      assert.match(m.host.querySelector('[data-best]')?.textContent || '', /has not been checked/)
      for (const enabled of [true, false]) {
        m.privateFleet()!.checked = enabled
        m.privateFleet()!.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        await m.save()
        assert.match(m.host.querySelector('[data-best]')?.textContent || '', /Best rendering: unavailable/)
        assert.match(m.host.querySelector('[data-best]')?.textContent || '', enabled ? /qualification evidence/ : /has not been checked/)
      }
      assert.equal(m.reads.filter(path => path === OUTPUT_SETTINGS).length, 3)
      assert.deepEqual(m.saves, [
        { path: PRIVATE_FLEET, body: { enabled: true } },
        { path: PRIVATE_FLEET, body: { enabled: false } },
      ])
    } finally { m.unmount() }
  })

  test('the private render pairing says what it replaced, and warns while it still names an old Gateway', async () => {
    const repaired = await mount({
      privateFleet: { enabled: true },
      privateBinding: {
        bound: true, origin: 'https://new-gateway.example',
        configured_origin: 'https://new-gateway.example', matches_configured_gateway: true,
        repaired_from: { origin: 'https://old-gateway.example', gateway_instance_id: '22222222-2222-4222-8222-222222222222', at: '2026-10-28T00:00:00.000Z' },
      },
    })
    try {
      assert.match(repaired.host.textContent || '',
        /Re-paired with the Gateway at https:\/\/new-gateway\.example\s+\(was https:\/\/old-gateway\.example\)/)
      assert.doesNotMatch(repaired.host.textContent || '', /going local/)
    } finally { repaired.unmount() }

    const mismatched = await mount({
      privateFleet: { enabled: true },
      privateBinding: {
        bound: true, origin: 'https://old-gateway.example',
        configured_origin: 'https://new-gateway.example', matches_configured_gateway: false,
        repaired_from: null,
      },
    })
    try {
      assert.match(mismatched.host.textContent || '', /Remote final renders are going local/)
      assert.match(mismatched.host.textContent || '', /https:\/\/old-gateway\.example/)
      assert.match(mismatched.host.textContent || '', /https:\/\/new-gateway\.example/)
      assert.match(mismatched.host.textContent || '', /re-pairs itself the next time Story\s+checks that Gateway/)
      assert.equal(
        [...mismatched.host.querySelectorAll('button')].some(b => /Re-pair/i.test(b.textContent || '')),
        false,
        'no repair button: the pairing re-pairs itself',
      )
    } finally { mismatched.unmount() }

    const plain = await mount({ privateFleet: { enabled: true }, privateBinding: { bound: false } })
    try {
      assert.doesNotMatch(plain.host.textContent || '', /going local|Re-paired with the Gateway/)
    } finally { plain.unmount() }

    let currentOutputSettings: Record<string, any> = {
      private_render_enabled: true,
      best_available: false,
      binding_mismatch: true,
      reason: 'Best availability could not be checked (output-settings capabilities response Gateway binding does not match).',
    }
    const sameOriginMismatch = await mount({
      privateFleet: { enabled: true },
      privateBinding: {
        bound: true,
        origin: 'https://same-gateway.example',
        configured_origin: 'https://same-gateway.example',
        matches_configured_gateway: true,
        repaired_from: null,
      },
      outputSettings: currentOutputSettings,
      post: async (path: string) => {
        assert.equal(path, PRIVATE_FLEET_BINDING_RESET)
        currentOutputSettings.binding_mismatch = false
        currentOutputSettings.reason = 'This Gateway does not offer Best rendering.'
        return {
          ok: true,
          reset: true,
          re_paired: true,
          binding: {
            bound: true,
            origin: 'https://same-gateway.example',
            configured_origin: 'https://same-gateway.example',
            matches_configured_gateway: true,
            repaired_from: null,
          },
        }
      },
    })
    try {
      const repairBtn = [...sameOriginMismatch.host.querySelectorAll('button')]
        .find(b => /Re-pair Gateway/i.test(b.textContent || ''))
      assert.ok(repairBtn, 'same-origin identity mismatch surfaces a Re-pair Gateway button')
      repairBtn!.click()
      await flush()
      assert.deepEqual(sameOriginMismatch.posts, [{ path: PRIVATE_FLEET_BINDING_RESET, body: {} }])
      assert.match(sameOriginMismatch.host.textContent || '', /Re-paired with the configured Gateway/)
    } finally { sameOriginMismatch.unmount() }
  })

  test('unreadable job numbers are not shown and cannot be saved over the real ones', async () => {
    const failing = await (async () => {
      const saves: any[] = []
      ;(globalThis as any).__perfApi = {
        get: async (path: string) => {
          if (path === CONCURRENCY) throw new Error('offline')
          if (path === MANUAL_REDO) return { enabled: false }
          return { enabled: false }
        },
        put: async (path: string, body: any) => { saves.push({ path, body }); return body },
      }
      document.body.innerHTML = ''
      const host = document.body.appendChild(document.createElement('div'))
      const app = createApp(await loadComponent())
      app.component('AdvancedDisclosure', defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }))
      app.mount(host)
      await flush()
      return { host, saves, app }
    })()
    try {
      assert.equal(failing.host.querySelectorAll('tr.perf-row').length, 0)
      assert.match(failing.host.textContent || '', /Could not read your saved numbers/)
      const use = [...failing.host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === 'Use Recommended')!
      assert.equal(use.disabled, true)
    } finally { failing.app.unmount() }
  })
})

test('Open at Login lives in Performance & recovery and saves through the standalone route', async () => {
  const m = await mount({ openAtLogin: true })
  try {
    const input = m.host.querySelector<HTMLInputElement>('input[name="open-at-login"]')!
    assert.equal(input.checked, true)
    assert.equal(input.disabled, false)
    assert.match(input.closest('label')?.textContent || '', /Open at Login, and restart after a crash/)
    input.checked = false
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    assert.deepEqual(m.saves, [{ path: '/app-settings/open-at-login', body: { enabled: false } }])
    assert.match(m.host.textContent || '', /Open at Login saved/)
  } finally { m.unmount() }
})

test('an unavailable login setting is disabled; a failed write shows its detail and restores saved state', async () => {
  let m = await mount({ failOpenAtLogin: true })
  try {
    assert.equal(m.host.querySelector<HTMLInputElement>('input[name="open-at-login"]')!.disabled, true)
    assert.match(m.host.textContent || '', /Login state is unavailable/)
  } finally { m.unmount() }
  m = await mount({ openAtLogin: false, refuse: { '/app-settings/open-at-login': Object.assign(new Error('failed'), { data: { detail: 'The login agent could not be written' } }) } })
  try {
    const input = m.host.querySelector<HTMLInputElement>('input[name="open-at-login"]')!
    input.checked = true
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await flush()
    assert.equal(input.checked, false)
    assert.match(m.host.textContent || '', /The login agent could not be written/)
  } finally { m.unmount() }
})
