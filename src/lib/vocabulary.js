export const atomic='Function (atomic)',molecular='Function (molecular)',alternateTitle='Alternate title'
export const types=['Seniority','Specialization','Organizational area',atomic,molecular]
export const relations=['Lexical equivalent','Occupational equivalent','Generalization','Specialization','Hierarchical','Adjacent','Transferable',alternateTitle]
export const typesFor=p=>p.structure==='Expression'?types.filter(t=>t!==molecular):types
export const relationsFor=p=>p.structure==='Expression'||p.type===atomic?relations:relations.filter(r=>r!==alternateTitle)
export function retype(p,type){
 const next={...p,type}
 const allowed=relationsFor(next)
 return {...next,alternatives:p.alternatives.map(a=>allowed.includes(a.relationship)?a:{...a,relationship:'',decision:a.decision==='Rejected'?'Rejected':'Pending'})}
}
export const distances=['Exact','Very close','Close','Moderate','Distant']
export const directions=['One-way','Both']
export const statuses=['Pending','Modified','Flagged','Approved','Rejected']
export const key=s=>s.trim().toLowerCase().replace(/[,;:]$/,'').replace(/\s+/g,' ')
export const words=s=>s.trim().split(/\s+/)
export function part(text,type){
 const expression=words(text).length>1
 return {text,type:expression&&[molecular,'Function'].includes(type)?atomic:type,structure:expression?'Expression':'Component',context:'',alternatives:[]}
}
export const alt=(term='')=>({term,relationship:relations[1],proximity:'Close',direction:'One-way',context:'',decision:'Pending'})
export function reshape(parts,i,cut){
 const p=parts[i],w=words(p.text),out=parts.slice()
 if(cut>0&&cut<w.length)out.splice(i,1,part(w.slice(0,cut).join(' '),p.type),part(w.slice(cut).join(' '),p.type))
 else if(!cut&&parts[i+1])out.splice(i,2,part(p.text+' '+parts[i+1].text,p.type))
 else throw Error('Invalid boundary')
 return out
}
function check(ok,msg){if(!ok)throw Error(msg)}
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(s)
const string=(s,n=250)=>typeof s==='string'&&s.length<=n
export function validate(t){
 const seen=new Set()
 for(const p of t.elements)for(const a of p.alternatives){
  if(a.decision==='Rejected')continue
  if(!relationsFor(p).includes(a.relationship))return 'Choose a valid relationship for '+a.term+' or reject the suggestion.'
  const k=JSON.stringify([key(p.text),key(p.context),key(a.term),key(a.context)])
  if(!key(a.term)||key(a.term)===key(p.text)||seen.has(k))return 'Enter a distinct alternative for '+p.text+' or reject the suggestion.'
  seen.add(k)
 }
 return ''
}
export function parseBatch(b){
 check(b?.schemaVersion===1&&id(b.batchId)&&string(b.name)&&b.name.trim()&&Array.isArray(b.titles)&&b.titles.length&&b.titles.length<=200,'Use the sample JSON format with a unique batchId and 1–200 titles.')
 const ids=new Set(),review=b.kind==='review'
 const titles=b.titles.map((t,i)=>{
  const msg='Check title '+(i+1)+' for invalid fields, duplicate IDs or missing words.'
  check(t&&id(t.id)&&!ids.has(t.id)&&string(t.title)&&t.title.trim(),msg)
  ids.add(t.id)
  function read(parts,edited){
   check(Array.isArray(parts)&&parts.length&&words(parts.map(p=>p.text).join(' ')).join(' ')===words(t.title).join(' '),msg)
   return parts.map(p=>{
    check(string(p.text)&&p.text.trim()&&(typesFor(p).includes(p.type)||p.type==='Function')&&string(p.context??'')&&Array.isArray(p.alternatives??[]),msg)
    const e=part(p.text.trim(),p.type)
    check(e.structure===p.structure,msg)
    return {...e,context:p.context??'',alternatives:(p.alternatives??[]).map(a=>{
     const decision=edited?a.decision:'Pending'
     const validRelation=relationsFor(e).includes(a.relationship)||(edited&&a.relationship===''&&decision!=='Accepted')
     check(string(a.term)&&(edited||a.term.trim())&&validRelation&&distances.includes(a.proximity)&&directions.includes(a.direction)&&string(a.context??'')&&['Accepted','Rejected','Pending'].includes(decision),msg)
     check(a.contextDependent===undefined||typeof a.contextDependent==='boolean',msg)
     return {term:a.term,relationship:a.relationship,proximity:a.proximity,direction:a.direction,context:a.context??'',...(a.contextDependent?{contextDependent:true}:{}),decision}
    })}
   })
  }
  const status=review?t.status:'Pending'
  check(statuses.includes(status)&&string(t.notes??'',1000)&&string(t.reason??'',1000),msg)
  const row={id:t.id,title:t.title,original:read(review?t.original:t.elements,false),elements:read(t.elements,review),status,reason:t.reason||'',notes:t.notes||''}
  for(const k of ['postings','employers'])if(Number.isSafeInteger(t[k])&&t[k]>=0)row[k]=t[k]
  if(status==='Approved')check(!validate(row)&&row.elements.every(e=>e.alternatives.every(a=>a.decision!=='Pending')),msg)
  return row
 })
 return {schemaVersion:1,kind:'review',name:b.name,batchId:b.batchId,titles}
}
export function approved(b){
 return {...b,kind:'approved',titles:b.titles.filter(t=>t.status==='Approved').map(({id,title,elements})=>({id,title,elements:elements.map(p=>({...p,alternatives:p.alternatives.filter(a=>a.decision==='Accepted')}))}))}
}
export function compare(p,prior){
 const existing=prior.filter(e=>key(e.text)===key(p.text))
 if(!existing.length)return ['New']
 const same=existing.filter(e=>e.type===p.type&&e.structure===p.structure&&key(e.context)===key(p.context))
 if(!same.length)return ['Different context or type']
 const known=new Map()
 for(const a of same.flatMap(e=>e.alternatives)){
  const old=known.get(key(a.term))
  if(old&&JSON.stringify(old)!==JSON.stringify(a))return ['Conflict']
  known.set(key(a.term),a)
 }
 const merged=[...known.values()]
 for(const a of p.alternatives){
  const old=known.get(key(a.term))
  if(!old)merged.push(a)
  else if(['relationship','direction','proximity','context','contextDependent'].some(k=>old[k]!==a[k]))return ['Conflict']
 }
 return [merged.length>known.size?'New alternative':'Previously approved',merged]
}
