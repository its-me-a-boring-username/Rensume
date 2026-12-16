import test from 'node:test'
import assert from 'node:assert/strict'
import handler from './api/role-finder.js'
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
