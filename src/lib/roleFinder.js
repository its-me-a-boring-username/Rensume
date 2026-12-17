import { compileTitles, types } from './titlePlan.js'
const groups = [
  ['fraud','financial crime','fraud prevention','trust and safety'],
  ['risk','risk management','risk operations'],
  ['payments','payment operations','money movement'],
  ['chargebacks','disputes','payment disputes'],
  ['aml','anti money laundering','transaction monitoring'],
  ['kyc','know your customer','customer due diligence'],
  ['investigator','investigations','investigation specialist'],
  ['analyst','specialist'], ['customer support','customer service','client support'],
  ['quality assurance','qa'], ['compliance','regulatory compliance'],
  ['data analysis','analytics','reporting'], ['project manager','project management'],
]
const clean = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const contains = (s, term) => (' '+clean(s)+' ').includes(' '+clean(term)+' ')
export const terms = s => [...new Set(s.split(',').map(t=>t.trim()).filter(Boolean))]
const related = term => groups.filter(g=>g.includes(clean(term))).flat()
export function titleMatcher(titles) {
  const rules = terms(titles).map(clean).filter(Boolean).map(title =>
    title.split(' ').map(word=>[word,...related(word)].map(t=>' '+clean(t)+' ')))
  return value => {
    const padded = ' '+clean(value)+' '
    return rules.some(rule=>rule.every(options=>options.some(t=>padded.includes(t))))
  }
}
export function defaults(card, text) {
  return {
    titles: card.titlePlan?.entries.length ? '' : [...new Set(card.titles)].join(', '),
    skills: [...new Set([...groups.flat().filter(t=>contains(text,t)), ...card.tools])].slice(0,16).join(', '),
    excluded: 'attorney, lawyer, counsel',
    location: 'remote',
  }
}
export function queryFor(input) {
  const titles = (input.searchTitles?.map(t=>t.title) || terms(input.titles)).map(clean).filter(Boolean)
  const alternatives = titles.flatMap(title=>groups.flat().filter(t=>contains(title,t)).reverse()
    .flatMap(t=>related(t).map(a=>title.replace(t,a))))
  const phrases = [...new Set([...titles,...alternatives])].slice(0,4)
  return phrases.length ? '('+phrases.map(t=>'"'+t+'"').join(' OR ')+') '+clean(input.location) : ''
}

export function posting(link) {
  try {
    let url = new URL(link)
    if (url.hostname === 'www.google.com' && url.pathname === '/url')
      url = new URL(url.searchParams.get('url') || url.searchParams.get('q'))
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return
    const host = url.hostname
    const path = decodeURIComponent(url.pathname).replace(/^\/[a-z]{2}-[a-z]{2}\//i,'/')
    let match, id
    if (host === 'jobs.ashbyhq.com' && (match = path.match(/^\/([^/]+)\/([\da-f-]{8,})(?:\/|$)/i)))
      id = 'ashby:'+match[1]+':'+match[2]
    if (host === 'ats.rippling.com' && (match = path.match(/^\/([^/]+)\/jobs\/([\w-]+)/i)))
      id = 'rippling:'+match[1]+':'+match[2]
    if (/\.(myworkdayjobs|myworkdaysite)\.com$/.test(host) && /\/job\//i.test(path)
        && (match = path.match(/_([\w-]*\d[\w-]*?)(?:\/apply)?\/?$/i))) {
      const tenant = path.match(/\/recruiting\/([^/]+)\//i)?.[1] || host.split('.')[0]
      id = 'workday:'+tenant+':'+match[1]
    }
    if (id) return { id: id.toLowerCase(), url: url.origin+url.pathname }
  } catch { return undefined }
}

export function parseFeed({xml,source}) {
  const doc = new DOMParser().parseFromString(xml,'application/xml')
  if (doc.querySelector('parsererror')) throw Error('Invalid feed')
  return [...doc.querySelectorAll('entry,item')].flatMap(item=>{
    const link = item.querySelector('link[rel="alternate"],link:not([rel])')
    const ref = posting(link?.getAttribute('href') || link?.textContent)
    if (!ref) return []
    const field = name => (item.querySelector(name)?.textContent || '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
    return [{...ref, title:field('title'), text:field('description,content,summary'), source,
      seen:Date.parse(field('published,pubDate,updated')) || 0}]
  })
}

export function rank(rows, card, input) {
  const generated = input.searchTitles && compileTitles(input.searchTitles)
  const unique = new Map()
  for (const row of rows) {
    const existing = unique.get(row.id)
    const job = existing || {...row, sources:new Set()}
    if (existing && row.source==='stapply') {
      const {text,seen} = existing
      Object.assign(job,row)
      job.seen = seen
      if (text.length > job.text.length) job.text = text
    }
    job.sources.add(row.source)
    if (row.text.length > job.text.length) job.text = row.text
    job.seen = Math.max(job.seen || 0,row.seen || 0)
    unique.set(row.id,job)
  }
  const hits = (labels,text) => labels.filter(label=>[label,...related(label)].some(t=>contains(text,t)))
  return [...unique.values()].flatMap(job=>{
    const body = job.title+' '+job.text+' '+(job.location || '')
    if (terms(input.excluded).some(t=>contains(job.title,t))) return []
    if (input.location.trim() && !contains(body,input.location)) return []
    const matched = generated?.(job.title) || []
    if (generated && !matched.length) return []
    const hitsByTitle = matched.map(entry=>({
      title:entry.title, origins:entry.origins.filter(o=>o.type!==types[0] || entry.full),
    }))
    const origins = hitsByTitle.flatMap(hit=>hit.origins)
    const titleHits = hitsByTitle.map(hit=>({title:hit.title,types:[...new Set(hit.origins.map(o=>o.type))]}))
    const matchTypes = types.filter(type=>origins.some(o=>o.type===type))
    const target = generated ? matched.map(m=>m.title).join(', ') : terms(input.titles).find(t=>contains(job.title,t))
    const similar = !generated && terms(input.titles).some(t=>clean(t).split(' ').filter(Boolean)
      .every(word=>hits([word],job.title).length))
    const skills = hits(terms(input.skills),body)
    if (!target && !similar && skills.length < 2) return []
    const labels = [card.functions,card.knowledge_areas,card.industries]
      .flatMap(list=>hits(list.map(x=>x.name),body))
    return [{...job, matchTypes, origins, titleHits, score:(target?50:similar?35:0)+Math.min(35,skills.length*10)+Math.min(15,labels.length*5),
      reasons:[target || (similar?'Related title':''),...skills,...labels].filter(Boolean)}]
  }).sort((a,b)=>b.score-a.score || (b.posted||0)-(a.posted||0) || (b.seen||0)-(a.seen||0))
}
