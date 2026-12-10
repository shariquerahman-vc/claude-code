import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ProviderModel } from '../src/config.ts'
import { routeOf } from '../src/route.ts'

const GLM: ProviderModel = {
  id: 'glm-4.6',
  label: 'GLM',
  description: undefined,
  baseUrl: 'https://p.example',
  upstreamModel: 'glm-4.6',
  apiKeyEnv: 'K',
  auth: 'x-api-key',
}

describe('routeOf', () => {
  test('a configured id goes to its provider', () => {
    assert.deepEqual(routeOf([GLM], 'glm-4.6'), { kind: 'provider', model: GLM })
  })

  test('a Claude id, an unknown id or no id goes to Anthropic', () => {
    assert.deepEqual(routeOf([GLM], 'claude-sonnet-5-5'), { kind: 'anthropic' })
    assert.deepEqual(routeOf([GLM], 'something-else'), { kind: 'anthropic' })
    assert.deepEqual(routeOf([GLM], undefined), { kind: 'anthropic' })
  })

  test('matching is exact, so a lookalike stays with Anthropic', () => {
    assert.deepEqual(routeOf([GLM], 'GLM-4.6'), { kind: 'anthropic' })
  })
})
