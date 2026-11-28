/**
 * 짧은 시간 안에 몰린 호출을 한 번으로 묶는다 (trailing). 마지막 호출 후 ms 뒤에 한 번 실행.
 */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastArgs: A | undefined;
  const run = () => {
    timer = undefined;
    const a = lastArgs as A;
    lastArgs = undefined;
    fn(...a);
  };
  const debounced = (...args: A) => {
    lastArgs = args;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  debounced.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    lastArgs = undefined;
  };
  debounced.pending = () => timer !== undefined;
  return debounced;
}

/**
 * 요청 종류를 모아 두었다가 첫 요청 후 ms 뒤에 한 번에 처리한다.
 * (debounce 와 달리 계속 들어와도 첫 요청 기준 ms 안에는 반드시 실행 → 응답이 밀리지 않는다)
 */
export function createBatcher<T>(onFlush: (items: Set<T>) => void, ms: number) {
  let items = new Set<T>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (items.size === 0) return;
    const batch = items;
    items = new Set();
    onFlush(batch);
  };
  return {
    add(item: T) {
      items.add(item);
      if (timer === undefined) timer = setTimeout(flush, ms);
    },
    flush,
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      items = new Set();
    },
  };
}
