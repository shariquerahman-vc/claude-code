import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import type { StopResult } from '../src/stop.ts'
import { presetFromArgs, runSetup, type SetupDeps } from '../src/wizard.ts'

const root = mkdtempSync(join(tmpdir(), 'model-router-wizard-'))
let count = 0

after(() => rmSync(root, { recursive: true, force: true }))

type Harness = { deps: SetupDeps; lines: string[]; stored: string[]; dir: string }

function harness(overrides: Partial<SetupDeps> & { keychainHas?: boolean; stopResult?: StopResult } = {}): Harness {
  const dir = join(root, String((count += 1)))
  const lines: string[] = []
  const stored: string[] = []
  const deps: SetupDeps = {
    configPath: join(dir, 'config', 'config.json'),
    settingsPath: join(dir, 'claude', 'settings.json'),
    binDir: join(dir, 'bin'),
    root: '/opt/model-router',
    env: { PATH: join(dir, 'bin') },
    isTty: true,
    keychain: {
      available: true,
      has: () => overrides.keychainHas ?? false,
      store: name => {
        stored.push(name)
      },
    },
    stop: async () => overrides.stopResult ?? 'not-running',
    log: line => lines.push(line),
    ...overrides,
  }

  return { deps, lines, stored, dir }
}

describe('runSetup', () => {
  test('writes config, stores the key, lists the model in /model and links the launcher', async () => {
    const { deps, lines, stored } = harness()
    const code = await runSetup(['glm'], deps)
    const config = JSON.parse(readFileSync(deps.configPath, 'utf8'))
    const settings = JSON.parse(readFileSync(deps.settingsPath, 'utf8'))

    assert.equal(code, 0)
    assert.equal(config.models[0].id, 'glm-5.4')
    assert.equal(config.models[0].baseUrl, 'https://api.z.ai/api/anthropic')
    assert.equal(config.models[0].auth, 'bearer')
    assert.deepEqual(stored, ['ZAI_API_KEY'])
    assert.equal(settings.modelPicker.options[0].model, 'glm-5.4')
    assert.ok(lines.some(line => line.includes('claude-models') && line.includes('linked')))
    assert.ok(lines.some(line => line.startsWith('\nnext:')))
  })

  test('keeps existing settings, and a second provider is added beside the first', async () => {
    const { deps } = harness()

    await runSetup(['glm'], deps)
    writeFileSync(deps.settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(deps.settingsPath, 'utf8')), theme: 'dark' }))
    await runSetup(['kimi', '--model', 'kimi-k3-turbo'], deps)

    const settings = JSON.parse(readFileSync(deps.settingsPath, 'utf8'))

    assert.equal(settings.theme, 'dark')
    assert.deepEqual(settings.modelPicker.options.map((row: { model: string }) => row.model), ['glm-5.4', 'kimi-k3-turbo'])
  })

  test('a key in the environment is used and nothing is stored', async () => {
    const { deps, stored, lines } = harness()
    const code = await runSetup(['glm'], { ...deps, env: { ...deps.env, ZAI_API_KEY: 'x' } })

    assert.equal(code, 0)
    assert.deepEqual(stored, [])
    assert.ok(lines.some(line => line.includes('set in your environment')))
  })

  test('a key already in the Keychain is kept unless --new-key', async () => {
    const kept = harness({ keychainHas: true })
    const replaced = harness({ keychainHas: true })

    await runSetup(['glm'], kept.deps)
    await runSetup(['glm', '--new-key'], replaced.deps)

    assert.deepEqual(kept.stored, [])
    assert.deepEqual(replaced.stored, ['ZAI_API_KEY'])
  })

  test('without a terminal, or without a Keychain, it says how to set the key and exits 1', async () => {
    const noTty = harness({ isTty: false })
    const noKeychain = harness()
    const noKeychainDeps = { ...noKeychain.deps, keychain: { ...noKeychain.deps.keychain, available: false } }

    assert.equal(await runSetup(['glm'], noTty.deps), 1)
    assert.equal(await runSetup(['glm'], noKeychainDeps), 1)
    assert.ok(noTty.lines.some(line => line.includes('export ZAI_API_KEY=')))
    assert.ok(noKeychain.lines.some(line => line.includes('no Keychain')))
  })

  test('a cancelled key prompt is reported and the rest still completes', async () => {
    const { deps, lines } = harness()
    const failing = { ...deps, keychain: { ...deps.keychain, store: () => { throw new Error('could not store') } } }

    assert.equal(await runSetup(['glm'], failing), 1)
    assert.ok(lines.some(line => line.includes('--new-key')))
    assert.ok(lines.some(line => line.startsWith('menu:')))
  })

  test('restarts a running router, and warns when the bin folder is not on PATH', async () => {
    const { deps, lines } = harness({ stopResult: 'stopped' })

    await runSetup(['glm'], { ...deps, env: { PATH: '/usr/bin' } })

    assert.ok(lines.some(line => line.startsWith('router: stopped')))
    assert.ok(lines.some(line => line.includes('not on your PATH')))
  })

  test('a broken settings file stops setup before anything is written', async () => {
    const { deps, stored } = harness()
    const { mkdirSync, existsSync } = await import('node:fs')

    mkdirSync(join(deps.settingsPath, '..'), { recursive: true })
    writeFileSync(deps.settingsPath, '{ broken')

    await assert.rejects(runSetup(['glm'], deps), /not valid JSON/)
    assert.equal(existsSync(deps.configPath), false)
    assert.deepEqual(stored, [])
    assert.equal(readFileSync(deps.settingsPath, 'utf8'), '{ broken')
  })

  test('--no-link leaves the bin folder alone', async () => {
    const { deps, lines } = harness()

    await runSetup(['glm', '--no-link'], deps)

    assert.ok(!lines.some(line => line.startsWith('path:')))
  })
})

describe('presetFromArgs', () => {
  test('an unknown or missing provider fails with the list of presets', () => {
    assert.throws(() => presetFromArgs(['nope']), /unknown provider "nope"[\s\S]*glm/)
    assert.throws(() => presetFromArgs([]), /name a provider/)
  })

  test('custom builds a provider from flags, and needs all of them', () => {
    const preset = presetFromArgs(['custom', '--base-url', 'https://p.example/anthropic', '--key-env', 'P_KEY', '--model', 'p-1'])

    assert.equal(preset.baseUrl, 'https://p.example/anthropic')
    assert.equal(preset.auth, 'bearer')
    assert.throws(() => presetFromArgs(['custom', '--model', 'p-1']), /custom needs/)
    assert.throws(
      () => presetFromArgs(['custom', '--base-url', 'https://p', '--key-env', 'K', '--model', 'm', '--auth', 'basic']),
      /--auth must be/,
    )
  })
})
