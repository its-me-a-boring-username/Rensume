import { useState, useEffect } from 'react'
import * as pdfjs from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker?url'
import { classifyResume } from '../../lib/classifier'
import { defaults, queryFor, parseFeed, rank, posting } from '../../lib/roleFinder'
import {
  Search, UploadCloud, FileText, ShieldCheck, ArrowRight, ArrowUpRight, ChevronDown, MapPin,
  SlidersHorizontal, Building2, BriefcaseBusiness, Tags, BookOpen, Download, Copy, Plus, LoaderCircle,
} from 'lucide-react'
import { terms } from '../../lib/roleFinder'
import { types, selectTitles } from '../../lib/titlePlan.js'
import { createDownload, exportText, originLabel, remainingPages, sameSnapshot, terminologyText } from '../../lib/roleExport.js'
import { categories } from '../../lib/terminology.js'

pdfjs.GlobalWorkerOptions.workerSrc = worker

async function request(token, body) {
  const res = await fetch('/api/role-finder', {
    method:body?'POST':'GET',
    headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' },
    body:body && JSON.stringify(body),
  })
  const data = await res.json().catch(()=>{throw Error('Search service unavailable. Please retry.')})
  if (!res.ok) throw Error(data.error || 'Search unavailable')
  return data
}

export default function RoleFinder({token}) {
  const [access,setAccess] = useState('')
  useEffect(()=>{
    let active = true
    request(token).then(data=>{if(active && data.allowed) setAccess('ok')})
      .catch(e=>{if(active) setAccess(e.message)})
    return ()=>{ active = false }
  },[token])
  return access === 'ok' ? <Workspace token={token}/> : <p>{access || 'Checking admin access…'}</p>
}

function TitleReview({plan,selections,change,busy}) {
  return <div className="title-review">
    <h3>Match types</h3>
    <p>Expand to select titles. A title stays active if checked in any group.</p>
    {types.map(type=>{
      const items = selectTitles(plan,[type])
      const selected = selections[type]
      const all = items.length>0 && selected.size===items.length
      return <div key={type} className="title-group">
        <input type="checkbox" aria-label={type} checked={all}
          ref={el=>{if(el) el.indeterminate=selected.size>0 && !all}}
          disabled={!!busy || !items.length}
          onChange={e=>change(type,new Set(e.target.checked ? items.map(i=>i.title) : []))}/>
        <details><summary>{type}<small>{selected.size} / {items.length}</small><ChevronDown/></summary>
          {items.map(item=><label key={item.title}>
            <input type="checkbox" checked={selected.has(item.title)} disabled={!!busy}
              aria-label={type+' · '+item.title} onChange={e=>{
                const next = new Set(selected)
                if (e.target.checked) next.add(item.title)
                else next.delete(item.title)
                change(type,next)
              }}/>
            <div>{item.title}<small>{item.origins.map(o=>originLabel(plan,o)).join(' · ')}</small></div>
          </label>)}
        </details>
      </div>
    })}
  </div>
}

function TerminologyReview({terms,notice}) {
  const [message,setMessage] = useState('')
  async function copyTerms() {
    try {
      await navigator.clipboard.writeText(terminologyText(terms,notice))
      setMessage('Copied terms and suggested equivalents without resume excerpts.')
    } catch {
      setMessage('Clipboard unavailable. The results download also includes terminology.')
    }
  }
  return <section className="term-review">
    <header><h2>Resume terminology <small>({terms.length})</small></h2>
      {terms.length>0 && <button onClick={copyTerms}>Copy terms</button>}
    </header>
    {message && <p role="status">{message}</p>}
    {notice && <p role="alert">{notice}</p>}
    {!terms.length && !notice && <p>No terms could be verified in your resume.</p>}
    {terms.length>0 && <>
      <p>Review only. These terms do not affect search results. Specificity describes how closely a term identifies a field or practice.</p>
      {categories.map(category=>{
        const group = terms.filter(t=>t.category===category)
        if (!group.length) return null
        return <details className="term-category" key={category}>
          <summary>{category}<small>{group.length}</small><ChevronDown/></summary>
          {group.map(t=><article key={t.term}>
            <header><b>{t.term}</b><span>{t.specificity} specificity</span></header>
            {t.linguistic.length>0 && <div><strong>Linguistic equivalents</strong> · {t.linguistic.join(', ')}</div>}
            {t.occupational.map(o=><div key={o.term}><strong>Occupational equivalent</strong> · {o.term} ({o.context})</div>)}
            <details><summary>Resume excerpt</summary>
              <blockquote>{t.evidence.before}<mark>{t.term}</mark>{t.evidence.after}</blockquote>
            </details>
          </article>)}
        </details>
      })}
    </>}
  </section>
}

