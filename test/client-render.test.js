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

async function loadClient() {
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
      localStorage: { getItem: () => null, setItem: () => {} },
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
  })
  const text = flatten(element).join(' ')
  assert.match(text, /AL1/)
  assert.match(text, /AL1-A-01/)
  // start commands live behind the claim toggle and are not rendered until opened
  assert.match(text, /milestoneClaim/)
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
  })
  assert.match(flatten(withCheck).join(' '), /milestoneCp1Absent/)
})
