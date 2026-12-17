// src/lib/classifier.js
import { titleRoles, titlePrompt, buildPlan } from './titlePlan.js'
import { terminologyInput, terminologyPrompt, reviewTerms } from './terminology.js'
// Rensume live classifier.
// Flow: extract roles -> classify role-level labels/evidence -> deterministic month aggregation in code.

import { fetchTaxonomy, formatKAList, formatIndustryList, formatFunctionLevels } from './taxonomy.js'

const MAX_EVIDENCE_SNIPPETS_PER_LABEL    = 2
const MAX_FUNCTION_EVIDENCE_SNIPPETS     = 3
const MAX_EVIDENCE_CHARS                 = 120
const MAX_INDUSTRY_EVIDENCE_LINES        = 3
const MAX_INDUSTRY_EVIDENCE_CHARS        = 80
const MAX_INDUSTRIES_RETURNED            = 3
const MAX_KNOWLEDGE_AREAS_RETURNED       = 5

const PEOPLE_MANAGER_DEFINITION =
  'Manages people who execute defined processes. This includes guiding or directing the work of other employees, contractors, and BPOs (business process outsourcing partners) who may or may not be direct reports'


// --- Prompts ---------------------------------------------------------------

function buildExtractSystem() {
  return `You are a resume parser for Rensume. Extract roles, tools, and credentials, then return ONLY valid JSON.

Return this exact structure:
{
  "roles": [{"title":"","employer":"","start_raw":"","end_raw":"","text":""}],
  "tools": ["tool name"],
  "credentials": [{"type":"Degree|Certification|License","name":"","institution":"","year":""}]
}

Rules:
- roles: extract every professional role. Copy start_raw and end_raw exactly as written. Keep each role separate. Include all bullet points in "text". If end date is missing but role appears current, set end_raw to "Present".
- tools: extract ONLY items explicitly listed in a dedicated Tools, Skills, or Software section. Do NOT infer tools or methods from role descriptions. If no tools section exists, return [].
- credentials: extract degrees, certifications, and licenses from Education or Credentials sections only. Do not infer from role descriptions.
- No markdown, no backticks, no commentary.`
}

function buildSharedSystem(functionLevels, industries) {
  return `///TASK DESCRIPTION///
You are a resume taxonomy classifier for Rensume.
You will receive parsed role data. Classify labels per role and provide evidence.

Return ONLY valid JSON. No markdown, no preamble, no backticks.

///CRITICAL RULES///
- Use only the provided parsed role data.
- For each role_index, assign zero or more function labels and zero or more industry labels.
- Function levels are independent. Do not infer a higher level by combining two lower-level signals.
- Do not assign Strategic Manager or Strategic Executive unless the role text explicitly mentions direct reports. Broad scope of responsibility alone is not sufficient. Managing workstreams is not the same as managing people and teams.
- Use exact label names from the provided lists.
- Evidence should be a concise independent clause in third person past tense (e.g. 'built' not 'builds'), paraphrased from the role text. The original meaning must be preserved. Resolve vague references (e.g. 'this workflow', 'our team') using specific terms from the role text. Do not fabricate outcomes not stated in the role text. Hard limit: 120 characters per snippet — when cutting for length, remove section headers, first-person subjects, possessives, quantifiers with no semantic value (e.g. 'both'), redundant adjectives, and trailing context that restates something already implied. When a source bullet has two clauses joined by 'and' or ';': keep the second only if it names a distinct activity, outcome, or framework — cut it if it merely explains, qualifies, or elaborates the first. Preserve specific metrics, named programs or frameworks, action verbs that convey the nature of the work, and any noun or phrase that establishes why the activity belongs to this label (e.g. 'advisory group', 'to senior leadership').
- Paraphrasing examples: 'trained BPOs on this workflow to expand capacity' → 'Trained BPOs on complaints screening workflow to expand team capacity' (68 chars) | 'I led the national small claims strategy, achieving a defense success rate of over 90% across cases filed against us' → 'Led national small claims strategy and achieved a defense success rate of over 90%' (82 chars) | 'System Architecture & Development: Spearheaded end-to-end development and launch of a data analytics SaaS platform for Instagram influencers, enabling engagement trend prediction and content ROI analysis' → 'Spearheaded development and launch of an analytics platform for Instagram enabling trend prediction and content ROI' (115 chars) | 'investigated complaints identified by legal as high risk and likely to result in future litigation' → 'Investigated complaints identified by legal as high risk' (56 chars) — second clause cut: litigation implied by high risk
- For industry evidence: describe the employer's business sector only. Do not reference specific roles, programs, or projects. Write '[Company], a [descriptor, noun]' — no prefix. Maximum 80 characters per snippet.
- Use single quotes inside evidence strings.

Function levels list:
${formatFunctionLevels(functionLevels)}

Industry list (exact NAICS sector names):
${formatIndustryList(industries)}

Respond ONLY with this exact JSON structure:
{
  "summary": "one plain sentence, max 175 chars",
  "strengths": "1-2 sentences highlighting differentiators",
  "role_assignments": [
    {
      "role_index": 0,
      "functions": [{"name": "", "evidence": ""}],
      "industries": [{"name": "", "evidence": ""}]
    }
  ]
}`
}

