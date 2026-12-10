import { describe, expect, test } from 'vitest';
import { collected } from '../../test/collected.ts';
import { heldRequestOf } from '../internal/index.ts';

/** The signal of a Request built on `source`, and a weak reference to it, keeping nothing else. */
function signalHeldFrom(source: AbortSignal): { signal: AbortSignal; ref: WeakRef<Request> } {
  const { request } = heldRequestOf('http://127.0.0.1/', { signal: source });
  return { signal: request.signal, ref: new WeakRef(request) };
}

/** Weak references to a Request built on `source` and its signal, its hold released at once, keeping neither. */
function refsReleasedFrom(source: AbortSignal): {
  request: WeakRef<Request>;
  signal: WeakRef<AbortSignal>;
} {
  const { request, release } = heldRequestOf('http://127.0.0.1/', { signal: source });
  release();
  return { request: new WeakRef(request), signal: new WeakRef(request.signal) };
}

describe('heldRequestOf', () => {
  test('a Request held from its signal still aborts with it after a garbage collection', async () => {
    const source = new AbortController();
    const { signal } = signalHeldFrom(source.signal);

    await collected();
    source.abort();

    expect(signal.aborted).toBe(true);
  });

  test('a released Request and its signal are held by nothing once collected', async () => {
    const source = new AbortController();
    const refs = refsReleasedFrom(source.signal);

    await collected();

    expect(refs.request.deref()).toBeUndefined();
    expect(refs.signal.deref()).toBeUndefined();
  });
});
