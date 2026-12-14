import { useCallback, useState } from "react";
import { safeLink, type FrameFailKind, type FrameState } from "@kaigilb/gilbplatformcode-sealed-frame";

/** What one open document's frame has said so far: its failure, which frame is shown, its last state, and the one link row. */
export function useFrameSession(key: string) {
  const [fail, setFail] = useState<{ id: string; kind: FrameFailKind } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [shownId, setShownId] = useState<string | null>(null);
  const [state, setState] = useState<FrameState | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const frameId = `${key}:${attempt}`;
  const retry = useCallback(() => {
    setFail(null);
    setAttempt((a) => a + 1);
  }, []);
  const onLink = useCallback((url: string) => {
    const safe = safeLink(url);
    if (safe) setLink(safe);
  }, []);
  return { fail, setFail, frameId, retry, shownId, setShownId, state, setState, link, setLink, onLink, failed: !!fail && fail.id === frameId };
}
export type FrameSession = ReturnType<typeof useFrameSession>;
