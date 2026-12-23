export interface BuildPageOptions {
  cwd?: string
  gitArgs?: string[]
  patch?: string
  title: string
  style?: 'unified' | 'split'
  collapse?: string[]
  collapseTests?: boolean
  summary?: 'open' | 'closed' | 'hidden'
  diffStyle?: 'word' | 'char'
  csp?: boolean
  untracked?: boolean | string[]
  maxBytes?: number
  maxFullBytes?: number
  links?: boolean
  minMoveLines?: number
  minMoveChars?: number
  uncommitted?: boolean
}
export interface BuildWarning { msg: string; fields: Record<string, unknown> }
export interface BuildPageResult { html: string; files: number; title: string; warnings: BuildWarning[] }
export function buildPage(opts: BuildPageOptions, assets: Record<string, string>): BuildPageResult
