import assert from 'node:assert/strict'
import { lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

import { entryOf, presetOf, PRESETS } from '../src/presets.ts'
import {
  installLinks,
  mergeConfig,
  mergePicker,
  readJson,
  SETTINGS_BACKUP_SUFFIX,
  writeConfig,
  writeSettings,
} from '../src/setup.ts'

const dir = mkdtempSync(join(tmpdir(), 'model-router-setup-'))

after(() => rmSync(dir, { recursive: true, force: true }))

const GLM = presetOf('glm')!

describe('presets', () => {
  test('every preset makes a valid config entry', () => {
    for (const preset of PRESETS) {
      assert.doesNotThrow(() => mergeConfig(undefined, entryOf(preset)), preset.name)
    }
  })

  test('names match case-insensitively, and --model replaces the suggested model', () => {
    assert.equal(presetOf('GLM')?.name, 'glm')
    assert.equal(presetOf('nope'), undefined)
    assert.equal(entryOf(GLM, 'glm-4.7').upstreamModel, 'glm-4.7')
  })
})

describe('mergeConfig', () => {
  test('adds a model, keeping the others and top-level fields', () => {
    const existing = { port: 8899, models: [{ id: 'kimi-k3', baseUrl: 'https://k.example', apiKeyEnv: 'K' }] }
    const { raw, config } = mergeConfig(existing, entryOf(GLM))

    assert.equal(raw.port, 8899)
    assert.deepEqual(config.models.map(model => model.id), ['kimi-k3', 'glm-5.4'])
    assert.equal(existing.models.length, 1)
  })

  test('replaces the model with the same id instead of duplicating it', () => {
    const first = mergeConfig(undefined, entryOf(GLM)).raw
    const { config } = mergeConfig(first, { ...entryOf(GLM), baseUrl: 'https://other.example/anthropic' })

    assert.equal(config.models.length, 1)
    assert.equal(config.models[0]?.baseUrl, 'https://other.example/anthropic')
  })

  test('refuses an entry the router would refuse, listing why', () => {
    assert.throws(() => mergeConfig(undefined, { ...entryOf(GLM), id: 'claude-fake' }), /must not start with "claude"/)
    assert.throws(() => mergeConfig(undefined, { ...entryOf(GLM), baseUrl: 'http://remote.example' }), /https/)
  })

  test('refuses to rewrite a config that is not a config', () => {
    assert.throws(() => mergeConfig({ models: 'x' }, entryOf(GLM)), /"models" array/)
  })
})

describe('mergePicker', () => {
  const row = { model: 'glm-5.4', label: 'GLM', description: 'Third-party · via model-router' }

  test('adds rows and keeps every other setting and picker row', () => {
    const settings = { theme: 'dark', modelPicker: { replaceBuiltInOptions: false, options: [{ model: 'mine', label: 'Mine' }] } }
    const merged = mergePicker(settings, [row]) as { theme: string; modelPicker: { replaceBuiltInOptions: boolean; options: unknown[] } }

    assert.equal(merged.theme, 'dark')
    assert.equal(merged.modelPicker.replaceBuiltInOptions, false)
    assert.deepEqual(merged.modelPicker.options, [{ model: 'mine', label: 'Mine' }, row])
    assert.equal(settings.modelPicker.options.length, 1)
  })

  test('updates a row for the same model instead of adding a second', () => {
    const once = mergePicker(undefined, [row])
    const twice = mergePicker(once, [{ ...row, label: 'GLM 5.4' }]) as { modelPicker: { options: { label: string }[] } }

    assert.deepEqual(twice.modelPicker.options.map(option => option.label), ['GLM 5.4'])
  })

  test('refuses settings that are not an object', () => {
    assert.throws(() => mergePicker([], [row]), /not a JSON object/)
  })
})

describe('files', () => {
  test('readJson returns undefined for no file and names a broken one without changing it', async () => {
    const broken = join(dir, 'broken.json')

    writeFileSync(broken, '{ "a": // comment\n}')

    assert.equal(await readJson(join(dir, 'absent.json')), undefined)
    await assert.rejects(readJson(broken), /broken\.json is not valid JSON[\s\S]*nothing was changed/)
  })

  test('the config is written 600 in a 700 folder', async () => {
    const path = join(dir, 'conf', 'config.json')

    await writeConfig(path, { models: [] })

    assert.equal(statSync(path).mode & 0o777, 0o600)
    assert.equal(statSync(join(dir, 'conf')).mode & 0o777, 0o700)
  })

  test('settings are backed up first and keep their permissions', async () => {
    const path = join(dir, 'settings.json')

    writeFileSync(path, '{"theme":"dark"}', { mode: 0o644 })

    const backup = await writeSettings(path, { theme: 'light' })

    assert.equal(backup, `${path}${SETTINGS_BACKUP_SUFFIX}`)
    assert.equal(readFileSync(backup!, 'utf8'), '{"theme":"dark"}')
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { theme: 'light' })
    assert.equal(statSync(path).mode & 0o777, 0o644)
  })

  test('a new settings file has no backup', async () => {
    assert.equal(await writeSettings(join(dir, 'fresh', 'settings.json'), {}), undefined)
  })

  test('links are created once, and a file already there is never replaced', async () => {
    const bin = join(dir, 'bin')
    const first = await installLinks(bin, '/opt/router')
    const second = await installLinks(bin, '/opt/router')

    assert.deepEqual(first.map(result => result.state), ['created', 'created'])
    assert.deepEqual(second.map(result => result.state), ['present', 'present'])
    assert.equal(readlinkSync(join(bin, 'claude-models')), '/opt/router/bin/claude-models')

    const other = join(dir, 'bin2')

    await installLinks(other, '/elsewhere')
    rmSync(join(other, 'model-router'))
    writeFileSync(join(other, 'model-router'), 'mine')

    const blocked = await installLinks(other, '/opt/router')

    assert.deepEqual(blocked.map(result => result.state), ['blocked', 'blocked'])
    assert.equal(readFileSync(join(other, 'model-router'), 'utf8'), 'mine')
    assert.ok(!lstatSync(join(other, 'model-router')).isSymbolicLink())
  })
})
