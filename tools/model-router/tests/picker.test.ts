import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ProviderModel } from '../src/config.ts'
import { modelPickerOf } from '../src/picker.ts'

const base: ProviderModel = {
  id: 'glm-4.6',
  label: 'GLM 4.6',
  description: undefined,
  baseUrl: 'https://p.example',
  upstreamModel: 'glm-4.6',
  apiKeyEnv: 'K',
  auth: 'x-api-key',
}

describe('modelPickerOf', () => {
  test('lists each model after the built-in lineup, with a default description', () => {
    assert.deepEqual(modelPickerOf([base, { ...base, id: 'k2', label: 'Kimi', description: 'Fast' }]), {
      modelPicker: {
        options: [
          { model: 'glm-4.6', label: 'GLM 4.6', description: 'Third-party · via model-router' },
          { model: 'k2', label: 'Kimi', description: 'Fast' },
        ],
      },
    })
  })
})
