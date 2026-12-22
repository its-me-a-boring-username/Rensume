import test from 'node:test'
import assert from 'node:assert/strict'
import {parseBatch,approved,part,alt,atomic,molecular} from './src/lib/vocabulary.js'
import {applyPair,pairIndex,prefill} from './src/lib/vocabularyPairs.js'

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