function History({plan}) {
  return (<details><summary>Historical titles ({plan.sources.length})</summary>
      {plan.sources.map(({role_index,title,parts,functions})=><div key={role_index}>
        <h3>{title}</h3>
        {parts ? <>
          {Object.entries({seniority:'Seniority',designation:'Role',specialization:'Specialization',
            general:'Broader specialization',alternatives:'Role synonyms',synonyms:'Specialization synonyms'})
            .map(([k,label])=>parts[k]?.length>0 && <div key={k}>{label} · {Array.isArray(parts[k])?parts[k].join(', '):parts[k]}</div>)}
        </> : <p>Expansion unavailable. Original title and individual words retained.</p>}
        <small>{functions.join(' · ') || 'No classified function level'}</small>
      </div>)}
    </details>)
}

function Landscape() {
  return <svg className="rf-landscape" viewBox="0 0 600 180" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
    <circle cx="438" cy="80" r="49" fill="#dc8ca5"/>
    <path d="M0 185Q95 85 207 118T397 105T600 64V185" fill="#efd4dc"/>
    <path d="M0 186C129 184 228 40 370 118S526 123 600 72V185" fill="#dca0b4"/>
    <path d="M90 188C268 165 290 86 406 131S536 91 600 105V185" fill="#b95d80"/>
    <path d="M222 185Q341 137 409 150T600 112V185" fill="#904060"/>
    {Array.from({length:14},(_,i)=><path key={i} d={'M 0 '+(108+i*5)+' C 155 '+(20+i*7)+' 250 '+(236+i*4)+' 600 '+(50+i*10)}
      stroke="#fff" strokeOpacity=".43" strokeWidth="1.1" fill="none"/>)}
    <path d="M307 53q9 -1 14 6q5 -8 15 -9m-61 20q6 0 10 5q4 -6 11 -7m60 -34q6 0 9 4q4 -5 10 -6" stroke="#7a3452" strokeWidth="2" fill="none" strokeLinecap="round"/>
  </svg>
}

function SearchStart({busy,resume,setResume,read,perform,analyze,titleOnly}) {
  const [mode,setMode] = useState('pdf')
  const [filename,setFilename] = useState('')
  const [dragging,setDragging] = useState(false)
  function receive(file) {
    if (!file || busy) return
    setFilename(file.name)
    perform(()=>read(file))
  }
  return <>
    <div className="rf-intro">
      <Landscape/>
      <div><h1>Role Finder</h1><p>Find openings on Ashby and Rippling using your resume or a job title.</p></div>
    </div>
    <div className="rf-start">
      <section className="rf-panel">
        <div className="rf-symbol"><FileText/></div>
        <h2>Search with your resume</h2>
        <p>Review suggested titles and choose which ones to search.</p>
        <div className="rf-switch">
          {['pdf','text'].map(m=><button key={m} aria-pressed={mode===m} disabled={!!busy}
            onClick={()=>setMode(m)}>{m==='pdf'?'Upload PDF':'Paste text'}</button>)}
        </div>
        {mode==='pdf' ? <label className={'rf-drop'+(dragging?' dragging':'')}
          onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)}
          onDrop={e=>{e.preventDefault();setDragging(false);receive(e.dataTransfer.files[0])}}>
          <UploadCloud/><b>{filename || 'Drop your resume here'}</b>
          <span>{filename?'Choose another PDF':'or browse for a PDF'}</span>
          <input type="file" aria-label="Resume PDF" accept=".pdf" disabled={!!busy}
            onChange={e=>{receive(e.target.files[0]);e.target.value=''}}/>
        </label> : <textarea className="rf-paste" aria-label="Resume text" placeholder="Paste your resume here…"
          value={resume} disabled={!!busy} onChange={e=>{setResume(e.target.value);setFilename('')}}/>}
        <button className="primary" disabled={!!busy || !resume.trim() || (mode==='pdf'&&!filename)}
          onClick={()=>perform(analyze)}>Analyze resume <ArrowRight/></button>
      </section>
      <section className="rf-panel">
        <div className="rf-symbol"><Search/></div>
        <h2>Search by title</h2>
        <p>Go straight to the filters without a resume.</p>
        <form onSubmit={e=>{e.preventDefault();titleOnly(new FormData(e.currentTarget).get('titles').trim())}}>
          <label>Job titles<input name="titles" placeholder="e.g. Risk analyst, Program manager" disabled={!!busy}/></label>
          <small>Separate titles with commas. You can refine your search by location and posting date.</small>
          <button disabled={!!busy}>Set up title search <ArrowRight/></button>
        </form>
      </section>
    </div>
    <p className="rf-privacy"><ShieldCheck/>Resume text goes to the AI classifier for analysis. Role Finder keeps results in this tab and doesn’t save your resume.</p>
  </>
}

