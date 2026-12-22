import { terms, titleMatcher } from './roleFinder.js'
import { types } from './titlePlan.js'

export function originLabel(plan, origin) {
  const name = id=>plan.sources.find(r=>r.role_index===id)?.title
  return name(origin.role) + (origin.levelRole===origin.role ? '' : ' + '+name(origin.levelRole))
}

export function sameSnapshot(snapshot,page) {
  return page.version===snapshot.version && (page.version || page.generated===snapshot.generated) &&
    page.total===snapshot.total && page.unavailable.join()===snapshot.unavailable.join()
}

export async function remainingPages(snapshot, fetchPage) {
  const extra = []
  for (let offset=snapshot.loaded; offset<snapshot.total;) {
    const page = await fetchPage(offset)
    if (!sameSnapshot(snapshot,page) ||
        !page.rows.length || offset+page.rows.length>snapshot.total) {
      throw Error('The available job data changed or a page was missing. Run the search again before exporting.')
    }
    extra.push(...page.rows)
    offset += page.rows.length
  }
  return extra
}

const line = (...values)=>values.map(v=>String(v ?? '').replace(/\s+/g,' ').trim()).join('\t')

export function createDownload(report) {
  const id = crypto.randomUUID()
  const date = new Date().toISOString().slice(0,10)
  return {
    filename: 'role-finder-'+date+'-'+id+'.txt',
    text: exportText(report, id),
  }
}

// Excerpts remain in the browser. Only reviewed fields belong in shared reports.
export function terminologyText(terms,notice) {
  const lines=['Resume terminology']
  if (notice) lines.push(line(notice))
  lines.push(line('Term','Category','Specificity','Linguistic equivalents','Occupational equivalents and required context'))
  for (const t of terms) lines.push(line(t.term,t.category,t.specificity,t.linguistic.join(' · '),
    t.occupational.map(o=>o.term+' ('+o.context+')').join(' · ')))
  return lines.join('\n')
}

export function exportText({input, plan, jobs, snapshot, status, hours, terminology, termNotice}, downloadId) {
  const rows = []
  if (input.searchTitles) {
    for (const type of types) {
      for (const entry of input.searchTitles) {
        const origins = entry.origins.filter(o=>o.type===type)
        if (!origins.length) continue
        const source = [...new Set(origins.map(o=>originLabel(plan,o)))].join(' · ')
        rows.push({type,title:entry.title,source,ids:[]})
      }
    }
    // Keep the precise title/type pairing, even if one job matches several titles.
    const index = new Map(rows.map(row=>[row.type+'\t'+row.title,row]))
    jobs.forEach((job,i)=>{
      for (const match of job.titleHits) {
        for (const type of match.types) index.get(type+'\t'+match.title).ids.push(i+1)
      }
    })
  } else {
    for (const title of terms(input.titles)) {
      const match = titleMatcher(title)
      const ids = jobs.flatMap((job,i)=>match(job.title) ? [i+1] : [])
      rows.push({type:'Manual',title,source:'',ids})
    }
  }
  const lines = [jobs.length+' combined jobs. Result numbers can appear under multiple titles.',
    line('Stapply snapshot',snapshot.generated)]
  if (downloadId) lines.push(line('Download ID',downloadId))
  if (snapshot.updating) lines.push(line('Stapply update','One or more board files are newer than the snapshot index.'))
  if (snapshot.version) lines.push(line('Stapply file versions',snapshot.version))
  if (hours!==undefined) lines.push(line('Stapply posting window',hours===0?'All time':hours/24+(hours===24?' day':' days')))
  if (snapshot.unavailable.length) lines.push(line('Unavailable sources',snapshot.unavailable.join(', ')))
  if (status) lines.push(line('Feed status',status))
  lines.push(line('Match type','Search title','Source title(s)','Count','Result numbers'))
  for (const row of rows) lines.push(line(row.type,row.title,row.source,row.ids.length,row.ids.join(', ')))
  lines.push('',line('#','Posted title','Company','Job link'))
  jobs.forEach((job,i)=>lines.push(line(i+1,job.title,job.company,job.url)))
  if (terminology) lines.push('',terminologyText(terminology,termNotice))
  return lines.join('\n')
}
