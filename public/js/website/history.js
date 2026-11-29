// Undo and redo for the page editor: a stack of earlier copies of the page. Typing in one field coalesces
// into a single step once it pauses for `idle` ms; every other change is its own step. Pure: the clock is
// passed in, so tests are repeatable.
export function createHistory({ limit = 100, idle = 800, now = () => Date.now() } = {}) {
  let past = [];
  let future = [];
  let lastKey = null;
  let lastAt = 0;
  return {
    // Call with the document as it was BEFORE the change. `key` names a field being typed in (or null).
    record(before, key = null) {
      const t = now();
      const typing = key != null && key === lastKey && t - lastAt < idle;
      lastKey = key;
      lastAt = t;
      future = [];
      if (typing) return; // still the same burst of typing: the step already holds the starting copy
      past.push(before);
      if (past.length > limit) past.shift();
    },
    undo(current) {
      if (!past.length) return null;
      future.push(current);
      lastKey = null;
      return past.pop();
    },
    redo(current) {
      if (!future.length) return null;
      past.push(current);
      lastKey = null;
      return future.pop();
    },
    // Anything that isn't a field edit (a click, a move) ends the burst, so the next typing starts a new step.
    breakRun() { lastKey = null; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    clear() { past = []; future = []; lastKey = null; },
  };
}
