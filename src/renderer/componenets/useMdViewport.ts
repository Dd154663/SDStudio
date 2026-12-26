import { useEffect, useState } from 'react';

// Tailwind md: 화면 폭 기준. 플랫폼과 무관하다.
const MD_QUERY = '(min-width: 768px)';
export function useMdViewport(): boolean {
  const get = () =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MD_QUERY).matches
      : false;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(MD_QUERY);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return wide;
}
