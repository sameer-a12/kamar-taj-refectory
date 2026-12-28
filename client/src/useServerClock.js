import { useEffect, useState } from 'react';

export function useServerClock(serverNow, receivedAtMs) {
  const offset =
    serverNow == null || receivedAtMs == null ? null : Date.parse(serverNow) - receivedAtMs;
  const [browserNow, setBrowserNow] = useState(() => Date.now());

  useEffect(() => {
    if (offset === null) {
      return undefined;
    }
    setBrowserNow(Date.now());
    const timer = setInterval(() => setBrowserNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [offset]);

  return offset === null ? null : browserNow + offset;
}
