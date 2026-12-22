import {useState,useEffect,useRef} from 'react'
import {Upload,Download,Check,X,ChevronLeft,ChevronRight,Plus,RotateCcw,Layers,BookOpen,GitBranch,Flag,Cloud,Trash2} from 'lucide-react'
import {supabase} from '../../lib/supabase'
import {parseBatch,cleanPattern,titlePattern,parentheticals,setQualifier,vocabularyUnits,types,key,typesFor,relationsFor,relations,molecular,retype,distances,directions,statuses,alt,words,reshape,approved,compare,validate} from '../../lib/vocabulary'
import {pairIndex,prefill,applyPair,pairConflicts,reviewQueue} from '../../lib/vocabularyPairs'
import {openReviews} from '../../lib/vocabularyStore'
import sample from '../../lib/vocabulary-sample.json'
import './Vocabulary.css'

function download(b){
 const url=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}))
 const link=document.createElement('a')
 link.href=url
 link.download=b.batchId+'-'+(b.kind||'suggestions')+'.json'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function Select({label,value,list,onChange}){
 return <select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>
  {!list.includes(value)&&<option disabled value={value}>{value==='Function'?'Choose function type':'Choose relationship'}</option>}
  {list.map(v=><option key={v}>{v}</option>)}
 </select>
}
const tabs=['Batches','Title review','Relationships']
const icons=[Layers,BookOpen,GitBranch]
const finished=t=>['Approved','Rejected'].includes(t.status)
function progress(b){
 const count=b.titles.filter(finished).length
 return <div className="vc-progress"><progress max={b.titles.length} value={count}/>{count} of {b.titles.length} reviewed</div>
}

