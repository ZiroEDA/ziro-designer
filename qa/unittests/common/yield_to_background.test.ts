// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * `yieldToBackground`: hand the thread back behind every other task - `scheduler.postTask` at
 * background priority, or a timer where there is no scheduler - unlike `yieldToEventLoop`, whose
 * `scheduler.yield()` resumes ahead of them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { yieldToBackground } from '@ziroeda/common/yield_to_event_loop.js';

const g = globalThis as { scheduler?: unknown };
const had = 'scheduler' in g;
const before = g.scheduler;

afterEach(() => {
  if (had) g.scheduler = before;
  else delete g.scheduler;
  vi.useRealTimers();
});

describe('yieldToBackground', () => {
  it("resumes at the scheduler's background priority", async () => {
    const asked: unknown[] = [];
    g.scheduler = {
      yield: () => {
        asked.push('yield');
        return Promise.resolve();
      },
      postTask: (cb: () => void, options: unknown) => {
        asked.push(options);
        cb();
        return Promise.resolve();
      },
    };
    await yieldToBackground();
    expect(asked).toEqual([{ priority: 'background' }]);
  });

  it('resumes after a timer where there is no scheduler', async () => {
    delete g.scheduler;
    vi.useFakeTimers();
    let done = false;
    const p = yieldToBackground().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.runAllTimersAsync();
    await p;
    expect(done).toBe(true);
  });
});
