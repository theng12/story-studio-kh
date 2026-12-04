export const LEGACY_SETTINGS_HASHES: Readonly<Record<string, string>> = {
  app: 'connections',
  models: 'connections',
  youtube: 'connections',
  ffmpeg: 'files',
  notifications: 'appearance',
  about: 'files',
  maintenance: 'files',
  channel: 'identity',
  format: 'production',
  niche: 'identity',
  styles: 'writing',
  standards: 'writing',
  folders: 'files',
  storage: 'files',
  'free-up-space': 'files',
  confirmations: 'files',
  project: 'files',
}

export function resolveSettingsSectionHash(hash: string, sectionIds: readonly string[]): string | null {
  const requested = hash.toLocaleLowerCase().replace(/^#/, '')
  if (!requested) return null
  const target = LEGACY_SETTINGS_HASHES[requested] || requested
  return sectionIds.includes(target) ? target : null
}

export function settingsAnchorTargetIds(sectionIds: readonly string[]): string[] {
  return [...new Set([...sectionIds, ...Object.keys(LEGACY_SETTINGS_HASHES)])]
}
