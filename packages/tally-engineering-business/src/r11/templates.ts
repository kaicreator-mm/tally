// Static, data-only task proposal templates for R11 Task Chat.
// `schema` uses the exact shape accepted by R14.1 proposal.mjs / fields.mjs (per-property `required`).
// Extra UI metadata lives outside `schema` so the object can be passed straight to R14 reduceProposal.
import type {ProposalTemplate,TemplateId} from './types.ts'

export const PROPOSAL_TEMPLATES: Record<TemplateId,ProposalTemplate> = {
  train: {
    templateId: 'train',
    definitionId: 'r11.train',
    version: '1',
    phase: 'implementation',
    label: {zh:'训练任务提议',en:'Training task proposal'},
    requiredFields: ['goal','direction','maxSteps'],
    fields: [
      {name:'goal',label:{zh:'目标',en:'Goal'},schema:{type:'string',required:true,minLength:1,maxLength:2000}},
      {name:'direction',label:{zh:'语言方向',en:'Direction'},schema:{type:'string',required:true,enum:['zh-my','my-zh']}},
      {name:'maxSteps',label:{zh:'优化步预算',en:'Max steps'},schema:{type:'integer',required:true,min:1,max:100000}},
      {name:'notes',label:{zh:'备注',en:'Notes'},schema:{type:'string',maxLength:2000}},
    ],
    schema: {
      type: 'object',
      properties: {
        goal: {type:'string',required:true,minLength:1,maxLength:2000},
        direction: {type:'string',required:true,enum:['zh-my','my-zh']},
        maxSteps: {type:'integer',required:true,min:1,max:100000},
        notes: {type:'string',maxLength:2000},
      },
    },
  },
  intake: {
    templateId: 'intake',
    definitionId: 'r11.intake',
    version: '1',
    phase: 'requirements',
    label: {zh:'数据导入提议',en:'Data intake proposal'},
    requiredFields: ['source','purpose'],
    fields: [
      {name:'source',label:{zh:'数据来源',en:'Source'},schema:{type:'string',required:true,minLength:1,maxLength:500}},
      {name:'purpose',label:{zh:'数据用途',en:'Purpose'},schema:{type:'string',required:true,enum:['FIT','DEV','RETENTION']}},
      {name:'notes',label:{zh:'备注',en:'Notes'},schema:{type:'string',maxLength:2000}},
    ],
    schema: {
      type: 'object',
      properties: {
        source: {type:'string',required:true,minLength:1,maxLength:500},
        purpose: {type:'string',required:true,enum:['FIT','DEV','RETENTION']},
        notes: {type:'string',maxLength:2000},
      },
    },
  },
  general: {
    templateId: 'general',
    definitionId: 'r11.general',
    version: '1',
    phase: 'implementation',
    label: {zh:'通用任务提议',en:'General task proposal'},
    requiredFields: ['goal'],
    fields: [
      {name:'goal',label:{zh:'目标',en:'Goal'},schema:{type:'string',required:true,minLength:1,maxLength:2000}},
      {name:'notes',label:{zh:'备注',en:'Notes'},schema:{type:'string',maxLength:2000}},
    ],
    schema: {
      type: 'object',
      properties: {
        goal: {type:'string',required:true,minLength:1,maxLength:2000},
        notes: {type:'string',maxLength:2000},
      },
    },
  },
}

export const TEMPLATE_DEFINITION_IDS: readonly string[] = Object.freeze(
  Object.values(PROPOSAL_TEMPLATES).map(t => t.definitionId),
)

export function getTemplate(templateId: string): ProposalTemplate | null {
  return Object.prototype.hasOwnProperty.call(PROPOSAL_TEMPLATES,templateId)
    ? PROPOSAL_TEMPLATES[templateId as TemplateId] : null
}

export function matchesFieldSchema(spec: Record<string,unknown>, value: unknown): boolean {
  if (value === undefined) return false
  if (value === null) return spec.nullable === true
  const t = spec.type
  if (t === 'string') {
    if (typeof value !== 'string') return false
    if (typeof spec.minLength === 'number' && value.trim().length < spec.minLength) return false
    if (typeof spec.maxLength === 'number' && value.length > spec.maxLength) return false
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) return false
    return true
  }
  if (t === 'integer') {
    if (!Number.isSafeInteger(value)) return false
    if (typeof spec.min === 'number' && (value as number) < spec.min) return false
    if (typeof spec.max === 'number' && (value as number) > spec.max) return false
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) return false
    return true
  }
  if (t === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return false
    if (typeof spec.min === 'number' && value < spec.min) return false
    if (typeof spec.max === 'number' && value > spec.max) return false
    return true
  }
  if (t === 'boolean') return typeof value === 'boolean'
  return false
}

export function missingAndInvalidFields(template: ProposalTemplate, values: Record<string,unknown>): string[] {
  const out: string[] = []
  for (const f of template.fields) {
    const has = Object.prototype.hasOwnProperty.call(values,f.name)
    if (!has) {
      if (f.schema.required === true) out.push(f.name)
      continue
    }
    if (!matchesFieldSchema(f.schema,values[f.name])) out.push(f.name)
  }
  return out
}
