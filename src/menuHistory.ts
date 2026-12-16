// One same-URL entry per visible layer, including dialogs opened from a menu.
// The callback returns false while dismissal is blocked by a running operation.
const menus: Array<() => boolean> = [];
let returning = false;

function menuDepth(): number {
  const depth = window.history.state?.openingsMenuDepth;
  return Number.isSafeInteger(depth) && depth > 0 ? depth : 0;
}

function syncHistory() {
  if (returning) return;
  const { history } = window;
  let depth = menuDepth();
  if (depth >= history.length) {
    // A standalone session may restore the current entry without its parents.
    const state = { ...history.state };
    delete state.openingsMenuDepth;
    history.replaceState(state, '');
    depth = 0;
  }
  if (depth > menus.length) {
    // Closed by a button, backdrop, or Escape. Traversal is asynchronous and
    // its popstate must not close a parent or a menu opened in the meantime.
    returning = true;
    history.go(menus.length - depth);
    return;
  }
  for (let i = depth + 1; i <= menus.length; i++) {
    history.pushState({ ...history.state, openingsMenuDepth: i }, '');
  }
}

function onPopState() {
  if (!returning && menuDepth() < menus.length && menus.at(-1)?.()) return;
  returning = false;
  syncHistory();
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
  if (menus.at(-1)?.()) event.preventDefault();
}

export function watchMenuHistory() {
  // Reload and Forward can revisit temporary entries with no dialog mounted.
  // Return to the app entry, leaving unrelated browser history untouched.
  window.addEventListener('popstate', onPopState);
  window.addEventListener('keydown', onKeyDown);
  syncHistory();
  return () => {
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('keydown', onKeyDown);
  };
}

export function registerMenu(dismiss: () => boolean) {
  menus.push(dismiss);
  // Wait for all mount/unmount effects of this render, so switching dialogs
  // and React StrictMode's setup/cleanup cycle both reuse the same entry.
  queueMicrotask(syncHistory);
  return () => {
    menus.splice(menus.indexOf(dismiss), 1);
    queueMicrotask(syncHistory);
  };
}
