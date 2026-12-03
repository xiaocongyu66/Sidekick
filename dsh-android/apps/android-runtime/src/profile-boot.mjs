import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FiberState } from '@deepseek-ai/cordis'
import {
  boot,
  createRuntimeResolution,
  initProfile,
  loadProfileDirectory,
  PluginPackages,
  readProfilePatches,
  reportBundlePluginWarnings,
  reportSkippedBundles,
} from '@deepseek-ai/dsh-app-boot'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  createLaunchEnvironmentSnapshot,
  DSH_LAUNCH_ENVIRONMENT_KEY,
} from '@deepseek-ai/dsh-launch-environment'

export const INSTALL_ANCHOR = fileURLToPath(new URL('../package.json', import.meta.url))
const ROOT_CONFIG = '# Sidekick embedded DSH profile root.\n[]\n'

export async function runAndroidProfile() {
  const home = resolveDshHome()
  const profileDir = join(home, 'profiles', 'android-chat')
  initProfile(profileDir, ['@sidekick/android-chat'])
  writeFileSync(join(profileDir, 'cordis.yml'), ROOT_CONFIG)

  const profile = loadProfileDirectory('sidekick', profileDir, INSTALL_ANCHOR, { userLayer: true })
  reportSkippedBundles('sidekick', profile)
  const resolution = await createRuntimeResolution({ installAnchor: INSTALL_ANCHOR, profile })
  reportBundlePluginWarnings('sidekick', resolution)

  const profileContext = {
    name: 'android-chat',
    dir: profile.dir,
    patchPath: profile.patchPath,
    installAnchor: INSTALL_ANCHOR,
    startedBundles: profile.layers.map((layer) => layer.packageName),
    cwd: process.cwd(),
    home,
    overlayPaths: [],
    telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED,
  }
  const environment = createLaunchEnvironmentSnapshot([
    { source: 'process', values: { ...process.env } },
  ])

  const ctx = await boot(
    'sidekick',
    join(profile.dir, 'cordis.yml'),
    readProfilePatches('sidekick', profileContext, profile),
    async (hostCtx) => {
      hostCtx.provide('profileContext', profileContext)
      hostCtx.provide(DSH_LAUNCH_ENVIRONMENT_KEY, environment)
      await hostCtx.plugin(PluginPackages, { resolution })
    },
  )
  if (ctx.fiber.state !== FiberState.ACTIVE) throw new Error('Sidekick DSH profile stopped during startup')
  return ctx
}

export function profileDirectory() {
  return join(resolveDshHome(), 'profiles', 'android-chat')
}

export function ensureHome() {
  mkdirSync(resolveDshHome(), { recursive: true })
}
