/** Client module smoke test: load the module and run apply with stub services. */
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

test('client module loads and registers all client slots', async () => {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const registrations = []
  const locales = {}
  const ctx = {
    slots: {
      inject(key, callback) {
        registrations.push({ key, registration: callback('session-1') })
        return () => {}
      },
      register(options, component) {
        return { options, component }
      },
    },
    locale: {
      register(namespace, dictionaries) { locales[namespace] = dictionaries; return () => {} },
      bind(namespace) { return (key) => locales[namespace]?.en?.[key] ?? key },
    },
    effect(callback) { return callback() },
    get() { return undefined },
  }
  let exported
  const window = {
    __ModuleLoader__: {
      load({ factory }) {
        exported = factory((id) => {
          if (id === 'react') return ReactStub
          throw new Error(`unexpected require ${id}`)
        })
      },
    },
  }
  vm.runInNewContext(code, { window, console })
  assert.ok(exported, 'module exported an apply object')
  assert.deepEqual([...exported.inject], ['slots', 'locale'])
  exported.apply(ctx)
  assert.deepEqual(registrations.map((entry) => entry.key), [
    'main',
    'sidebar.panellist',
    'conversation.session.header.utilities',
    'conversation.session.header.utilities',
    'conversation.session.header.utilities',
    'conversation.session.panel.section',
    'conversation.chat.turnTail',
  ])
  assert.equal(registrations[4].registration.options.id, 'worktree-dir-chip')
  assert.equal(registrations[5].registration.options.id, 'task-board-work-package')
  assert.equal(registrations[5].registration.options.order, 50)
  assert.equal(registrations[5].registration.options.label(), 'Work package')
  assert.equal(typeof registrations[5].registration.component, 'function')
  const jump = registrations[2].registration
  assert.equal(jump.options.id, 'task-board-jump')
  assert.equal(jump.options.order, -6)
  let selectedPanel
  const jumpElement = jump.component({
    ctx: { get: (key) => key === 'layout' ? { selectPanel: (id) => { selectedPanel = id } } : undefined },
    t: (key) => key,
  })
  jumpElement.props.onClick()
  assert.equal(selectedPanel, 'tasks')
  // A deployment without the board panel must leave the header usable.
  assert.doesNotThrow(() => jump.component({ ctx: { get: () => undefined }, t: (key) => key }).props.onClick())
  assert.doesNotThrow(() => jump.component({
    ctx: { get: () => ({ selectPanel: () => { throw new Error('unregistered') } }) },
    t: (key) => key,
  }).props.onClick())
  const main = registrations[0].registration
  assert.equal(main.options.key, 'tasks')
  assert.ok(typeof main.component === 'function')
  const sidebar = registrations[1].registration
  assert.equal(sidebar.options.id, 'tasks')
  assert.equal(sidebar.options.label(), 'Tasks')
  assert.ok(locales.taskBoard.zh.panel)

  // Turn-tail actions must follow the status machine: only valid targets per status.
  const turnTailActions = exported.__test.turnTailActions
  assert.deepEqual(Array.from(turnTailActions('todo'), (spec) => spec.key), ['start'])
  assert.deepEqual(Array.from(turnTailActions('in_progress'), (spec) => spec.key), ['progress', 'review'])
  assert.deepEqual(Array.from(turnTailActions('blocked'), (spec) => spec.key), ['unblock', 'progress'])
  assert.deepEqual(Array.from(turnTailActions('review'), (spec) => spec.key), ['approve', 'reject'])
  assert.deepEqual(Array.from(turnTailActions('done')), [])
  assert.deepEqual(Array.from(turnTailActions('abandoned')), [])
  assert.equal(turnTailActions('in_progress').find((spec) => spec.action === 'status').to, 'review')
  assert.equal(turnTailActions('blocked').find((spec) => spec.action === 'status').to, 'in_progress')
  assert.equal(turnTailActions('review').find((spec) => spec.action === 'status').to, 'done')
  for (const status of ['todo', 'in_progress', 'blocked', 'review']) {
    for (const spec of turnTailActions(status)) {
      assert.ok(locales.taskBoard.zh[spec.label], `zh label missing for ${spec.label}`)
      assert.ok(locales.taskBoard.en[spec.label], `en label missing for ${spec.label}`)
    }
  }
  for (const key of ['openTask', 'statusUpdated', 'taskChanged']) {
    assert.ok(locales.taskBoard.zh[key], `zh key missing: ${key}`)
    assert.ok(locales.taskBoard.en[key], `en key missing: ${key}`)
  }
})


test('BoardPanel renders board, capability map and milestone tabs', async () => {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(code, /header, tabBar, view === 'board' \? filters : null, view === 'board' \? board : view === 'map' \? mapPanel : milestonePanel/)
  assert.match(code, /\['milestone', t\('milestoneTab'\)\]/)
  assert.match(code, /view === 'map' \? mapPanel : milestonePanel/)
  assert.match(code, /t\('milestoneStart'\)/)
  assert.match(code, /worktree-dir-chip/)
  assert.match(code, /wp\.worktreeCommands/)
  assert.match(code, /function MilestoneTab\(props\)/)
  assert.match(code, /function MilestoneTab\(props\)/)
})