function buildKnowledgeAreaSystem(knowledgeAreas) {
  return `///TASK DESCRIPTION///
You are a resume taxonomy classifier for Rensume.
You will receive parsed role data. Classify Knowledge Areas per role using SOC 2018 minor group names.

Return ONLY valid JSON. No markdown, no preamble, no backticks.

///CRITICAL RULES///
- Use only the provided parsed role data.
- For each role_index, assign zero or more knowledge area labels.
- Use exact names from the provided list.
- Evidence should be a concise independent clause in third person past tense (e.g. 'built' not 'builds'), paraphrased from the role text. The original meaning must be preserved. Resolve vague references (e.g. 'this workflow', 'our team') using specific terms from the role text. Do not fabricate outcomes not stated in the role text. Hard limit: 120 characters per snippet — when cutting for length, remove section headers, first-person subjects, possessives, quantifiers with no semantic value (e.g. 'both'), redundant adjectives, and trailing context that restates something already implied. When a source bullet has two clauses joined by 'and' or ';': keep the second only if it names a distinct activity, outcome, or framework — cut it if it merely explains, qualifies, or elaborates the first. Preserve specific metrics, named programs or frameworks, action verbs that convey the nature of the work, and any noun or phrase that establishes why the activity belongs to this label.
- Before writing evidence for a label, verify the activity described genuinely falls within that knowledge area's occupational domain — not just its subject matter or thematic context.
- Keep coverage broad but precise; avoid collapsing distinct domains.

Allowed knowledge area names (exact):
${formatKAList(knowledgeAreas)}

Respond ONLY with this exact JSON:
{
  "role_assignments": [
    {
      "role_index": 0,
      "knowledge_areas": [{"name": "", "evidence": ""}]
    }
  ]
}`
}

// --- Helpers ---------------------------------------------------------------

function monthsToYears(months) {
  return Math.round((Number(months) / 12) * 10) / 10
}

function convertMonthsToYears(items) {
  if (!items?.length) return items
  return items.map(i => ({ ...i, years: monthsToYears(i.months) }))
}

export function getSeniorityLabel(functionName, years) {
  const n = Number(years) || 0
  let band
  if (n < 2)      band = 'Junior'
  else if (n < 5) band = 'Experienced'
  else if (n < 8) band = 'Senior'
  else            band = 'Mature'
  return `${band} ${functionName}`
}

const PRESENT_PATTERNS = [
  /^present$/i, /^current$/i, /^now$/i, /^ongoing$/i,
  /^today$/i, /^till\s+date$/i, /^to\s+date$/i,
  /^-+$/i, /^–+$/i, /^—+$/i,
]

const MONTH_NAMES = {
  jan:0,january:0,feb:1,february:1,mar:2,march:2,apr:3,april:3,may:4,
  jun:5,june:5,jul:6,july:6,aug:7,august:7,sep:8,sept:8,september:8,
  oct:9,october:9,nov:10,november:10,dec:11,december:11,
}

function lastDay(year, month) { return new Date(year, month + 1, 0).getDate() }

