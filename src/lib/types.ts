export type Crew = { id: string; name: string; invite_code: string }
export type Job = { id: string; crew_id: string; name: string; job_number: string | null; created_at: string }
export type Print = { id: string; job_id: string; file_name: string; storage_path: string; page_count: number | null }

export type Tool = 'pan' | 'pen' | 'line' | 'arrow' | 'cloud' | 'strike' | 'text'
export type Pt = [number, number]

export type RedlineData =
  | { points: Pt[] } // pen
  | { a: Pt; b: Pt } // line, arrow, strike, cloud (b = opposite corner)
  | { at: Pt; text: string; size: number } // text

export type Redline = {
  id: string
  print_id: string
  page: number
  kind: Exclude<Tool, 'pan'>
  color: string
  data: RedlineData
  author?: string
  author_name?: string | null
  created_at?: string
  deleted?: boolean
}
