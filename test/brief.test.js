/** Rich task brief: pure builder tests (no browser, no Host). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const ReactStub = {
  createElement: (...args) => ({ type: args[0], props: args[1] }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
}

async function loadClient(fetchImpl) {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let exported
  const window = {
    location: { origin: 'http://localhost' },
    __ModuleLoader__: {
      load({ factory }) {
        exported = factory((id) => {
          if (id === 'react') return ReactStub
          throw new Error(`unexpected require ${id}`)
        })
      },
    },
  }
  vm.runInNewContext(code, { window, console, fetch: fetchImpl, URL })
  return exported
}

const task = {
  id: 'T-0001',
  title: '缓存方案落地',
  status: 'in_progress',
  priority: 'P1',
  tags: ['模块:缓存'],
  description: '把讨论后的缓存方案落成代码。',
  originKind: 'session',
  docs: [{ kind: 'background' }, { kind: 'plan' }],
}

test('buildTaskBrief renders fixed background/plan sections and next-step protocol', async () => {
  const exported = await loadClient()
  const background = '# 背景\n\n## 问题\n命中率低。\n\n## 目标\n提升到 80%。\n\n## 约束\n不能改 API。\n\n## 相关引用\n'
  const plan = '# 方案\n\n## 已产出的思路\n本地缓存 + Redis。\n\n## 选定方案\nRedis 本地缓存。\n\n## 未决问题\nTTL 怎么定？\n'
  const brief = exported.__test.buildTaskBrief(task, { background, plan })
  assert.match(brief, /T-0001 · 缓存方案落地/)
  assert.match(brief, /状态：进行中/)
  assert.match(brief, /优先级：P1/)
  assert.match(brief, /标签：模块:缓存/)
  assert.match(brief, /来源：对话/)
  assert.match(brief, /命中率低/)
  assert.match(brief, /提升到 80%/)
  assert.match(brief, /不能改 API/)
  assert.match(brief, /Redis 本地缓存/)
  assert.match(brief, /TTL 怎么定/)
  assert.match(brief, /background\.md/)
  assert.match(brief, /plan\.md/)
  assert.match(brief, /## 待补/)
  assert.match(brief, /相关引用/)
  assert.match(brief, /task_doc/)
  assert.match(brief, /不要自行 done/)
  assert.doesNotMatch(brief, /### 备选与取舍/)
})

test('buildTaskBrief does not invent docs and asks for clarification when empty', async () => {
  const exported = await loadClient()
  const brief = exported.__test.buildTaskBrief({ ...task, docs: [] }, {})
  assert.match(brief, /## 文档状态/)
  assert.match(brief, /任务尚未写背景\/方案文档/)
  assert.match(brief, /不要臆造/)
  assert.match(brief, /描述：把讨论后的缓存方案落成代码/)
  assert.match(brief, /先向用户确认/)
  assert.doesNotMatch(brief, /## 背景/)
})

test('buildTaskBrief clips long sections and keeps the execution protocol', async () => {
  const exported = await loadClient()
  const long = 'x'.repeat(5000)
  const brief = exported.__test.buildTaskBrief(task, {
    background: `# 背景\n## 问题\n${long}`,
    plan: '# 方案\n## 选定方案\n短方案',
  })
  assert.ok(brief.length < 12000)
  assert.match(brief, /已截断，完整内容见任务文档/)
  assert.match(brief, /## 执行要求/)
  assert.match(brief, /先向用户确认|先问/)
})

test('buildTaskBrief reports a missing document and parses sections', async () => {
  const exported = await loadClient()
  const parsed = exported.__test.parseTaskDocSections('# 背景\n## 问题\ntext\n## 目标\ngoal')
  assert.equal(parsed['问题'], 'text')
  assert.equal(parsed['目标'], 'goal')
  const brief = exported.__test.buildTaskBrief(task, { background: '# 背景\n## 问题\ntext' })
  assert.match(brief, /方案：整份未写/)
  assert.match(brief, /## 待补/)
})

function briefContext({ blank = true, docs = {}, fetch } = {}) {
  const opened = []
  let draft
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession: (id) => { opened.push(id) } }
      if (name === 'sessions') {
        return {
          async using(id, _options, callback) {
            return callback({ binding: { session: { getSnapshot: () => ({ blank }) } } })
          },
        }
      }
      if (name === 'conversation') {
        return {
          input: {
            requestDraftInitialization(ref, options) { draft = { ref, options } },
          },
        }
      }
      return undefined
    },
  }
  const fetchStub = fetch ?? (async (url) => {
    const kind = new URL(url).searchParams.get('kind')
    return { ok: true, status: 200, json: async () => ({ ok: true, content: docs[kind] ?? '' }) }
  })
  return { ctx, opened, getDraft: () => draft, fetchStub }
}

test('openSessionWithBrief prefills a blank session with the rich brief and keeps an existing draft', async () => {
  const { ctx, opened, getDraft, fetchStub } = briefContext({
    blank: true,
    docs: {
      background: '# 背景\n## 问题\n命中率低。\n## 目标\n提升到 80%。',
      plan: '# 方案\n## 选定方案\nRedis。\n## 未决问题\nTTL 怎么定？',
    },
  })
  const exported = await loadClient(fetchStub)
  const taskWithSession = { ...task, session: { id: 'session-1' } }
  const result = await exported.__test.openSessionWithBrief(ctx, taskWithSession, 'ws-1')
  assert.equal(result, true)
  assert.deepEqual(opened, ['session-1'])
  const draft = getDraft()
  assert.ok(draft)
  assert.equal(draft.options.whenDraftExists, 'keep')
  assert.match(draft.options.prompt, /## 背景/)
  assert.match(draft.options.prompt, /命中率低/)
  assert.match(draft.options.prompt, /Redis/)
  assert.match(draft.options.prompt, /## 执行要求/)
  assert.match(draft.options.prompt, /task_doc/)
})

test('openSessionWithBrief attaches a reserved session but injects nothing into a non-blank one', async () => {
  const calls = []
  const { ctx, opened, getDraft, fetchStub } = briefContext({
    blank: false,
    fetch: async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({ ok: true, content: '' }) } },
  })
  const exported = await loadClient(fetchStub)
  const taskWithSession = { ...task, session: { id: 'session-1' } }
  const result = await exported.__test.openSessionWithBrief(ctx, taskWithSession, 'ws-1')
  assert.equal(result, true)
  assert.deepEqual(opened, ['session-1'])
  assert.equal(getDraft(), undefined)
  // One request only: the attach that makes the Session's composer editable.
  // A Session with turns gets no document fetch and no draft injection.
  assert.equal(calls.length, 1)
  assert.match(calls[0], /\/api\/task-board\/action$/)
})
