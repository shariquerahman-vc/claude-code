import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Recorded = {
  readonly method: string
  readonly url: string
  readonly headers: IncomingHttpHeaders
  readonly body: string
}

export type Reply = { status: number; headers?: Record<string, string>; body: string }

export type FakeUpstream = {
  readonly url: string
  readonly requests: Recorded[]
  readonly close: () => Promise<void>
}

/** A streamed Messages API reply, as Anthropic and compatible providers send it. */
export function sseReply(text: string, model: string): string {
  const events: ReadonlyArray<readonly [string, unknown]> = [
    ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } }],
    ['message_stop', { type: 'message_stop' }],
  ]

  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('')
}

export function addressOf(server: Server): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/**
 * A fake upstream that records each request and answers with `answer`.
 */
export async function fakeUpstream(
  answer: (request: Recorded) => Reply | Promise<Reply>,
): Promise<FakeUpstream> {
  const requests: Recorded[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []

    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const recorded = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') }
      requests.push(recorded)
      void Promise.resolve(answer(recorded)).then(reply => {
        res.writeHead(reply.status, reply.headers ?? { 'content-type': 'application/json' })
        res.end(reply.body)
      })
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))

  return {
    url: addressOf(server),
    requests,
    close: () =>
      new Promise(resolve => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
