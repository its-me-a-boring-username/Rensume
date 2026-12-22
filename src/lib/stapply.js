import { parquetMetadataAsync, parquetReadObjects } from 'hyparquet'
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
    manifest = {...next,published:Date.parse(response.headers.get('last-modified')) || Date.parse(next.generated_at)}
    refreshAt = Date.now() + 5 * 60 * 1000
  }
  return manifest
}

// Stapply publishes individual files before replacing the daily manifest.
// Probe the fixed board URL and pin every subsequent range to that file.
export async function boardFile(source, info, published) {
  const url = base+source+'/jobs.parquet'
  if (!sources.includes(source) || info.parquet !== url || !Number.isSafeInteger(info.parquet_size_bytes)) throw Error('Invalid board')
  const signal = AbortSignal.timeout(35000)
  const probe = await fetch(url, {headers:{Range:'bytes=0-3'},signal})
  const size = Number(/^bytes 0-3\/(\d+)$/.exec(probe.headers.get('content-range'))?.[1])
  const etag = probe.headers.get('etag')
  const modified = Date.parse(probe.headers.get('last-modified'))
  if (probe.status!==206 || !Number.isSafeInteger(size) || size<12 || !etag || etag.startsWith('W/')) {
    await probe.body?.cancel()
    throw Error('Cannot verify board version')
  }
  if (await probe.text()!=='PAR1') throw Error('Invalid Parquet header')
  const updating = modified > published
  if (size!==info.parquet_size_bytes && !updating) throw Error('Unexpected board size')
  const file = {
    byteLength: size,
    async slice(start, end = this.byteLength) {
      const response = await fetch(url, { headers: { Range: 'bytes='+start+'-'+(end-1) }, signal })
      if (response.status !== 206 || response.headers.get('etag')!==etag ||
          response.headers.get('content-range') !== 'bytes '+start+'-'+(end-1)+'/'+this.byteLength) {
        await response.body?.cancel()
        throw Error('Snapshot changed or range unavailable')
      }
      const buffer=await response.arrayBuffer()
      if (buffer.byteLength!==end-start) throw Error('Incomplete range')
      return buffer
    },
  }
  return {file,etag,updating}
}

// Fetch only the columns used for discovery. Never pass candidate data upstream.
async function readBoard(source, file) {
  const metadata=await parquetMetadataAsync(file)
  const rows = await parquetReadObjects({ file, metadata, compressors, columns: [
    'uuid','title','company','url','location','country_iso','is_remote','workplace_type',
    'department','team','posted_at','is_stale','application_deadline',
  ] })
  if (rows.length !== Number(metadata.num_rows) || !rows.length) throw Error('Incomplete snapshot')
  const jobs=rows.flatMap(row => {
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
  return {jobs,count:rows.length}
}

async function board(source, meta) {
  const info=meta.by_ats[source]
  if (!info?.parquet_sha256) throw Error('No snapshot')
  const current=cache.get(source)
  if (current?.meta===meta) return current.data
  const data=(async()=>{
    const {file,etag,updating}=await boardFile(source,info,meta.published)
    const previous=await current?.data.catch(()=>null)
    const {jobs,count}=previous?.etag===etag ? previous : await readBoard(source,file)
    if (!updating && count!==info.rows) throw Error('Unexpected board count')
    return {jobs,count,etag,updating}
  })()
  cache.set(source, {meta,data})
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
  const results = await Promise.allSettled(sources.map(s=>board(s,meta)))
  const unavailable = sources.filter((s,i)=>results[i].status==='rejected')
  if (unavailable.length === sources.length) throw Error('No boards available')
  const rows = results.flatMap(r=>r.value?.jobs || [])
  const version=JSON.stringify(results.map(r=>r.value?.etag))
  const updating=results.some(r=>r.value?.updating)
  const filtered = filterJobs(rows,criteria)
  const unique = [...new Map(filtered.map(job=>[job.id,job])).values()]
  const offset = criteria.offset || 0
  return { generated:meta.generated_at, version, updating, unavailable, total:unique.length,
    rows:unique.slice(offset,offset+500) }
}
