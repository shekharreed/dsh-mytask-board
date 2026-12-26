/**
 * Renders a client component with a minimal React shim.
 *
 * `node --check` only catches syntax errors. This catches the class of bug that
 * blanks a panel in the browser: a component referencing an identifier that no
 * longer exists after a refactor.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const T = (key) => key

/** Collect every string/number in the element tree, for content assertions. */
function flatten(node, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) flatten(item, out)
    return out
  }
  if (typeof node === 'object' && 'props' in node) flatten(node.props.children, out)
  return out
}

async function loadClient(storage = null) {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.flat(Infinity) } }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useCallback: (factory) => factory,
    useRef: (value) => ({ current: value }),
  }
  let captured
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (spec) => { captured = spec } },
      localStorage: storage ?? { getItem: () => null, setItem: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
      location: { origin: 'http://127.0.0.1:3080' },
    },
    navigator: { clipboard: { writeText: async () => {} } },
    document: { createElement: () => ({ style: {} }) },
    console,
    setTimeout,
    clearTimeout,
    URL,
  }
  vm.runInNewContext(code, sandbox)
  assert.ok(captured, 'client module registered itself')
  const mod = captured.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected require: ${id}`)
  })
  return mod
}

function view(overrides = {}) {
  return {
    repo: 'o/r',
    number: 1,
    title: 'AL1',
    branch: 'design',
    fetchedAt: '2026-12-08T06:00:00.000Z',
    stale: false,
    gates: [{ id: 'G1', checked: false }],
    totals: { issues: 2, wps: 2, ready: 0, blocked: 2, closed: 0, other: 0, broken: 0 },
    ready: [],
    criticalPath: ['AL1-A-01'],
    collisions: [{ a: 'AL1-A-01', b: 'AL1-A-02', files: ['x'] }],
    broken: [],
    otherIssues: [],
    groups: [{ parent: 18, title: '[Epic] AL1-A', wps: ['AL1-A-01'], ready: 0, blocked: 1, layer: 1 }],
    wps: [{
      number: 22,
      wp: 'AL1-A-01',
      title: '[WP] AL1-A-01',
      state: 'open',
      design: 'docs/architecture/designs/AL1-SQL-SEAM.md',
      designSection: '§3',
      clause: 'AL-A-01',
      oracle: 'spec',
      size: 'small',
      depends: [],
      gates: ['G1'],
      branch: 'wp/al1-a-01',
      designRef: 'origin/main',
      designRefSource: 'default',
      mergeCommands: [],
      commands: ['git fetch origin', 'git switch -c wp/al1-a-01 origin/main'],
      worktreeCommands: ['git fetch origin', 'git worktree add ../wt-al1-a-01 -b wp/al1-a-01 origin/main'],
      reasons: ['owner gates unchecked: G1'],
      ready: false,
      parent: 18,
      layer: 1,
      critical: true,
    }],
    ...overrides,
  }
}

test('MilestoneTab renders a milestone without throwing', async () => {
  const mod = await loadClient()
  const element = mod.__test.MilestoneTab({
    t: T,
    milestones: [view()],
    repo: 'o/r',
    number: '1',
    busy: false,
    error: '',
    designCheck: null,
    designBusy: false,
    designError: '',
    onRepo: () => {},
    onNumber: () => {},
    onSync: () => {},
    onClear: () => {},
    onCheckDesign: () => {},
    onBrief: async () => '',
    milestoneSessions: {},
    onOpenSession: () => {},
    onClaim: () => {},
    onStart: async () => {},
  })
  const text = flatten(element).join(' ')
  assert.match(text, /AL1/)
  assert.match(text, /AL1-A-01/)
  // the row shows facts and one primary action; details live behind the menu
  assert.match(text, /milestoneWorktreeLabel/)
  assert.match(text, /milestoneSessionNone/)
  assert.match(text, /milestoneStart/)
  assert.match(text, /milestoneMore/)
  assert.match(text, /owner gates unchecked: G1/)
  assert.match(text, /L1/)
})

test('MilestoneTab renders the empty state and CP1 badges', async () => {
  const mod = await loadClient()
  const empty = mod.__test.MilestoneTab({
    t: T, milestones: [], repo: '', number: '', busy: false, error: '',
    designCheck: null, designBusy: false, designError: '',
    onRepo: () => {}, onNumber: () => {}, onSync: () => {}, onClear: () => {},
    onCheckDesign: () => {},
    onBrief: async () => '',
    milestoneSessions: {},
    onOpenSession: () => {},
    onClaim: () => {},
    onStart: async () => {},
  })
  assert.match(flatten(empty).join(' '), /milestoneEmpty/)

  const withCheck = mod.__test.MilestoneTab({
    t: T, milestones: [view()], repo: 'o/r', number: '1', busy: false, error: '',
    designCheck: { checkedAt: '2026-12-08T07:00:00.000Z', refs: { 'origin/main': { resolved: '1b298292', files: { 'docs/architecture/designs/AL1-SQL-SEAM.md': { exists: false, rev: '', anchor: '', status: 'absent' } } } } },
    designBusy: false, designError: '',
    onRepo: () => {}, onNumber: () => {}, onSync: () => {}, onClear: () => {},
    onCheckDesign: () => {},
    onBrief: async () => '',
    milestoneSessions: {},
    onOpenSession: () => {},
    onClaim: () => {},
    onStart: async () => {},
  })
  assert.match(flatten(withCheck).join(' '), /milestoneCp1Absent/)
})

function props(overrides = {}) {
  return {
    t: T,
    milestones: [view()],
    repo: 'o/r',
    number: '1',
    busy: false,
    error: '',
    designCheck: null,
    designBusy: false,
    designError: '',
    milestoneSessions: {},
    onRepo: () => {},
    onNumber: () => {},
    onSync: () => {},
    onClear: () => {},
    onCheckDesign: () => {},
    onBrief: async () => '',
    onOpenSession: () => {},
    onClaim: () => {},
    onStart: async () => {},
    ...overrides,
  }
}

function row(overrides = {}) {
  const base = view()
  return { ...base, wps: [{ ...base.wps[0], ...overrides }] }
}

function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) { for (const item of node) findAll(item, predicate, out); return out }
  if (typeof node === 'object' && 'props' in node) {
    if (predicate(node)) out.push(node)
    findAll(node.props.children, predicate, out)
  }
  return out
}

test('MilestoneTab: lists other issues while all closed WPs are hidden', async () => {
  const mod = await loadClient()
  const base = view()
  const allDone = view({
    totals: { issues: 3, wps: 1, ready: 0, blocked: 0, closed: 1, other: 2, broken: 0 },
    wps: [{ ...base.wps[0], state: 'closed', ready: false }],
    otherIssues: [
      { number: 83, title: '[BUG-P1] crash', state: 'open' },
      { number: 100, title: '[Closeout] notes', state: 'closed' },
    ],
  })
  const element = mod.__test.MilestoneTab(props({ milestones: [allDone] }))
  const text = flatten(element).join(' ')

  assert.match(text, /milestoneOtherIssues/)
  assert.match(text, /milestoneOtherHint/)
  assert.match(text, /\[BUG-P1\] crash/)
  assert.match(text, /milestoneIssueOpen/)
  assert.match(text, /milestoneIssueClosed/)
  assert.match(text, /milestoneAllDoneHidden/)
  assert.match(text, /milestoneOtherCount/)
  assert.doesNotMatch(text, /milestoneStart/)

  const sections = findAll(element, (node) => node.type === 'section')
  assert.equal(sections.length, 1)
  assert.equal(sections[0].props['aria-label'], 'milestoneOtherIssues')
  assert.equal(sections[0].props.children[0].props['aria-expanded'], true)
  const links = findAll(element, (node) => node.type === 'a' && String(node.props.href).includes('github.com'))
  assert.deepEqual(links.map((node) => node.props.href), [
    'https://github.com/o/r/issues/83',
    'https://github.com/o/r/issues/100',
  ])
})

test('row: the batch checkbox is enabled only when the worktree exists', async () => {
  const mod = await loadClient()
  const checkboxes = (exists) => findAll(
    mod.__test.MilestoneTab(props({ milestones: [row({ worktree: { path: '/w/repo/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists } })] })),
    (node) => node.type === 'input' && node.props.type === 'checkbox',
  )
  const present = checkboxes(true)
  assert.equal(present.length, 1)
  assert.equal(present[0].props.disabled, false)
  const absent = checkboxes(false)
  assert.equal(absent.length, 1)
  assert.equal(absent[0].props.disabled, true)
})

test('row: idle shows what will be created and a Start button', async () => {
  const mod = await loadClient()
  const text = flatten(mod.__test.MilestoneTab(props({ milestones: [row({ worktree: { path: '/w/repo/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists: false } })] }))).join(' ')
  assert.match(text, /milestoneWorktreeNone/)
  assert.match(text, /milestoneWillCreate/)
  assert.match(text, /milestoneStart/)
  assert.equal(text.includes('milestoneContinue'), false)
})

test('row: an existing worktree shows its path and still offers Start', async () => {
  const mod = await loadClient()
  const text = flatten(mod.__test.MilestoneTab(props({ milestones: [row({ worktree: { path: '/w/repo/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists: true } })] }))).join(' ')
  assert.match(text, /\.dsh\/worktrees\/al1-a-01/)
  assert.equal(text.includes('milestoneWillCreate'), false)
  assert.match(text, /milestoneStart/)
})

test('row: a bound session switches the primary action to Continue', async () => {
  const mod = await loadClient()
  const text = flatten(mod.__test.MilestoneTab(props({
    milestones: [row({ worktree: { path: '/w/repo/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists: true } })],
    milestoneSessions: { 'o/r#1:AL1-A-01': { sessionId: 'session-1', createdAt: '2026-12-08T00:00:00.000Z' } },
  }))).join(' ')
  assert.match(text, /milestoneSessionBound/)
  assert.match(text, /milestoneContinue/)
  assert.equal(text.includes('milestoneStart '), false)
})

test('row: a closed WP with a bound session shows Done + View session, not Continue', async () => {
  const mod = await loadClient()
  const closed = row({ state: 'closed', worktree: { path: '/w/repo/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists: true } })
  closed.totals = { ...closed.totals, closed: 1 }
  const text = flatten(mod.__test.MilestoneTab(props({
    milestones: [closed],
    showDone: true,
    milestoneSessions: { 'o/r#1:AL1-A-01': { sessionId: 'session-1', createdAt: '2026-12-08T00:00:00.000Z' } },
  }))).join(' ')
  assert.match(text, /milestoneClosed/)
  assert.match(text, /milestoneClosed 1/)
  assert.match(text, /milestoneViewSession/)
  assert.equal(text.includes('milestoneContinue'), false)
  assert.equal(text.includes('milestoneStart '), false)
  assert.equal(text.includes('milestoneMenuClaim'), false)
  assert.equal(text.includes('milestoneMenuCommands'), false)
})

test('row: a closed WP without a session offers the brief, never Start', async () => {
  const mod = await loadClient()
  const closed = row({ state: 'closed' })
  const text = flatten(mod.__test.MilestoneTab(props({ milestones: [closed], showDone: true }))).join(' ')
  assert.match(text, /milestoneMenuBrief/)
  assert.equal(text.includes('milestoneStart '), false)
  assert.equal(text.includes('milestoneContinue'), false)
  assert.equal(text.includes('milestoneViewSession'), false)
  assert.equal(text.includes('milestoneMenuClaim'), false)
  assert.equal(text.includes('milestoneMenuCommands'), false)
})

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null },
    setItem(key, value) { data.set(key, value) },
  }
}

test('view memory: restores only a known tab', async () => {
  const stored = await loadClient(memoryStorage({ 'dsh.task-board.view': 'milestone' }))
  assert.equal(stored.__test.readStoredView(), 'milestone')

  const missing = await loadClient(memoryStorage())
  assert.equal(missing.__test.readStoredView(), 'board')

  const unknown = await loadClient(memoryStorage({ 'dsh.task-board.view': 'settings' }))
  assert.equal(unknown.__test.readStoredView(), 'board')
})

test('view memory: writes known tabs and degrades when storage is blocked', async () => {
  const storage = memoryStorage()
  const mod = await loadClient(storage)
  mod.__test.rememberView('map')
  assert.equal(storage.getItem('dsh.task-board.view'), 'map')
  mod.__test.rememberView('bogus')
  assert.equal(storage.getItem('dsh.task-board.view'), 'map')

  const blocked = await loadClient({
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
  })
  assert.equal(blocked.__test.readStoredView(), 'board')
  assert.doesNotThrow(() => blocked.__test.rememberView('milestone'))
})

test('board panel restores and remembers its tab, and a task jump forces the board tab', async () => {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(code, /useState\(\(\) => navigation\.pending !== null \? 'board' : readStoredView\(\)\)/)
  assert.match(code, /useEffect\(\(\) => \{ rememberView\(view\) \}, \[view\]\)/)
  assert.match(code, /const fn = \(id, ws\) => \{ setView\('board'\);/)
})


test('MilestoneTab: an applied plan is flat, shows source/note and dependency chips', async () => {
  const mod = await loadClient()
  const base = view()
  const planned = view({
    plan: { status: 'applied', source: 'agent', updatedAt: '2026-12-09T00:00:00.000Z', note: 'AI rationale', order: ['AL1-A-01'], issues: [] },
    orderSource: 'plan',
    derivedOrder: ['AL1-A-01'],
    wps: [{
      ...base.wps[0], order: 1, blocks: [], externalDeps: [], cycle: false,
      openDeps: [], gatesUnchecked: ['G1'], ready: false,
    }],
  })
  const element = mod.__test.MilestoneTab(props({ milestones: [planned] }))
  const text = flatten(element).join(' ')
  assert.match(text, /milestonePlanTitle/)
  assert.match(text, /milestonePlanAi/)
  assert.match(text, /AI rationale/)
  assert.match(text, /milestoneEditOrder/)
  assert.match(text, /milestoneDepends/)
  assert.match(text, /milestoneUnlocks/)
  assert.match(text, /#1 AL1-A-01/)
  assert.match(text, /milestonePlanView/)
  assert.match(text, /milestoneAutoView/)
  assert.match(text, /milestoneEpicView/)
})

test('MilestoneTab: an invalid plan shows the issues and falls back to the auto body', async () => {
  const mod = await loadClient()
  const base = view()
  const invalid = view({
    plan: {
      status: 'invalid', source: 'user', updatedAt: '2026-12-09T00:00:00.000Z', note: '',
      order: ['AL1-A-01'], issues: [{ code: 'violation', message: 'AL1-A-01 must precede AL1-A-02' }],
    },
    orderSource: 'derived',
    derivedOrder: ['AL1-A-01'],
    wps: [{
      ...base.wps[0], order: 1, blocks: [], externalDeps: [], cycle: false,
      openDeps: [], gatesUnchecked: ['G1'], ready: false,
    }],
  })
  const element = mod.__test.MilestoneTab(props({ milestones: [invalid] }))
  const text = flatten(element).join(' ')
  assert.match(text, /milestonePlanInvalid/)
  assert.match(text, /AL1-A-01 must precede AL1-A-02/)
  assert.match(text, /milestoneRestoreAuto/)
  assert.match(text, /milestoneAutoTitle/)
})


test('MilestoneTab: a remembered auto mode does not hide an applied plan', async () => {
  const mod = await loadClient({ getItem: () => 'auto', setItem: () => {} })
  const base = view()
  const planned = view({
    plan: { status: 'applied', source: 'agent', updatedAt: '2026-12-09T00:00:00.000Z', note: 'plan wins', order: ['AL1-A-01'], issues: [] },
    orderSource: 'plan',
    derivedOrder: ['AL1-A-01'],
    wps: [{ ...base.wps[0], order: 1, blocks: [], externalDeps: [], cycle: false, openDeps: [], gatesUnchecked: ['G1'], ready: false }],
  })
  const text = flatten(mod.__test.MilestoneTab(props({ milestones: [planned] }))).join(' ')
  assert.match(text, /milestonePlanTitle/)
  assert.match(text, /plan wins/)
  assert.match(text, /#1 AL1-A-01/)
})

test('MilestoneTab: PR entry is contextual and a linked PR becomes View PR', async () => {
  const mod = await loadClient()
  const worktree = { path: '/w/repo/.dsh/worktrees/al1-a-01', relPath: '.dsh/worktrees/al1-a-01', exists: true }
  const bound = { 'o/r#1:AL1-A-01': { sessionId: 'session-1' } }
  const ready = row({ worktree })
  let text = flatten(mod.__test.MilestoneTab(props({ milestones: [ready], milestoneSessions: bound }))).join(' ')
  assert.match(text, /milestonePrCreate/)
  assert.match(text, /milestonePrNone/)

  const unbound = flatten(mod.__test.MilestoneTab(props({ milestones: [ready] }))).join(' ')
  assert.doesNotMatch(unbound, /milestonePrCreate/, 'no direct entry before a Session/worktree exists')

  const linked = row({ worktree, pr: { number: 99, url: 'https://github.com/o/r/pull/99', createdAt: '2026-12-25T00:00:00.000Z' } })
  text = flatten(mod.__test.MilestoneTab(props({ milestones: [linked], milestoneSessions: bound }))).join(' ')
  assert.match(text, /milestonePrView/)
  assert.match(text, /#99/)
  assert.doesNotMatch(text, /milestonePrCreate/)
})

test('PrDialog opens in its loading state and exposes a close target', async () => {
  const mod = await loadClient()
  let closed = false
  const element = mod.__test.PrDialog({
    t: T, workspaceId: 'ws-1', wp: { wp: 'AL1-A-01', number: 22 },
    onClose: () => { closed = true }, onReload: () => {},
  })
  const text = flatten(element).join(' ')
  assert.match(text, /milestonePrChecking/)
  assert.match(text, /AL1-A-01/)
  const close = findAll(element, (node) => node.props['aria-label'] === 'close')
  assert.ok(close.length > 0)
  close[0].props.onClick()
  assert.equal(closed, true)
})
