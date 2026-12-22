import test from 'node:test'
import assert from 'node:assert/strict'
import {parseBatch,approved,part,alt,atomic,molecular} from './src/lib/vocabulary.js'
import {reviewQueue,pairConflicts,applyPair,pairIndex,prefill} from './src/lib/vocabularyPairs.js'

function make(id,from,to,type=molecular,direction='Both'){
 const p=part(from,type)
 p.alternatives=[{...alt(to),direction,context:'local '+id},alt('Unrelated')]
 return parseBatch({schemaVersion:1,name:id,batchId:id,titles:[{id,title:from,elements:[p]}]})
}
function first(b){return b.titles[0].elements[0].alternatives[0]}
function apply(all,delta){
 const b=all[0],t=b.titles[0],p=t.elements[0]
 return applyPair(all,b,t,p,first(b),delta)
}
test('one edit updates both orientations across saved batches and preserves notes and originals',()=>{
 const all=[make('a','Manager','Lead'),make('b','LEAD','manager'),make('c','Manager','Lead'),
  make('d','Lead','Manager',molecular,'One-way'),make('sample-01','Lead','Manager')]
 const {updated,count}=apply(all,{proximity:'Very close'})
 assert.equal(count,3)
 for(const b of updated.slice(0,3)){
  assert.equal(first(b).proximity,'Very close')
  assert.equal(first(b).linkedFrom,'a / a')
  assert.equal(first(b).context,'local '+b.batchId)
  assert.equal(b.titles[0].original[0].alternatives[0].proximity,'Close')
  assert.equal(b.titles[0].elements[0].alternatives[1].proximity,'Close')
  assert.deepEqual(parseBatch(b),b)
 }
 assert.equal(first(all[0]).proximity,'Close')
 assert.equal(updated[3],all[3])
 assert.equal(updated[4],all[4])
 const rejected=apply(updated,{decision:'Rejected'}).updated
 assert.equal(first(rejected[1]).decision,'Rejected')
 assert.equal(first(apply(rejected,{decision:'Accepted'}).updated[1]).decision,'Accepted')
})
test('approved exports prefill direct matches, leave conflicting links for an explicit edit',()=>{
 const prior=make('old','Customer Support','Customer Success','Organizational area')
 const saved=()=>parseBatch({...approved({...prior,titles:prior.titles.map(t=>({...t,status:'Approved',elements:t.elements.map(p=>({...p,alternatives:[{...first(prior),decision:'Accepted'}]}))}))})})
 const a=saved()
 assert.equal(a.titles[0].status,'Approved')
 assert.deepEqual(parseBatch(a),a)
 const pending=make('new','Customer Success','Customer Support','Organizational area')
 first(pending).proximity='Distant'
 const preview=prefill([a,pending])[1]
 assert.equal(first(preview).proximity,'Close')
 assert.equal(first(preview).decision,'Pending')
 const b=saved()
 b.batchId='other'
 first(b).proximity='Very close'
 const all=prefill([a,b,pending])
 assert.equal(first(all[2]).proximity,'Distant')
 assert.equal(pairIndex(all,a)(a.titles[0].elements[0],first(a)).choices.size,2)
 const {updated}=apply(all,{relationship:'Adjacent'})
 assert.equal(first(updated[1]).relationship,'Adjacent')
 assert.equal(updated[1].titles[0].status,'Approved')
 assert.equal(first(approved(updated[1])).linkedFrom,undefined)
 assert.equal(first(updated[2]).proximity,'Close')
})
test('never force an alternate title onto a molecular counterpart',()=>{
 const all=[make('a','Accountant','Auditor',atomic),make('b','Auditor','Accountant')]
 const result=apply(all,{relationship:'Alternate title'})
 assert.equal(result.skipped,1)
 assert.equal(result.updated[1],all[1])
 assert.equal(apply(all,{relationship:'Adjacent'}).count,2)
})

