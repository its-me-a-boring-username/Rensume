import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseBatch,vocabularyUnits,parentheticals,setQualifier,atomic,molecular,alternateTitle,typesFor,relationsFor,retype,reshape,compare,approved,validate} from './src/lib/vocabulary.js'
import {openReviews} from './src/lib/vocabularyStore.js'
const sample=JSON.parse(readFileSync('src/lib/vocabulary-sample.json','utf8'))
test('legacy context flags survive review, reset and approved export and conflict with different prior flags',()=>{
 const raw=structuredClone(sample)
 const a=raw.titles[0].elements[1].alternatives[0]
 assert.equal(parseBatch(raw).titles[0].elements[1].alternatives[0].contextDependent,undefined)
 a.contextDependent='false'
 assert.throws(()=>parseBatch(raw))
 a.contextDependent=true
 a.context='Customer-facing support only'
 const b=parseBatch(raw),t=b.titles[0],p=t.elements[1]
 assert.equal(t.original[1].alternatives[0].contextDependent,true)
 const prior=structuredClone(p)
 prior.alternatives[0].contextDependent=false
 assert.equal(compare(p,[prior])[0],'Conflict')
 t.status='Approved'
 t.elements.forEach(e=>e.alternatives.forEach(x=>x.decision='Accepted'))
 const saved=approved(parseBatch(b)).titles[0].elements[1].alternatives[0]
 assert.equal(saved.contextDependent,true)
 assert.equal(saved.context,a.context)
})
test('import, split, merge and restore preserve source and invalidate stale alternatives',()=>{
 const b=parseBatch(sample),t=b.titles[0]
 const split=reshape(t.elements,1,1)
 assert.deepEqual(split.map(x=>x.text),['Senior','Customer','Support','Data','Analyst'])
 t.elements=reshape(split,1)
 assert.equal(t.elements[1].alternatives.length,0)
 assert.equal(t.original[1].alternatives.length,2)
 assert.deepEqual(parseBatch(b),b)
 t.elements.reverse()
 assert.throws(()=>parseBatch(b))
})
test('review keeps rejected suggestions but publication excludes them',()=>{
 const b=parseBatch(sample),t=b.titles[0]
 t.status='Approved'
 assert.throws(()=>parseBatch(b))
 t.elements.forEach(p=>p.alternatives.forEach(a=>a.decision='Accepted'))
 t.elements[1].alternatives[0].decision='Rejected'
 const pub=approved(parseBatch(b))
 assert.equal(pub.titles.length,1)
 assert.equal(pub.titles[0].elements[1].alternatives.length,1)
 assert.equal(validate(t),'')
 t.elements[0].alternatives[0].term=' '
 assert.ok(validate(t))
})
test('reused decisions respect sense and detect conflicting relationships',()=>{
 const p=parseBatch(sample).titles[0].elements[1]
 assert.equal(compare(p,[p])[0],'Previously approved')
 assert.equal(compare({...p,context:'separate'},[p])[0],'Different context or type')
 const other=structuredClone(p)
 other.alternatives[0].direction='Both'
 assert.equal(compare(other,[p])[0],'Conflict')
})
test('browser draft survives reload and synchronizes once the table becomes available',async()=>{
 const map=new Map()
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  get length(){return map.size},key:i=>[...map.keys()][i],getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)}})
 const b=parseBatch(sample)
 const offline=await openReviews({},'admin',()=>{})
 offline.save(b)
 let saved
 const client={from:()=>({select:()=>({eq:()=>({data:[]})}),insert:r=>({select:()=>{saved=r;return {data:[r]}}})})}
 const online=await openReviews(client,'admin',()=>{})
 assert.deepEqual(online.batches,[b])
 await new Promise(resolve=>setTimeout(resolve,650))
 assert.deepEqual(saved.document,b)
 assert.equal(saved.owner_id,'admin')
})

