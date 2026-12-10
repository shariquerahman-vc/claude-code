function parsedObject(text: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const parsed: unknown = JSON.parse(text)

    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Readonly<Record<string, unknown>>)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * The `model` a Messages API request names, or undefined when the body is not a
 * JSON object with a string `model`.
 */
export function modelOf(text: string): string | undefined {
  const model = parsedObject(text)?.model

  return typeof model === 'string' ? model : undefined
}

/**
 * The request body with `model` replaced; every other field as sent.
 */
export function withModel(text: string, model: string): string {
  return JSON.stringify({ ...parsedObject(text), model })
}
