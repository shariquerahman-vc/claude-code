import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { parseConfig, type Config } from '../src/config.ts'
import { isKeychainAvailable, KEYCHAIN_SERVICE, readKey, resolveKeys, storeKey, type Runner } from '../src/keychain.ts'

function configOf(models: readonly Record<string, string>[]): Config {
  const result = parseConfig({ models })

  assert.ok(result.ok)

  return result.config
}

const CONFIG = configOf([
  { id: 'glm-5.4', baseUrl: 'https://z.example/anthropic', apiKeyEnv: 'ZAI_API_KEY' },
  { id: 'kimi-k3', baseUrl: 'https://k.example/anthropic', apiKeyEnv: 'MOONSHOT_API_KEY' },
  { id: 'glm-air', baseUrl: 'https://z.example/anthropic', apiKeyEnv: 'ZAI_API_KEY' },
])

describe('resolveKeys', () => {
  test('the environment wins over the Keychain, and a missing key is reported by name', () => {
    const env = { ZAI_API_KEY: 'from-env', PATH: '/bin' }
    const asked: string[] = []
    const keys = resolveKeys(CONFIG, env, name => {
      asked.push(name)

      return undefined
    })

    assert.equal(keys.sources.get('ZAI_API_KEY'), 'env')
    assert.equal(keys.sources.get('MOONSHOT_API_KEY'), 'missing')
    assert.deepEqual(asked, ['MOONSHOT_API_KEY'])
    assert.equal(keys.env.ZAI_API_KEY, 'from-env')
  })

  test('fills a key from the Keychain into a new environment, leaving the original alone', () => {
    const env = { PATH: '/bin' }
    const keys = resolveKeys(CONFIG, env, name => (name === 'MOONSHOT_API_KEY' ? 'from-keychain' : undefined))

    assert.equal(keys.sources.get('MOONSHOT_API_KEY'), 'keychain')
    assert.equal(keys.env.MOONSHOT_API_KEY, 'from-keychain')
    assert.equal(keys.env.PATH, '/bin')
    assert.deepEqual(env, { PATH: '/bin' })
  })

  test('an empty environment value counts as unset', () => {
    const keys = resolveKeys(CONFIG, { ZAI_API_KEY: '' }, () => 'stored')

    assert.equal(keys.sources.get('ZAI_API_KEY'), 'keychain')
  })
})

describe('Keychain commands', () => {
  test('is macOS only, and MODEL_ROUTER_NO_KEYCHAIN=1 turns it off', () => {
    assert.equal(isKeychainAvailable('linux', {}), false)
    assert.equal(isKeychainAvailable('darwin', {}), true)
    assert.equal(isKeychainAvailable('darwin', { MODEL_ROUTER_NO_KEYCHAIN: '1' }), false)
  })

  test('storing passes no key on the command line: security prompts for it', () => {
    const calls: { args: readonly string[]; interactive: boolean }[] = []
    const run: Runner = (args, interactive) => {
      calls.push({ args, interactive })

      return { status: 0, stdout: '' }
    }

    storeKey('ZAI_API_KEY', run)

    assert.deepEqual(calls, [
      { args: ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', 'ZAI_API_KEY', '-w'], interactive: true },
    ])
  })

  test('a failed or cancelled store throws, naming the key but no value', () => {
    assert.throws(() => storeKey('ZAI_API_KEY', () => ({ status: 128, stdout: '' })), /ZAI_API_KEY.*exited 128/)
  })

  test('reading returns the stored key without its newline, and undefined when absent', { skip: !isKeychainAvailable() }, () => {
    assert.equal(readKey('K', () => ({ status: 0, stdout: 'secret\n' })), 'secret')
    assert.equal(readKey('K', () => ({ status: 44, stdout: '' })), undefined)
  })
})
