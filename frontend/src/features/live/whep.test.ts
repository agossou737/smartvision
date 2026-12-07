import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { server } from "@/test/server";
import { startWhep, StreamUnavailable } from "./whep";

class FakePeer extends EventTarget {
  static last: FakePeer;
  connectionState = "new";
  iceGatheringState = "complete";
  localDescription: { type: string; sdp: string } | null = null;
  remote: { type: string; sdp: string } | null = null;
  ontrack: ((event: { streams: MediaStream[] }) => void) | null = null;
  closed = false;
  constructor() { super(); FakePeer.last = this; }
  addTransceiver() {}
  async createOffer() { return { type: "offer", sdp: "v=0 offer" }; }
  async setLocalDescription(description: { type: string; sdp: string }) { this.localDescription = description; }
  async setRemoteDescription(description: { type: string; sdp: string }) {
    this.remote = description;
    this.connectionState = "connected";
    this.dispatchEvent(new Event("connectionstatechange"));
  }
  close() { this.closed = true; }
}

const video = () => document.createElement("video");
let seen: { type: string | null; auth: string | null; body: string } | undefined;

beforeEach(() => {
  seen = undefined;
  vi.stubGlobal("RTCPeerConnection", FakePeer);
});
afterEach(() => vi.unstubAllGlobals());

test("the offer is posted as SDP with the bearer and the answer applied", async () => {
  server.use(http.post("*/stream/cam_3_ai/whep", async ({ request }) => {
    seen = { type: request.headers.get("Content-Type"), auth: request.headers.get("Authorization"), body: await request.text() };
    return new HttpResponse("v=0 answer", { status: 201, headers: { "Content-Type": "application/sdp" } });
  }));
  const session = await startWhep("/stream/cam_3_ai/whep", "tok", video());
  expect(seen).toEqual({ type: "application/sdp", auth: "Bearer tok", body: "v=0 offer" });
  expect(FakePeer.last.remote).toEqual({ type: "answer", sdp: "v=0 answer" });
  session.close();
  expect(FakePeer.last.closed).toBe(true);
});

test("a 404 means the stream is not published yet", async () => {
  server.use(http.post("*/stream/cam_3_ai/whep", () => new HttpResponse(null, { status: 404 })));
  await expect(startWhep("/stream/cam_3_ai/whep", "tok", video())).rejects.toEqual(new StreamUnavailable("waiting"));
  expect(FakePeer.last.closed).toBe(true);
});

test.each([401, 403])("a %i means access is refused", async (status) => {
  server.use(http.post("*/stream/cam_3_ai/whep", () => new HttpResponse(null, { status })));
  await expect(startWhep("/stream/cam_3_ai/whep", "tok", video())).rejects.toEqual(new StreamUnavailable("forbidden"));
});

test("a server error is a WebRTC failure, not an unavailable stream", async () => {
  server.use(http.post("*/stream/cam_3_ai/whep", () => new HttpResponse(null, { status: 500 })));
  const failure = await startWhep("/stream/cam_3_ai/whep", "tok", video()).catch((error: unknown) => error);
  expect(failure).not.toBeInstanceOf(StreamUnavailable);
});

test("a connection that fails after it was up is reported once", async () => {
  server.use(http.post("*/stream/cam_3_ai/whep", () => new HttpResponse("v=0 answer", { status: 201 })));
  const onEnded = vi.fn();
  const session = await startWhep("/stream/cam_3_ai/whep", "tok", video(), onEnded);
  FakePeer.last.connectionState = "failed";
  FakePeer.last.dispatchEvent(new Event("connectionstatechange"));
  expect(onEnded).toHaveBeenCalledTimes(1);
  session.close();
  FakePeer.last.connectionState = "closed";
  FakePeer.last.dispatchEvent(new Event("connectionstatechange"));
  expect(onEnded).toHaveBeenCalledTimes(1);
});
