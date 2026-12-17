// api/chat.js
import { categories, specificity } from '../src/lib/terminology.js'
// Vercel serverless function — proxies requests to the Anthropic API.
// Keeps the API key off the client. Called from the frontend as POST /api/chat.

export const config = { runtime: 'edge' }

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const MAX_TOKENS_CAP = 4000
const DEFAULT_MODEL = 'claude-sonnet-5'

const object = properties => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const list = items => ({ type: 'array', items })
const string = { type: 'string' }
const labels = list(object({ name: string, evidence: string }))
const index = { type: 'integer' }
const schemas = new Map([
  ['terminology', object({ terms: list(object({
    term: string, category: {type:'string',enum:categories}, specificity: {type:'string',enum:specificity},
    linguistic: list(string), occupational: list(object({term:string,context:string})),
  })) })],
  ['titles', object({ roles: list(object({
    role_index: index, seniority: string, designation: string, specialization: string,
    synonyms: list(string), alternatives: list(string), general: string,
    equivalent: list(string), adjacent: list(string), transferable: list(string),
    broad: list(string), compatible: list(index),
  })) })],
  ['functions', object({
    summary: string, strengths: string,
    role_assignments: list(object({ role_index: index, functions: labels, industries: labels })),
  })],
  ['knowledge', object({
    role_assignments: list(object({ role_index: index, knowledge_areas: labels })),
  })],
])

const ALLOWED_MODELS = new Set([
  DEFAULT_MODEL,
  'claude-opus-4-6',
  'claude-opus-4-5',
  'claude-sonnet-4-6',
  'claude-sonnet-4-5-20250929',
  'claude-haiku-4-5-20251001',
  'claude-haiku-3-5-20241022',
  'claude-haiku-3-20240307',
])

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const origin = req.headers.get('origin') || ''
  const corsHeaders = {
    'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN || origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'Content-Type',
  }

  let body
  try {
    body = await req.json()
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    })
  }

  const { system, messages, max_tokens, model } = body

  if (!system || !messages || !Array.isArray(messages)) {
    return new Response(JSON.stringify({ error: 'Missing required fields: system, messages' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    })
  }

  // Use requested model if in whitelist, otherwise fall back to default
  const resolvedModel = ALLOWED_MODELS.has(model) ? model : DEFAULT_MODEL

  const schema = resolvedModel === 'claude-sonnet-5' && schemas.get(body.classification)
  const tokens = Math.min(Number(max_tokens) || 2000, schema ? 8000 : MAX_TOKENS_CAP)

  try {
    const response = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: resolvedModel,
        max_tokens: tokens,
        // Sonnet 5 rejects sampling parameters.
        ...(resolvedModel === 'claude-sonnet-5' ? {} : { temperature: 0 }),
        ...(schema ? { output_config: { effort: 'low', format: { type: 'json_schema', schema } } } : {}),
        system,
        messages,
      }),
    })

    if (!response.ok) {
      const err = await response.text()
      console.error('Anthropic API error:', response.status, err)
      return new Response(JSON.stringify({ error: 'Classification service error', status: response.status }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      })
    }

    const data = await response.json()
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    })
  } catch (err) {
    console.error('Proxy error:', err)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    })
  }
}
