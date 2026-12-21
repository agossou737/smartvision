import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WhepError, type WhepErrorKind, whepConnect } from "@/api/whep";
import { getToken } from "@/auth/keycloak";

/** The player states of ECR-005; `seconds` counts down to the next attempt. */
export type PlayerState =
  | { kind: "connecting" }
  | { kind: "playing" }
  | { kind: "unavailable" }
  | { kind: "denied" }
  | { kind: "lost"; seconds: number }
  | { kind: "disabled" };

export type PeerEvents = { track: (stream: MediaStream) => void; drop: () => void };

export type PlayerDeps = {
  token: (force: boolean) => Promise<string>;
  /** Opens a WHEP read and resolves with the function that closes it. */
  open: (url: string, token: string, events: PeerEvents) => Promise<() => void>;
};

const backoffSeconds = [1, 2, 4, 8, 16, 30];
const connectTimeoutMs = 10_000;
const unavailableRetryMs = 15_000;
const dropGraceMs = 5_000;

async function openWhep(url: string, token: string, events: PeerEvents) {
  const pc = new RTCPeerConnection();
  let grace: ReturnType<typeof setTimeout> | undefined;
  pc.ontrack = (event) => events.track(event.streams[0] ?? new MediaStream([event.track]));
  pc.onconnectionstatechange = () => {
    clearTimeout(grace);
    if (pc.connectionState === "failed") events.drop();
    // a short network blip recovers by itself: only a cut of more than 5 s counts as lost
    else if (pc.connectionState === "disconnected") grace = setTimeout(events.drop, dropGraceMs);
  };
  try {
    const session = await whepConnect(url, token, pc);
    return () => {
      clearTimeout(grace);
      // DELETE first: closing the peer first ends the session and the DELETE then answers 404
      void session.close().finally(() => pc.close());
    };
  } catch (error) {
    pc.close();
    throw error;
  }
}

const disabledState: PlayerState = { kind: "disabled" };
const connectingState: PlayerState = { kind: "connecting" };
const playerDeps: PlayerDeps = { token: getToken, open: openWhep };

const subscribeVisibility = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
};
const isVisible = () => document.visibilityState === "visible";

/**
 * Reads `url` over WHEP (null: disabled camera, no request). Retries a lost connection after 1, 2, 4, 8, 16 then 30 s
 * and an unavailable stream every 15 s, only while the tab is visible; renews the token once on a refusal.
 */
export function usePlayerState(url: string | null, deps: PlayerDeps = playerDeps) {
  const [attempt, setAttempt] = useState(0);
  // each result is tagged with its attempt, so a new attempt starts as "connecting" without resetting state in the effect
  const [outcome, setOutcome] = useState<{ key: string; state: PlayerState } | null>(null);
  const [media, setMedia] = useState<{ key: string; stream: MediaStream } | null>(null);
  const failures = useRef(0);
  const firstFrame = useRef<() => void>(() => {});
  const visible = useSyncExternalStore(subscribeVisibility, isVisible);
  const key = `${attempt} ${url}`;
  const state = url === null ? disabledState : outcome?.key === key ? outcome.state : connectingState;
  const [announced, setAnnounced] = useState({ url, kind: state.kind });
  // a retry's "connecting" is not news: each state kind is announced once, a new stream starts over (ECR-005)
  if (announced.url !== url || (state.kind !== announced.kind && state.kind !== "connecting")) setAnnounced({ url, kind: state.kind });
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const playing = useCallback(() => {
    firstFrame.current();
    failures.current = 0;
    setOutcome({ key, state: { kind: "playing" } });
  }, [key]);

  useEffect(() => {
    failures.current = 0;
  }, [url]);

  useEffect(() => {
    if (url === null) return;
    const key = `${attempt} ${url}`;
    let active = true;
    let close: (() => void) | undefined;

    // once failed, the attempt is over: its late events are ignored and a late connection is closed at once
    const fail = (kind: WhepErrorKind) => {
      if (!active) return;
      active = false;
      clearTimeout(deadline);
      close?.();
      close = undefined;
      setMedia(null);
      if (kind !== "network") return setOutcome({ key, state: { kind } });
      const seconds = backoffSeconds[Math.min(failures.current, backoffSeconds.length - 1)];
      failures.current += 1;
      setOutcome({ key, state: { kind: "lost", seconds } });
    };
    // no first frame within 10 s (slow answer, ICE that never connects) counts as a lost connection
    const deadline = setTimeout(() => fail("network"), connectTimeoutMs);
    firstFrame.current = () => clearTimeout(deadline);
    const events: PeerEvents = { track: (stream) => active && setMedia({ key, stream }), drop: () => fail("network") };
    const connect = async (force: boolean) => {
      const token = await deps.token(force);
      // left before the token came back (StrictMode's first run, a quick stream switch): no request
      if (!active) throw new WhepError("network");
      return deps.open(url, token, events);
    };

    void (async () => {
      try {
        let opened: () => void;
        try {
          opened = await connect(false);
        } catch (error) {
          if (!(error instanceof WhepError && error.kind === "denied")) throw error;
          // the token may have been revoked since it was issued: one forced renewal before giving up
          opened = await connect(true);
        }
        if (active) close = opened;
        else opened();
      } catch (error) {
        fail(error instanceof WhepError ? error.kind : "network");
      }
    })();

    return () => {
      active = false;
      clearTimeout(deadline);
      close?.();
    };
  }, [url, attempt, deps]);

  useEffect(() => {
    if (!visible) return;
    if (state.kind === "unavailable") {
      const timer = setTimeout(retry, unavailableRetryMs);
      return () => clearTimeout(timer);
    }
    if (state.kind === "lost") {
      const { seconds } = state;
      const timer = setTimeout(() => (seconds > 1 ? setOutcome({ key, state: { kind: "lost", seconds: seconds - 1 } }) : retry()), 1000);
      return () => clearTimeout(timer);
    }
  }, [state, key, visible, retry]);

  return { state, announced: announced.kind, stream: media?.key === key ? media.stream : null, playing, retry };
}
