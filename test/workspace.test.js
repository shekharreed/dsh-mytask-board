/** Project-selection persistence: the select handler must write localStorage. */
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

async function loadClient() {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const storage = new Map()
  const window = {
    location: { origin: 'http://localhost' },
    localStorage: {
      getItem: (key) => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => { storage.set(key, String(value)) },
    },
    __ModuleLoader__: {
      load({ factory }) {
        factory((id) => {
          if (id === 'react') return ReactStub
          throw new Error(`unexpected require ${id}`)
        })
      },
    },
  }
  let exported
  const originalLoad = window.__ModuleLoader__.load
  window.__ModuleLoader__.load = (options) => {
    originalLoad(options)
    exported = options.factory((id) => {
      if (id === 'react') return ReactStub
      throw new Error(`unexpected require ${id}`)
    })
  }
  vm.runInNewContext(code, { window, console, URL })
  return { exported, storage }
}

test('selectWorkspace persists the chosen project and clears the selected task', async () => {
  const { exported, storage } = await loadClient()
  let selectedWorkspace
  let selectedTask = 'T-0001'
  exported.__test.selectWorkspace('ws-B', (id) => { selectedWorkspace = id }, () => { selectedTask = null })
  assert.equal(selectedWorkspace, 'ws-B')
  assert.equal(selectedTask, null)
  assert.equal(storage.get('dsh.task-board.workspaceId'), 'ws-B')
  assert.equal(exported.__test.readStoredWorkspace(), 'ws-B')
})

test('rememberWorkspace ignores empty values', async () => {
  const { exported, storage } = await loadClient()
  exported.__test.rememberWorkspace('')
  exported.__test.rememberWorkspace(null)
  assert.equal(storage.has('dsh.task-board.workspaceId'), false)
})
