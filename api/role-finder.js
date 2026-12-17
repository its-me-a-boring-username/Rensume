import { discover } from '../src/lib/stapply.js'

export default { fetch: handler }

const sites = ['jobs.ashbyhq.com', 'ats.rippling.com', 'myworkdayjobs.com', 'myworkdaysite.com']
const reply = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })

async function readFeed(url, source) {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(9000) })
    if (!response.ok) throw Error()
    const xml = await response.text()
    if (xml.length > 1000000 || !/<(rss|feed)\b/i.test(xml)) throw Error()
    return { source, xml }
  } catch {
    return { source, error: true }
  }
}

export async function handler(req) {
  const authorization = req.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return reply({ error: 'Sign in again.' }, 401)
  try {
    const response = await fetch(process.env.VITE_SUPABASE_URL + '/auth/v1/user', {
      headers: { authorization, apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY },
      signal: AbortSignal.timeout(6000),
    })
    if (!response.ok) return reply({ error: 'Could not verify session.' }, 401)
    const user = await response.json()
    if (!user.email_confirmed_at || user.email?.toLowerCase() !== 'onnalisak@gmail.com')
      return reply({ error: 'Role Finder is restricted to the designated admin.' }, 403)
  } catch {
    return reply({ error: 'Admin verification unavailable.' }, 503)
  }
  if (req.method === 'GET') return reply({ allowed: true })
  if (req.method !== 'POST') return reply({}, 405)
  const body = await req.json().catch(() => null)
  if (body?.provider === 'stapply') {
    const plan = body.searchTitles
    const validTitles = plan === undefined
      ? typeof body.titles==='string' && body.titles.length<=500 && /[\p{L}\p{N}]/u.test(body.titles)
      : Array.isArray(plan) && plan.length>0 && plan.length<=2000 && plan.every(entry=>
          typeof entry?.title==='string' && entry.title.length<=160 && /[\p{L}]/u.test(entry.title)
          && typeof entry.exact==='boolean' && (entry.variants===undefined ||
            (Array.isArray(entry.variants) && entry.variants.length<=16 &&
              entry.variants.every(v=>typeof v==='string' && v.length<=160 && /[\p{L}]/u.test(v)))))
    if (['location','excluded'].some(key=>typeof body[key] !== 'string' || body[key].length>500)
        || !validTitles || !Number.isSafeInteger(body.hours) || body.hours<0 || body.hours%24!==0
        || !Number.isSafeInteger(body.offset) || body.offset < 0)
      return reply({error:'Check the title, location and posting date filters.'},400)
    try { return reply(await discover(body)) }
    catch { return reply({error:'Stapply snapshots are unavailable. Please retry in a few minutes.'},503) }
  }
  const feeds = body?.feeds
  if (!Array.isArray(feeds) || feeds.length > 8 ||
      feeds.some(url => typeof url !== 'string' || !/^https:\/\/www\.google\.com\/alerts\/feeds\/\d+\/\d+$/.test(url)) ||
      typeof body.query !== 'string' || !body.query.trim() || body.query.length > 400)
    return reply({ error: 'Check the search terms and up to eight Google Alerts feed URLs.' }, 400)
  return reply({ results: await Promise.all([
    ...(body.bing ? sites : []).map(site => readFeed('https://www.bing.com/search?' +
      new URLSearchParams({ q: 'site:' + site + ' ' + body.query, format: 'rss' }), 'bing')),
    ...feeds.map(url => readFeed(url, 'google')),
  ]) })
}
