/** 이 세션 지금 값: 문맥 창과 에이전트 종류별 토큰 */
export type Live = {
  contextPercent: number | null
  contextTokens: number | null
  agents: { type: string; tokens: number; cacheRead: number }[]
  at: number
}

/** ccusage-lens --by agent --json 의 한 줄(숫자만) */
export type HistoryRow = { key: string; total: number; cacheRead: number }

export type History = {
  rows: HistoryRow[]
  total: number
  cacheRead: number
  since: string
  error: string | null
  at: number
}

/** 사람이나 Claude가 남긴 구조 피드백 (ccusage-lens feedback list 의 한 줄을 화면용으로) */
export type Feedback = {
  id: string
  by: '사용자' | 'Claude'
  tag: string
  text: string
  evidence: string
  created: string
}

declare module 'claude-code' {
  interface PluginState {
    'usage-lens': {
      live: Shaped<Live | null>
      history: Shaped<History | null>
      feedback: Shaped<Feedback[]>
      message: string
      /** '회고 권장: …' 한 줄, 없으면 '' */
      retro: string
    }
  }
}