export default function Vocabulary({session}){
 const [store,setStore]=useState(null),[sync,setSync]=useState({}),[error,setError]=useState('')
 useEffect(()=>{
  let live=true
  async function init(){
   const res=await fetch('/api/role-finder',{headers:{Authorization:'Bearer '+session.access_token}})
   if(!res.ok||!(await res.json()).allowed)throw Error('Sign in with the verified research admin account.')
   if(!live)return
   const db=await openReviews(supabase,session.user.id,(id,msg)=>{if(live)setSync(s=>({...s,[id]:msg}))})
   if(live)setStore(db)
  }
  init().catch(e=>{if(live)setError(e.message)})
  return ()=>{live=false}
 },[session.user.id])
 return <main className="vc">{store?<Workspace store={store} sync={sync}/>:<p role="status">{error||'Opening vocabulary…'}</p>}</main>
}
function Workspace({store,sync}){
 const [batches,setBatches]=useState(()=>prefill(store.batches)),[bid,setBid]=useState(store.batches[0]?.batchId)
 const [tab,setTab]=useState(0),[id,setId]=useState(''),[filter,setFilter]=useState('All'),[q,setQ]=useState('')
 const [message,setMessage]=useState('')
 const [removing,setRemoving]=useState('')
 const [undo,setUndo]=useState(null)
 const file=useRef()
 const batch=batches.find(b=>b.batchId===bid)
 const list=batch?.titles||[]
 const warnings=batch&&pairConflicts(batches,batch)
 const queue=reviewQueue(list,warnings)
 const item=list.find(t=>t.id===id)||list.find(queue.outstanding)||queue.flagged[0]||list[0]
 const index=list.indexOf(item)
 const cleaned=item&&titlePattern(item.title,item.elements)
 const groups=item&&parentheticals(item.title,item.elements)
 const canClean=item&&item.status!=='Pending'&&JSON.stringify(cleaned)!==JSON.stringify(item.elements)
 const lookup=batch&&pairIndex(batches,batch)
 function persist(next){
  for(const b of next)if(!batches.includes(b))store.save(b)
  setBatches(next)
 }
 function save(b,fill=false){
  setUndo(null)
  const next=[b,...batches.filter(x=>x.batchId!==b.batchId)]
  persist(fill?prefill(next):next)
 }
 function syncPair(t,p,a,delta){
  const {updated,count,skipped}=applyPair(batches,batch,t,p,a,delta)
  setUndo(batches)
  setId(t.id)
  persist(updated)
  setMessage(`Updated ${count} occurrence${count===1?'':'s'} of ${p.text} ↔ ${a.term}.${skipped?' Skipped '+skipped+' incompatible occurrences.':''}`)
 }
 function open(b,t){
  setBid(b.batchId);setId(t?.id||'');setTab(1);setQ('');setFilter('All');setMessage('')
 }
 function add(raw){
  const b=parseBatch(raw)
  if(batches.some(x=>x.batchId===b.batchId))throw Error('That batch ID already exists. Open the saved batch to use its approvals, or use a new batchId for a separate copy.')
  save(b,true);open(b)
 }
 async function remove(b){
  const approvedCount=b.titles.filter(t=>t.status==='Approved').length
  if(!window.confirm(`Remove “${b.name}” (${b.batchId})?\n\nThis removes the batch and all review edits, including ${approvedCount} approved titles, from this browser and synced storage. Export a review first if you want a backup. Downloaded files are unaffected.`))return
  setUndo(null);setRemoving(b.batchId)
  setMessage('')
  try{
   await store.remove(b.batchId)
   setBatches(bs=>bs.filter(x=>x.batchId!==b.batchId))
   if(bid===b.batchId){
    setBid(batches.find(x=>x.batchId!==b.batchId)?.batchId)
    setId('');setQ('');setFilter('All')
   }
   setMessage(`Removed ${b.name} (${b.batchId}).`)
  }catch(e){setMessage(e.message)}
  finally{setRemoving('')}
 }
 async function upload(f){
  if(!f)return
  try{
   if(f.size>4000000)throw Error('Split the batch into files under 4 MB.')
   add(JSON.parse(await f.text()))
  }catch(e){setMessage(e.message)}
 }
 function update(t,change){
  const next={...t,...change,status:change.status||(t.status==='Flagged'?'Flagged':'Modified')}
  save({...batch,titles:list.map(x=>x===t?next:x)},change.status==='Approved')
  setId(t.id);setMessage('')
 }
 function patch(t,i,delta){
  update(t,{elements:t.elements.map((e,j)=>i===j?{...e,...delta}:e)})
 }
 function move(t){if(t){setId(t.id);setMessage('');window.scrollTo(0,0)}}
 function decide(status){
  const elements=structuredClone(item.elements)
  if(status==='Approved'){
   if(elements.some(p=>p.type==='Function'))return setMessage('Choose atomic or molecular for each unclassified function in this older batch.')
   const issue=validate(item)
   if(issue)return setMessage(issue)
   for(const e of elements)for(const a of e.alternatives)if(a.decision==='Pending')a.decision='Accepted'
  }
  update(item,{elements,status})
  const next=queue.next(item,filter,visible)
  if(next)move(next)
  else setMessage(filter==='Flagged'?'No other matching flags. Check the queue or switch to All.':'Review pass complete. Check Flagged for outstanding issues.')
 }
 const matches=t=>t.title.toLowerCase().includes(q.trim().toLowerCase())
 const visible=list.filter(t=>(filter==='All'||filter===queue.status(t))&&matches(t))
 const previous=filter==='Flagged'?list.slice(0,index).reverse().find(t=>visible.includes(t)):list[index-1]
 const following=filter==='Flagged'?list.slice(index+1).find(t=>visible.includes(t)):list[index+1]
 function chooseFilter(value,clearSearch=false){
  setFilter(value);setMessage('');if(clearSearch)setQ('')
  if(value==='Flagged'){
   const first=clearSearch?queue.flagged[0]:queue.flagged.find(matches)
   setId(first?.id||'')
  }
 }
 const prior=batches.filter(b=>b.batchId===bid||!b.batchId.startsWith('sample-')).flatMap(b=>b.titles.filter(t=>t.status==='Approved'&&t!==item).flatMap(t=>t.elements))
 const good=batch&&approved(batch)
 const exists=batches.find(b=>b.batchId===sample.batchId)
 return <>
  <header className="vc-row"><div><h1>Vocabulary</h1><p>Review title patterns and build the occupational thesaurus.</p></div>
   <div className="vc-actions"><button onClick={()=>download(sample)}><Download/>Sample JSON</button>
   <button className="vc-primary" disabled={!!removing} onClick={()=>file.current.click()}><Upload/>Import batch</button>
   <input ref={file} type="file" hidden accept=".json" onChange={e=>{upload(e.target.files[0]);e.target.value=''}}/></div>
  </header>
  <nav>{tabs.map((name,i)=>{const Icon=icons[i];return <button key={name} aria-pressed={tab===i} disabled={!!removing||!!i&&!batch} onClick={()=>{setTab(i);setMessage('');setFilter('All');setQ('')}}><Icon/>{name}</button>})}</nav>
  {message&&<div className="vc-alert" role="alert">{message}</div>}
  {undo&&<button className="vc-undo" onClick={()=>{persist(undo);setUndo(null);setMessage('Last pair update undone.')}}><RotateCcw/>Undo pair update</button>}
  {tab===0&&<>
   {!exists&&<section className="vc-welcome"><BookOpen/><h2>Start with {sample.titles.length} sample titles</h2>
   <p>Try splitting expressions, correcting labels and reviewing alternative terms. Sample decisions stay separate from real batches.</p>
   <button className="vc-primary" disabled={!!removing} onClick={()=>add(sample)}>Try sample batch <ChevronRight/></button></section>}
   <div className="vc-row"><h2>Research batches ({batches.length})</h2><small>Import suggestions, an approved batch or a saved review as JSON. Up to 200 titles per batch.</small></div>
   {batches.map(b=><section key={b.batchId} className="vc-row"><div><h3>{b.name}</h3><small>{b.batchId} · {sync[b.batchId]}</small></div>
    {progress(b)}<div className="vc-actions">
     <button onClick={()=>download(b)}>Export review</button>
     <button disabled={!!removing} aria-label={`Remove batch ${b.name} (${b.batchId})`} onClick={()=>remove(b)}><Trash2/>{removing===b.batchId?'Removing…':'Remove'}</button>
     <button disabled={!!removing} onClick={()=>open(b)}>Open <ChevronRight/></button>
    </div></section>)}
  </>}
  {tab!==0&&batch&&<>
   <section className="vc-row vc-summary"><div><h3>{batch.name}</h3><small role="status"><Cloud/>{sync[bid]}</small></div>
   {progress(batch)}
   <button aria-pressed={filter==='Flagged'} onClick={()=>chooseFilter(filter==='Flagged'?'All':'Flagged',true)}><Flag/>Flagged ({queue.flagged.length})</button>
   <div className="vc-actions"><button onClick={()=>download(batch)}><Download/>Full review</button><button disabled={!good.titles.length} onClick={()=>download(good)}>Approved ({good.titles.length})</button></div></section>
   <RelationshipReference key={bid} titles={list} review={t=>open(batch,t)}/>
   <div className={tab===1?'vc-layout':''}>
   <aside><div className="vc-tools"><input placeholder="Find a title…" aria-label="Find title" value={q} onChange={e=>setQ(e.target.value)}/><Select label="Status" list={['All',...statuses]} value={filter} onChange={chooseFilter}/></div>
   {filter==='Flagged'&&<small>Includes manual flags and unresolved conflicts. Automatic flags clear when the last conflict is resolved.</small>}
   {!visible.length&&<p>{filter==='Flagged'&&!q?'No flagged titles.':'No titles match.'}</p>}
   {tab===1&&<div className="vc-queue">{visible.map(t=><button key={t.id} aria-pressed={t===item} onClick={()=>move(t)}><small>{t.id} · {queue.status(t)}{queue.conflicts.has(t)&&<strong className="vc-flag"> · Conflict</strong>}</small>{t.title}</button>)}</div>}</aside>
   {tab===1?filter==='Flagged'&&!visible.length&&item.id!==id?<article><h3>No matching flags</h3><button onClick={()=>chooseFilter('All')}>Show all titles</button></article>:<article>
    <div className="vc-row"><small>TITLE {index+1} OF {list.length}　 /　 {queue.status(item)}{queue.conflicts.has(item)&&(item.status==='Flagged'?' · Manual and conflict':' · Conflict · '+item.status)}</small>
    <div className="vc-actions"><button disabled={!previous} aria-label="Previous" onClick={()=>move(previous)}><ChevronLeft/></button>
    <button disabled={!following} aria-label="Next" onClick={()=>move(following)}><ChevronRight/></button></div></div>
    <h2>{item.title}</h2>
    {item.postings!=null&&<small>{item.postings} postings · {item.employers??'Unknown'} employers</small>}
    {item.reason&&<p>{item.reason}</p>}
    {item.title.includes('(')&&<div className="vc-parentheses">
     <h3>Parentheses in the original title</h3>
     <small>Keep a qualifier only if it fits an existing type. Leave it out if none fits. Review abbreviations under Alternative terms.</small>
     {groups===null&&<p>Use Clean separators to review this older pattern.</p>}
     {groups?.map((g,n)=>{
      const typesHere=types.filter(type=>type!==molecular||vocabularyUnits(g.value).every(v=>words(v).length===1))
      function change(type){
       if(g.kept&&!confirm('Remove this qualifier and its suggestions from the pattern? The original title stays intact.'))return
       try{update(item,{elements:setQualifier(item.elements,g,type)})}catch(e){setMessage(e.message)}
      }
      return <div className="vc-actions" key={n}>
       <strong>({g.value})</strong>
       {g.alias?<span>Abbreviation of {item.elements[g.first-1].text}</span>
        :g.first<0||g.end<0?<small>Split the surrounding expression to edit this qualifier.</small>
        :g.kept?<><span>Kept · {item.elements.slice(g.first,g.end).map(e=>e.type).join(' · ')}</span>
         <button onClick={()=>change('')}>Discard</button></>
        :<select aria-label={'Keep '+g.value+' as'} value="" onChange={e=>change(e.target.value)}>
         <option value="">Excluded · choose a type to keep</option>
         {typesHere.map(type=><option key={type}>{type}</option>)}
        </select>}
      </div>
     })}
    </div>}
    <div className="vc-row"><h3>Title pattern</h3><div className="vc-actions">
     {canClean&&<button onClick={()=>{if(confirm('Clean separators and parentheses in this reviewed title? Check qualifiers and split terms again before approval.'))update(item,{elements:cleaned})}}>Clean separators</button>}
     <button onClick={()=>{if(confirm('Restore the original suggestions and clean structural separators?'))update(item,{elements:titlePattern(item.title,structuredClone(item.original)),status:'Pending'})}}><RotateCcw/>Reset</button></div></div>
    <small>Connectors and separators stay in the original title. Check labels and alternatives after splitting or merging.</small>
    <div className="vc-pattern">{item.elements.map((p,i)=>{
     const change=cut=>update(item,{elements:reshape(item.elements,i,cut)})
     const pieces=p.text.includes('/')?cleanPattern([p]):[]
     function splitSlash(){
      const names=pieces.map(e=>e.text).join(' · ')
      if(!confirm(`Split ${p.text} into ${names}? Only matching lexical expansions carry over. Shared notes and suggestions on this component will be removed. Other components stay unchanged.`))return
      const elements=item.elements.slice()
      elements.splice(i,1,...pieces)
      update(item,{elements})
     }
     return <div className="vc-part" key={i}><small>{p.structure}</small><strong>{p.text}</strong>
      <Select label={'Type of '+p.text} value={p.type} list={typesFor(p)} onChange={type=>patch(item,i,retype(p,type))}/>
      <div className="vc-actions">{pieces.length>1
       ? <button onClick={splitSlash}>Split at /</button>
       : words(p.text).length>1&&<select aria-label={'Split '+p.text} value="" onChange={e=>change(+e.target.value)}><option value="" disabled>Split</option>{words(p.text).slice(0,-1).map((w,j)=><option key={j} value={j+1}>After {j+1} · {w}</option>)}</select>}
      {i+1<item.elements.length&&<button onClick={()=>change(0)}>Merge right</button>}</div></div>
    })}</div>
    <h3>Alternative terms</h3>
    <small>Edits to two-way labels and decisions apply across saved batches, including approved titles. Notes stay local. Choose One-way to edit this occurrence separately.</small>
    {item.elements.map((p,i)=><Editor key={item.id+i} p={p} lookup={lookup} warnings={warnings} syncPair={(a,d)=>syncPair(item,p,a,d)} prior={prior} patch={d=>patch(item,i,d)}/>)}
    <label>Review notes<textarea maxLength={1000} value={item.notes} onChange={e=>update(item,{notes:e.target.value})}/></label>
    <footer><small>Approval accepts all pending alternatives. Rejections stay in the full review.</small>
    <div className="vc-actions"><button onClick={()=>decide('Flagged')}><Flag/>Flag</button><button onClick={()=>decide('Rejected')}>Reject title</button>
    <button className="vc-primary" onClick={()=>decide('Approved')}><Check/>Approve & next</button></div></footer>
   </article>:visible.map(t=><section key={t.id}><div className="vc-row"><h3>{t.title}</h3><button onClick={()=>{open(batch,t);if(filter==='Flagged')setFilter('Flagged')}}>{queue.status(t)} · Review title <ChevronRight/></button></div>
    {t.elements.map((p,i)=><Editor key={i} p={p} lookup={lookup} warnings={warnings} syncPair={(a,d)=>syncPair(t,p,a,d)} patch={d=>patch(t,i,d)}/>)}</section>)}
   </div>
  </>}
 </>
}

