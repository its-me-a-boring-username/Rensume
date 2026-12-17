import test from 'node:test'
import assert from 'node:assert/strict'
import { handler } from './api/role-finder.js'
import { filterJobs } from './src/lib/stapply.js'

test('Stapply matches a whole title word, filters dates and deadlines, then sorts newest first',()=>{
  const now = Date.parse('2026-12-16T12:00:00Z')
  const hour = 3600000
  const job = {id:'ashby:example:a',title:'Senior Operations Manager',location:'Remote · US',posted:now-hour}
  const rows = [
    {...job,posted:now-25*hour}, {...job,posted:0}, {...job,posted:now+hour},
    {...job,title:'Operations Managerial Assistant'}, {...job,deadline:now-1},
    {...job,id:'ashby:example:b',title:'Sales Manager'}, {...job,id:'ashby:example:c',location:'Boston'}, job,
  ]
  const criteria = {titles:'manager',hours:24,location:'remote',excluded:'sales'}
  assert.deepEqual(filterJobs(rows,criteria,now),[job])
  assert.deepEqual(filterJobs(rows,{...criteria,hours:0},now),[job,rows[0],rows[1]])
  assert.equal(filterJobs(rows,{...criteria,location:'',excluded:''},now).length,3)
})

test('custom day windows include the cutoff and exclude older postings',()=>{
  const now=Date.parse('2026-12-17T16:00:00Z')
  for (const days of [1,7,8,14,30,90]) {
    const cutoff=now-days*86400000
    const job={id:'a',title:'Analyst',posted:cutoff}
    const criteria={titles:'analyst',location:'',excluded:'',hours:days*24}
    assert.deepEqual(filterJobs([job,{...job,posted:cutoff-1}],criteria,now),[job])
  }
})

test('admin search accepts whole days or all time and rejects malformed windows',async t=>{
  t.mock.method(globalThis,'fetch',async url=>String(url).includes('/auth/v1/user')
    ? Response.json({email:'onnalisak@gmail.com',email_confirmed_at:'today'})
    : new Response(null,{status:503}))
  for (const hours of [0,24,168,336,720,2160,-24,1,25,24.5,'720',null]) {
    const req=new Request('https://example.com',{method:'POST',headers:{authorization:'Bearer test'},
      body:JSON.stringify({provider:'stapply',titles:'analyst',location:'',excluded:'',offset:0,hours})})
    // Valid requests reach the mocked offline snapshot service.
    assert.equal((await handler(req)).status,[0,24,168,336,720,2160].includes(hours)?503:400)
  }
})

test('Stapply and Google sightings merge under a single ATS job',()=>{
  const job = {id:'ashby:acme:abc',source:'stapply',title:'Payments Specialist',text:'Operations',location:'Remote'}
  const input = {titles:'payments analyst',skills:'',location:'remote',excluded:'',hours:0}
  const found = filterJobs([{...job,posted:0}],input)
  assert.equal(found.length,1)
  const ranked = rank([...found,{...job,source:'google'}],{functions:[],knowledge_areas:[],industries:[]},input)
  assert.equal(ranked.length,1)
  assert.deepEqual([...ranked[0].sources],['stapply','google'])
})
import { defaults, posting, rank, queryFor } from './src/lib/roleFinder.js'

test('only verified admin may access feeds',async t=>{
  const req = new Request('https://example.com',{headers:{authorization:'Bearer test'}})
  assert.equal((await handler(new Request(req.url))).status,401)
  let user = {email:'other@example.org',email_confirmed_at:'today'}
  t.mock.method(globalThis,'fetch',async ()=>Response.json(user))
  assert.equal((await handler(req)).status,403)
  user = {email:'onnalisak@gmail.com'}
  assert.equal((await handler(req)).status,403)
  user.email_confirmed_at = 'today'
  assert.equal((await handler(req)).status,200)
  const bad = new Request(req,{method:'POST',body:JSON.stringify({query:'test',feeds:['https://example.org']})})
  assert.equal((await handler(bad)).status,400)
})

test('posting identifiers',()=>{
  assert.equal(posting('https://ats.rippling.com/en-GB/example/jobs/abc?x=1').id,'rippling:example:abc')
  assert.equal(posting('https://example.wd1.myworkdayjobs.com/en-US/site/job/City/Analyst_R-123').id,'workday:example:r-123')
  assert.equal(posting('https://jobs.ashbyhq.com.fake.org/test/12345678'),undefined)
})

test('source overlap, title expansion, classifier labels and exclusions',()=>{
  const card = {titles:['Fraud Analyst'],tools:['SQL'],functions:[{name:'People Manager'}],
    knowledge_areas:[{name:'Accounting'}], industries:[{name:'Banking'}]}
  const input = defaults(card,'fraud')
  assert.match(queryFor(input),/fraud specialist/)
  const url = 'https://jobs.ashbyhq.com/example/12345678'
  const job = {...posting(url),title:'Fraud Specialist',text:'Remote SQL banking accounting people manager',source:'bing',seen:1}
  const rows = rank([job,{...job,...posting(url+'?tracking=1'),source:'google'},
    {...job,id:'2',title:'Fraud Attorney'}],card,input)
  assert.equal(rows.length,1)
  assert.equal(rows[0].sources.size,2)
  assert.deepEqual(rows[0].reasons.slice(-3),['People Manager','Accounting','Banking'])
})
