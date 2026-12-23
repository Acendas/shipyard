export type Tab = 'spec' | 'backlog' | 'sprint' | 'release' | 'you'

export type Linked = { ticket?: string; url?: string }

export type Epic = Linked & {
  id: string
  title: string
  status: string
  version: string
  stories: string[]
  stories_done: number
  points: number
  points_done: number
}

export type Criterion = { id: string; name: string; level: string }

export type Story = Linked & {
  id: string
  title: string
  status: string
  kind: string
  epic: string
  points: number | null
  version: string
  refined: boolean
  ui: boolean
  waits_for: string[]
  summary: string
  acs: Criterion[]
  steps: string[]
  steps_done: number
  in_sprint?: boolean
  rank?: number
  why?: string
}

export type Step = {
  id: string
  title: string
  status: string
  story: string
  effort: string
  fix: boolean
  waits_for: string[]
  needs_person: string
  attention: string
  wave?: number
}

export type Loose = Linked & { id: string; title: string; status: string; version: string }

export type Wave = { wave: number; milestone: boolean; steps: string[] }

export type Sprint = {
  id: string
  goal: string
  status: string
  stories: string[]
  waves: Wave[]
  steps_done: number
  steps: number
}

export type Release = {
  name: string
  title: string
  target_date: string
  status: string
  items: string[]
  done: number
  total: number
  points_done: number
  points: number
  not_refined: string[]
  checks: { n: number; done: boolean; text: string }[]
}

export type Check = { id: string; task: string; where: string; when: 'now' | 'review' | 'earlier' }

export type Decision = { at: string; stage: string; subject: string; source: string; decision: string; rationale: string }

/** Where one running command is, as `bin/progress.mjs` counts it. A count with no record behind it is null. */
export type Progress = {
  command: string
  minutes: number | null
  what: string
  done: number | null
  total: number | null
  unit: string
  now: string
  needs_you: boolean
  wave?: number
  waves?: number
  on_stage_minutes?: number | null
  at_work?: number
  stories?: number
  stories_reviewed?: number | null
  step?: number
  steps?: number
}

/** What `shipyard-data nav --json` answers (schema 3), less what the mods never draw. */
export type Nav = {
  schema: number
  project: string
  epics: Epic[]
  stories: Story[]
  steps: Step[]
  tasks: Loose[]
  ideas: Loose[]
  backlog: { owner_order: boolean; ranked: string[]; unranked: string[]; proposed: string[] }
  sprint: Sprint | null
  next_sprint: Sprint | null
  versions: Release[]
  you: { now: boolean; phrase: string; waiting: Check[]; checks: Check[]; at_review: number }
  stage: { stage: string; status: string; next_action: string } | null
  agents: { name: string; step: string; wave: number | null; since: string }[]
  decisions: Decision[]
  build: { limit: number | null; running: number; waiting: number } | null
  next: string
  progress: Progress[]
}

export type Move = { id: string; how: 'up' | 'down' | 'top' }

export type View = {
  tab: Tab
  /** The row under the cursor in each tab, by its key. */
  cursor: Record<Tab, string>
  /** Which rows are unfolded, by key. */
  open: Record<string, boolean>
  filter: string
  /** A move that waits for its reason. */
  move: Move | null
  /** A check of the person's that waits for their words. */
  check: { id: string; failed: boolean } | null
  note: string
  isLoading: boolean
}

declare module 'claude-code' {
  interface PluginState {
    shipyard: { nav: Shaped<Nav | null>; view: Shaped<View> }
  }
}
