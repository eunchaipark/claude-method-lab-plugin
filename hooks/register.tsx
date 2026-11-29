import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Feedback, History, HistoryRow, Live } from '../types'

// 분석기(ccusage-lens)를 어디서 돌리나: 설정 'repo'(받아 둔 저장소 폴더)가 있으면 그 폴더에서 `uv run`,
// 없으면 GitHub에서 받아 `uvx`로. 피드백·분석 규칙은 분석기가 주인이다(~/.ccusage-lens/) — 웹 보고서도 같은 곳을 읽는다.
const SOURCE = 'git+https://github.com/eunchaipark/claude-method-lab'
let repo = ''
const PANE = 'usage-lens'
const DAYS = 7
// 방법론 v4 규칙: 문맥 40%를 넘으면 NEXT.md에 이어 할 곳을 쓰고 새 세션으로 교대
const CONTEXT_WARN = 40

const live = atom({ plugin: 'usage-lens', key: 'live' } as const, null, { shape: 'live-1' })
const history = atom({ plugin: 'usage-lens', key: 'history' } as const, null, { shape: 'history-1' })
const feedback = atom({ plugin: 'usage-lens', key: 'feedback' } as const, [], { shape: 'feedback-2' })
const message = atom({ plugin: 'usage-lens', key: 'message' } as const, '')
const retro = atom({ plugin: 'usage-lens', key: 'retro' } as const, '')

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0)
const short = (n: number) =>
  n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString()}만` : `${n}`

function day(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

let warned = false
let retroToasted = false

/** 분석기 명령 하나를 돌린다. 실패하면 null. */
async function lens($: EngineInterface, args: string[], timeoutMs = 120_000): Promise<string | null> {
  try {
    const argv = repo ? ['uv', 'run', 'ccusage-lens', ...args] : ['uvx', '--from', SOURCE, 'ccusage-lens', ...args]
    const r = await $.process.run(argv, repo ? { cwd: repo, timeoutMs } : { timeoutMs })
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}

async function refreshLive($: EngineInterface): Promise<Live> {
  const usage = await $.session.usage()
  const agents = await $.agent.list().catch(() => [])
  const byType = new Map<string, { tokens: number; cacheRead: number }>()
  for (const a of agents) {
    const sum = (a.usage ?? []).reduce(
      (s, u) => ({
        tokens: s.tokens + u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens,
        cacheRead: s.cacheRead + u.cache_read_input_tokens,
      }),
      { tokens: 0, cacheRead: 0 },
    )
    const prev = byType.get(a.type) ?? { tokens: 0, cacheRead: 0 }
    byType.set(a.type, { tokens: prev.tokens + sum.tokens, cacheRead: prev.cacheRead + sum.cacheRead })
  }
  const value: Live = {
    contextPercent: usage.context.percent ?? null,
    contextTokens: usage.context.tokens ?? null,
    agents: [...byType.entries()]
      .map(([type, v]) => ({ type, ...v }))
      .sort((x, y) => y.tokens - x.tokens)
      .slice(0, 6),
    at: await $.clock.now(),
  }
  await update($, live, () => value)
  $.ui.status(value.contextPercent != null ? `렌즈 문맥 ${value.contextPercent}%` : undefined)
  if (!warned && value.contextPercent != null && value.contextPercent >= CONTEXT_WARN) {
    warned = true
    $.ui.toast(`문맥이 ${value.contextPercent}% — v4 규칙(${CONTEXT_WARN}%)을 넘었다. NEXT.md에 이어 할 곳을 쓰고 새 세션으로 교대`, { timeoutMs: 8000 })
  }
  return value
}

async function refreshHistory($: EngineInterface): Promise<History> {
  const since = day((await $.clock.now()) - DAYS * 86_400_000)
  const out = await lens($, ['--by', 'agent', '--json', '--top', '8', '--since', since])
  let value: History
  try {
    if (out === null) throw new Error('분석기 명령 실패')
    const data = JSON.parse(out) as {
      rows: { key: string; total: number; cache_read_input_tokens: number }[]
      total: { total: number; cache_read_input_tokens: number }
    }
    const rows: HistoryRow[] = data.rows.map(x => ({ key: x.key, total: x.total, cacheRead: x.cache_read_input_tokens }))
    value = { rows, total: data.total.total, cacheRead: data.total.cache_read_input_tokens, since, error: null, at: await $.clock.now() }
  } catch (err) {
    value = { rows: [], total: 0, cacheRead: 0, since, error: `분석기를 못 돌림 (${String(err).slice(0, 80)})`, at: await $.clock.now() }
  }
  await update($, history, () => value)
  return value
}

/** `version list`(`--json`이 있으면 그것)에서 오늘 날짜가 든 버전의 키(v4 같은 첫 낱말). 못 찾으면 null. */
async function currentVersion($: EngineInterface, today: string): Promise<string | null> {
  const within = (since?: string, until?: string | null) =>
    !!since && since <= today && (!until || !/^\d{4}-\d{2}-\d{2}$/.test(until) || today <= until)
  const json = await lens($, ['version', 'list', '--json'], 60_000)
  if (json !== null) {
    try {
      const data = JSON.parse(json) as unknown
      const list = (Array.isArray(data) ? data : (data as { versions?: unknown[] }).versions ?? []) as {
        key?: string
        name?: string
        since?: string
        until?: string | null
      }[]
      const hit = list.filter(v => within(v.since, v.until)).pop()
      const key = hit?.key ?? hit?.name?.split(/\s+/)[0]
      if (key) return key
    } catch {
      // 아래 글 출력으로
    }
  }
  const text = await lens($, ['version', 'list'], 60_000)
  if (text === null) return null
  let found: string | null = null
  for (const line of text.split(/\r?\n/)) {
    const [name, range] = line.split('\t')
    const m = range?.match(/(\d{4}-\d{2}-\d{2})\s*~\s*(\S+)?/)
    if (name && m && within(m[1], m[2])) found = name.trim().split(/\s+/)[0] ?? null
  }
  return found
}

type RetroCache = { day: string; version: string; line: string }

/**
 * 지금 버전의 `retro --json`을 보고 성공 기준을 모두 넘었거나 개선 후보가 있으면 '회고 권장' 한 줄.
 * 무거워서 하루 한 번만 돌리고 $.store에 둔다. 실패·명령 없음이면 조용히 넘어간다(캐시도 안 함).
 */
async function checkRetro($: EngineInterface): Promise<void> {
  try {
    const today = day(await $.clock.now())
    let cached = (await $.store.get('retro')) as RetroCache | undefined
    if (cached?.day !== today) {
      const version = await currentVersion($, today)
      if (version === null) return
      const out = await lens($, ['retro', version, '--json'], 300_000)
      if (out === null) return
      const data = JSON.parse(out) as {
        criteria?: { rows?: { met?: boolean | null }[] }
        candidates?: { title?: string }[]
      }
      const rows = data.criteria?.rows ?? []
      const candidates = data.candidates ?? []
      const allMet = rows.length > 0 && rows.every(r => r.met === true)
      const line =
        allMet || candidates.length > 0
          ? `회고 권장: ${candidates[0]?.title ?? '성공 기준을 모두 넘음'} — ccusage-lens retro ${version}`
          : ''
      cached = { day: today, version, line }
      await $.store.set('retro', cached)
    }
    const line = cached.line
    await update($, retro, () => line)
    if (line !== '' && !retroToasted) {
      retroToasted = true
      $.ui.toast(line, { timeoutMs: 8000 })
    }
  } catch {
    // 조용히 넘어간다
  }
}

type CliFeedback = {
  id: string
  text: string
  by: string
  tags?: string[]
  created?: string
  evidence?: { metric?: string; value?: number; op?: string; threshold?: number } | null
}

function evidenceText(e: CliFeedback['evidence']): string {
  if (!e || e.metric === undefined) return ''
  const v = typeof e.value === 'number' && e.value <= 1 ? `${Math.round(e.value * 1000) / 10}%` : `${e.value}`
  return `${e.metric} ${v}`
}

async function refreshFeedback($: EngineInterface): Promise<Feedback[]> {
  const out = await lens($, ['feedback', 'list', '--json'], 60_000)
  let list: Feedback[] = []
  if (out !== null) {
    try {
      const data = JSON.parse(out) as { feedback: CliFeedback[] }
      list = data.feedback.map(f => ({
        id: f.id,
        by: f.by === 'claude' ? 'Claude' : '사용자',
        tag: f.tags?.[0] ?? '일반',
        text: f.text,
        evidence: evidenceText(f.evidence),
        created: f.created ?? '',
      }))
    } catch {
      list = []
    }
  }
  await update($, feedback, () => list)
  return list
}

async function addUserFeedback($: EngineInterface, tag: string, text: string): Promise<boolean> {
  const out = await lens($, ['feedback', 'add', text, '--by', 'user', '--tag', tag], 60_000)
  await refreshFeedback($)
  return out !== null
}

/** 분석기의 규칙(rule list)으로 분석해 저장하고, 이 세션 문맥만은 플러그인이 직접 본다. */
async function runAnalyze($: EngineInterface): Promise<string> {
  const now = await refreshLive($)
  const since = day((await $.clock.now()) - DAYS * 86_400_000)
  const out = await lens($, ['analyze', '--since', since, '--json', '--save'], 300_000)
  const lines: string[] = []
  if (out === null) {
    lines.push('분석기 analyze 를 못 돌렸다.')
  } else {
    try {
      const data = JSON.parse(out) as { analyses: { findings: { tag: string; text: string; evidence: CliFeedback['evidence'] }[] }[] }
      for (const a of data.analyses) for (const f of a.findings) lines.push(`- [${f.tag}] ${f.text} (근거: ${evidenceText(f.evidence)})`)
    } catch {
      lines.push('분석기 결과를 읽지 못했다.')
    }
  }
  if (now.contextPercent != null && now.contextPercent >= CONTEXT_WARN) {
    const text = '이 세션 문맥이 커서 답할 때마다 쌓인 문맥을 다시 읽는다 — 인계 한 쪽을 쓰고 새 세션으로'
    await lens($, ['feedback', 'add', `${text} (문맥 ${now.contextPercent}%)`, '--by', 'claude', '--tag', '읽기'], 60_000)
    lines.push(`- [읽기] ${text} (근거: 문맥 ${now.contextPercent}%)`)
  }
  await refreshFeedback($)
  void refreshHistory($)
  const text = lines.length === 0 ? '규칙에 걸린 것이 없다.' : lines.join('\n')
  await update($, message, () => text)
  return text
}

export const register: Register = (on, options) => {
  repo = typeof options.repo === 'string' ? options.repo.trim() : ''
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'lens', description: '사용량 렌즈 칸 열기(이 세션 + 최근 7일 에이전트별 + 피드백)' })
    await $.command.register({ name: 'lens-feedback', description: '구조 피드백 남기기: /lens-feedback #태그 글' })
    await $.command.register({ name: 'lens-analyze', description: '분석기 규칙으로 구조를 분석해 Claude 피드백으로 저장' })
    void refreshLive($)
    void checkRetro($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    await refreshLive($).catch(() => undefined)
    return done
  })

  on('command.run', { command: 'lens' }, async $ => {
    await $.ui.open({ id: PANE, title: '사용량 렌즈' })
    await refreshLive($)
    void refreshHistory($)
    void refreshFeedback($)
    void checkRetro($)
    return { text: '사용량 렌즈 칸을 열었다.' }
  })

  on('command.run', { command: 'lens-feedback' }, async ($, e) => {
    const raw = e.args.trim()
    if (!raw) return { text: '쓰는 법: /lens-feedback #읽기 에이전트가 시작할 때 읽는 문서가 너무 크다' }
    const m = raw.match(/^#(\S+)\s+([\s\S]+)$/)
    const tag = m?.[1] ?? '일반'
    const text = m?.[2] ?? raw
    const isSaved = await addUserFeedback($, tag, text)
    return { text: isSaved ? `피드백 저장: [${tag}] ${text}` : '분석기에 저장하지 못했다(설정 repo 경로나 uv·uvx 설치 확인).' }
  })

  on('command.run', { command: 'lens-analyze' }, async $ => {
    await $.ui.open({ id: PANE, title: '사용량 렌즈' })
    void checkRetro($)
    return { text: await runAnalyze($) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const now = await read($, live)
    const past = await read($, history)
    const notes = await read($, feedback)
    const note = await read($, message)
    const advice = await read($, retro)
    const width = Math.max(10, Math.min(30, (e.viewport?.columns ?? 40) - 24))
    const bar = (share: number) => '■'.repeat(Math.max(1, Math.round((share / 100) * width)))

    return (
      <Box flexDirection="column" gap={1}>
        {advice !== '' && <Text color="yellow">{advice}</Text>}
        <Box flexDirection="column">
          <Text bold>이 세션</Text>
          {now === null ? (
            <Text dimColor>아직 값이 없다.</Text>
          ) : (
            <Box flexDirection="column">
              <Text>
                문맥 {now.contextPercent ?? '-'}%{now.contextTokens != null ? ` (${short(now.contextTokens)} 토큰)` : ''}
              </Text>
              {now.agents.map(a => (
                <Text dimColor>
                  {a.type} {short(a.tokens)} · 캐시 읽기 {pct(a.cacheRead, a.tokens)}%
                </Text>
              ))}
            </Box>
          )}
        </Box>

        <Box flexDirection="column">
          <Text bold>최근 {DAYS}일 에이전트별{past ? ` (${past.since}부터)` : ''}</Text>
          {past === null && <Text dimColor>'새로 고침'을 누르면 분석기로 센다.</Text>}
          {past?.error && <Text color="red">{past.error}</Text>}
          {past && !past.error && (
            <Box flexDirection="column">
              <Text dimColor>
                합 {short(past.total)} · 캐시 읽기 {pct(past.cacheRead, past.total)}%
              </Text>
              {past.rows.map(r => (
                <Text>
                  {r.key.padEnd(14).slice(0, 14)} {bar(pct(r.total, past.total))} {pct(r.total, past.total)}%
                </Text>
              ))}
            </Box>
          )}
        </Box>

        <Box flexDirection="column">
          <Text bold>피드백 ({notes.length})</Text>
          {notes.length === 0 && <Text dimColor>/lens-feedback 로 남기거나 '분석'을 누른다.</Text>}
          {notes.slice(-8).reverse().map(f => (
            <Text dimColor={f.by === 'Claude'}>
              {f.created.slice(0, 10)} {f.by} [{f.tag}] {f.text}
              {f.evidence ? ` (근거: ${f.evidence})` : ''}
            </Text>
          ))}
        </Box>

        {note !== '' && <Text dimColor>{note}</Text>}

        <Box gap={1}>
          <Button key="refresh" label="새로 고침" onPress={async () => { await refreshLive($); await refreshHistory($); await refreshFeedback($) }} />
          <Button key="analyze" label="분석" onPress={async () => { await runAnalyze($) }} />
        </Box>
      </Box>
    )
  })
}
