import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPlan, titleRoles, selectTitles, types, compileTitles } from './src/lib/titlePlan.js'
import { filterJobs } from './src/lib/stapply.js'
import { rank } from './src/lib/roleFinder.js'

const components = [
  ['GenAI Data Analyst III','III','Data Analyst','GenAI'],
  ['Program Lead, Voice Of The Customer','','Program Lead','Voice Of The Customer'],
  ['Senior Analyst, Voice Of The Customer','Senior','Analyst','Voice Of The Customer'],
  ['Senior Analyst, Executive Escalations','Senior','Analyst','Executive Escalations'],
  ['Analyst II, Formal Complaints','II','Analyst','Formal Complaints'],
  ['Support Analyst, Compliance','','Support Analyst','Compliance'],
  ['Trust and Safety Analyst','','Analyst','Trust and Safety'],
  ['Customer Relations Agent','','Agent','Customer Relations'],
]
const roles = components.map(([title],role_index)=>({role_index,title,functions:['Contributor']}))
const rows = components.map(([,seniority,designation,specialization],role_index)=>
  ({role_index,seniority,designation,specialization}))
Object.assign(rows[3],{synonyms:['Executive Complaints'],alternatives:['Specialist'],
  general:'Escalations',equivalent:['Executive Customer Relations Specialist'],
  adjacent:['Customer Advocacy Specialist','Escalations Manager'],
  transferable:['Risk Operations Analyst','Attorney'],broad:['Analyst'],compatible:[1]})
rows[2].adjacent=['Customer Advocacy Specialist']
const plan = buildPlan(roles,rows)
const find = title=>plan.entries.find(e=>e.title===title)

test('all eight original titles remain intact and all relationships are searchable',()=>{
  assert.deepEqual(plan.sources.map(r=>r.title),roles.map(r=>r.title))
  assert.equal(selectTitles(plan,['Exact']).length,8)
  for (const type of types) assert.ok(selectTitles(plan,[type]).length,type)
  assert.ok(find('Formal Complaints Analyst'))
  assert.ok(find('GenAI Data Analyst'))
  assert.ok(!plan.entries.some(e=>/\bII{1,2}\b/.test(e.title)))
  assert.ok(find('Senior Executive Complaints Specialist'))
  assert.ok(!find('Senior Specialist Executive Complaints'))
  for (const type of ['Individual term','Broad function level'])
    assert.ok(selectTitles(plan,[type]).some(entry=>entry.title.toLowerCase()==='analyst'))
  assert.ok(find('Escalations Analyst'))
  assert.equal(find('Customer Advocacy Specialist').origins.length,2)
  assert.deepEqual(find('Executive Escalations Program Lead').origins,[{role:3,levelRole:1,type:'Adjacent'}])
  assert.ok(!find('Escalations Manager') && !find('Attorney'))
  assert.ok(!find('GenAI Agent'))
})

test('skipped dates do not shift function labels or invent cross-role evidence',()=>{
  const mapped = titleRoles([{title:'Old',flagged:true,months:1},{title:'New',months:2}],
    [{role_index:0,functions:[{name:'contributor'},{name:'Unknown'}]}],['Contributor'])
  assert.deepEqual(mapped.map(r=>r.functions),[[],['Contributor']])
  const missing = buildPlan(roles.map(r=>({...r,functions:[]})),rows)
  assert.ok(!missing.entries.some(e=>e.title==='Executive Escalations Program Lead'))
  assert.equal(selectTitles(buildPlan(roles),['Exact']).length,8)
})

test('exact means a full normalized title, never a comma fragment',()=>{
  const matches = compileTitles(selectTitles(plan,['Exact']))
  assert.equal(matches('Senior Analyst').length,0)
  assert.equal(matches('Executive Escalations').length,0)
  assert.equal(matches('Senior Analyst – Executive Escalations').length,1)
  assert.equal(matches('Trust & Safety Analyst').length,1)
  for (const title of ['Analyst III, Formal Complaints','Formal Complaints Analyst 2',
    'GenAI Data Analyst','Senior Executive Escalations Analyst','Executive Escalations Analyst, Senior'])
    assert.equal(matches(title).length,1,title)
})

test('stricter alternatives, rank and narrower specializations',()=>{
  const sample = structuredClone(rows)
  Object.assign(sample[0],{alternatives:['Data Scientist'],general:'AI Systems'})
  Object.assign(sample[1],{alternatives:['Program Director'],general:'Customer Experience Programs'})
  sample[3].general='Customer Escalations Management'
  sample[6].synonyms=['Content Moderation']
  const result = buildPlan(roles,sample)
  assert.ok(!result.entries.some(e=>/Director|AI Systems|Escalations Management/i.test(e.title)))
  for (const name of ['Data Scientist','Content Moderation Analyst'])
    assert.deepEqual(result.entries.find(e=>e.title===name).origins.map(o=>o.type),['Adjacent'])
})

test('role synonyms and whole titles use canonical order while matching employer wording',()=>{
  const result=buildPlan([roles[3]],[{...rows[3],alternatives:['Senior Research Analyst'],
    equivalent:['Senior Analyst, Customer Advocacy']}])
  assert.ok(result.entries.some(e=>e.title==='Senior Executive Escalations Research Analyst'))
  assert.ok(!result.entries.some(e=>/Escalations Senior|Analyst,/.test(e.title)))
  const match=compileTitles(selectTitles(result,['Functionally equivalent']))
  assert.equal(match('Senior Analyst, Customer Advocacy')[0].title,'Senior Customer Advocacy Analyst')
})

test('grades drop without changing product numbers or descriptive seniority',()=>{
  const titles=['Software Engineer 2','Senior Software Engineer','Microsoft 365 Analyst','SOC II']
  const result=buildPlan(titles.map((title,role_index)=>({title,role_index,functions:[]})))
  assert.deepEqual(selectTitles(result,['Exact']).map(e=>e.title),['Software Engineer',...titles.slice(1)])
})

test('the same categories reach snapshot filtering and client-side matches',()=>{
  const criteria = {titles:'',searchTitles:selectTitles(plan,['Adjacent']),excluded:'',hours:0,location:'',skills:''}
  const jobs = ['Analyst','Executive Escalations Program Lead','Executive Escalations Program Leader']
    .map((title,id)=>({title,id,posted:0,text:'',source:'stapply'}))
  assert.deepEqual(filterJobs(jobs,criteria),[jobs[1]])
  const found = rank(jobs,{functions:[],knowledge_areas:[],industries:[]},criteria)
  assert.equal(found.length,1)
  assert.deepEqual(found[0].matchTypes,['Adjacent'])
  assert.equal(found[0].origins[0].levelRole,1)
})
