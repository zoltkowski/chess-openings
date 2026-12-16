// Simulate asynchronous same-document traversals, including reload and Forward.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/menuHistory.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
});
const url = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
const { registerMenu, watchMenuHistory } = await import(url);

const entries = [{ site: 'previous' }, { app: 'trainer' }];
let index = 1;
const pending = [];
globalThis.window = new EventTarget();
window.history = {
  get state() { return entries[index]; },
  get length() { return entries.length; },
  pushState(state) { entries.splice(++index, entries.length, state); },
  replaceState(state) { entries[index] = state; },
  go(delta) { pending.push(delta); },
};
async function settle(expectedIndex) {
  await Promise.resolve();
  for (let count = 0; pending.length; count++) {
    assert(count < 5, 'history loop');
    index += pending.shift();
    assert(index >= 0 && index < entries.length, 'out of bounds traversal');
    window.dispatchEvent(new Event('popstate'));
    await Promise.resolve();
  }
  assert.equal(index, expectedIndex);
}
const dismissed = [];
function mount(name) {
  const close = registerMenu(() => { dismissed.push(name); close(); return true; });
  return close;
}

const stop = watchMenuHistory();
mount('StrictMode setup')();
mount('options');
await settle(2);
mount('analysis');
await settle(3);
window.history.go(-1);
await settle(2);
assert.deepEqual(dismissed, ['analysis']);
window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
await settle(1);
assert.deepEqual(dismissed, ['analysis', 'options']);
window.history.go(1);
await settle(1);
assert.deepEqual(window.history.state, { app: 'trainer' });

const close = mount('options');
await settle(2);
close();
await Promise.resolve(); // Open another menu before the cleanup popstate.
const closeNext = mount('filters');
await settle(2);
assert.deepEqual(dismissed, ['analysis', 'options']);
closeNext();
const unlock = registerMenu(() => false);
await settle(2);
window.history.go(-1);
await settle(2);
unlock();
await settle(1);

mount('filters');
mount('token');
await settle(3);
const restoredState = window.history.state;
stop();
const reloaded = await import(`${url}#reload`);
reloaded.watchMenuHistory();
await settle(1);
window.history.go(-1);
await settle(0);
assert.equal(window.history.state.site, 'previous');
window.history.go(1);
await settle(1);

// A standalone launch may restore just the active entry.
entries.splice(0, entries.length, restoredState);
index = 0;
window.dispatchEvent(new Event('popstate'));
await settle(0);
assert.deepEqual(window.history.state, { app: 'trainer' });
console.log('Menu history checks passed.');