function JobRow({job,plan}) {
  const company = job.company || job.id.split(':')[1]
  const initials = company.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0,2).map(s=>s[0]).join('').toUpperCase()
  const color = [...company].reduce((n,c)=>n+c.charCodeAt(0),0)%5
  return <article className="rf-job">
    <div className={'rf-monogram color-'+color} aria-hidden="true">{initials || '•'}</div>
    <div className="rf-job-body">
      <a href={job.url} target="_blank" rel="noreferrer">{job.title} <ArrowUpRight/></a>
      <div className="rf-company">{company}{job.location && <span><MapPin/>{job.location}</span>}</div>
      <div className="rf-tags">
        {job.matchTypes.map(type=><span key={type} className={'rf-type type-'+types.indexOf(type)}>{type}</span>)}
        <details>
          <summary>Match details <ChevronDown/></summary>
          <div>
            {job.reasons.length>0 && <p><b>Matched on</b> · {job.reasons.join(', ')}</p>}
            {[...new Set(job.origins.map(o=>o.type+' · '+originLabel(plan,o)))].map(label=><p key={label}>{label}</p>)}
            {job.text && <p>{job.text.slice(0,320)}</p>}
            <small>{[...job.sources].join(' · ')}
              {job.posted>0 && ' · Posted '+new Date(job.posted).toLocaleString()}
              {job.first>0 && ' · First seen by Stapply '+new Date(job.first).toLocaleDateString()}
              {job.seen>0 && ' · Feed entry '+new Date(job.seen).toLocaleDateString()}
            </small>
          </div>
        </details>
      </div>
    </div>
    <div className="rf-when">
      {job.posted>0 && <time title={new Date(job.posted).toLocaleString()}>{new Date(job.posted).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}</time>}
      <small>{job.id.split(':')[0]}</small>
    </div>
  </article>
}

function Profile({card,plan}) {
  return <div className="rf-profile">
    <h2>Resume profile</h2>
    {Object.entries({functions:'Function levels',knowledge_areas:'Knowledge areas',industries:'Industries'}).map(([key,name])=>
      card[key].length>0 && <div key={key}><h3>{name}</h3>{card[key].map(x=><span key={x.name}>{x.name}</span>)}</div>)}
    {plan && <History plan={plan}/>}
  </div>
}

function Metric({icon:Icon,label,value}) {
  return <div><div><Icon/>{label}</div><b>{value}</b></div>
}

