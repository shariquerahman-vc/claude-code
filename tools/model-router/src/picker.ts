import type { ProviderModel } from './config.ts'

const DEFAULT_DESCRIPTION = 'Third-party · via model-router'

export type PickerOption = {
  readonly model: string
  readonly label: string
  readonly description: string
}

/**
 * The `modelPicker` block for ~/.claude/settings.json: one row per model, after
 * the built-in lineup (`replaceBuiltInOptions` left unset).
 */
export function modelPickerOf(models: readonly ProviderModel[]): {
  readonly modelPicker: { readonly options: readonly PickerOption[] }
} {
  return {
    modelPicker: {
      options: models.map(model => ({
        model: model.id,
        label: model.label,
        description: model.description ?? DEFAULT_DESCRIPTION,
      })),
    },
  }
}
