import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connectEvents, type SocketStatus } from "./socket";

class FakeSocket {
  static instances: FakeSocket[] = [];
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() {}
  open() { this.onopen?.(); }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
  drop(code: number) { this.onclose?.({ code }); }
}

const jwt = (expSeconds: number) => `h.${btoa(JSON.stringify({ exp: expSeconds }))}.s`;
let statuses: SocketStatus[];
let token: ReturnType<typeof vi.fn<() => Promise<string>>>;
const last = () => FakeSocket.instances.at(-1)!;

function connect(onMessage = vi.fn()) {
  return connectEvents({ url: "ws://test/ws", token, onMessage, onStatus: (s) => statuses.push(s), WebSocketImpl: FakeSocket as unknown as typeof WebSocket });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  FakeSocket.instances = [];
  statuses = [];
  token = vi.fn(async () => jwt(3600));
});
afterEach(() => vi.useRealTimers());

test("the auth message is sent first", async () => {
  connect();
  await vi.advanceTimersByTimeAsync(0);
  last().open();
  expect(last().sent[0]).toEqual({ type: "auth", token: jwt(3600) });
});

test("subscribe waits for ready", async () => {
  const connection = connect();
  await vi.advanceTimersByTimeAsync(0);
  last().open();
  connection.subscribe([3, 4]);
  expect(last().sent).toHaveLength(1);
  last().receive({ type: "ready" });
  expect(last().sent[1]).toEqual({ type: "subscribe", camera_ids: [3, 4] });
  expect(statuses.at(-1)).toBe("open");
});

test("reconnects after 1 then 2 seconds", async () => {
  connect();
  await vi.advanceTimersByTimeAsync(0);
  last().drop(1006);
  await vi.advanceTimersByTimeAsync(999);
  expect(FakeSocket.instances).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(FakeSocket.instances).toHaveLength(2);
  last().drop(1006);
  await vi.advanceTimersByTimeAsync(1999);
  expect(FakeSocket.instances).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(FakeSocket.instances).toHaveLength(3);
});

test("a 4401 close asks for a fresh token before reconnecting", async () => {
  connect();
  await vi.advanceTimersByTimeAsync(0);
  last().open();
  last().receive({ type: "ready" });
  last().drop(4401);
  await vi.advanceTimersByTimeAsync(1000);
  expect(token).toHaveBeenCalledTimes(2);
  expect(FakeSocket.instances).toHaveLength(2);
});

test("a 4403 close stops and reports forbidden", async () => {
  connect();
  await vi.advanceTimersByTimeAsync(0);
  last().drop(4403);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(FakeSocket.instances).toHaveLength(1);
  expect(statuses.at(-1)).toBe("forbidden");
});

test("the token is renewed in place before it expires", async () => {
  token.mockResolvedValueOnce(jwt(60)).mockResolvedValueOnce(jwt(120));
  connect();
  await vi.advanceTimersByTimeAsync(0);
  last().open();
  last().receive({ type: "ready" });
  await vi.advanceTimersByTimeAsync(40_000);
  expect(last().sent.at(-1)).toEqual({ type: "auth", token: jwt(120) });
  expect(FakeSocket.instances).toHaveLength(1);
});

test("protocol replies stay internal, events reach the handler", async () => {
  const onMessage = vi.fn();
  connect(onMessage);
  await vi.advanceTimersByTimeAsync(0);
  last().open();
  last().receive({ type: "ready" });
  last().receive({ type: "subscribed", camera_ids: [] });
  last().receive({ type: "ALERT_UPDATED", alert: { id: 1 } });
  expect(onMessage).toHaveBeenCalledExactlyOnceWith({ type: "ALERT_UPDATED", alert: { id: 1 } });
});

test("close stops reconnecting", async () => {
  const connection = connect();
  await vi.advanceTimersByTimeAsync(0);
  connection.close();
  last().drop(1000);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(FakeSocket.instances).toHaveLength(1);
});
