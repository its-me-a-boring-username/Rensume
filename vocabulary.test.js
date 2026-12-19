import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseBatch,reshape,compare,approved,validate} from './src/lib/vocabulary.js'
import {openReviews} from './src/lib/vocabularyStore.js'
const sample=JSON.parse(readFileSync('src/lib/vocabulary-sample.json','utf8'))
test('import, split, merge and restore preserve source and invalidate stale alternatives',()=>{
 const b=parseBatch(sample),t=b.titles[0]
 const split=reshape(t.elements,1,1)
 assert.deepEqual(split.map(x=>x.text),['Senior','Customer','Support','Data Analyst'])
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