function browserStorage(){
 const map=new Map()
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  get length(){return map.size},key:i=>[...map.keys()][i],getItem:k=>map.get(k),
  setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}})
 return map
}
test('remove only the chosen local batch, allow reimport and cancel queued inserts',async()=>{
 const map=browserStorage(), b=parseBatch(sample)
 let inserts=0
 const client={from:()=>({select:()=>({eq:()=>({data:[]})}),insert:()=>{inserts++}})}
 const db=await openReviews(client,'admin',()=>{})
 db.save(b)
 await db.remove(b.batchId)
 await new Promise(resolve=>setTimeout(resolve,600))
 assert.equal(inserts,0)
 assert.equal(map.size,0)
 const local=await openReviews({},'admin',()=>{})
 local.save(b)
 local.save({...b,batchId:'other'})
 await local.remove(b.batchId)
 const reloaded=await openReviews({},'admin',()=>{})
 assert.deepEqual(reloaded.batches.map(x=>x.batchId),['other'])
 reloaded.save(b)
 assert.equal(map.size,2)
})
test('cloud removal requires ownership and matching revision, keeps failed deletes recoverable',async()=>{
 const map=browserStorage(), b=parseBatch(sample)
 const row={batch_id:b.batchId,revision:'rev',document:b}
 let result={error:{message:'permission denied'}}, filters={}
 const client={from:()=>({
  select:()=>({eq:()=>({data:[row],count:1})}),
  delete:()=>({eq(k,v){filters[k]=v;return this},select:()=>result})
 })}
 const db=await openReviews(client,'admin',()=>{})
 await assert.rejects(db.remove(b.batchId),/permissions/)
 assert.equal(map.size,1)
 result={data:[]}
 await assert.rejects(db.remove(b.batchId),/changed/)
 assert.equal(map.size,1)
 const offline=await openReviews({},'admin',()=>{})
 await assert.rejects(offline.remove(b.batchId),/Reconnect/)
 assert.equal(map.size,1)
 result={data:[row]}
 await db.remove(b.batchId)
 assert.deepEqual(filters,{owner_id:'admin',batch_id:b.batchId,revision:'rev'})
 assert.equal(map.size,0)
})
test('a second tab cannot remove newer edits, and a complete reload drops deleted synced copies',async()=>{
 const map=browserStorage(), b=parseBatch(sample)
 let data=[{batch_id:b.batchId,revision:'rev',document:b}]
 const client={from:()=>({select:()=>({eq:()=>({data,count:data.length})})})}
 const db=await openReviews(client,'admin',()=>{})
 const second=await openReviews({},'admin',()=>{})
 second.save(b)
 await assert.rejects(db.remove(b.batchId),/another tab/)
 assert.equal(map.size,1)
 browserStorage()
 await openReviews(client,'admin',()=>{})
 data=[]
 assert.deepEqual((await openReviews(client,'admin',()=>{})).batches,[])
})

test('only atomic functions and expressions allow a complete title',()=>{
 const b=parseBatch(sample),parts=b.titles[0].elements
 const recruiter=b.titles.at(-1).elements[0]
 assert.equal(recruiter.type,atomic)
 assert.ok(relationsFor(recruiter).includes(alternateTitle))
 assert.ok(relationsFor(parts[1]).includes(alternateTitle))
 assert.ok(!typesFor(parts[1]).includes(molecular))
 for(const type of typesFor(recruiter).filter(t=>t!==atomic)){
  assert.ok(!relationsFor({...recruiter,type}).includes(alternateTitle))
  const invalid=structuredClone(sample)
  invalid.titles.at(-1).elements[0].type=type
  assert.throws(()=>parseBatch(invalid))
 }
 const invalid=structuredClone(sample)
 invalid.titles[0].elements[1].type=molecular
 assert.throws(()=>parseBatch(invalid))
 assert.equal(reshape(parts,2)[2].type,'Specialization')
 assert.equal(reshape([{...parts[3]},parts[2]],0)[0].type,atomic)
})
test('changing eligibility preserves terms, blocks approval and allows a saved draft',()=>{
 const b=parseBatch(sample),t=b.titles.at(-1)
 t.status='Modified'
 t.elements[0].alternatives[0].decision='Accepted'
 t.elements[0]=retype(t.elements[0],molecular)
 const a=t.elements[0].alternatives[0]
 assert.equal(a.term,'Talent Acquisition Specialist')
 assert.equal(a.relationship,'')
 assert.equal(a.decision,'Pending')
 assert.ok(validate(t))
 assert.deepEqual(parseBatch(b),b)
 a.decision='Rejected'
 t.status='Approved'
 assert.equal(approved(parseBatch(b)).titles[0].elements[0].alternatives.length,0)
})
test('legacy reviews keep decisions and do not guess single-word function types',()=>{
 const b=parseBatch(sample),t=b.titles.at(-1)
 t.status='Approved'
 for(const parts of [t.elements,t.original]){
  parts[0].type='Function'
  parts[0].alternatives[0].relationship='Occupational equivalent'
 }
 t.elements[0].alternatives[0].decision='Accepted'
 assert.deepEqual(parseBatch(b),b)
})

