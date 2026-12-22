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
// Match indivisible phrases before structural words and punctuation. Keep
// spelling, including internal hyphens and technical names like C++ and C#.
const protectedUnit = /\b(?:trust(?:\s+and\s+|\s*&\s*)safety|voice\s+of\s+the\s+customer|research(?:\s+and\s+|\s*&\s*)development|r&d|p&l|fp&a|t&s|m&a|q&a|l&d|ci\/cd|tcp\/ip)\b/gi
const separator = /(?<![-\w])(?:a|an|the|of|for|to|and|or|in|at|with|on|by)(?![-\w])|(?<!\+)\+(?!\+)|[/\\&,;:|•·–—]+|(?<!\S)-(?!\S)/gi

export function vocabularyUnits(text){
 const result=[]
 function split(s){
  for(const piece of s.split(separator)){
   const unit=piece.trim()
   if(unit)result.push(unit)
  }
 }
 let start=0
 for(const match of text.matchAll(protectedUnit)){
  split(text.slice(start,match.index))
  result.push(match[0])
  start=match.index+match[0].length
 }
 split(text.slice(start))
 return result
}

// Align lexical expansions only when the combined alternative has matching
// boundaries. Never assign a whole phrase's relationships to all its pieces.
function cleanElement(p){
 const units=vocabularyUnits(p.text)
 if(units.length===1&&units[0]===p.text&&p.alternatives.every(a=>vocabularyUnits(a.term)[0]===a.term))return [p]
 return units.map((text,i)=>{
  const next={...part(text,p.type),context:units.length===1?p.context:''}
  const seen=new Set()
  for(const a of p.alternatives){
   const pieces=vocabularyUnits(a.term)
   if(units.length>1&&(a.relationship!=='Lexical equivalent'||pieces.length!==units.length))continue
   const term=units.length>1?pieces[i]:pieces.length===1?pieces[0]:a.term
   if(!term||key(term)===key(text))continue
   const signature=JSON.stringify([key(term),key(a.context)])
   if(seen.has(signature))continue
   seen.add(signature)
   next.alternatives.push({...a,term})
  }
  return retype(next,next.type)
 })
}

// Parentheses are source punctuation. The model can omit a whole group or
// retain it as typed elements, but must account for every word outside it.
const groupPattern=/\(([^()]+)\)/g
const noise=/^(?:remote|hybrid|on[- ]?site|contract|full[- ]?time|part[- ]?time|[mfwxd](?:\s*\/\s*[mfwxd]){1,3})$/i
const tokens=text=>vocabularyUnits(text).flatMap(words)
function abbreviation(text,value){
 if(!text||!(/^[A-Z][A-Z0-9.&]{1,14}$/.test(value)))return false
 const words=text.match(/[\p{L}\p{N}]+/gu)||[]
 const initials=list=>list.map(w=>w[0]).join('').toUpperCase()
 const short=value.replace(/[.&]/g,'')
 return initials(words)===short||initials(words.filter(w=>!/^(and|of|the)$/i.test(w)))===short
}
function withAlias(p,value){
 if(p.alternatives.some(a=>key(a.term)===key(value)))return p
 return {...p,alternatives:[...p.alternatives,{...alt(value),relationship:'Lexical equivalent',proximity:'Exact',direction:'Both'}]}
}

// Older batches included the parentheses in the head or in a separate
// element. Do not guess an occupational type for an unclassified suffix.
function unwrap(parts){
 const out=[]
 for(const p of parts){
  const groups=[...p.text.matchAll(groupPattern)]
  if(!groups.length){out.push(p);continue}
  let cursor=0
  function appendHead(raw){
   const text=raw.trim()
   if(!tokens(text).length)return
   const next=part(text,p.type)
   out.push(retype({...next,context:p.context,alternatives:p.alternatives.filter(a=>key(a.term)!==key(text))},next.type))
  }
  for(const m of groups){
   const value=m[1].trim()
   appendHead(p.text.slice(cursor,m.index))
   const prev=out.at(-1)
   if(abbreviation(prev?.text,value))out[out.length-1]=withAlias(prev,value)
   else if(!noise.test(value)&&p.text.trim()===m[0])appendHead(value)
   cursor=m.index+m[0].length
  }
  appendHead(p.text.slice(cursor))
 }
 return out.length?out:parts
}

export function parentheticals(title,parts){
 const groups=[...title.matchAll(groupPattern)]
 if(!groups.length)return []
 const offsets=[0],flat=[]
 for(const p of parts){
  flat.push(...tokens(p.text))
  offsets.push(flat.length)
 }
 const matches=(at,seq)=>seq.every((v,i)=>flat[at+i]===v)
 // Track possible offsets so identical words inside and outside a group
 // cannot make an omitted qualifier consume a required title word.
 let states=new Map([[0,[]]]),cursor=0
 for(const m of groups){
  const required=tokens(title.slice(cursor,m.index))
  const value=m[1].trim(),inside=tokens(value),next=new Map()
  for(const [at,prior] of states){
   if(!matches(at,required))continue
   const start=at+required.length
   for(const size of [0,inside.length]){
    if(size&&!matches(start,inside))continue
    const first=offsets.indexOf(start),end=offsets.indexOf(start+size)
    const alias=first>0&&end>=first&&abbreviation(parts[first-1].text,value)
    next.set(start+size,[...prior,{value,first,end,alias,kept:size>0}])
   }
  }
  states=next
  cursor=m.index+m[0].length
 }
 const rest=tokens(title.slice(cursor))
 const at=flat.length-rest.length
 return at>=0&&matches(at,rest)?states.get(at)??null:null
}

