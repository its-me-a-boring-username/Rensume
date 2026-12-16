import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import chat from './api/chat.js'

test('retry only the truncated classification stage, once', async t => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => server.close())
  const { classifyResume } = await server.ssrLoadModule('/src/lib/classifier.js')
  const calls = []
  let alwaysTruncate = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/chat') return chat(new Request('https://example.org/api/chat', init))
    if (url.includes('/rest/v1/')) return Response.json([{ name: 'Banking', definition: 'Banking' }])
    const body = JSON.parse(init.body)
    const schema = body.output_config?.format.schema
    const stage = !schema ? 'extract' : schema.properties.summary ? 'functions' : 'knowledge'
    calls.push([stage, body.max_tokens])
    if (stage === 'functions' && (alwaysTruncate || body.max_tokens === 4000)) {
      return Response.json({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] })
    }
    const result = schema ? { role_assignments: [] } : {
      roles: [{ title: 'Analyst', start_raw: 'January 2020', end_raw: 'December 2021', text: 'Analyzed payments' }],
    }
    return Response.json({ stop_reason: 'end_turn', content: [
      { type: 'thinking', text: 'ignore' }, { type: 'text', text: JSON.stringify(result) },
    ] })
  })
  await classifyResume('Synthetic')
  assert.deepEqual(calls, [['extract',4000],['functions',4000],['functions',8000],['knowledge',4000]])
  alwaysTruncate = true
  calls.length = 0
  await assert.rejects(classifyResume('Synthetic'), /Function\/industry classification failed: .*output limit/)
  assert.deepEqual(calls, [['extract',4000],['functions',4000],['functions',8000]])
})
