import test from 'node:test'
import assert from 'node:assert/strict'
import { createDownload, exportText, remainingPages } from './src/lib/roleExport.js'
import { rank } from './src/lib/roleFinder.js'
import { selectTitles,types } from './src/lib/titlePlan.js'

const snapshot={loaded:1,total:3,unavailable:[],generated:'2026-12-17'}
const plan={sources:[{role_index:0,title:'Support Analyst, Compliance'},{role_index:1,title:'Program Lead'}]}
const origin=(type,levelRole=0)=>({type,role:0,levelRole})
const input={location:'',excluded:'',skills:'Jira',titles:'',searchTitles:[
  {title:'Compliance Analyst',origins:[origin('Exact'),origin('Adjacent',1)]},
  {title:'Analyst',origins:[origin('Generalized'),origin('Generalized',1)]},
  {title:'Jira',origins:[origin('Individual term')]},
]}
const card={functions:[],knowledge_areas:[],industries:[]}

test('repeat downloads get distinct UUIDs shared by filename and header',()=>{
  const report={input,plan,jobs:[],snapshot}
  const first=createDownload(report)
  const second=createDownload(report)
  assert.notEqual(first.filename,second.filename)
  for (const {filename,text} of [first,second]) {
    const id=text.match(/^Download ID\t([a-f0-9-]{36})$/m)?.[1]
    assert.ok(id && filename.endsWith('-'+id+'.txt'))
    assert.equal(text.replace('Download ID\t'+id+'\n',''),exportText(report))
  }
})

test('report preserves zeroes and overlap without attributing skill hits or leaking text',()=>{
  const job={id:'1',title:'Junior Compliance Analyst',source:'stapply',company:'Example',
    text:'Jira private description',url:'https://example.org/job'}
  const jobs=rank([job,{...job,source:'google'}],card,input)
  const result=exportText({input,snapshot,plan,jobs})
  assert.match(result,/^1 combined jobs/)
  assert.match(result,/Exact\tCompliance Analyst\tSupport Analyst, Compliance\t0\t/)
  assert.match(result,/Adjacent\tCompliance Analyst\tSupport Analyst, Compliance \+ Program Lead\t1\t1/)
  assert.match(result,/Generalized\tAnalyst\t.*\t1\t1/)
  assert.match(result,/Individual term\tJira\t.*\t0\t/)
  assert.equal(result.split(job.url).length,2)
  assert.doesNotMatch(result,/private description/)
})

test('exports identify the selected posting window',()=>{
  const report={input,plan,jobs:[],snapshot}
  for (const [hours,label] of [[0,'All time'],[24,'1 day'],[720,'30 days']])
    assert.ok(exportText({...report,hours}).includes('Stapply posting window\t'+label+'\n'))
})

test('manual and empty searches export with missing boards disclosed',()=>{
  const result=exportText({input:{titles:'Operations Manager'},jobs:[],snapshot:{...snapshot,unavailable:['ashby']}})
  assert.match(result,/Unavailable sources\tashby/)
  assert.match(result,/Manual\tOperations Manager\t\t0/)
})

test('individual selections affect both discovery and export while preserving other groups',()=>{
  const entries=input.searchTitles
  const selection=Object.fromEntries(types.map(type=>[type,new Set()]))
  selection.Adjacent.add('Compliance Analyst')
  const selected=selectTitles({entries},types,selection)
  assert.equal(selected.length,1)
  assert.equal(selected[0].exact,false)
  const criteria={...input,searchTitles:selected}
  const jobs=rank(['Junior Compliance Analyst','Data Analyst'].map((title,id)=>({id,title,text:''})),card,criteria)
  assert.equal(jobs.length,1)
  const report=exportText({input:criteria,plan,jobs,snapshot})
  assert.match(report,/Adjacent\tCompliance Analyst/)
  assert.doesNotMatch(report,/Exact|Generalized|Data Analyst/)
  selection.Exact.add('Compliance Analyst')
  assert.equal(selectTitles({entries},types,selection).length,1)
  selection.Adjacent.clear()
  assert.equal(selectTitles({entries},types,selection)[0].exact,true)
  selection.Exact.clear()
  assert.deepEqual(selectTitles({entries},types,selection),[])
})

test('loads only remaining pages and rejects changed or incomplete snapshots',async()=>{
  assert.deepEqual(await remainingPages(snapshot,async offset=>({...snapshot,rows:[offset]})),[1,2])
  for (const change of [{generated:'different'},{version:'changed'},{total:2},{unavailable:['rippling']},{rows:[]}])
    await assert.rejects(remainingPages(snapshot,async()=>({...snapshot,rows:[1],...change})),/Run the search again/)
})

test('exports track board versions even when the daily index lags',async()=>{
  const first={...snapshot,version:'v1'}
  await assert.rejects(remainingPages(first,async()=>({...first,version:'v2',rows:[1,2]})),/Run the search again/)
  assert.deepEqual(await remainingPages(first,async()=>({...first,generated:'new index',rows:[1,2]})),[1,2])
})