export function titlePattern(title,parts){
 const cleaned=cleanPattern(parts)
 if(!title.includes('('))return cleaned
 const groups=parentheticals(title,cleaned)
 if(!groups)return cleaned
 for(const {first,end,value,alias,kept} of groups.reverse()){
  if(alias)cleaned[first-1]=withAlias(cleaned[first-1],value)
  if(kept&&first>=0&&end>first&&(alias||noise.test(value))&&end-first<cleaned.length){
   cleaned.splice(first,end-first)
  }
 }
 return cleaned
}

export function setQualifier(parts,group,type){
 const {first,end,value}=group
 if(first<0||end<0||group.alias)throw Error('Split the surrounding expression first.')
 const result=parts.slice()
 const keep=type?vocabularyUnits(value).map(text=>part(text,type)):[]
 result.splice(first,end-first,...keep)
 if(!result.length)throw Error('Keep at least one title element.')
 return result
}

export function cleanPattern(parts){
 if(parts.some(p=>p.text.includes("(")))parts=unwrap(parts)
 const cleaned=[]
 for(let i=0;i<parts.length;i++){
  // A producer may already have separated "Trust", "&" and "Safety".
  const head=parts[i]
  const prefix=parts.slice(i,i+4).map(p=>p.text).join(' ')
  const phrase=prefix.match(protectedUnit)?.[0]
  if(phrase&&prefix.startsWith(phrase)&&phrase!==head.text){
   let span=head.text,j=i
   while(span.length<phrase.length&&j+1<parts.length)span+=' '+parts[++j].text
   if(span===phrase){
    cleaned.push(part(phrase,head.type))
    i=j
    continue
   }
  }
  cleaned.push(...cleanElement(head))
 }
 return cleaned.length?cleaned:parts
}

function sameContent(parts,title){
 const raw=words(parts.map(p=>p.text).join(' ')).join(' ')
 const source=words(title).join(' ')
 if(raw===source)return true
 if(source.includes("(")&&parentheticals(source,parts)?.length)return true
 // Ignore only structural separators. Preserve order and every meaningful word.
 return words(vocabularyUnits(source).join(' ')).join(' ')===
  words(vocabularyUnits(raw).join(' ')).join(' ')
}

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
 const ids=new Set(),review=b.kind==='review',published=b.kind==='approved'
 const titles=b.titles.map((t,i)=>{
  const msg='Check title '+(i+1)+' for invalid fields, duplicate IDs or missing words.'
  check(t&&id(t.id)&&!ids.has(t.id)&&string(t.title)&&t.title.trim(),msg)
  ids.add(t.id)
  function read(parts,edited){
   check(Array.isArray(parts)&&parts.length&&sameContent(parts,t.title),msg)
   return parts.map(p=>{
    check(string(p.text)&&p.text.trim()&&(typesFor(p).includes(p.type)||p.type==='Function')&&string(p.context??'')&&Array.isArray(p.alternatives??[]),msg)
    const e=part(p.text.trim(),p.type)
    check(e.structure===p.structure,msg)
    return {...e,context:p.context??'',alternatives:(p.alternatives??[]).map(a=>{
     const decision=edited?(published?'Accepted':a.decision):'Pending'
     const linkedFrom=edited&&a.linkedFrom
     if(linkedFrom)check(string(linkedFrom),msg)
     const validRelation=relationsFor(e).includes(a.relationship)||(edited&&a.relationship===''&&decision!=='Accepted')
     check(string(a.term)&&(edited||a.term.trim())&&validRelation&&distances.includes(a.proximity)&&directions.includes(a.direction)&&string(a.context??'')&&['Accepted','Rejected','Pending'].includes(decision),msg)
     check(a.contextDependent===undefined||typeof a.contextDependent==='boolean',msg)
     return {...(linkedFrom?{linkedFrom}:{}),term:a.term,relationship:a.relationship,proximity:a.proximity,direction:a.direction,context:a.context??'',...(a.contextDependent?{contextDependent:true}:{}),decision}
    })}
   })
  }
  const status=published?'Approved':review?t.status:'Pending'
  check(statuses.includes(status)&&string(t.notes??'',1000)&&string(t.reason??'',1000),msg)
  const row={id:t.id,title:t.title,original:read(review?t.original:t.elements,false),elements:read(t.elements,review||published),status,reason:t.reason||'',notes:t.notes||''}
  // Preserve the raw suggestions and any deliberate human edits.
  if(status==='Pending')row.elements=titlePattern(t.title,row.elements)
  for(const k of ['postings','employers'])if(Number.isSafeInteger(t[k])&&t[k]>=0)row[k]=t[k]
  if(status==='Approved')check(!validate(row)&&row.elements.every(e=>e.alternatives.every(a=>a.decision!=='Pending')),msg)
  return row
 })
 return {schemaVersion:1,kind:'review',name:b.name,batchId:b.batchId,titles}
}
export function approved(b){
 return {...b,kind:'approved',titles:b.titles.filter(t=>t.status==='Approved').map(({id,title,elements})=>({id,title,elements:elements.map(p=>({...p,alternatives:p.alternatives.filter(a=>a.decision==='Accepted').map(({linkedFrom,...a})=>a)}))}))}
}
export function compare(p,prior){
 const existing=prior.filter(e=>key(e.text)===key(p.text))
 if(!existing.length)return ['New']
 const same=existing.filter(e=>e.type===p.type&&e.structure===p.structure&&key(e.context)===key(p.context))
 if(!same.length)return ['Different context or type']
 const known=new Map()
 for(const a of same.flatMap(e=>e.alternatives)){
  const old=known.get(key(a.term))
  if(old&&['relationship','direction','proximity','context','contextDependent','decision'].some(k=>old[k]!==a[k]))return ['Conflict']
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