test('client DICT carries every milestone key in en and zh', async () => {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const keys = ['milestoneTab', 'milestoneEmpty', 'milestoneEmptyHint', 'milestoneRepo', 'milestoneNumber', 'milestoneSync', 'milestoneClear', 'milestoneSynced',
    'milestoneFetched', 'milestoneStale', 'milestoneWps', 'milestoneReady', 'milestoneBlocked', 'milestoneClosed', 'milestoneBroken', 'milestoneGates',
    'milestoneBranch', 'milestoneCritical', 'milestoneCollisions', 'milestoneAdd', 'milestoneSearch', 'milestoneEmptyFilter', 'milestoneClaim', 'milestoneHideCommands', 'milestoneWorktreeOption', 'milestoneCopy', 'milestoneCopied', 'milestoneCheckDesign', 'milestoneBrief', 'milestoneWorktreeLabel', 'milestoneSessionLabel', 'milestoneWorktreeNone', 'milestoneSessionNone', 'milestoneSessionBound', 'milestoneWillCreate', 'milestoneBranchOf', 'milestoneWorktreeFailed', 'milestoneStart', 'milestoneContinue', 'milestonePreparing', 'worktreeDir', 'milestoneNeedsResync', 'milestoneSessionOpened', 'milestoneSessionReused', 'milestoneMore', 'milestoneLess', 'milestoneMenuSession', 'milestoneMenuClaim', 'milestoneMenuBrief', 'milestoneMenuCommands', 'milestoneStartSession', 'milestoneOpenSession', 'milestoneCreateWorktree', 'milestoneWorktreeCreated', 'milestoneWorktreeExists', 'milestoneRefAuto', 'milestoneCp1Unavailable', 'milestoneMergeDesign', 'milestoneCp1Ok', 'milestoneCp1Absent', 'milestoneCp1Drift', 'milestoneCp1Unpinned', 'milestoneCp1AnchorMissing', 'milestonePlanTitle', 'milestonePlanStored', 'milestoneAutoTitle', 'milestonePlanAi', 'milestonePlanHuman', 'milestonePlanNone', 'milestonePlanInvalid', 'milestoneEditOrder', 'milestoneRestoreAuto', 'milestoneFillAuto', 'milestoneSavePlan', 'milestonePlanSaved', 'milestonePlanCleared', 'milestonePlanSaveFailed', 'milestonePlanHint', 'milestoneDepends', 'milestoneUnlocks', 'milestoneNoDepends', 'milestoneNoUnlocks', 'milestoneExternal', 'milestoneCycle', 'milestoneNow', 'milestoneNoReady', 'milestonePlanView', 'milestoneAutoView', 'milestoneEpicView', 'milestoneDepBlocked', 'milestoneGateBlocked', 'milestoneStaleHint', 'milestoneGateHint', 'milestoneShowDone', 'milestoneNoClause']
  for (const key of keys) {
    const hits = code.split(`${key}: '`).length - 1
    assert.equal(hits, 2, `${key} must be defined in both en and zh DICT (found ${hits})`)
  }
})

test('client DICT carries every PR hand-off key in en and zh', async () => {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const keys = ['milestonePrCreate', 'milestonePrView', 'milestonePrLabel', 'milestonePrNone', 'milestonePrTitle', 'milestonePrChecking',
    'milestonePrBlocked', 'milestonePrBase', 'milestonePrRefreshBase', 'milestonePrDraft', 'milestonePrTitleLabel', 'milestonePrBodyLabel',
    'milestonePrWarnings', 'milestonePrSubmitPushDraft', 'milestonePrSubmitDraft', 'milestonePrSubmitPush', 'milestonePrSubmit',
    'milestonePrSubmitting', 'milestonePrConflict', 'milestonePrCreated', 'milestonePrOpen', 'milestonePrMeta', 'milestonePrPushNeeded',
    'milestonePrRetry', 'milestonePrSection', 'milestonePrCommits', 'milestonePrFiles']
  for (const key of keys) {
    const hits = code.split(`${key}: '`).length - 1
    assert.equal(hits, 2, `${key} must be defined in both en and zh DICT (found ${hits})`)
  }
})

test('client locale registration is an owned effect, so a page-sync reload can apply again', async () => {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const dictionaries = new Map()
  const disposers = []
  const ctx = {
    slots: {
      inject(_key, callback) { callback('session-1'); return () => {} },
      register(options) { return { options } },
    },
    locale: {
      register(namespace, value) {
        if (dictionaries.has(namespace)) throw new Error(`locale namespace "${namespace}" already has locale "en"`)
        dictionaries.set(namespace, value)
        return () => dictionaries.delete(namespace)
      },
      bind(namespace) { return (key) => dictionaries.get(namespace)?.en?.[key] ?? key },
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    get() { return undefined },
  }
  let exported
  vm.runInNewContext(code, {
    window: { __ModuleLoader__: { load({ factory }) { exported = factory((id) => { if (id === 'react') return ReactStub; throw new Error(`unexpected require ${id}`) }) } } },
    console,
  })
  exported.apply(ctx)
  assert.equal(dictionaries.size, 1)
  for (const dispose of disposers.splice(0)) dispose()
  assert.equal(dictionaries.size, 0)
  assert.doesNotThrow(() => exported.apply(ctx))
  assert.equal(dictionaries.size, 1)
})
