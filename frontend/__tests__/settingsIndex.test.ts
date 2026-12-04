import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { SETTINGS_INDEX, SETTINGS_ZONES, searchSettings } from '../utils/settingsIndex.js'
import { resolveSettingsSectionHash } from '../utils/settingsNavigation.js'

describe('Settings index & navigation', () => {
  test('uses "files" instead of stale "maintenance" across zones, entries, and legacy hashes', () => {
    const machineSections = SETTINGS_ZONES.find(zone => zone.id === 'machine')?.sections.map(s => s.id) ?? []
    assert.ok(machineSections.includes('files'))
    assert.equal(machineSections.includes('maintenance'), false)
    assert.equal(SETTINGS_INDEX.some(entry => entry.section === 'maintenance'), false)

    for (const hash of ['#ffmpeg', '#free-up-space', '#about', '#maintenance', '#storage']) {
      assert.equal(resolveSettingsSectionHash(hash, machineSections), 'files')
    }
  })

  test('indexes previously missing Performance & Backup settings', () => {
    const expectedAnchors = [
      { anchor: 'cost', section: 'performance', query: 'electricity tariff' },
      { anchor: 'open-at-login', section: 'performance', query: 'open at login' },
      { anchor: 'thumbnail-lettering-limit', section: 'performance', query: 'lettering description' },
      { anchor: 'manual-generation-redo', section: 'performance', query: 'fresh-attempt' },
      { anchor: 'private-final-render', section: 'performance', query: 'other macs' },
      { anchor: 'settings-baseline', section: 'backup', query: 'baselines' },
    ]
    for (const { anchor, section, query } of expectedAnchors) {
      const results = searchSettings(query)
      assert.ok(
        results.some(entry => entry.anchor === anchor && entry.section === section),
        `expected search(${JSON.stringify(query)}) to return ${section}#${anchor}`,
      )
    }
  })
})