function parseRawDate(raw) {
  if (raw === null || raw === undefined || raw.toString().trim() === '') return { type: 'null' }
  const cleaned = raw.toString().trim().replace(/^(to|through|until|–|-)\s*/i, '').trim()
  for (const p of PRESENT_PATTERNS) if (p.test(cleaned)) return { type: 'present' }

  const mny = cleaned.match(/^([a-z]+)\.?\s+(\d{4})$/i)
  if (mny) {
    const month = MONTH_NAMES[mny[1].toLowerCase()]
    const year = parseInt(mny[2], 10)
    if (month !== undefined && !Number.isNaN(year)) return { type: 'date', year, month }
  }

  const iso = cleaned.match(/^(\d{4})[-/](\d{1,2})$/)
  if (iso) {
    const year = parseInt(iso[1], 10)
    const month = parseInt(iso[2], 10) - 1
    if (month >= 0 && month <= 11) return { type: 'date', year, month }
  }

  const msy = cleaned.match(/^(\d{1,2})\/(\d{4})$/)
  if (msy) {
    const month = parseInt(msy[1], 10) - 1
    const year = parseInt(msy[2], 10)
    if (month >= 0 && month <= 11) return { type: 'date', year, month }
  }

  if (/^\d{4}$/.test(cleaned)) return { type: 'year_only', year: parseInt(cleaned, 10) }
  return { type: 'unknown', raw: cleaned }
}

function toStart(p, nowDate) {
  return p.type === 'date' ? new Date(p.year, p.month, 1) : p.type === 'present' ? nowDate : null
}
function toEnd(p, nowDate) {
  return p.type === 'date' ? new Date(p.year, p.month, lastDay(p.year, p.month)) : p.type === 'present' ? nowDate : null
}
function monthsBetween(s, e) {
  return Math.max(0, (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth()) + 1)
}

function processExtractedRole(role, nowDate = new Date()) {
  const sp = parseRawDate(role.start_raw)
  const ep = parseRawDate(role.end_raw)

  if (sp.type === 'unknown' || ep.type === 'unknown') {
    return { ...role, months: 0, flagged: true, flag_reason: 'unparsed date', start: null, end: null }
  }
  if (sp.type === 'null') {
    return { ...role, months: 0, flagged: true, flag_reason: 'missing start date', start: null, end: null }
  }

  const startDate = toStart(sp, nowDate)
  const endDate = ep.type === 'null' ? nowDate : toEnd(ep, nowDate)

  if (!startDate || !endDate || startDate > endDate) {
    return { ...role, months: 0, flagged: true, flag_reason: 'invalid date range', start: null, end: null }
  }

  return {
    ...role,
    months: monthsBetween(startDate, endDate),
    start: startDate.toISOString().slice(0, 10),
    end: endDate.toISOString().slice(0, 10),
    flagged: false,
    flag_reason: null,
  }
}

function normalizeExtractedRoles(parsed) {
  const rawRoles = Array.isArray(parsed?.roles) ? parsed.roles : []
  return rawRoles.map((r) => processExtractedRole({
    title:     String(r?.title     || '').trim(),
    employer:  String(r?.employer  || '').trim(),
    start_raw: String(r?.start_raw || '').trim(),
    end_raw:   String(r?.end_raw   || '').trim(),
    text:      String(r?.text      || '').trim(),
  }))
}

const MAX_ROLE_TEXT_CHARS = 1200

function truncateAtWord(text, max) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return lastSpace > max * 0.7 ? cut.slice(0, lastSpace) : cut
}

function buildRolePayload(roles) {
  const clean = (Array.isArray(roles) ? roles : []).filter(r => !r.flagged && (Number(r.months) || 0) > 0)
  return {
    roles: clean.map((r, roleIndex) => ({
      role_index: roleIndex,
      title:      r.title    || '',
      employer:   r.employer || '',
      months:     Number(r.months) || 0,
      text:       truncateAtWord(r.text || '', MAX_ROLE_TEXT_CHARS),
    })),
  }
}

function buildCanonicalNameMap(names) {
  const map = new Map()
  for (const n of names || []) {
    const name = String(n || '').trim()
    if (!name) continue
    map.set(name.toLowerCase(), name)
  }
  return map
}

function truncateEvidence(str, maxChars = MAX_EVIDENCE_CHARS) {
  const t = String(str || '').trim()
  if (t.length <= maxChars) return t
  const cut = t.slice(0, maxChars - 1)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > maxChars * 0.5 ? cut.slice(0, lastSpace) : cut).replace(/[,;:]$/, '') + '…'
}

