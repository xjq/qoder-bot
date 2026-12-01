import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfigStore } from '../config-store.mjs';

const uuid = () => '00000000-0000-4000-8000-000000000000';

test('async credential writes are serialized and a superseded candidate never activates', async () => {
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const writes = [];
  const credentials = {
    read: async () => null,
    save: async pat => { writes.push(`start:${pat}`); started(); await gate; writes.push(`end:${pat}`); },
    remove: async () => { writes.push('remove'); },
  };
  const store = createConfigStore(credentials, { randomUUID: uuid });
  const first = store.beginChange();
  const activating = store.activate(first.changeId, { pat: 'old-pat', cache: null, sync: {} });
  await entered;
  const second = store.beginChange();
  const replacement = store.activate(second.changeId, { pat: 'new-pat', cache: null, sync: {} });
  release();
  await assert.rejects(activating, { code: 'CONFIG_CHANGED' });
  await replacement;
  assert.deepEqual(writes, ['start:old-pat', 'end:old-pat', 'start:new-pat', 'end:new-pat']);
  assert.equal(store.snapshot().pat, 'new-pat');
});

test('a queued save is skipped once its candidate has been superseded before it starts', async () => {
  let firstStarted;
  const firstEntered = new Promise(resolve => { firstStarted = resolve; });
  let releaseFirst;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  const writes = [];
  const credentials = {
    read: async () => null,
    save: async pat => {
      writes.push(`start:${pat}`);
      if (pat === 'first-pat') { firstStarted(); await firstGate; }
      writes.push(`end:${pat}`);
    },
    remove: async () => { writes.push('remove'); },
  };
  const store = createConfigStore(credentials, { randomUUID: uuid });
  const first = store.beginChange();
  const activatingFirst = store.activate(first.changeId, { pat: 'first-pat', cache: null, sync: {} });
  await firstEntered;
  const second = store.beginChange();
  const activatingSecond = store.activate(second.changeId, { pat: 'queued-pat', cache: null, sync: {} });
  const third = store.beginChange();
  const activatingThird = store.activate(third.changeId, { pat: 'final-pat', cache: null, sync: {} });
  releaseFirst();
  await assert.rejects(activatingFirst, { code: 'CONFIG_CHANGED' });
  await assert.rejects(activatingSecond, { code: 'CONFIG_CHANGED' });
  await activatingThird;
  assert.deepEqual(writes, ['start:first-pat', 'end:first-pat', 'start:final-pat', 'end:final-pat']);
  assert.equal(store.snapshot().pat, 'final-pat');
});