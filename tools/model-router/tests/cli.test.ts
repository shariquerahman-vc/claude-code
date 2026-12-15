import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'

const CLI = new URL('../src/cli.ts', import.meta.url).pathname
const dir = mkdtempSync(join(tmpdir(), 'model-router-cli-'))

after(() => rmSync(dir, { recursive: true, force: true }))

function configFile(name: string, body: unknown): string {
  const path = join(dir, name)

  writeFileSync(path, JSON.stringify(body))

  return path
}

function run(args: readonly string[], env: Record<string, string> = {}) {
  const { PATH, HOME } = process.env
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 5000,
    env: { PATH: PATH ?? '', HOME: HOME ?? '', MODEL_ROUTER_NO_KEYCHAIN: '1', ...env },
  })

  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

const GOOD = configFile('good.json', {
  port: 8899,
  models: [{ id: 'glm-4.6', label: 'GLM 4.6', baseUrl: 'https://p.example/anthropic', apiKeyEnv: 'GLM_API_KEY' }],
})

describe('cli', () => {
  test('picker prints the modelPicker block for settings.json', () => {
    const { code, stdout } = run(['picker', '--config', GOOD])

    assert.equal(code, 0)
    assert.deepEqual(JSON.parse(stdout).modelPicker.options[0], {
      model: 'glm-4.6',
      label: 'GLM 4.6',
      description: 'Third-party · via model-router',
    })
  })

  test('port prints the configured port, for the launcher', () => {
    assert.equal(run(['port', '--config', GOOD]).stdout.trim(), '8899')
  })

  test('check reports a missing key by name, never a value, and fails', () => {
    const missing = run(['check', '--config', GOOD])
    const present = run(['check', '--config', GOOD], { GLM_API_KEY: 'super-secret-value' })

    assert.equal(missing.code, 1)
    assert.match(missing.stdout + missing.stderr, /GLM_API_KEY.*not set/)
    assert.equal(present.code, 0)
    assert.match(present.stdout, /GLM_API_KEY.*set/)
    assert.ok(!(present.stdout + present.stderr).includes('super-secret-value'))
  })

  test('the config path can come from MODEL_ROUTER_CONFIG', () => {
    assert.equal(run(['port'], { MODEL_ROUTER_CONFIG: GOOD }).stdout.trim(), '8899')
  })

  test('a bad config fails with every problem listed', () => {
    const bad = configFile('bad.json', { models: [{ id: 'claude-x', baseUrl: 'http://remote.example' }] })
    const { code, stderr } = run(['check', '--config', bad])

    assert.equal(code, 1)
    assert.match(stderr, /must not start with "claude"/)
    assert.match(stderr, /must use https/)
    assert.match(stderr, /apiKeyEnv/)
  })

  test('serve refuses to start without MODEL_ROUTER_TOKEN', () => {
    const { code, stderr } = run(['serve', '--config', GOOD])

    assert.equal(code, 1)
    assert.match(stderr, /MODEL_ROUTER_TOKEN/)
  })

  test('setup --help lists the presets, and an unknown provider fails with them', () => {
    const help = run(['setup', '--help'])
    const unknown = run(['setup', 'nope', '--config', join(dir, 'never.json')])

    assert.equal(help.code, 0)
    assert.match(help.stdout, /glm[\s\S]*deepseek[\s\S]*kimi[\s\S]*minimax/)
    assert.equal(unknown.code, 1)
    assert.match(unknown.stderr, /unknown provider "nope"/)
  })

  test('stop with nothing running says so and succeeds', () => {
    const { code, stdout } = run(['stop', '--config', GOOD], { XDG_STATE_HOME: dir })

    assert.equal(code, 0)
    assert.match(stdout, /not running/)
  })

  test('an unknown command prints usage and fails', () => {
    const { code, stderr } = run(['launch-rockets'])

    assert.equal(code, 2)
    assert.match(stderr, /usage/i)
  })
})
