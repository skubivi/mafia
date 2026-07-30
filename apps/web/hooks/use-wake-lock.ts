"use client";

import { useCallback, useEffect, useState } from "react";

type WakeLockSentinelLike = {
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
};

export function useWakeLock() {
  const [active, setActive] = useState(false);
  const [sentinel, setSentinel] = useState<WakeLockSentinelLike>();

  const request = useCallback(async () => {
    const wakeLock = (
      navigator as Navigator & {
        wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> };
      }
    ).wakeLock;
    if (!wakeLock) return false;
    try {
      const next = await wakeLock.request("screen");
      next.addEventListener("release", () => setActive(false));
      setSentinel(next);
      setActive(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(
    () => () => {
      void sentinel?.release();
    },
    [sentinel],
  );

  return { active, request };
}