function suggestion(title,parts){
 return {schemaVersion:1,batchId:'separators',name:'Examples',titles:[{id:'1',title,elements:parts.map(([text,type,...terms])=>({
  text,type,structure:text.includes(' ')?'Expression':'Component',
  alternatives:terms.map(term=>({term,relationship:'Lexical equivalent',proximity:'Exact',direction:'Both'}))
 }))}]}
}
test('clean structural connectors from lookup units and alternatives without changing the source',()=>{
 for(const [fn,area] of [['Director','Customer Success'],['Head','Customer Support'],['VP','Sales']]){
  const title=fn+' of '+area
  const raw=suggestion(title,[[fn,molecular],['of '+area,'Organizational area','of Client Service']])
  const b=parseBatch(raw),t=b.titles[0]
  assert.deepEqual(t.elements.map(p=>p.text),[fn,area])
  assert.equal(t.elements[1].structure,area==='Sales'?'Component':'Expression')
  assert.equal(t.elements[1].alternatives[0].term,'Client Service')
  assert.equal(t.original[1].text,'of '+area)
  assert.equal(t.title,title)
  assert.deepEqual(parseBatch(b),b)
  t.elements[1].text='Unrelated'
  assert.throws(()=>parseBatch(b))
 }
})
test('split adjacent and standalone symbols, assign only aligned lexical expansions',()=>{
 const raw=suggestion('AI/ML Engineer',[['AI/ML','Specialization','AI & ML','Artificial Intelligence and Machine Learning','Machine Learning'],['Engineer',molecular]])
 const b=parseBatch(raw),t=b.titles[0]
 assert.deepEqual(t.elements.map(p=>p.text),['AI','ML','Engineer'])
 assert.deepEqual(t.elements.map(p=>p.alternatives.map(a=>a.term)),[['Artificial Intelligence'],['Machine Learning'],[]])
 assert.equal(t.original[0].alternatives.length,3)
 assert.deepEqual(parseBatch(b),b)
 for(const e of t.elements)for(const a of e.alternatives)a.decision='Accepted'
 t.status='Approved'
 assert.deepEqual(parseBatch(approved(b)).titles[0].elements.map(p=>p.text),['AI','ML','Engineer'])
 assert.deepEqual(vocabularyUnits('AI+ML'),['AI','ML'])
 assert.deepEqual(vocabularyUnits('the Director, AI/ML – Strategy & Operations | I / II'),['Director','AI','ML','Strategy','Operations','I','II'])
})
test('keep protected phrases and technical symbols intact',()=>{
 for(const name of ['Trust and Safety','Trust & Safety','Voice Of The Customer','C++','C#','.NET','R&D','CI/CD','On-Call','In-House','Full-Stack','T&S']){
  assert.deepEqual(vocabularyUnits('of '+name),[name])
 }
 const b=parseBatch(suggestion('Trust and Safety Analyst',[['Trust','Specialization'],['and','Specialization'],['Safety','Specialization'],['Analyst',molecular]]))
 assert.deepEqual(b.titles[0].elements.map(p=>p.text),['Trust and Safety','Analyst'])
})
test('do not overwrite existing human review when reopening older batches',()=>{
 const b=parseBatch(suggestion('Head of Product',[['Head',molecular],['of Product','Organizational area']]))
 const t=b.titles[0]
 t.elements=structuredClone(t.original)
 for(const status of ['Approved','Modified','Flagged','Rejected']){
  t.status=status
  assert.deepEqual(parseBatch(b),b)
 }
})

