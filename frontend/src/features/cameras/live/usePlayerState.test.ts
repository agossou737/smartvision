import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WhepError, type WhepErrorKind } from "@/api/whep";
import { type PlayerDeps, usePlayerState } from "./usePlayerState";

const url = "http://mtx.test:8889/cam_7_ai/whep";
let visibility: DocumentVisibilityState = "visible";

function setVisibility(value: DocumentVisibilityState) {
  visibility = value;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

// act flushes React updates only when it ends: small steps let each timer's effect schedule the next one
async function advance(ms: number) {
  const step = 250;
  for (let done = 0; done < ms; done += step) await act(() => vi.advanceTimersByTimeAsync(Math.min(step, ms - done)));
  if (ms === 0) await act(() => vi.advanceTimersByTimeAsync(0));
}

function deps(open: PlayerDeps["open"]) {
  return { token: vi.fn(async (force: boolean) => (force ? "fresh" : "stale")), open: vi.fn(open) };
}

const failing = (kind: WhepErrorKind) => async () => Promise.reject(new WhepError(kind));

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("usePlayerState", () => {
  it("never connects without a stream url (disabled camera)", async () => {
    const d = deps(failing("unavailable"));
    const { result } = renderHook(() => usePlayerState(null, d));
    await advance(60_000);
    expect(result.current.state).toEqual({ kind: "disabled" });
    expect(d.open).not.toHaveBeenCalled();
    expect(d.token).not.toHaveBeenCalled();
  });

  it("retries an unavailable stream every 15 s, only while the tab is visible", async () => {
    const d = deps(failing("unavailable"));
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(0);
    expect(result.current.state).toEqual({ kind: "unavailable" });
    expect(d.open).toHaveBeenCalledTimes(1);

    await advance(15_000);
    expect(d.open).toHaveBeenCalledTimes(2);

    setVisibility("hidden");
    await advance(120_000);
    expect(d.open).toHaveBeenCalledTimes(2);

    setVisibility("visible");
    await advance(14_999);
    expect(d.open).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(d.open).toHaveBeenCalledTimes(3);
  });

  it("waits 1, 2, 4, 8, 16 then 30 s between attempts after a lost connection, with a countdown", async () => {
    const d = deps(failing("network"));
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(0);
    expect(result.current.state).toEqual({ kind: "lost", seconds: 1 });

    let calls = 1;
    for (const wait of [1, 2, 4, 8, 16, 30, 30]) {
      expect(result.current.state).toEqual({ kind: "lost", seconds: wait });
      await advance(wait * 1000 - 1);
      expect(d.open).toHaveBeenCalledTimes(calls);
      await advance(1);
      calls += 1;
      expect(d.open).toHaveBeenCalledTimes(calls);
    }
  });

  it("counts down each second and stops the countdown while the tab is hidden", async () => {
    const d = deps(failing("network"));
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(0);
    await advance(1000);
    await advance(2000);
    expect(result.current.state).toEqual({ kind: "lost", seconds: 4 });
    await advance(1000);
    expect(result.current.state).toEqual({ kind: "lost", seconds: 3 });
    setVisibility("hidden");
    await advance(60_000);
    expect(result.current.state).toEqual({ kind: "lost", seconds: 3 });
    expect(d.open).toHaveBeenCalledTimes(3);
  });

  it("forces one token renewal on a refusal, then shows the refusal without retrying", async () => {
    const d = deps(failing("denied"));
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(0);
    expect(result.current.state).toEqual({ kind: "denied" });
    expect(d.token.mock.calls).toEqual([[false], [true]]);
    expect(d.open.mock.calls.map((call) => call[1])).toEqual(["stale", "fresh"]);

    await advance(300_000);
    expect(d.open).toHaveBeenCalledTimes(2);
    expect(d.token).toHaveBeenCalledTimes(2);
  });

  it("treats a connection that takes more than 10 s as lost, and closes it if it arrives later", async () => {
    let arrive: (close: () => void) => void = () => {};
    const close = vi.fn();
    const d = deps(() => new Promise((resolve) => (arrive = resolve)));
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(10_000);
    expect(result.current.state).toEqual({ kind: "lost", seconds: 1 });
    await act(async () => arrive(close));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("treats an answered connection without a first frame within 10 s as lost", async () => {
    const close = vi.fn();
    const d = deps(async () => close);
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(9_750);
    expect(result.current.state).toEqual({ kind: "connecting" });
    await advance(250);
    expect(result.current.state).toEqual({ kind: "lost", seconds: 1 });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("plays once the first frame arrives and goes back to lost when the connection drops", async () => {
    let drop = () => {};
    const close = vi.fn();
    const d = deps(async (_url, _token, events) => {
      drop = events.drop;
      return close;
    });
    const { result } = renderHook(() => usePlayerState(url, d));
    await advance(0);
    expect(result.current.state).toEqual({ kind: "connecting" });
    act(() => result.current.playing());
    expect(result.current.state).toEqual({ kind: "playing" });
    await advance(20_000);
    expect(result.current.state).toEqual({ kind: "playing" });
    act(() => drop());
    expect(result.current.state).toEqual({ kind: "lost", seconds: 1 });
    expect(close).toHaveBeenCalled();
  });

  it("closes the session when the url changes or the player unmounts", async () => {
    const closes = [vi.fn(), vi.fn()];
    let n = 0;
    const d = deps(async () => closes[n++]);
    const { rerender, unmount } = renderHook(({ u }) => usePlayerState(u, d), { initialProps: { u: url } });
    await advance(0);
    rerender({ u: "http://mtx.test:8889/cam_7/whep" });
    await advance(0);
    expect(closes[0]).toHaveBeenCalledTimes(1);
    expect(d.open.mock.calls[1][0]).toBe("http://mtx.test:8889/cam_7/whep");
    unmount();
    expect(closes[1]).toHaveBeenCalledTimes(1);
  });

  it("announces each state kind once: a retry of an unavailable stream is not announced again", async () => {
    const d = deps(failing("unavailable"));
    const states: string[] = [];
    const announced: string[] = [];
    const { rerender } = renderHook(({ u }) => {
      const player = usePlayerState(u, d);
      states.push(player.state.kind);
      announced.push(player.announced);
      return player;
    }, { initialProps: { u: url } });
    await advance(0);
    await advance(45_000);
    expect(d.open).toHaveBeenCalledTimes(4);
    // the retries go through "connecting", which the announcement skips
    expect(states.filter((kind, i) => kind !== states[i - 1])).toEqual([
      "connecting", "unavailable", "connecting", "unavailable", "connecting", "unavailable", "connecting", "unavailable",
    ]);
    expect(announced.filter((kind, i) => kind !== announced[i - 1])).toEqual(["connecting", "unavailable"]);

    rerender({ u: "http://mtx.test:8889/cam_7/whep" });
    await advance(0);
    expect(announced.filter((kind, i) => kind !== announced[i - 1])).toEqual(["connecting", "unavailable", "connecting", "unavailable"]);
  });

  it("announces a lost connection once, not at each countdown or attempt", async () => {
    const d = deps(failing("network"));
    const announced: string[] = [];
    renderHook(() => {
      const player = usePlayerState(url, d);
      announced.push(player.announced);
      return player;
    });
    await advance(0);
    await advance(8_000);
    expect(d.open.mock.calls.length).toBeGreaterThan(2);
    expect(announced.filter((kind, i) => kind !== announced[i - 1])).toEqual(["connecting", "lost"]);
  });
});
