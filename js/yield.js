// =============================================================================
// yield.js — cooperative scheduling helpers for boot-time work
//
// WHY THIS EXISTS
//   Boot used `await new Promise(r => requestAnimationFrame(r))` between small
//   units of work. A rAF yield costs a whole display frame (~16 ms, or 33 ms
//   under load) *per yield* no matter how little work was done, and rAF does
//   not fire at all in a background tab, so a loading game would freeze if the
//   player alt-tabbed. With thousands of yields that was tens of seconds of
//   pure waiting.
//
//   yieldToMain() hands control back to the browser for one task (so input and
//   paint still get their turn) but resumes immediately. makeSlicer() only
//   yields once a time budget has been spent, so cheap work is never throttled.
// =============================================================================

const hasSchedulerYield =
  typeof globalThis.scheduler === 'object' && typeof globalThis.scheduler.yield === 'function';

let channel = null;
let pending = [];

function ensureChannel() {
  if (channel) return;
  channel = new MessageChannel();
  channel.port1.onmessage = () => {
    const run = pending;
    pending = [];
    for (let i = 0; i < run.length; i++) run[i]();
  };
}

/** Resolve on the next task. Lets the browser paint/handle input; no 16 ms wait. */
export function yieldToMain() {
  if (hasSchedulerYield) return globalThis.scheduler.yield();
  if (typeof MessageChannel === 'undefined') return new Promise((r) => setTimeout(r, 0));
  ensureChannel();
  return new Promise((resolve) => {
    pending.push(resolve);
    channel.port2.postMessage(0);
  });
}

/** Resolve on the next animation frame (use only when a paint is genuinely needed). */
export function nextFrame() {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(finish);
    // rAF never fires in a hidden tab; don't let boot hang on it.
    setTimeout(finish, 100);
  });
}

/**
 * Returns an async function that yields to the main thread only when more than
 * `budgetMs` has elapsed since the last yield. Call it freely inside tight loops.
 */
export function makeSlicer(budgetMs = 10) {
  let last = performance.now();
  return async function maybeYield() {
    const now = performance.now();
    if (now - last < budgetMs) return false;
    await yieldToMain();
    last = performance.now();
    return true;
  };
}