test('one-way differences are unflagged and allow distinct approvals',()=>{
 const a=make('older','Analyst','Specialist',molecular,'One-way')
 const b=make('newer','Analyst','Specialist',molecular,'One-way')
 const reverse=make('reverse','Specialist','Analyst',molecular,'One-way')
 for(const batch of [a,b,reverse]){
  batch.titles[0].status='Approved'
  batch.titles[0].elements[0].alternatives.forEach(x=>x.decision='Accepted')
 }
 first(a).proximity='Distant'
 const all=[a,b,reverse]
 const check=pairConflicts(all,b)
 assert.equal(check(b.titles[0].elements[0],first(b)).length,0)
 assert.equal(check(reverse.titles[0].elements[0],first(reverse)).length,0)
 assert.equal(prefill(all),all)
 assert.deepEqual(all.map(x=>first(approved(parseBatch(x))).proximity),['Distant','Close','Close'])
})
test('direction mismatch is visible without linking the one-way row',()=>{
 const a=make('old','Analyst','Specialist',molecular,'One-way')
 a.titles[0].status='Approved'
 a.titles[0].elements[0].alternatives.forEach(x=>x.decision='Accepted')
 const b=make('new','Specialist','Analyst')
 const all=[b,a]
 const warn=pairConflicts(all,b)
 assert.equal(warn(b.titles[0].elements[0],first(b)).length,1)
 assert.equal(apply(all,{proximity:'Moderate'}).updated[1],a)
 const sample=make('sample-01','Analyst','Specialist',molecular,'One-way')
 first(sample).proximity='Distant'
 assert.equal(pairConflicts([...all,sample],sample)(sample.titles[0].elements[0],first(sample)).length,0)
})

test('T004 and T009 flag each other according to the direction and label matrix',()=>{
 for(const left of ['One-way','Both'])for(const right of ['One-way','Both']){
  for(const differentRelation of [false,true])for(const differentProximity of [false,true]){
   const a=make('T004','Accountant','Controller',atomic,left)
   const b=make('T009','Controller','Accountant',atomic,right)
   const t=a.titles[0],u=b.titles[0]
   t.status='Approved'
   t.elements[0].alternatives.forEach(x=>x.decision='Accepted')
   if(differentRelation)first(b).relationship='Hierarchical'
   if(differentProximity)first(b).proximity='Distant'
   const expected=left!==right||(left==='Both'&&(differentRelation||differentProximity))
   a.titles.push(u)
   const warnings=pairConflicts([a],a)
   for(const [current,other] of [[t,u],[u,t]]){
    const p=current.elements[0]
    const found=warnings(p,p.alternatives[0])
    assert.deepEqual(found.map(x=>x.from),expected?['T004 / '+other.id]:[])
   }
  }
 }
})
test('flags clear on both pending records when the directions agree',()=>{
 const a=make('T004','Accountant','Controller',atomic,'One-way')
 const b=make('T009','Controller','Accountant',atomic,'Both')
 const all=[a,b]
 const counts=()=>all.map(batch=>pairConflicts(all,batch)(batch.titles[0].elements[0],first(batch)).length)
 assert.deepEqual(counts(),[1,1])
 first(b).direction='One-way'
 first(b).proximity='Distant'
 assert.deepEqual(counts(),[0,0])
 first(a).direction=first(b).direction='Both'
 first(a).proximity=first(b).proximity
 first(a).decision='Rejected'
 assert.deepEqual(counts(),[0,0])
})

test('all records with conflicts enter Flagged until their last conflict clears',()=>{
 const a=make('T004','Accountant','Controller',atomic,'One-way')
 const b=make('T009','Controller','Accountant',atomic,'Both')
 const c=make('other','Accountant','Controller',atomic,'One-way')
 const manual=make('manual','Lead','Manager')
 const normal=make('normal','Recruiter','Headhunter')
 const all=[a,b,c,manual,normal]
 const titles=all.map(x=>x.titles[0])
 titles[0].status='Approved'
 titles[3].status='Flagged'
 const get=()=>reviewQueue(titles,pairConflicts(all,a))
 const q=get()
 assert.deepEqual(q.flagged,titles.slice(0,4))
 assert.equal(q.next(titles[0],'Flagged',q.flagged),titles[1])
 assert.equal(q.next(titles[0],'All',titles),titles[4])
 first(a).direction='Both'
 assert.equal(get().conflicts.size,3)
 first(c).direction='Both'
 assert.deepEqual(get().flagged,[titles[3]])
 assert.equal(get().status(titles[0]),'Approved')
 assert.equal(get().status(titles[1]),'Pending')
 assert.equal(apply([manual],{proximity:'Moderate'}).updated[0].titles[0].status,'Flagged')
})