function aggregateRoleAssignments(roles, roleAssignments, fieldKey, allowedNames, maxChars = MAX_EVIDENCE_CHARS, maxLines = MAX_EVIDENCE_SNIPPETS_PER_LABEL, sortBy = 'tenure', joinStyle = 'and') {
  const canonical = buildCanonicalNameMap(allowedNames)
  const byName = new Map()
  const monthsAdded = new Set()

  for (const row of Array.isArray(roleAssignments) ? roleAssignments : []) {
    const roleIndex = Number(row?.role_index)
    if (!Number.isFinite(roleIndex)) continue
    const role = roles[roleIndex]
    if (!role) continue

    const labels = Array.isArray(row?.[fieldKey]) ? row[fieldKey] : []
    for (const label of labels) {
      const rawName = String(label?.name || '').trim()
      if (!rawName) continue
      const key = rawName.toLowerCase()
      const canonicalName = canonical.get(key)
      if (!canonicalName) continue

      if (!byName.has(canonicalName)) {
        byName.set(canonicalName, {
          name: canonicalName,
          months: 0,
          evidenceRows: [],
          roleIndexes: new Set(),
          latestRoleIndex: Number.POSITIVE_INFINITY,
        })
      }
      const agg = byName.get(canonicalName)
      agg.roleIndexes.add(roleIndex)
      if (roleIndex < agg.latestRoleIndex) agg.latestRoleIndex = roleIndex

      const dedupeKey = `${roleIndex}::${canonicalName}`
      if (!monthsAdded.has(dedupeKey)) {
        agg.months += Number(role.months) || 0
        monthsAdded.add(dedupeKey)
      }

      const evidence = String(label?.evidence || '').trim()
      if (evidence) agg.evidenceRows.push({ role_index: roleIndex, evidence })
    }
  }

  const roleLabelCount = new Map()
  for (const [, agg] of byName) {
    for (const roleIndex of agg.roleIndexes) {
      roleLabelCount.set(roleIndex, (roleLabelCount.get(roleIndex) || 0) + 1)
    }
  }

  const toEvidence = (rows) => {
    const seen = new Set()
    const candidates = []
    for (const row of rows || []) {
      const t = String(row?.evidence || '').trim()
      if (!t) continue
      const dedupeKey = `${row.role_index}::${t.toLowerCase()}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      candidates.push({ role_index: row.role_index, evidence: t })
    }
    if (!candidates.length) return ''

    if (sortBy === 'recency') {
      candidates.sort((a, b) => a.role_index - b.role_index)
    } else if (sortBy === 'relevancy') {
      candidates.sort((a, b) =>
        (roleLabelCount.get(a.role_index) || 0) - (roleLabelCount.get(b.role_index) || 0) ||
        (roles[b.role_index]?.months || 0) - (roles[a.role_index]?.months || 0)
      )
    } else {
      candidates.sort((a, b) => (roles[b.role_index]?.months || 0) - (roles[a.role_index]?.months || 0))
    }

    if (joinStyle === 'industry') {
      const seenEmployers = new Map()
      for (const c of candidates) {
        const emp = (roles[c.role_index]?.employer || '').toLowerCase()
        if (!seenEmployers.has(emp)) seenEmployers.set(emp, c)
      }
      candidates.splice(0, candidates.length, ...Array.from(seenEmployers.values()))
    }

    const selected = []
    const usedRoles = new Set()
    for (const row of candidates) {
      if (selected.length >= maxLines) break
      if (usedRoles.has(row.role_index)) continue
      selected.push({ role_index: row.role_index, evidence: row.evidence })
      usedRoles.add(row.role_index)
    }
    if (selected.length < maxLines) {
      for (const row of candidates) {
        if (selected.length >= maxLines) break
        if (selected.find(s => s.evidence === row.evidence)) continue
        selected.push({ role_index: row.role_index, evidence: row.evidence })
      }
    }
    if (sortBy === 'recency') {
      selected.sort((a, b) => (roles[b.role_index]?.months || 0) - (roles[a.role_index]?.months || 0))
    }
    const formatted = selected.map((s, i) => {
      const t = s.evidence.replace(/[.,;:!?]+$/, '').trim()
      if (!t) return ''
      return (i === 0 ? t.charAt(0).toUpperCase() : t.charAt(0).toLowerCase()) + t.slice(1)
    }).filter(Boolean)
    if (!formatted.length) return ''
    if (joinStyle === 'list') {
      if (formatted.length === 1) return formatted[0]
      if (formatted.length === 2) return formatted[0] + ', ' + formatted[1]
      return formatted.slice(0, -1).join(', ') + ', and ' + formatted[formatted.length - 1]
    }
    if (joinStyle === 'industry') {
      if (formatted.length === 1) return 'From work at ' + formatted[0]
      return 'From ' + formatted.join(' and ')
    }
    return formatted.join(', and ')
  }

  return Array.from(byName.values())
    .map((x) => ({
      name: x.name,
      months: x.months,
      evidence: toEvidence(x.evidenceRows),
      _role_count: x.roleIndexes.size,
      _latest_role_index: Number.isFinite(x.latestRoleIndex) ? x.latestRoleIndex : Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) =>
      (b.months - a.months) ||
      (b._role_count - a._role_count) ||
      (a._latest_role_index - b._latest_role_index) ||
      a.name.localeCompare(b.name)
    )
    .map(({ _role_count, _latest_role_index, ...row }) => row)
}

function capTopLabels(labels, maxCount) {
  if (!Array.isArray(labels) || maxCount <= 0) return []
  return labels.slice(0, maxCount)
}

async function callAPI(system, userContent, model, classification, limit = 4000) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      max_tokens: limit,
      classification,
      model,
      system,
      messages: [{ role: 'user', content: userContent }],
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error || `API error ${res.status}`)
  }

  const data = await res.json()
  if (data.stop_reason === 'max_tokens') {
    if (classification && limit === 4000) {
      return callAPI(system, userContent, model, classification, 8000)
    }
    throw new Error('The response was cut off at the output limit. Try a shorter resume.')
  }
  if (data.stop_reason === 'refusal') throw new Error('The model declined this request.')
  const raw = (data.content || [])
    .filter(b => b.type === 'text')
    .map(b => b.text || '')
    .join('')
    .replace(/```json|```/g, '')
    .trim()

  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('Could not parse classifier response. Please try again.')
  }
}

// --- Main classifier -------------------------------------------------------

const DEDUP_THRESHOLD_CHARS = 15000
const MAX_RESUME_INPUT_CHARS = 20000

function deduplicateParagraphs(text) {
  const seen = new Set()
  return text
    .split(/\n{2,}/)
    .filter(para => {
      const key = para.replace(/\s+/g, ' ').trim()
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .join('\n\n')
}

export async function classifyResume(resumeText, onProgress = () => {}, { includeTitles = false, includeTerms = false } = {}) {
  if (!resumeText?.trim()) {
    throw new Error('No resume text provided.')
  }

  let resumeInput = resumeText
  if (resumeText.length > DEDUP_THRESHOLD_CHARS) {
    resumeInput = deduplicateParagraphs(resumeText)
  }
  if (resumeInput.length > MAX_RESUME_INPUT_CHARS) {
    const cut = resumeInput.slice(0, MAX_RESUME_INPUT_CHARS)
    const lastNewline = cut.lastIndexOf('\n')
    resumeInput = lastNewline > MAX_RESUME_INPUT_CHARS * 0.8 ? cut.slice(0, lastNewline) : cut
    onProgress('Resume is very long — analyzing the most recent experience...')
  }

  onProgress('Loading taxonomy...')
  const { knowledgeAreas, functionLevels, industries } = await fetchTaxonomy()

  // Patch function level definitions
  const patchedFunctionLevels = functionLevels.map(fl =>
    fl.name === 'People Manager' ? { ...fl, definition: PEOPLE_MANAGER_DEFINITION } : fl
  )

  onProgress('Parsing clean role data...')
  let extracted
  try {
    extracted = await callAPI(
      buildExtractSystem(),
      'Parse this resume text:\n\n' + resumeInput,
      'claude-haiku-4-5-20251001'
    )
  } catch (e) {
    throw new Error(`Role parsing failed: ${e.message || 'unknown error'}`)
  }

  const processedRoles = normalizeExtractedRoles(extracted)
  const extractedTools       = Array.isArray(extracted?.tools)       ? extracted.tools.filter(Boolean)       : []
  const extractedCredentials = Array.isArray(extracted?.credentials) ? extracted.credentials.filter(Boolean) : []
  const rolePayload = buildRolePayload(processedRoles)

  if (!rolePayload.roles.length) {
    throw new Error('Could not parse roles from this resume. Please revise formatting and try again.')
  }

  const totalMonths = processedRoles
    .filter(r => !r.flagged)
    .reduce((sum, r) => sum + (Number(r.months) || 0), 0)
  const totalYears = monthsToYears(totalMonths)
  const rolePrompt = 'Classify this parsed resume role data:\n\n' + JSON.stringify(rolePayload)

  onProgress('Classifying functions and industries...')
  let shared
  try {
    shared = await callAPI(buildSharedSystem(patchedFunctionLevels, industries), rolePrompt, undefined, 'functions')
  } catch (e) {
    throw new Error(`Function/industry classification failed: ${e.message || 'unknown error'}`)
  }

  onProgress('Classifying knowledge areas...')
  let kaResult
  try {
    kaResult = await callAPI(buildKnowledgeAreaSystem(knowledgeAreas), rolePrompt, undefined, 'knowledge')
  } catch (e) {
    throw new Error(`Knowledge area classification failed: ${e.message || 'unknown error'}`)
  }

  const functionNames      = (functionLevels  || []).map(f => f.name)
  const industryNames      = (industries      || []).map(i => i.name)
  const knowledgeAreaNames = (knowledgeAreas  || []).map(k => k.name)

  const sharedAssignments = Array.isArray(shared?.role_assignments)   ? shared.role_assignments   : []
  const kaAssignments     = Array.isArray(kaResult?.role_assignments) ? kaResult.role_assignments : []

  const functions       = convertMonthsToYears(aggregateRoleAssignments(rolePayload.roles, sharedAssignments, 'functions',       functionNames, MAX_EVIDENCE_CHARS, MAX_FUNCTION_EVIDENCE_SNIPPETS,     'recency', 'list'))
  const industriesOut   = convertMonthsToYears(aggregateRoleAssignments(rolePayload.roles, sharedAssignments, 'industries',      industryNames, MAX_INDUSTRY_EVIDENCE_CHARS, MAX_INDUSTRY_EVIDENCE_LINES, 'tenure', 'industry'))
  const knowledgeAreasOut = convertMonthsToYears(aggregateRoleAssignments(rolePayload.roles, kaAssignments,   'knowledge_areas', knowledgeAreaNames, MAX_EVIDENCE_CHARS, MAX_EVIDENCE_SNIPPETS_PER_LABEL, 'relevancy'))

  async function interpretTitles() {
    const roles = titleRoles(processedRoles, sharedAssignments, functionNames)
    let rows = []
    if (roles.length) {
      try {
        const data = await callAPI(titlePrompt, JSON.stringify(roles), undefined, 'titles', 8000)
        if (Array.isArray(data.roles)) rows = data.roles
      } catch {
        // Preserve original titles for discovery if the optional expansion fails.
      }
    }
    const titlePlan = buildPlan(roles, rows)
    return {titles:titlePlan.sources.map(r=>r.title),titlePlan}
  }
  const card = {
    summary:         String(shared?.summary || ''),
    strengths:       String(shared?.strengths || ''),
    total_years:     totalYears,
    total_months:    totalMonths,
    functions,
    knowledge_areas: capTopLabels(knowledgeAreasOut, MAX_KNOWLEDGE_AREAS_RETURNED),
    industries:      capTopLabels(industriesOut,     MAX_INDUSTRIES_RETURNED),
    tools:           extractedTools,
    credentials:     extractedCredentials,
    framework:       'soc_minor',
  }
  async function extractTerms() {
    const input = terminologyInput(resumeInput,card)
    try {
      const response = await callAPI(terminologyPrompt, JSON.stringify(input), undefined, 'terminology', 8000)
      const result = {terminology:reviewTerms(input.resume,response.terms,card.tools)}
      if (resumeInput.length < resumeText.length && resumeText.length > MAX_RESUME_INPUT_CHARS)
        result.termNotice = 'Only the portion of the resume processed by the classifier was reviewed.'
      return result
    } catch {
      return {terminology:[],termNotice:'Terminology extraction failed. Title search is still available.'}
    }
  }
  if (includeTitles || includeTerms) {
    onProgress(includeTitles && includeTerms ? 'Interpreting titles and verifying resume terminology…'
      : includeTerms ? 'Verifying resume terminology…' : 'Interpreting titles and building searches…')
    const [titles,terms] = await Promise.all([
      includeTitles ? interpretTitles() : {}, includeTerms ? extractTerms() : {},
    ])
    return {...card,...titles,...terms}
  }
  return card
}
