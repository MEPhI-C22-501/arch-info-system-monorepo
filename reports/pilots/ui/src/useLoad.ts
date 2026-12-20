import { useCallback, useEffect, useState } from 'react';

export interface Loaded<T> { data: T | null; error: unknown; loading: boolean; reload: () => void }

/** Runs a request when its dependencies change; a newer request wins over an older one. */
export function useLoad<T>(request: () => Promise<T>, deps: unknown[], live = false): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const [attempt, setAttempt] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(request, deps);
  useEffect(() => {
    let current = true;
    let sequence = 0;
    const fetchData = () => {
      const id = ++sequence;
      run().then(
        (data) => current && id === sequence && setState({ data, error: null, loading: false }),
        (error) => current && id === sequence && setState({ data: null, error, loading: false }),
      );
    };
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchData();
    if (live) window.addEventListener('reports-changed', fetchData);
    return () => { current = false; window.removeEventListener('reports-changed', fetchData); };
  }, [run, attempt, live]);
  return { ...state, reload: () => setAttempt((n) => n + 1) };
}