function Workspace({token}) {
  const [filtersOpen,setFiltersOpen] = useState(false)
  const [view,setView] = useState('results')
  const [resume,setResume] = useState('')
  const [card,setCard] = useState(null)
  const [criteria,setInput] = useState({})
  const [selections,setSelections] = useState({})
  const [custom,setCustom] = useState(false)
  const plan = card?.titlePlan?.entries.length ? card.titlePlan : null
  const input = plan && !custom ? {...criteria,searchTitles:selectTitles(plan,types,selections)} : criteria
  const [feeds,setFeeds] = useState('')
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const [exportNotice,setExportNotice] = useState('')
  const [rows,setRows] = useState([])
  const [days,setDays] = useState('7')
  const [allTime,setAllTime] = useState(false)
  const hours = allTime ? 0 : Number(days)*24
  const [snapshot,setSnapshot] = useState(null)
  const [limit,setLimit] = useState(25)
  const [recent,setRecent] = useState(true)
  const matches = card ? rank(rows,card,input) : []
  if (recent) matches.sort((a,b)=>(b.posted||0)-(a.posted||0))

  function clearSearch() {
    setExportNotice('')
    setRows(old=>old.filter(row=>row.source==='manual'))
    setSnapshot(null)
    setStatus('')
    setLimit(25)
    setError('')
  }
  function titleOnly(titles) {
    setView('results')
    setInput({ titles, location:'', skills:'', excluded:'' })
    setCard({ functions:[], knowledge_areas:[], industries:[] })
    setResume('')
    setError('')
  }
  async function perform(task) {
    setError('')
    try { await task() }
    catch(e) { setError(e.message || 'Please try again.') }
    finally { setBusy('') }
  }
  async function read(file) {
    setBusy('Reading PDF…')
    setResume('')
    const pdf = await pdfjs.getDocument({data:await file.arrayBuffer()}).promise
    try {
      const pages = []
      for (let i=1;i<=pdf.numPages;i++) {
        const page = await pdf.getPage(i)
        pages.push((await page.getTextContent()).items.map(item=>item.str).join(' '))
      }
      const text = pages.join('\n').trim()
      if (!text) throw Error('No readable text. Paste your resume instead.')
      setResume(text)
    } finally { await pdf.destroy() }
  }
  async function analyze() {
    const result = await classifyResume(resume,setBusy,{includeTitles:true,includeTerms:true})
    setInput(defaults(result,resume))
    setSelections(Object.fromEntries(types.map((type,i)=>[
      type,new Set(i<4 ? selectTitles(result.titlePlan,[type]).map(item=>item.title) : []),
    ])))
    setCustom(false)
    setView('terms')
    setCard(result)
    setResume('')
  }
  function fetchPage(offset) {
    const {titles, location, excluded} = input
    const searchTitles = input.searchTitles?.map(({title,exact,variants})=>({title,exact,variants}))
    return request(token,{provider:'stapply',titles,searchTitles,location,excluded,hours,offset})
  }
  async function exportResults(copy) {
    setExportNotice('')
    setBusy('Preparing all search results…')
    const extra = await remainingPages(snapshot,fetchPage)
    const jobs = extra.length ? rank([...rows,...extra],card,input) : matches
    if (extra.length && recent) jobs.sort((a,b)=>(b.posted||0)-(a.posted||0))
    const report = {input,plan,jobs,snapshot,status,hours,terminology:card.terminology,termNotice:card.termNotice}
    if (copy) {
      try {
        await navigator.clipboard.writeText(exportText(report))
        setExportNotice('Copied '+jobs.length+' jobs and the search titles. Paste into chat.')
        return
      } catch {
        throw Error('Clipboard unavailable. Use Export results to download the same report.')
      }
    }
    const {text,filename} = createDownload(report)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
    link.download = filename
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    setExportNotice('Prepared a report with '+jobs.length+' jobs and the search titles.')
  }
  async function search(more = false) {
    setView('results')
    setExportNotice('')
    setBusy(more?'Loading more postings…':'Searching Ashby and Rippling…')
    const offset = more ? snapshot.loaded : 0
    const data = await fetchPage(offset)
    if (more && !sameSnapshot(snapshot,data)) {
      clearSearch()
      throw Error('The available job data changed. Run the search again.')
    }
    const found = [...data.rows]
    if (!more) {
      setLimit(25)
      setStatus('')
      if (feeds.trim()) {
        try {
          const {results} = await request(token,{ query:queryFor(input), feeds:feeds.trim().split(/\s+/) })
          let failed = 0
          for (const feed of results) {
            try {
              if (feed.error) throw Error()
              found.push(...parseFeed(feed))
            } catch { failed++ }
          }
          setStatus(failed ? failed+' Google feeds unavailable.' : 'Google Alerts included.')
        } catch(e) { setStatus('Google Alerts unavailable. '+e.message) }
      }
    } else setLimit(n=>n+25)
    setRows(old=>[...old.filter(row=>more || row.source==='manual'),...found])
    if (!more) setFiltersOpen(false)
    setSnapshot({generated:data.generated, version:data.version, updating:data.updating, unavailable:data.unavailable, total:data.total, loaded:offset+data.rows.length})
  }
  function manual(e) {
    e.preventDefault()
    const form = e.currentTarget
    const data = Object.fromEntries(new FormData(form))
    const ref = posting(data.url)
    if (!ref) return setError('Use a direct Ashby, Rippling or Workday job link.')
    setRows(old=>[...old,{...data,...ref,source:'manual',seen:0}])
    setError('')
    form.reset()
  }
  const titleCount = input.searchTitles?.length ?? terms(input.titles || '').length
  const employers = new Set(matches.map(j=>j.company || j.id.split(':')[1])).size
  const canSearch = card && !busy && queryFor(input) && (allTime || Number.isSafeInteger(hours))
  const reset = ()=>{ clearSearch(); setCard(null); setRows([]); setFeeds(''); setDays('7'); setAllTime(false); setView('results') }

  return <main className="finder">
    {error && <p role="alert">{error}</p>}
    {busy && <p className="rf-progress" role="status"><LoaderCircle/>{busy}</p>}
    {!card ? <SearchStart {...{busy,resume,setResume,read,perform,analyze,titleOnly}}/> : <>
      <header className="rf-heading">
        <div><h1>Role Finder</h1><p>Explore open roles on Ashby and Rippling.</p></div>
        <button disabled={!!busy} onClick={reset}><Plus/>New search</button>
      </header>
      <div className="rf-metrics">
        <Metric icon={Tags} label="Search titles" value={titleCount}/>
        {card.terminology && <Metric icon={BookOpen} label="Resume terms" value={card.terminology.length}/>}
        <Metric icon={BriefcaseBusiness} label="Stapply matches" value={snapshot ? snapshot.total.toLocaleString() : '—'}/>
        <Metric icon={Building2} label="Companies loaded" value={snapshot || rows.length ? employers.toLocaleString() : '—'}/>
      </div>
      <div className="finder-grid">
        {snapshot && <button className="rf-filter-toggle" aria-controls="finder-search" aria-expanded={filtersOpen}
          onClick={()=>setFiltersOpen(open=>!open)}>
          <SlidersHorizontal/>{filtersOpen ? 'Hide filters' : 'Edit search filters'}<ChevronDown/>
        </button>}
        <form className="rf-panel rf-filters" id="finder-search" onSubmit={e=>{e.preventDefault();if(canSearch) perform(()=>search())}}>
          <header><h2><SlidersHorizontal/>Search filters</h2>
            {plan && <button className="rf-text" type="button" disabled={!!busy} onClick={()=>{clearSearch();setCustom(!custom)}}>
              {custom?'Use resume titles':'Enter titles'}</button>}
          </header>
          {!input.searchTitles && <label>Target titles<input required placeholder="Manager, investigator" value={input.titles} disabled={!!busy}
            onChange={e=>{clearSearch();setInput({...criteria,titles:e.target.value})}}/>
            <small>Separate titles with commas.</small></label>}
          <label>Location or work mode<input value={input.location} disabled={!!busy} placeholder="Any location"
            onChange={e=>{clearSearch();setInput({...criteria,location:e.target.value})}}/></label>
          <label htmlFor="posted-days">Posted within (days)</label>
          <div className="posted-window">
            <input id="posted-days" type="number" min="1" step="1" required value={days}
              disabled={!!busy || allTime} onChange={e=>{clearSearch();setDays(e.target.value)}}/>
            <label><input type="checkbox" checked={allTime} disabled={!!busy}
              onChange={e=>{clearSearch();setAllTime(e.target.checked)}}/>All time</label>
          </div>
          <label>Exclude titles containing<input value={input.excluded} disabled={!!busy} placeholder="Attorney, counsel"
            onChange={e=>{clearSearch();setInput({...criteria,excluded:e.target.value})}}/></label>
          <details className="rf-extra"><summary>Advanced filters <ChevronDown/></summary>
            <label>Skills and keywords for ranking<textarea rows={3} value={input.skills} disabled={!!busy}
              placeholder="Payments, compliance" onChange={e=>setInput({...criteria,skills:e.target.value})}/></label>
            <label>Google Alerts RSS links<textarea rows={2} value={feeds} disabled={!!busy} placeholder="One feed URL per line" onChange={e=>{clearSearch();setFeeds(e.target.value)}}/></label>
            <small>Feed entries and pasted jobs are outside the posting date filter.</small>
          </details>
          <button type="submit" className="primary" disabled={!canSearch}><Search/>Find roles</button>
          {input.searchTitles && <>
            {plan.sources.some(r=>!r.parts) && <p role="alert">Some titles could not be expanded. Check the resume profile.</p>}
            <TitleReview plan={plan} selections={selections} busy={busy} change={(type,next)=>{
              clearSearch()
              setSelections(prev=>({...prev,[type]:next}))
            }}/>
          </>}
          <details className="rf-extra"><summary>Search data and privacy <ChevronDown/></summary>
            <p>Searches use daily <a href="https://data.stapply.ai/" target="_blank" rel="noreferrer">Stapply</a> snapshots. Titles, location and exclusions go to Rensume. Skills and classifications are compared locally. Some roles lack work mode information.</p>
          </details>
        </form>
        <div className="rf-panel rf-main">
          {card.terminology && <nav className="rf-tabs" aria-label="Role Finder views">
            {Object.entries({results:'Job results',terms:'Resume terminology',profile:'Resume profile'}).map(([id,label])=>
              <button key={id} aria-pressed={view===id} onClick={()=>setView(id)}>{label}</button>)}
          </nav>}
          {card.terminology && <div hidden={view!=='terms'}><TerminologyReview terms={card.terminology} notice={card.termNotice}/></div>}
          {card.terminology && <div hidden={view!=='profile'}><Profile card={card} plan={plan}/></div>}
          <div hidden={view!=='results'}>
            <div className="rf-toolbar">
              <header>
                <h2>{snapshot ? 'Open roles' : matches.length?'Added roles':'Discover open roles'}</h2>
                <select aria-label="Sort matches" value={recent?'date':'fit'} onChange={e=>setRecent(e.target.value==='date')}>
                  <option value="date">Newest posted</option><option value="fit">Best match loaded</option>
                </select>
              </header>
              {snapshot && <>
                <div className="rf-actions">
                  <p role="status">Showing {Math.min(limit,matches.length)} of {matches.length.toLocaleString()} loaded</p>
                  <button disabled={!!busy} onClick={()=>perform(()=>exportResults(false))}><Download/>Export .txt</button>
                  <button disabled={!!busy} onClick={()=>perform(()=>exportResults(true))}><Copy/>Copy for chat</button>
                </div>
                {exportNotice && <p role="status">{exportNotice}</p>}
                <details className="rf-meta"><summary>Snapshot · {new Date(snapshot.generated).toLocaleString()} <ChevronDown/></summary>
                  <p>{snapshot.loaded.toLocaleString()} Stapply roles loaded. Exports include all pages, selected search titles, match types and source titles.
                    {card.terminology && ' Terms and suggested equivalents are included. Excerpts stay in this tab.'}</p>
                </details>
                {snapshot.unavailable.length>0 && <p role="alert">Partial results. Unavailable sources include {snapshot.unavailable.join(', ')}.</p>}
                {snapshot.updating ? <p role="status">Stapply is updating. The results include files newer than the snapshot time shown.</p>
                  : Date.now()-Date.parse(snapshot.generated)>86400000 && <p role="alert">This snapshot is over 24 hours old. Newer postings may be missing.</p>}
              </>}
              {status && <p>{status}</p>}
            </div>
            {!matches.length && <div className="rf-empty">
              <div className="rf-symbol"><BriefcaseBusiness/></div>
              <h2>{snapshot?'No matching roles':'Ready to search'}</h2>
              <p>{snapshot?'Try a wider date range, fewer exclusions or a different location.':'Choose titles and filters, then select Find roles to search the daily listings.'}</p>
              <button form="finder-search" disabled={!canSearch}><Search/>Find roles</button>
            </div>}
            {matches.slice(0,limit).map(job=><JobRow key={job.id} job={job} plan={plan}/>)}
            {limit<matches.length ? <button className="rf-more" onClick={()=>setLimit(n=>n+25)}>Show more matches</button>
              : snapshot && snapshot.loaded<snapshot.total && <button className="rf-more" disabled={!!busy} onClick={()=>perform(()=>search(true))}>Load more postings</button>}
          </div>
          <div className="rf-manual">
        <details><summary>Search Google or check a posting <ChevronDown/></summary>
          {['jobs.ashbyhq.com','ats.rippling.com','myworkdayjobs.com','myworkdaysite.com'].map(site=>
            <p key={site}><a target="_blank" rel="noreferrer" href={'https://www.google.com/search?q='+encodeURIComponent('site:'+site+' '+queryFor(input))}>{site} ↗</a></p>)}
          <form onSubmit={e=>{setView('results');manual(e)}}>
            <input required aria-label="Direct job URL" name="url" type="url" placeholder="Direct job URL"/>
            <input required aria-label="Job title" name="title" placeholder="Job title"/>
            <textarea required aria-label="Description including location" name="text" placeholder="Description including location"/>
            <button>Add to results</button>
          </form>
        </details>

          </div>
        </div>
      </div>
    </>}
  </main>
}
