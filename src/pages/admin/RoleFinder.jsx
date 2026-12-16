import { useState, useEffect } from 'react'
import * as pdfjs from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker?url'
import { classifyResume } from '../../lib/classifier'
import { defaults, queryFor, parseFeed, rank, posting } from '../../lib/roleFinder'
import './RoleFinder.css'

pdfjs.GlobalWorkerOptions.workerSrc = worker

async function request(token, body) {
  const res = await fetch('/api/role-finder', {
    method:body?'POST':'GET',
    headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' },
    body:body && JSON.stringify(body),
  })
  const data = await res.json()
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

function Workspace({token}) {
  const [resume,setResume] = useState('')
  const [card,setCard] = useState(null)
  const [input,setInput] = useState({})
  const [feeds,setFeeds] = useState('')
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const [rows,setRows] = useState([])
  const [recent,setRecent] = useState(false)
  const matches = card ? rank(rows,card,input) : []
  if (recent) matches.sort((a,b)=>b.seen-a.seen)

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
    const result = await classifyResume(resume,setBusy,{includeTitles:true})
    setInput(defaults(result,resume))
    setCard(result)
    setResume('')
  }
  async function search() {
    setBusy('Checking feeds…')
    const {results} = await request(token,{ query:queryFor(input), feeds:feeds.split(/\s+/).filter(Boolean) })
    const found = []
    let failed = 0
    for (const result of results) {
      if (result.error) { failed++; continue }
      try { found.push(...parseFeed(result)) } catch { failed++ }
    }
    setRows(old=>[...old.filter(row=>row.source==='manual'),...found])
    setStatus(results.length-failed+' of '+results.length+' feeds read · '+found.length+' ATS links before filtering. '+(failed?'Some feeds were unavailable. ':'')+
      (!found.length?'Try a Google search below and paste a posting.':''))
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
      {card && <button disabled={!!busy} onClick={()=>{setCard(null);setRows([]);setStatus('');setError('')}}>Start over</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">{busy}</p>}
    {!card ? <section>
      <h2>Build your search</h2>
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
          <div key={key}><h3>{name}</h3>{card[key].map(x=><span key={x.name}>{x.name}</span>)}</div>)}
        {Object.entries({titles:'Target titles',skills:'Skills and keywords',excluded:'Exclude titles containing',location:'Required location or work mode'}).map(([key,name])=>
          <label key={key}>{name}<textarea rows={key==='location'?1:2} value={input[key]} disabled={!!busy}
            onChange={e=>setInput({...input,[key]:e.target.value})}/></label>)}
        <p>Separate terms with commas. Leave location blank for all roles. Filters apply to titles and snippets, which can omit location.</p>
        <label>Google Alerts RSS links (optional)<textarea rows={2} value={feeds} placeholder="One feed URL per line" onChange={e=>setFeeds(e.target.value)}/></label>
        <p>Bing receives this title and location query for each ATS. Skills and classifications stay in this tab.</p>
        <code>{queryFor(input)}</code>
        <button className="primary" disabled={!!busy || !queryFor(input)} onClick={()=>perform(search)}>Find roles →</button>
      </section>
      <div><section>
        <header><h2>{matches.length} matches</h2><select aria-label="Sort matches" value={recent?'date':'fit'} onChange={e=>setRecent(e.target.value==='date')}>
          <option value="fit">Best match</option><option value="date">Newest feed entry</option></select></header>
        <p role="status">{status || 'Check Bing and any supplied Google Alerts feeds, or paste a posting to compare.'}</p>
        {rows.length>0 && !matches.length && <p>Try clearing the location or adjusting your titles and skills.</p>}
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
      {matches.map(job=><section key={job.id}>
        <header><small>{job.id.split(':').slice(0,2).join(' / ')}</small><strong>{job.score} / 100</strong></header>
        <h2><a href={job.url} target="_blank" rel="noreferrer">{job.title} ↗</a></h2>
        {[...job.sources].map(s=><span key={s}>{s}</span>)}
        {job.seen>0 && <small>Feed entry · {new Date(job.seen).toLocaleDateString()}</small>}
        <p>{job.text.slice(0,320)}</p>
        <strong>Matched on</strong> {job.reasons.join(', ')}
      </section>)}</div>
    </div>}
  </main>
}
