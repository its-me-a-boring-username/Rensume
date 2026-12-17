import { useState, useEffect } from 'react'
import * as pdfjs from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker?url'
import { classifyResume } from '../../lib/classifier'
import { defaults, queryFor, parseFeed, rank, posting } from '../../lib/roleFinder'
import './RoleFinder.css'
import { types, selectTitles } from '../../lib/titlePlan.js'
import { createDownload, exportText, originLabel, remainingPages, terminologyText } from '../../lib/roleExport.js'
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
    <details><summary>Historical titles ({plan.sources.length})</summary>
      {plan.sources.map(({role_index,title,parts,functions})=><div key={role_index}>
        <h3>{title}</h3>
        {parts ? <>
          {Object.entries({seniority:'Seniority',designation:'Role',specialization:'Specialization',
            general:'Broader specialization',alternatives:'Role synonyms',synonyms:'Specialization synonyms'})
            .map(([k,label])=>parts[k]?.length>0 && <div key={k}>{label} · {Array.isArray(parts[k])?parts[k].join(', '):parts[k]}</div>)}
        </> : <p>Expansion unavailable. Original title and individual words retained.</p>}
        <small>{functions.join(' · ') || 'No classified function level'}</small>
      </div>)}
    </details>
    <h3>Search by match type</h3>
    <p>Expand a group to choose individual titles. If a title appears in several groups, it stays in the search while selected in any group.</p>
    {types.map(type=>{
      const items = selectTitles(plan,[type])
      const selected = selections[type]
      const all = items.length>0 && selected.size===items.length
      return <div key={type} className="title-group">
        <input type="checkbox" aria-label={type} checked={all}
          ref={el=>{if(el) el.indeterminate=selected.size>0 && !all}}
          disabled={!!busy || !items.length}
          onChange={e=>change(type,new Set(e.target.checked ? items.map(i=>i.title) : []))}/>
        <details><summary>{type} ({selected.size} of {items.length})</summary>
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
          <summary>{category} ({group.length})</summary>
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

function Workspace({token}) {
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
  function titleOnly() {
    setInput({ titles:'manager', location:'', skills:'', excluded:'' })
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
    setExportNotice('')
    setBusy(more?'Loading more postings…':'Searching Ashby and Rippling…')
    const offset = more ? snapshot.loaded : 0
    const data = await fetchPage(offset)
    if (more && (data.generated !== snapshot.generated ||
        data.unavailable.join() !== snapshot.unavailable.join())) {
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
    setSnapshot({generated:data.generated, unavailable:data.unavailable, total:data.total, loaded:offset+data.rows.length})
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
  return <main className="finder">
    <header><div><small>RENSUME / ADMIN</small><h1>Role Finder</h1></div>
      {card && <button disabled={!!busy} onClick={()=>{clearSearch();setCard(null);setRows([]);setFeeds('');setDays('7');setAllTime(false)}}>Start over</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">{busy}</p>}
    {!card ? <section>
      <h2>Find open roles</h2>
      <p>Search Ashby and Rippling by title without uploading a resume.</p>
      <button className="primary" disabled={!!busy} onClick={titleOnly}>Search by title →</button>
      <h3>Or personalize your results</h3>
      <p>Upload a PDF or paste resume text. Rensume sends the text to its existing AI classifier. Role Finder keeps results in this tab and doesn’t save your resume.</p>
      <input aria-label="Resume PDF" type="file" accept=".pdf" disabled={!!busy} onChange={e=>{
        const file=e.target.files[0]
        if(file) perform(()=>read(file))
      }}/>
      <textarea aria-label="Resume text" rows={10} placeholder="Paste resume text here…" value={resume} disabled={!!busy} onChange={e=>setResume(e.target.value)}/>
      <button className="primary" disabled={!!busy || !resume.trim()} onClick={()=>perform(analyze)}>Analyze resume →</button>
    </section> : <div className="finder-grid">
      <section><h2>Search criteria</h2>
        {Object.entries({functions:'Function levels',knowledge_areas:'Knowledge areas',industries:'Industries'}).map(([key,name])=>
          card[key].length>0 && <div key={key}><h3>{name}</h3>{card[key].map(x=><span key={x.name}>{x.name}</span>)}</div>)}
        <form onSubmit={e=>{e.preventDefault();perform(()=>search())}}>
          {plan && <button type="button" disabled={!!busy} onClick={()=>{clearSearch();setCustom(!custom)}}>
            {custom?'Use resume titles':'Enter titles manually'}</button>}
          {input.searchTitles ? <>
            {plan.sources.some(r=>!r.parts) && <p role="alert">Some titles could not be expanded. Review historical titles below.</p>}
            <TitleReview plan={plan} selections={selections} busy={busy} change={(type,next)=>{
              clearSearch()
              setSelections(prev=>({...prev,[type]:next}))
            }}/>
            <strong>{input.searchTitles.length} unique search titles</strong>
          </> : <>
            <label>Target titles<input required placeholder="Manager, investigator" value={input.titles} disabled={!!busy}
              onChange={e=>{clearSearch();setInput({...criteria,titles:e.target.value})}}/></label>
            <p>Separate titles with commas. A single word matches anywhere in the title.</p>
          </>}
          <label htmlFor="posted-days">Posted within (days)</label>
          <div className="posted-window">
            <input id="posted-days" type="number" min="1" step="1" required value={days}
              disabled={!!busy || allTime} onChange={e=>{clearSearch();setDays(e.target.value)}}/>
            <label><input type="checkbox" checked={allTime} disabled={!!busy}
              onChange={e=>{clearSearch();setAllTime(e.target.checked)}}/>All time</label>
          </div>
          {Object.entries({location:'Location or work mode',excluded:'Exclude titles containing',skills:'Skills and keywords for ranking'}).map(([key,name])=>
            <label key={key}>{name}<textarea rows={key==='skills'?3:1} value={input[key]} disabled={!!busy}
              placeholder={key==='location'?'Any location':key==='excluded'?'Attorney, counsel':'Payments, compliance'}
              onChange={e=>{if(key!=='skills') clearSearch();setInput({...criteria,[key]:e.target.value})}}/></label>)}
          <p>Searches use public job data from <a href="https://data.stapply.ai/" target="_blank" rel="noreferrer">Stapply</a>. Titles, location and exclusions go to Rensume. Skills and classifications are compared locally with listing details. Some roles lack work mode information.</p>
          <details><summary>Optional Google Alerts</summary>
            <label>RSS links<textarea rows={2} value={feeds} disabled={!!busy} placeholder="One feed URL per line" onChange={e=>{clearSearch();setFeeds(e.target.value)}}/></label>
            <p>Feed entries and pasted jobs have no verified posting date and are separate from the Stapply date filter.</p>
          </details>
          <button type="submit" className="primary" disabled={!!busy || !queryFor(input) || (!allTime && !Number.isSafeInteger(hours))}>Find roles →</button>
        </form>
      </section>
      <div>
      {card.terminology && <TerminologyReview terms={card.terminology} notice={card.termNotice}/>}
      <section>
        <header><h2>{snapshot ? snapshot.total.toLocaleString()+' Stapply matches' : matches.length?'Added roles':'Discover open roles'}</h2>
          <select aria-label="Sort matches" value={recent?'date':'fit'} onChange={e=>setRecent(e.target.value==='date')}>
          <option value="date">Newest posted</option><option value="fit">Best match loaded</option></select></header>
        {snapshot && <>
          <div className="export-actions">
            <button disabled={!!busy} onClick={()=>perform(()=>exportResults(false))}>Export results (.txt)</button>
            <button disabled={!!busy} onClick={()=>perform(()=>exportResults(true))}>Copy for chat</button>
          </div>
          <small>Includes all pages, selected search titles, match types and source titles.
            {card.terminology && ' Includes terminology and suggested equivalents. Resume excerpts stay in this tab.'}</small>
          {exportNotice && <p role="status">{exportNotice}</p>}
          <p role="status">Snapshot · {new Date(snapshot.generated).toLocaleString()}<br/>
            {snapshot.loaded.toLocaleString()} Stapply roles loaded · Showing {Math.min(limit,matches.length)} of {matches.length} combined matches</p>
          {snapshot.unavailable.length>0 && <p role="alert">Partial results. Unavailable sources: {snapshot.unavailable.join(', ')}.</p>}
          {Date.now()-Date.parse(snapshot.generated)>86400000 && <p role="alert">This snapshot is over 24 hours old. Newer postings may be missing.</p>}
          {snapshot.total===0 && <p>Try a longer date range, a shorter title or clearing the location filter.</p>}
        </>}
        {status && <p>{status}</p>}
        {!snapshot && <p>Search daily Ashby and Rippling snapshots, or add a posting below.</p>}
        <details><summary>Search Google or check a posting</summary>
          {['jobs.ashbyhq.com','ats.rippling.com','myworkdayjobs.com','myworkdaysite.com'].map(site=>
            <p key={site}><a target="_blank" rel="noreferrer" href={'https://www.google.com/search?q='+encodeURIComponent('site:'+site+' '+queryFor(input))}>{site} ↗</a></p>)}
          <form onSubmit={manual}>
            <input required name="url" type="url" placeholder="Direct job URL"/>
            <input required name="title" placeholder="Job title"/>
            <textarea required name="text" placeholder="Description including location"/>
            <button>Add to results</button>
          </form>
        </details>
      </section>
      {matches.slice(0,limit).map(job=><section key={job.id}>
        <header><small>{job.id.split(':').slice(0,2).join(' / ')}</small>
          </header>
        {job.matchTypes.map(type=><span key={type}>{type}</span>)}
        {job.origins.length>0 && <details><summary>Why this title matched</summary>
          {[...new Set(job.origins.map(o=>o.type+' · '+originLabel(plan,o)))].map(label=><p key={label}>{label}</p>)}
        </details>}
        <h2><a href={job.url} target="_blank" rel="noreferrer">{job.title} ↗</a></h2>
        {[...job.sources].map(s=><span key={s}>{s}</span>)}
        {job.company && <p>{job.company} · {job.location || 'Location unavailable'}</p>}
        {job.posted>0 && <small>Posted {new Date(job.posted).toLocaleString()} </small>}
        {job.first>0 && <small> · First seen by Stapply {new Date(job.first).toLocaleDateString()}</small>}
        {job.seen>0 && <small>Feed entry · {new Date(job.seen).toLocaleDateString()}</small>}
        {job.text && <p>{job.text.slice(0,320)}</p>}
        <strong>Matched on</strong> {job.reasons.join(', ')}
      </section>)}
      {limit<matches.length ? <button onClick={()=>setLimit(n=>n+25)}>Show more matches</button>
        : snapshot && snapshot.loaded<snapshot.total && <button disabled={!!busy} onClick={()=>perform(()=>search(true))}>Load more postings</button>}
      </div>
    </div>}
  </main>
}
