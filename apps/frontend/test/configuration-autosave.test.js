import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const users = await readFile(new URL('../src/components/user-management.tsx', import.meta.url), 'utf8');

test('user field edits immediately update the containing configuration', () => {
  const body = users.match(/function setDraft\(next: Json\) \{([\s\S]*?)\n  \}/)[1];
  const changes = [];
  let draft;
  const edit = new Function('next', 'editingName', 'users', 'setDraftState', 'setUsers', body);
  const original = { alice: { linger: false }, bob: { isNormalUser: true } };
  const next = { linger: true, description: 'Updated' };
  edit(
    next,
    'alice',
    original,
    (value) => {
      draft = value;
    },
    (value) => changes.push(value)
  );
  assert.deepEqual(draft, next);
  assert.deepEqual(changes, [{ alice: next, bob: original.bob }]);
  assert.equal(original.alice.linger, false);
});

test('inventory autosave serializes writes and flushes pending changes on navigation', () => {
  assert.match(app, /saveQueue\.current = saveQueue\.current\.then/);
  assert.match(app, /JSON\.parse\(raw\)/);
  assert.match(app, /raw === persistedConfiguration\.current/);
  assert.match(app, /return \(\) => \{\s*window\.clearTimeout\(timer\);\s*persist\(\);/);
  assert.match(app, /await saveQueue\.current/);
  assert.doesNotMatch(app, />\s*Save changes\s*</);
});

test('user names and passwords save on blur without an apply or delete confirmation step', () => {
  assert.match(users, /onBlur=\{\(\) => void saveUser\(\)\}/);
  assert.match(users, /!event\.currentTarget\.contains\(event\.relatedTarget\)/);
  assert.match(users, /disabled=\{disabled \|\| saving\}/);
  assert.match(users, /onClick=\{removeUser\}/);
  assert.doesNotMatch(users, /Apply user|user-delete-confirmation/);
});

const autosaveBody = app.slice(
  app.indexOf('  useEffect(() => {') + '  useEffect(() => {'.length,
  app.indexOf('\n  }, [raw,')
);
const runAutosave = new Function(
  'context',
  `with (context) { ${autosaveBody.replace('catch (e: any)', 'catch (e)')} }`
);

function autosaveContext(overrides = {}) {
  const writes = [];
  const timers = new Map();
  const context = {
    machineDetail: false,
    templateDetail: true,
    deploymentInProgress: false,
    section: 'templates',
    selected: 'production',
    nameDraft: 'production',
    raw: JSON.stringify({ modules: [], users: {}, packages: [] }),
    loadedConfiguration: { current: null },
    persistedConfiguration: { current: '' },
    saveQueue: { current: Promise.resolve() },
    api: async (url, options) => writes.push({ url, ...options }),
    refresh: async () => {},
    refreshRepositoryStatus: async () => {},
    setSavedMachine: () => {},
    setStatus: () => {},
    setError: (message) => assert.fail(message),
    window: {
      location: { pathname: '/template/production' },
      setTimeout: (callback) => {
        timers.set(1, callback);
        return 1;
      },
      clearTimeout: (id) => timers.delete(id),
    },
    ...overrides,
  };
  return { context, writes, timers };
}

test('unloaded inventory never autosaves defaults across deployment state transitions', async () => {
  for (const section of ['templates', 'machines']) {
    const { context, writes, timers } = autosaveContext({
      section,
      machineDetail: section === 'machines',
      templateDetail: section === 'templates',
    });
    for (const deploying of [false, true, false]) {
      context.deploymentInProgress = deploying;
      const cleanup = runAutosave(context);
      cleanup?.();
      await context.saveQueue.current;
    }
    assert.equal(timers.size, 0);
    assert.deepEqual(writes, []);
  }
});

test('a buffer loaded for another entry or section cannot be autosaved', () => {
  for (const loaded of [
    { section: 'templates', name: 'other' },
    { section: 'machines', name: 'production' },
  ]) {
    const { context, timers } = autosaveContext({ loadedConfiguration: { current: loaded } });
    assert.equal(runAutosave(context), undefined);
    assert.equal(timers.size, 0);
  }
});

test('loaded configurations stay unchanged during checks and rebuilds; edits still flush', async () => {
  const raw = JSON.stringify({ modules: ['services/ssh'], users: { admin: {} }, packages: ['git'] });
  const { context, writes, timers } = autosaveContext({
    raw,
    loadedConfiguration: { current: { section: 'templates', name: 'production' } },
    persistedConfiguration: { current: raw },
  });
  for (const deploying of [false, true, false]) {
    context.deploymentInProgress = deploying;
    assert.equal(runAutosave(context), undefined);
  }
  assert.deepEqual(writes, []);
  context.raw = JSON.stringify({ ...JSON.parse(raw), packages: ['git', 'vim'] });
  const cleanup = runAutosave(context);
  assert.equal(timers.size, 1);
  cleanup();
  await context.saveQueue.current;
  assert.deepEqual(writes, [{ url: '/templates/production', method: 'PUT', body: context.raw }]);
  assert.equal(context.persistedConfiguration.current, context.raw);
});

test('failed autosave reports the error, preserves persisted state, and allows the next edit', async () => {
  const errors = [];
  const statuses = [];
  const { context } = autosaveContext({
    loadedConfiguration: { current: { section: 'templates', name: 'production' } },
    persistedConfiguration: { current: 'previous document' },
    api: async () => {
      throw new Error('Inventory disk is full');
    },
    setError: (message) => errors.push(message),
    setStatus: (message) => statuses.push(message),
  });
  runAutosave(context)();
  await context.saveQueue.current;
  assert.deepEqual(errors, ['Inventory disk is full']);
  assert.deepEqual(statuses, []);
  assert.equal(context.persistedConfiguration.current, 'previous document');

  const writes = [];
  context.api = async (url, options) => writes.push({ url, ...options });
  context.raw = JSON.stringify({ modules: ['net/wireguard'] });
  runAutosave(context)();
  await context.saveQueue.current;
  assert.deepEqual(writes, [{ url: '/templates/production', method: 'PUT', body: context.raw }]);
  assert.equal(context.persistedConfiguration.current, context.raw);
  assert.deepEqual(statuses, ['Saved']);
});
