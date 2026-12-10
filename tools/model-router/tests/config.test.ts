import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEFAULT_ANTHROPIC_BASE_URL, DEFAULT_PORT, loadConfig, parseConfig } from '../src/config.ts'

const MODEL = {
  id: 'glm-4.6',
  label: 'GLM 4.6',
  baseUrl: 'https://provider.example/anthropic',
  apiKeyEnv: 'GLM_API_KEY',
}

describe('parseConfig', () => {
  test('fills defaults for port, Anthropic URL, upstream model, auth and label', () => {
    const result = parseConfig({ models: [{ ...MODEL, label: undefined }] })

    assert.equal(result.ok, true)
    assert.ok(result.ok)
    assert.equal(result.config.port, DEFAULT_PORT)
    assert.equal(result.config.anthropicBaseUrl, DEFAULT_ANTHROPIC_BASE_URL)
    assert.deepEqual(result.config.models[0], {
      id: 'glm-4.6',
      label: 'glm-4.6',
      description: undefined,
      baseUrl: 'https://provider.example/anthropic',
      upstreamModel: 'glm-4.6',
      apiKeyEnv: 'GLM_API_KEY',
      auth: 'x-api-key',
    })
  })

  test('drops a trailing slash from base URLs', () => {
    const result = parseConfig({ models: [{ ...MODEL, baseUrl: 'https://p.example/x/' }] })

    assert.ok(result.ok)
    assert.equal(result.config.models[0]?.baseUrl, 'https://p.example/x')
  })

  test('rejects a non-object or a missing models list', () => {
    assert.equal(parseConfig(null).ok, false)
    assert.equal(parseConfig({}).ok, false)
  })

  test('rejects plain http to anything but this machine', () => {
    const remote = parseConfig({ models: [{ ...MODEL, baseUrl: 'http://provider.example' }] })
    const local = parseConfig({ models: [{ ...MODEL, baseUrl: 'http://127.0.0.1:9000' }] })

    assert.equal(remote.ok, false)
    assert.ok(!remote.ok && remote.errors.some(e => e.includes('https')))
    assert.equal(local.ok, true)
  })

  test('refuses an id that would capture Claude traffic', () => {
    const result = parseConfig({ models: [{ ...MODEL, id: 'Claude-sonnet-x' }] })

    assert.ok(!result.ok && result.errors.some(e => e.includes('claude')))
  })

  test('refuses duplicate ids', () => {
    const result = parseConfig({ models: [MODEL, MODEL] })

    assert.ok(!result.ok && result.errors.some(e => e.includes('duplicate')))
  })

  test('refuses a bad env var name, auth style or port', () => {
    assert.equal(parseConfig({ models: [{ ...MODEL, apiKeyEnv: 'bad-name' }] }).ok, false)
    assert.equal(parseConfig({ models: [{ ...MODEL, auth: 'cookie' }] }).ok, false)
    assert.equal(parseConfig({ port: 70000, models: [MODEL] }).ok, false)
  })

  test('reports every problem at once, naming the entry', () => {
    const result = parseConfig({ models: [{ id: '', baseUrl: 'nope' }] })

    assert.ok(!result.ok)
    assert.ok(result.errors.length >= 3)
    assert.ok(result.errors.every(e => e.startsWith('models[0]')))
  })
})

describe('config safety', () => {
  test('refuses an apiKeyEnv that would send a Claude or Anthropic credential', () => {
    for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'MODEL_ROUTER_TOKEN']) {
      const result = parseConfig({ models: [{ ...MODEL, apiKeyEnv: name }] })

      assert.ok(!result.ok && result.errors.some(e => e.includes('apiKeyEnv')), name)
    }
  })

  test('refuses a config file others can write, since it decides where your login goes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'model-router-config-'))
    const path = join(dir, 'config.json')

    try {
      writeFileSync(path, JSON.stringify({ models: [MODEL] }))
      chmodSync(path, 0o666)
      await assert.rejects(loadConfig(path), /writable by other users/)
      chmodSync(path, 0o600)
      assert.equal((await loadConfig(path)).models.length, 1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
