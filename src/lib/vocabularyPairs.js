import {key,relationsFor} from './vocabulary.js'

// The two ends can have different types, such as Accountant and Auditor.
// Check eligibility separately at each occurrence.
const pair=(p,a)=>JSON.stringify([key(p.text),key(a.term)].sort())
const sample=b=>b.batchId.startsWith('sample-')
function eligible(p,a){
 return a.direction==='Both'&&key(a.term)&&key(p.text)!==key(a.term)&&a.relationship
}
function each(batches,visit){
 for(const b of batches)for(const t of b.titles)for(const p of t.elements)for(const a of p.alternatives){
  if(eligible(p,a))visit(b,t,p,a)
 }
}
function replace(batches,changes){
 if(!changes.size)return batches
 return batches.map(b=>{
  let changed=false
  const titles=b.titles.map(t=>{
   let touched=false
   const elements=t.elements.map(p=>{
    if(!p.alternatives.some(a=>changes.has(a)))return p
    touched=changed=true
    return {...p,alternatives:p.alternatives.map(a=>changes.get(a)||a)}
   })
   return touched?{...t,elements}:t
  })
  return changed?{...b,titles}:b
 })
}
function inScope(batches,batch){
 return sample(batch)?[batch]:batches.filter(b=>!sample(b))
}
export function pairIndex(batches,batch){
 const groups=new Map()
 each(inScope(batches,batch),(b,t,p,a)=>{
  const k=pair(p,a)
  if(!groups.has(k))groups.set(k,{count:0,choices:new Map()})
  const group=groups.get(k)
  group.count++
  if(t.status!=='Approved'&&!a.linkedFrom)return
  const from=a.linkedFrom||b.batchId+' / '+t.id
  const signature=JSON.stringify([a.relationship,a.proximity,a.decision==='Rejected'])
  const known=group.choices.get(signature)
  if(!known||a.decision==='Accepted')group.choices.set(signature,{a,from})
 })
 return (p,a)=>eligible(p,a)?groups.get(pair(p,a)):undefined
}

// A single agreed past label can prefill an untouched suggestion. Never
// decide a title on the reviewer's behalf or resolve conflicting history by order.
export function prefill(batches){
 const real=batches.find(b=>!sample(b))
 if(!real)return batches
 const lookup=pairIndex(batches,real)
 const changes=new Map()
 each(inScope(batches,real),(b,t,p,a)=>{
  if(t.status!=='Pending'||a.decision!=='Pending'||a.linkedFrom)return
  const {choices}=lookup(p,a)
  if(choices.size!==1)return
  const {a:prior,from}=choices.values().next().value
  if(!relationsFor(p).includes(prior.relationship))return
  changes.set(a,{...a,decision:prior.decision==='Rejected'?'Rejected':'Pending',relationship:prior.relationship,proximity:prior.proximity,linkedFrom:from})
 })
 return replace(batches,changes)
}

// Apply a direct edit in either orientation. Usage notes, title notes and
// other links stay local. One-way links never participate in reverse lookup.
export function applyPair(batches,batch,title,p,a,delta){
 const next={...a,...delta}
 const changes=new Map()
 const from=batch.batchId+' / '+title.id
 let skipped=0
 if(!eligible(p,next)||!relationsFor(p).includes(next.relationship))throw Error('Choose a valid two-way relationship first.')
 const k=pair(p,next)
 each(inScope(batches,batch),(b,t,other,candidate)=>{
  if(candidate===a||pair(other,candidate)!==k)return
  if(!relationsFor(other).includes(next.relationship)){skipped++;return}
  const decision=delta.decision&&delta.decision!=='Pending'?delta.decision:candidate.decision
  changes.set(candidate,{...candidate,relationship:next.relationship,proximity:next.proximity,decision,linkedFrom:from})
 })
 const source={...next,linkedFrom:from}
 changes.set(a,source)
 const updated=replace(batches,changes).map(b=>b.batchId!==batch.batchId?b:{...b,titles:b.titles.map(t=>
  t.id===title.id&&t.status!=='Flagged'&&(t.status!=='Approved'||source.decision==='Pending')?{...t,status:'Modified'}:t)})
 return {updated,count:changes.size,skipped}
}

// Advisory only. Compare the unordered pair across the whole review, even
// before either title is approved. Review decisions and notes are independent.
export function pairConflicts(batches,batch){
 const groups=new Map()
 for(const b of inScope(batches,batch))for(const t of b.titles){
  for(const p of t.elements)for(const a of p.alternatives){
   if(!a.relationship||!key(a.term)||key(p.text)===key(a.term))continue
   const k=pair(p,a)
   if(!groups.has(k))groups.set(k,[])
   groups.get(k).push({a,from:b.batchId+' / '+t.id,source:p.text})
  }
 }
 return (p,a)=>{
  if(!a.relationship||!key(a.term))return []
  return (groups.get(pair(p,a))||[]).filter(({a:other})=>
   a.direction!==other.direction || (a.direction==='Both'&&
    (a.relationship!==other.relationship||a.proximity!==other.proximity)))
 }
}

// Compute the queue from current links, including links in other saved batches.
// Never overwrite a human flag or an approval with an automatic flag.
export function reviewQueue(titles,warnings){
 const conflicts=new Set(titles.filter(t=>t.elements.some(p=>
  p.alternatives.some(a=>warnings(p,a).length))))
 const status=t=>conflicts.has(t)?'Flagged':t.status
 const flagged=titles.filter(t=>status(t)==='Flagged')
 const outstanding=t=>['Pending','Modified'].includes(status(t))
 function next(t,filter,visible){
  const i=titles.indexOf(t)
  const ordered=[...titles.slice(i+1),...titles.slice(0,i)]
  return ordered.find(x=>filter==='Flagged'?visible.includes(x):outstanding(x))
 }
 return {conflicts,status,flagged,outstanding,next}
}
