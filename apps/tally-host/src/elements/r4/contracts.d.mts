export const CONTRACTS: Record<string, { input: Record<string, unknown>; output: Record<string, unknown> }>
export function reject(code: string): never
export function matchesSchema(schema: Record<string, unknown>, value: unknown): boolean
export function assertContract(name: string, value: unknown, direction?: 'input' | 'output'): unknown
