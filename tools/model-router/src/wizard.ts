import { modelPickerOf } from './picker.ts'
import { entryOf, presetOf, PRESETS, type Preset } from './presets.ts'
import { installLinks, mergeConfig, mergePicker, readJson, writeConfig, writeSettings } from './setup.ts'
import type { StopResult } from './stop.ts'

export const SETUP_USAGE = `usage: model-router setup <${PRESETS.map(preset => preset.name).join('|')}|custom> [options]

  --model <id>       the provider's model name (each preset suggests one; names change, check its docs)
  --new-key          replace the key already stored in the Keychain
  --no-link          do not put claude-models and model-router in ~/.local/bin
  --config <path>    router config (default ~/.config/claude-model-router/config.json)

  custom also needs: --base-url <https://...> --key-env <NAME> [--auth bearer|x-api-key]

presets:
${PRESETS.map(preset => `  ${preset.name.padEnd(9)} ${preset.title}, ${preset.baseUrl} (suggests ${preset.model})`).join('\n')}`

export type SetupDeps = {
  readonly configPath: string
  readonly settingsPath: string
  readonly binDir: string
  /** The tool's folder, holding bin/ and src/. */
  readonly root: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly isTty: boolean
  readonly keychain: {
    readonly available: boolean
    readonly has: (name: string) => boolean
    readonly store: (name: string) => void
  }
  readonly stop: (port: number) => Promise<StopResult>
  readonly log: (line: string) => void
}

function flagOf(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name)

  return index === -1 ? undefined : args[index + 1]
}

/**
 * The preset `args` names, or one built from flags for `custom`.
 *
 * @throws Error with usage when the provider is unknown or a custom flag is missing
 */
export function presetFromArgs(args: readonly string[]): Preset {
  const name = args[0]

  if (name === 'custom') {
    const baseUrl = flagOf(args, '--base-url')
    const apiKeyEnv = flagOf(args, '--key-env')
    const model = flagOf(args, '--model')
    const auth = flagOf(args, '--auth') ?? 'bearer'

    if (baseUrl === undefined || apiKeyEnv === undefined || model === undefined) {
      throw new Error(`custom needs --base-url, --key-env and --model\n\n${SETUP_USAGE}`)
    }

    if (auth !== 'bearer' && auth !== 'x-api-key') {
      throw new Error('--auth must be bearer or x-api-key')
    }

    return { name, title: 'custom', baseUrl, model, apiKeyEnv, auth, docs: baseUrl }
  }

  const preset = name === undefined ? undefined : presetOf(name)

  if (preset === undefined) {
    throw new Error(`${name === undefined ? 'name a provider' : `unknown provider "${name}"`}\n\n${SETUP_USAGE}`)
  }

  return preset
}

/** Makes sure the key is reachable. Returns false when it is not yet. */
function ensureKey(preset: Preset, args: readonly string[], deps: SetupDeps): boolean {
  const name = preset.apiKeyEnv
  const exportHint = `export ${name}=... in your shell profile`

  if (deps.env[name] !== undefined && deps.env[name] !== '') {
    deps.log(`key: ${name} is set in your environment; it is used before the Keychain`)

    return true
  }

  if (!deps.keychain.available) {
    deps.log(`key: no Keychain on this system; ${exportHint}`)

    return false
  }

  if (deps.keychain.has(name) && !args.includes('--new-key')) {
    deps.log(`key: ${name} is already in the Keychain (--new-key replaces it)`)

    return true
  }

  if (!deps.isTty) {
    deps.log(`key: not stored; run this again in a terminal to type it, or ${exportHint}`)

    return false
  }

  deps.log(`key: paste your ${preset.title} API key for ${name}. It is hidden, goes straight to the Keychain, and may be asked twice.`)

  try {
    deps.keychain.store(name)
    deps.log(`key: stored in the Keychain (service claude-model-router, account ${name})`)

    return true
  } catch (error: unknown) {
    deps.log(`key: ${(error as Error).message}; run setup again with --new-key, or ${exportHint}`)

    return false
  }
}

async function linkStep(args: readonly string[], deps: SetupDeps): Promise<void> {
  if (args.includes('--no-link')) {
    return
  }

  for (const { link, state } of await installLinks(deps.binDir, deps.root)) {
    const notes = { created: 'linked', present: 'already linked', blocked: 'left alone: something else is there' }

    deps.log(`path: ${link} ${notes[state]}`)
  }

  if (!(deps.env.PATH ?? '').split(':').includes(deps.binDir)) {
    deps.log(`path: ${deps.binDir} is not on your PATH; add it to your shell profile`)
  }
}

/**
 * `setup`: adds one provider's model to the router config, stores its key in
 * the Keychain, lists it in /model, installs the launcher and restarts the router.
 *
 * @returns 0 when everything is ready, 1 when the key still needs setting
 */
export async function runSetup(args: readonly string[], deps: SetupDeps): Promise<number> {
  const preset = presetFromArgs(args)
  const model = flagOf(args, '--model') ?? preset.model
  // Read and check both files before writing either, so a broken one changes nothing.
  const { raw, config } = mergeConfig(await readJson(deps.configPath), entryOf(preset, model))
  const settings = mergePicker(await readJson(deps.settingsPath), modelPickerOf(config.models).modelPicker.options)

  await writeConfig(deps.configPath, raw)
  deps.log(`config: ${model} → ${preset.baseUrl} written to ${deps.configPath}`)
  deps.log(`config: model names change often; if ${model} is refused, check ${preset.docs} and rerun with --model`)

  const hasKey = ensureKey(preset, args, deps)
  const backup = await writeSettings(deps.settingsPath, settings)

  deps.log(`menu: ${config.models.length} third-party model(s) in /model via ${deps.settingsPath}${backup === undefined ? '' : ` (backup: ${backup})`}`)
  await linkStep(args, deps)

  const stopped = await deps.stop(config.port)

  if (stopped === 'stopped') {
    deps.log('router: stopped the running router; the next claude-models starts it with the new config')
  } else if (stopped !== 'not-running') {
    deps.log(`router: could not restart it (${stopped}); check: lsof -i tcp:${config.port}`)
  }

  deps.log(`\nnext: run claude-models, then pick ${model} in /model, or set an orchestrator role's model to ${model}`)

  return hasKey ? 0 : 1
}
