import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBatcher, debounce } from './debounce';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('debounce', () => {
  it('몰린 호출은 마지막 인자로 한 번만 실행', () => {
    const fn = vi.fn();
    const d = debounce(fn, 120);
    d(1); d(2); d(3);
    vi.advanceTimersByTime(119);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(3);
  });
  it('간격이 벌어지면 각각 실행, cancel 하면 실행 안 함', () => {
    const fn = vi.fn();
    const d = debounce(fn, 120);
    d('a'); vi.advanceTimersByTime(200);
    d('b'); vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(2);
    d('c'); d.cancel(); vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('createBatcher', () => {
  it('120ms 안에 몰린 요청을 중복 없이 한 번에 처리', () => {
    const fn = vi.fn();
    const b = createBatcher<string>(fn, 120);
    b.add('players'); b.add('answers'); b.add('players');
    vi.advanceTimersByTime(120);
    expect(fn).toHaveBeenCalledTimes(1);
    expect([...fn.mock.calls[0][0]].sort()).toEqual(['answers', 'players']);
  });
  it('계속 들어와도 첫 요청 기준 ms 안에 실행된다 (밀리지 않음)', () => {
    const fn = vi.fn();
    const b = createBatcher<string>(fn, 120);
    for (let t = 0; t < 100; t += 20) { b.add('all'); vi.advanceTimersByTime(20); }
    vi.advanceTimersByTime(40);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('처리 뒤 새 요청은 다음 묶음, cancel 하면 버린다', () => {
    const fn = vi.fn();
    const b = createBatcher<string>(fn, 120);
    b.add('x'); vi.advanceTimersByTime(120);
    b.add('y'); vi.advanceTimersByTime(120);
    expect(fn).toHaveBeenCalledTimes(2);
    b.add('z'); b.cancel(); vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
