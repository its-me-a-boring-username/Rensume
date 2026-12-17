import { parquetReadObjects } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { compileTitles } from './titlePlan.js'
import { posting, terms, titleMatcher, contains } from './roleFinder.js'

const base = 'https://storage.stapply.ai/jobs/v1/'
const sources = ['ashby', 'rippling']
const cache = new Map()
let manifest
let refreshAt = 0

async function snapshot() {
  if (!manifest || Date.now() >= refreshAt) {
    const response = await fetch(base+'manifest.json', { signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw Error('Manifest unavailable')
    const next = await response.json()
    if (!next.by_ats || !Date.parse(next.generated_at)) throw Error('Invalid snapshot')
    manifest = next
    refreshAt = Date.now() + 5 * 60 * 1000
  }
  return manifest
}

// Fetch only the columns used for discovery. Never pass candidate data upstream.
async function readBoard(source, info) {
  const url = base+source+'/jobs.parquet'
  if (info.parquet !== url || !Number.isSafeInteger(info.parquet_size_bytes)) throw Error('Invalid board')
  const signal = AbortSignal.timeout(35000)
  const file = {
    byteLength: info.parquet_size_bytes,
    async slice(start, end = this.byteLength) {
      const response = await fetch(url, { headers: { Range: 'bytes='+start+'-'+(end-1) }, signal })
      if (response.status !== 206 || response.headers.get('content-range') !== 'bytes '+start+'-'+(end-1)+'/'+this.byteLength) {
        await response.body?.cancel()
        throw Error('Snapshot changed or range unavailable')
      }
      return response.arrayBuffer()
    },
  }
  const rows = await parquetReadObjects({ file, compressors, columns: [
    'uuid','title','company','url','location','country_iso','is_remote','workplace_type',
    'department','team','posted_at','is_stale','application_deadline',
  ] })
  if (rows.length !== info.rows) throw Error('Incomplete snapshot')
  return rows.flatMap(row => {
    const ref = posting(row.url)
    if (!ref || !row.title || row.is_stale || !ref.id.startsWith(source+':')) return []
    const posted = Date.parse(row.posted_at) || 0
    const first = /^[a-f0-9]{8}-[a-f0-9]{4}-7/i.test(row.uuid)
      ? parseInt(row.uuid.slice(0,13).replace('-',''),16) : 0
    const location = [...new Set([row.location,row.country_iso,row.workplace_type,
      !row.workplace_type && row.is_remote === true ? 'Remote' : ''].filter(Boolean))].join(' · ')
    return [{...ref, source:'stapply', title:row.title, company:row.company, location,
      text:[...new Set([row.department,row.team].filter(Boolean))].join(' · '), posted, first,
      deadline:Date.parse(row.application_deadline) || 0 }]
  })
}

async function board(source, info) {
  if (!info?.parquet_sha256) throw Error('No snapshot')
  const current = cache.get(source)
  if (current?.hash === info.parquet_sha256) return current.data
  const data = readBoard(source, info)
  cache.set(source, {hash:info.parquet_sha256, data})
  try { return await data }
  catch (error) {
    if (cache.get(source)?.data === data) cache.delete(source)
    throw error
  }
}

export function filterJobs(rows, criteria, now = Date.now()) {
  const generated = criteria.searchTitles && compileTitles(criteria.searchTitles)
  const match = generated ? title=>generated(title).length : titleMatcher(criteria.titles)
  const excluded = terms(criteria.excluded)
  const cutoff = criteria.hours ? now - criteria.hours*3600000 : 0
  return rows.filter(job => {
    if ((job.deadline && job.deadline < now) || job.posted < cutoff || job.posted > now) return false
    if (!match(job.title) || excluded.some(t=>contains(job.title,t))) return false
    return !criteria.location.trim() || contains(job.location+' '+job.title,criteria.location)
  }).sort((a,b)=>b.posted-a.posted || a.id.localeCompare(b.id))
}

export async function discover(criteria) {
  const meta = await snapshot()
  const results = await Promise.allSettled(sources.map(s=>board(s,meta.by_ats[s])))
  const unavailable = sources.filter((s,i)=>results[i].status==='rejected')
  if (unavailable.length === sources.length) throw Error('No boards available')
  const rows = results.flatMap(r=>r.value || [])
  const filtered = filterJobs(rows,criteria)
  const unique = [...new Map(filtered.map(job=>[job.id,job])).values()]
  const offset = criteria.offset || 0
  return { generated:meta.generated_at, unavailable, total:unique.length,
    rows:unique.slice(offset,offset+500) }
}