const guide={
 'Lexical equivalent':['The same term spelled differently or abbreviated.','Vice President ↔ VP'],
 'Occupational equivalent':['Different names for comparable work.','Attorney ↔ Lawyer'],
 Generalization:['The alternative covers a broader scope.','Executive Escalations → Escalations'],
 Specialization:['The alternative narrows the scope.','Escalations → Executive Escalations'],
 Hierarchical:['The rank or level of responsibility changes.','Analyst II → Analyst III'],
 Adjacent:['Related roles have distinct responsibilities.','Recruiter ↔ Sourcer in hiring'],
 'Alternate title':['A complete title for an expression or atomic function. Check compatibility with surrounding terms.','Recruiter → Talent Acquisition Specialist'],
 Transferable:['Different work draws on shared capabilities.','Teacher → Instructional Designer']
}
function RelationshipReference({titles,review}){
 const [expanded,setExpanded]=useState(false)
 const [query,setQuery]=useState('')
 const rows=titles.flatMap(t=>t.elements.flatMap(p=>p.alternatives.map(a=>({t,p,a}))))
 const shown=expanded?rows.filter(({t,p,a})=>
  [t.id,t.title,p.text,p.type,p.context,a.term,a.relationship,a.proximity,a.direction,a.context,a.decision].join(' ').toLowerCase().includes(query.trim().toLowerCase())):[]
 return <div className="vc-reference">
  <details><summary>Relationship guide · {relations.length} types</summary>
   <div className="vc-scroll"><table aria-label="Relationship definitions">
    <thead><tr><th>Relationship</th><th>When to use it</th><th>Example</th></tr></thead>
    <tbody>{relations.map(name=><tr key={name}><th scope="row">{name}</th>{guide[name].map(text=><td key={text}>{text}</td>)}</tr>)}</tbody>
   </table></div>
   <p><strong>Proximity</strong> describes the change in meaning. Exact preserves meaning, Very close has minimal differences, Close has substantial overlap, Moderate needs more evidence and Distant has limited overlap.</p>
   <p><strong>Direction</strong> tells you which way the link works. One-way goes from the source to the alternative. Both allows the reverse under the same conditions. Both records are highlighted if their directions differ or two Both entries disagree on relationship or proximity. Two One-way entries can differ freely.</p>
   <p><strong>Atomic functions</strong> identify an occupation on their own, such as Recruiter. All expressions stay intact. Both can have alternate titles. Seniority can carry over freely. Check specializations and organizational areas for compatibility.</p>
   <p><strong>Molecular functions</strong> depend on context. Data qualifies Analyst and Executive qualifies Assistant. Neither function can take an alternate title. Use the notes to record restrictions, such as financial auditing versus quality assurance.</p>
  </details>
  <details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>Full relationship table ({rows.length})</summary>
   {expanded&&<>
    <div className="vc-tools"><input type="search" aria-label="Search relationships" placeholder="Search titles, terms or context…" value={query} onChange={e=>setQuery(e.target.value)}/>
     <small role="status">{shown.length} of {rows.length}</small></div>
    {shown.length?<div className="vc-scroll"><table aria-label="All relationships in this batch">
     <thead><tr>{['Title','Source','Alternative','Relationship','Proximity','Direction','Usage context','Decision'].map(h=><th key={h}>{h}</th>)}</tr></thead>
     <tbody>{shown.map(({t,p,a},i)=><tr key={i}>
      <td><button onClick={e=>{e.currentTarget.closest('details').open=false;review(t)}}>{t.id} · {t.title}</button></td>
      <td>{p.text}<small>{p.type}</small>{p.context&&<small>{p.context}</small>}</td>
      <td>{a.term}{a.linkedFrom&&<small className="vc-origin">Linked · {a.linkedFrom}</small>}</td><td>{a.relationship||'Needs review'}</td><td>{a.proximity}</td><td>{a.direction}</td>
      <td>{p.type===molecular&&<strong>Context dependent</strong>}{a.context||'—'}</td><td>{a.decision}</td>
     </tr>)}</tbody>
    </table></div>:<p>No relationships to display.</p>}
   </>}
  </details>
 </div>
}

