/**
 * Providers with an Anthropic-compatible endpoint, so `setup` can write their
 * config entry. Base URLs and auth come from each provider's Claude Code guide
 * (they all document `ANTHROPIC_AUTH_TOKEN`, which is a bearer token). Model
 * names change often: `model` is only a suggestion, and `--model` overrides it.
 */
export type Preset = {
  readonly name: string
  readonly title: string
  readonly baseUrl: string
  readonly model: string
  readonly apiKeyEnv: string
  readonly auth: 'x-api-key' | 'bearer'
  /** Where to check current model names. */
  readonly docs: string
}

export const PRESETS: readonly Preset[] = [
  {
    name: 'glm',
    title: 'Z.ai GLM',
    baseUrl: 'https://api.z.ai/api/anthropic',
    model: 'glm-5.4',
    apiKeyEnv: 'ZAI_API_KEY',
    auth: 'bearer',
    docs: 'https://docs.z.ai/devpack/tool/claude',
  },
  {
    name: 'deepseek',
    title: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-v4-pro',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    auth: 'bearer',
    docs: 'https://api-docs.deepseek.com/guides/anthropic_api',
  },
  {
    name: 'kimi',
    title: 'Moonshot Kimi',
    baseUrl: 'https://api.moonshot.ai/anthropic',
    model: 'kimi-k3',
    apiKeyEnv: 'MOONSHOT_API_KEY',
    auth: 'bearer',
    docs: 'https://platform.kimi.ai/docs/guide/claude-code-kimi',
  },
  {
    name: 'minimax',
    title: 'MiniMax',
    baseUrl: 'https://api.minimax.io/anthropic',
    model: 'MiniMax-M3',
    apiKeyEnv: 'MINIMAX_API_KEY',
    auth: 'bearer',
    docs: 'https://platform.minimax.io/docs/token-plan/claude-code',
  },
]

export function presetOf(name: string): Preset | undefined {
  return PRESETS.find(preset => preset.name === name.toLowerCase())
}

/** A raw config entry for one model of `preset`, for `parseConfig` to validate. */
export function entryOf(preset: Preset, model: string = preset.model): Readonly<Record<string, string>> {
  return {
    id: model,
    label: `${model} (${preset.title})`,
    baseUrl: preset.baseUrl,
    upstreamModel: model,
    apiKeyEnv: preset.apiKeyEnv,
    auth: preset.auth,
  }
}
