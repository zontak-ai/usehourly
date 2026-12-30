/**
 * A tiny stand-in for React's useState, useRef, useMemo, useId and useEffect, so a hook (or a component that only uses
 * those five) can run in the node test environment: there is no DOM here to mount into, so a ref on an element stays
 * null. State takes a function as its first value and as its next value, like React's. A test mocks "react" with
 * `hookRuntime`, then `mount(render, props)` renders once, runs the effects like React does (the last cleanup first,
 * only when a dependency changed), and renders again whenever a state setter changes a value.
 *
 *   vi.mock("react", async (real) => ({ ...(await real<object>()), ...(await import("./helpers/hook-runtime")).hookRuntime }));
 */
type Effect = { deps?: readonly unknown[]; cleanup?: () => void };
type Instance = {
  slots: unknown[];
  effects: Effect[];
  queue: (() => void)[];
  stateAt: number;
  effectAt: number;
  update: () => void;
};

let rendering: Instance | null = null;
let nextId = 0;

function current(): Instance {
  if (!rendering) throw new Error("A hook ran outside mount()");
  return rendering;
}

const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((d, k) => Object.is(d, b[k]));

const resolve = <T, A extends unknown[]>(value: T | ((...args: A) => T), ...args: A): T =>
  typeof value === "function" ? (value as (...args: A) => T)(...args) : value;

export const hookRuntime = {
  useState<T>(initial: T | (() => T)): [T, (next: T | ((before: T) => T)) => void] {
    const instance = current();
    const at = instance.stateAt++;
    if (!(at in instance.slots)) instance.slots[at] = resolve(initial);
    const set = (next: T | ((before: T) => T)) => {
      const value = resolve(next, instance.slots[at] as T);
      if (Object.is(instance.slots[at], value)) return;
      instance.slots[at] = value;
      instance.update();
    };
    return [instance.slots[at] as T, set];
  },
  useRef<T>(initial: T): { current: T } {
    const [ref] = hookRuntime.useState(() => ({ current: initial }));
    return ref;
  },
  useMemo<T>(compute: () => T, deps: readonly unknown[]): T {
    const memo = hookRuntime.useRef<{ value: T; deps: readonly unknown[] } | null>(null);
    if (!memo.current || !sameDeps(memo.current.deps, deps)) memo.current = { value: compute(), deps };
    return memo.current.value;
  },
  useId(): string {
    const [id] = hookRuntime.useState(() => `id-${nextId++}`);
    return id;
  },
  useEffect(run: () => undefined | (() => void), deps?: readonly unknown[]) {
    const instance = current();
    const at = instance.effectAt++;
    const before = instance.effects[at];
    if (before && sameDeps(before.deps, deps)) return;
    instance.queue.push(() => {
      before?.cleanup?.();
      const effect: Effect = { deps };
      instance.effects[at] = effect; // before running it, so a render its setState causes sees it as done
      effect.cleanup = run() ?? undefined;
    });
  },
};

export function mount<P, R>(render: (props: P) => R, initialProps: P) {
  let props = initialProps;
  let value = undefined as R;
  let mounted = true;
  const instance: Instance = { slots: [], effects: [], queue: [], stateAt: 0, effectAt: 0, update };
  // One at a time from the shared queue, so that a render started by an effect finds none left to queue a second time.
  function runEffects() {
    for (let run = instance.queue.shift(); run; run = instance.queue.shift()) run();
  }
  function update() {
    if (!mounted) return;
    runEffects(); // as React: the effects of one render all run before the next one
    const outer = rendering;
    rendering = instance;
    instance.stateAt = 0;
    instance.effectAt = 0;
    try {
      value = render(props);
    } finally {
      rendering = outer;
    }
    runEffects();
  }
  update();
  return {
    get value() {
      return value;
    },
    rerender(next: P) {
      props = next;
      update();
    },
    unmount() {
      mounted = false;
      for (const effect of instance.effects) effect?.cleanup?.();
    },
  };
}
