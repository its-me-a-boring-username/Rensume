import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewTerms, terminologyInput } from './src/lib/terminology.js'
import { exportText, terminologyText } from './src/lib/roleExport.js'

const sample='Confidential text. Worked in customer\nsupport with Jira and KYC checks. Paid customers.'
const entry={term:'customer support',category:'Operations',specificity:'Moderate',linguistic:['Customer Support'],
  occupational:[{term:'Customer Success',context:'Ticket resolution only'},{term:'Sales',context:''}]}

test('source verification preserves phrases and rejects unsupported terms, substrings and duplicate terms',()=>{
  const result=reviewTerms(sample,[entry,{...entry,term:'Customer Support'},{...entry,term:'Zendesk'},
    {...entry,term:'AI'},{...entry,term:'Jira',specificity:'Expert'}])
  assert.equal(result.length,1)
  assert.equal(result[0].term,'customer support')
  assert.match(result[0].evidence.before,/Worked in /)
  assert.match(result[0].evidence.after,/with Jira/)
  assert.deepEqual(result[0].linguistic,[])
  assert.deepEqual(result[0].occupational,[entry.occupational[0]])
})

test('taxonomy context does not create terms and punctuation in product names stays literal',()=>{
  const input=terminologyInput('C++ and Jira. test@example.com https://example.com/AML',{
    functions:[{name:'Contributor'}],industries:[{name:'Banking'}],knowledge_areas:[],tools:['Python'],credentials:[],
  })
  assert.deepEqual(input.context.industries,['Banking'])
  assert.doesNotMatch(input.resume,/example/)
  const result=reviewTerms(input.resume,['C++','AML','Python','Banking'].map(term=>({...entry,term})))
  assert.deepEqual(result.map(row=>row.term),['C++'])
})

test('listed tools fill omissions only with textual evidence and preserve original classifications',()=>{
  const terms=reviewTerms('Jira, Python',[{...entry,term:'Jira'}],['Jira','Python','Zendesk'])
  assert.equal(terms.length,2)
  assert.equal(terms.find(t=>t.term==='Jira').specificity,'Moderate')
  assert.equal(terms.find(t=>t.term==='Python').category,'Tools and platforms')
})

test('review and results exports omit excerpts while keeping conditional equivalents separate',()=>{
  const terminology=reviewTerms(sample,[entry,{...entry,term:'KYC',linguistic:['Know Your Customer'],occupational:[]}])
  const report={input:{titles:'Analyst'},jobs:[],snapshot:{unavailable:[],generated:'today'}}
  const full=exportText({...report,terminology})
  assert.ok(full.endsWith(terminologyText(terminology)))
  assert.match(full,/Know Your Customer/)
  assert.match(full,/Customer Success \(Ticket resolution only\)/)
  assert.doesNotMatch(full,/Confidential text/)
  assert.doesNotMatch(exportText(report),/Resume terminology/)
})