test('RN and BCBA are lexical equivalents on intact expressions, without self-links',()=>{
 for(const [text,term] of [['Registered Nurse','RN'],['Board Certified Behavior Analyst','BCBA']]){
  const label=text+' ('+term+')'
  for(const parts of [[[label,atomic,term,text]],[[text,atomic]],[[text,atomic],['('+term+')','Specialization']],[[text,atomic],[term,'Specialization']]]){
   const b=parseBatch(suggestion(label,parts)),t=b.titles[0]
   assert.equal(t.title,label)
   assert.deepEqual(t.elements.map(e=>e.text),[text])
   assert.equal(t.elements[0].alternatives.length,1)
   const a=t.elements[0].alternatives[0]
   assert.deepEqual([a.term,a.relationship,a.proximity,a.direction],[term,'Lexical equivalent','Exact','Both'])
   assert.ok(parentheticals(label,t.elements)[0].alias)
   assert.deepEqual(parseBatch(b),b)
  }
 }
})
test('each parenthetical can be retained or discarded independently',()=>{
 const title='Staff Cybersecurity Specialist (Incident Response) (m/f/x)'
 const raw=suggestion(title,[['Staff','Seniority'],['Cybersecurity','Specialization'],['Specialist',molecular],['Incident Response','Specialization']])
 const b=parseBatch(raw),t=b.titles[0]
 const groups=parentheticals(title,t.elements)
 assert.deepEqual(groups.map(g=>g.kept),[true,false])
 t.elements=setQualifier(t.elements,groups[0],'')
 t.status='Modified'
 assert.equal(t.elements.length,3)
 assert.deepEqual(parseBatch(b),b)
 t.elements=setQualifier(t.elements,parentheticals(title,t.elements)[0],'Specialization')
 assert.deepEqual(t.elements.map(e=>e.text),['Staff','Cybersecurity','Specialist','Incident Response'])
 assert.deepEqual(parseBatch(b),b)
 t.elements.splice(1,1)
 assert.throws(()=>parseBatch(b))
})
test('do not force non-role details into types and preserve the full source on export',()=>{
 for(const [title,base] of [['Staplerfahrer (m/w/d)','Staplerfahrer'],['Analyst (Remote)','Analyst'],['Specialist (Contract)','Specialist']]){
  const b=parseBatch(suggestion(title,[[title,atomic]])),t=b.titles[0]
  assert.deepEqual(t.elements.map(p=>p.text),[base])
  t.status='Approved'
  const exported=approved(b)
  assert.equal(exported.titles[0].title,title)
  assert.deepEqual(parseBatch(exported).titles[0].elements,t.elements)
 }
})
test('classify retained qualifiers by the existing rules, preserving protected phrases',()=>{
 for(const [qualifier,expected] of [['Growth & Marketing',['Growth','Marketing']],['E-Commerce',['E-Commerce']],['Trust and Safety',['Trust and Safety']]]){
  const title='Partner ('+qualifier+')'
  const b=parseBatch(suggestion(title,[['Partner',molecular]])),t=b.titles[0]
  t.elements=setQualifier(t.elements,parentheticals(title,t.elements)[0],'Organizational area')
  assert.deepEqual(t.elements.map(e=>e.text),['Partner',...expected])
  assert.deepEqual(parseBatch(b),b)
 }
})
