import {parseBatch} from './vocabulary.js'

// Keep unsynced edits between reloads. Compare revisions before replacing a cloud copy.
export async function openReviews(client,uid,notify){
 const prefix='rensume:vocab:1:'+uid+':'
 const records=new Map(),busy=new Set(),timers=new Map()
 const table=()=>client.from('vocabulary_batches')
 let online=false
 function backup(r){
  try{
   localStorage.setItem(prefix+r.document.batchId,JSON.stringify(r))
   return true
  }catch{return false}
 }
 function status(r,message){notify(r.document.batchId,message)}
 function queue(r){
  const id=r.document.batchId
  clearTimeout(timers.get(id))
  const saved=backup(r)
  status(r,!saved?'Backup unavailable · export now':online?'Syncing…':'Browser only · cloud unavailable')
  if(online)timers.set(id,setTimeout(()=>sync(id),500))
 }
 async function sync(id){
  if(busy.has(id))return
  busy.add(id)
  const r=records.get(id)
  const {document,revision,base}=r
  try{
   const q=base?table().update({document,revision}).eq('owner_id',uid).eq('batch_id',id).eq('revision',base)
    :table().insert({owner_id:uid,batch_id:id,document,revision})
   const {data,error}=await q.select('revision')
   if(error||!data?.length){
    status(r,error&&error.code!=='23505'?'Sync failed · export or reload':'Version conflict · export before reloading')
    return
   }
   const next=records.get(id)
   next.base=revision
   if(next.revision===revision){
    backup(next)
    status(next,'Saved to Supabase')
   }else queue(next)
  }catch{status(r,'Sync failed · export or reload')}
  finally{busy.delete(id)}
 }
 for(let i=0;i<localStorage.length;i++){
  const k=localStorage.key(i)
  if(!k.startsWith(prefix))continue
  const r=JSON.parse(localStorage.getItem(k))
  r.document=parseBatch(r.document)
  records.set(r.document.batchId,r)
 }
 try{
  const {data,error,count}=await table().select('batch_id,revision,document',{count:'exact'}).eq('owner_id',uid)
  if(!error){
   // Drop stale, fully synced copies removed from another browser. Keep local edits.
   const remoteIds=new Set(data.map(row=>row.batch_id))
   for(const [id,r] of records){
    if(count===data.length&&r.base===r.revision&&!remoteIds.has(id)){
     localStorage.removeItem(prefix+id)
     records.delete(id)
    }
   }
   for(const row of data){
    const local=records.get(row.batch_id)
    if(local&&local.base!==local.revision&&local.revision!==row.revision)continue
    const record={base:row.revision,revision:row.revision,document:parseBatch(row.document)}
    records.set(row.batch_id,record)
    backup(record)
   }
   online=true
  }
 }catch{online=false}
 for(const r of records.values()){
  if(r.base!==r.revision)queue(r)
  else status(r,online?'Saved to Supabase':'Browser only · cloud unavailable')
 }
 async function remove(id){
  const r=records.get(id)
  if(!r)throw Error('Batch unavailable. Reload Vocabulary.')
  if(busy.has(id))throw Error('This batch is syncing. Try removing it again when the save finishes.')
  if(r.base&&!online)throw Error('Reconnect and reload Vocabulary to remove this synced batch.')
  function checkLocal(){
   const current=JSON.parse(localStorage.getItem(prefix+id))
   if(current&&current.revision!==r.revision)throw Error('This batch changed in another tab. Reload before removing it.')
  }
  checkLocal()
  busy.add(id)
  clearTimeout(timers.get(id))
  timers.delete(id)
  try{
   if(r.base){
    const {data,error}=await table().delete().eq('owner_id',uid).eq('batch_id',id).eq('revision',r.base).select('batch_id')
    if(error)throw Error('Could not remove the cloud copy. Check your connection and delete permissions.')
    if(!data?.length)throw Error('Cloud copy changed or unavailable. Reload before removing it.')
    checkLocal()
   }
   localStorage.removeItem(prefix+id)
   records.delete(id)
  }catch(error){
   status(r,'Removal failed · export before reloading')
   throw error
  }finally{busy.delete(id)}
 }
 return {batches:[...records.values()].map(r=>r.document),remove,save(document){
  const r={document,revision:crypto.randomUUID(),base:records.get(document.batchId)?.base||null}
  records.set(document.batchId,r)
  queue(r)
 }}
}