function Editor({p,prior,patch,lookup,warnings,syncPair}){
 const [label,known]=prior?compare(p,prior):[]
 function edit(i,delta){
  const a=p.alternatives[i]
  const next={...a,...delta}
  if(next.direction==='Both'&&key(next.term)&&key(next.term)!==key(p.text)&&next.relationship&&
     ['relationship','proximity','direction','decision'].some(k=>k in delta)){
   return syncPair(a,delta)
  }
  patch({alternatives:p.alternatives.map((old,j)=>i===j?{...next,decision:delta.decision||'Pending',
   linkedFrom:'term' in delta||'direction' in delta?undefined:old.linkedFrom}:old)})
 }
 return <div className="vc-editor">
  <div className="vc-row"><div><strong>{p.text}</strong> <small>{p.type} {label&&label!=='Conflict'&&'· '+label}</small></div>
  <div className="vc-actions">{known&&<button onClick={()=>patch({alternatives:structuredClone(known)})}>Use prior decisions</button>}
  <button onClick={()=>patch({alternatives:[...p.alternatives,alt()]})}><Plus/>Add alternative</button></div></div>
  <input aria-label={'Meaning of '+p.text} maxLength={250} value={p.context} placeholder="Optional meaning or contextual exception" onChange={e=>patch({context:e.target.value})}/>
  {p.alternatives.map((a,i)=>{
   const differences=warnings(p,a)
   const group=lookup(p,a)
   const conflict=differences.length>0
   const mixed=differences.some(({a:other})=>other.direction!==a.direction)
   return <div className={'vc-alt'+(conflict?' vc-conflict':a.linkedFrom?' vc-linked':'')} key={i}>
   {(group?.count>1||a.linkedFrom)&&<div className="vc-link-info">
    <strong>{a.linkedFrom?'Linked · '+a.linkedFrom:'Two-way pair'} · {group?.count||1} occurrences</strong>
    {group?.count>1&&<button onClick={()=>syncPair(a,a.decision==='Pending'?{}:{decision:a.decision})}>Apply to all two-way entries</button>}
   </div>}
   {conflict&&<div className="vc-advisory" role="note">
    <strong>{mixed?'Direction conflict':'Two-way labels differ'}</strong>
    {mixed&&<small>Check Direction on each record. One-way entries stay independent.</small>}
    {differences.map(({a:other,source,from},j)=><small key={j}>{from} · {source} {other.direction==='Both'?'↔':'→'} {other.term} · {other.direction} · {other.relationship} · {other.proximity}</small>)}
   </div>}
   <label>Alternative<input maxLength={250} value={a.term} onChange={e=>edit(i,{term:e.target.value})}/></label>
   {Object.entries({relationship:relationsFor(p),proximity:distances,direction:directions}).map(([name,list])=>
    <label key={name}>{name}<Select label={name} list={list} value={a[name]} onChange={v=>edit(i,{[name]:v})}/></label>)}
   <div className="vc-actions">{['Accepted','Rejected'].map((decision,j)=>
    <button key={decision} title={decision} disabled={!a.relationship&&decision==='Accepted'} aria-label={decision+' '+a.term} aria-pressed={a.decision===decision}
     onClick={()=>edit(i,{decision:a.decision===decision?'Pending':decision})}>{j?<X/>:<Check/>}</button>)}</div>
   <details open={!!a.context||!!a.contextDependent}><summary>Usage context · {a.decision}{p.type===molecular?' · Context dependent':a.contextDependent?' · Previously flagged':''}</summary>
    <input maxLength={250} aria-label={`Usage context for ${p.text} and ${a.term}`} placeholder="Optional conditions or exclusions" value={a.context} onChange={e=>edit(i,{context:e.target.value})}/>
   </details>
  </div>})}
 </div>
}
