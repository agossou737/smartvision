export type SocketStatus = "connecting" | "open" | "closed" | "forbidden";
export type ServerMessage = { type: string; [key: string]: unknown };

type Options = {
  url: string;
  token(): Promise<string>;
  onMessage(message: ServerMessage): void;
  onStatus(status: SocketStatus): void;
  WebSocketImpl?: typeof WebSocket;
};

const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];
// Renew while Keycloak's updateToken(30) still refreshes and the server has not closed at exp.
const RENEW_BEFORE_EXP_MS = 20_000;
const INTERNAL = new Set(["ready", "subscribed", "pong", "error"]);
const CLOSE_FORBIDDEN = 4403;

function expiresAt(token: string): number | undefined {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" ? payload.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

// Protocol of backend/README.md "WebSocket /ws": auth first, wait ready, then subscribe; the token travels in messages only.
export function connectEvents({ url, token, onMessage, onStatus, WebSocketImpl = WebSocket }: Options) {
  let socket: WebSocket | undefined;
  let cameraIds: number[] = [];
  let ready = false;
  let stopped = false;
  let attempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let renewTimer: ReturnType<typeof setTimeout> | undefined;

  const send = (message: object) => socket?.send(JSON.stringify(message));

  function retry() {
    if (stopped) return;
    onStatus("closed");
    retryTimer = setTimeout(open, BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
    attempt += 1;
  }

  function scheduleRenew(current: string) {
    clearTimeout(renewTimer);
    const exp = expiresAt(current);
    if (exp === undefined) return;
    renewTimer = setTimeout(async () => {
      try {
        const fresh = await token();
        send({ type: "auth", token: fresh });
        scheduleRenew(fresh);
      } catch {
        socket?.close();
      }
    }, Math.max(0, exp - Date.now() - RENEW_BEFORE_EXP_MS));
  }

  async function open() {
    if (stopped) return;
    onStatus("connecting");
    let current: string;
    try {
      current = await token();
    } catch {
      retry();
      return;
    }
    if (stopped) return;
    const ws = new WebSocketImpl(url);
    socket = ws;
    ws.onopen = () => send({ type: "auth", token: current });
    ws.onmessage = (event: MessageEvent<string>) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "ready" && !ready) {
        ready = true;
        attempt = 0;
        onStatus("open");
        if (cameraIds.length) send({ type: "subscribe", camera_ids: cameraIds });
        scheduleRenew(current);
      }
      if (!INTERNAL.has(message.type)) onMessage(message);
    };
    ws.onclose = (event: CloseEvent) => {
      ready = false;
      clearTimeout(renewTimer);
      if (stopped) return;
      // 4401 and 1013 need nothing special: every reconnect asks token() first.
      if (event.code === CLOSE_FORBIDDEN) {
        stopped = true;
        onStatus("forbidden");
        return;
      }
      retry();
    };
  }

  void open();

  return {
    subscribe(ids: number[]) {
      cameraIds = ids;
      if (ready) send({ type: "subscribe", camera_ids: ids });
    },
    close() {
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(renewTimer);
      socket?.close();
    },
  };
}
