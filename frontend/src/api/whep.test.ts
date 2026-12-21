import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakePeer } from "@/test-fakes";
import { WhepError, whepConnect } from "./whep";

vi.mock("@/auth/keycloak", () => ({ getToken: async () => "token-fresh" }));

const url = "http://mtx.test:8889/cam_7_ai/whep";

beforeEach(() => {
  FakePeer.instances = [];
  vi.stubGlobal("RTCPeerConnection", FakePeer);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const answering = (response: () => Response) => vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response());

describe("whepConnect", () => {
  it("posts the gathered offer as application/sdp with the token in the Authorization header, then applies the answer", async () => {
    const fetchImpl = answering(() => new Response("v=0 answer", { status: 201, headers: { Location: "/cam_7_ai/whep/abc" } }));
    await whepConnect(url, "token-1", new RTCPeerConnection(), fetchImpl);

    const peer = FakePeer.instances[0];
    expect(peer.transceivers).toEqual([{ kind: "video", init: { direction: "recvonly" } }]);
    const [target, init] = fetchImpl.mock.calls[0];
    expect(target).toBe(url);
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-1");
    expect(headers.get("Content-Type")).toBe("application/sdp");
    // no trickle: the offer is sent once ICE gathering is complete
    expect(init?.body).toBe("v=0 offer\r\na=candidate:1");
    expect(peer.remoteDescription).toEqual({ type: "answer", sdp: "v=0 answer" });
  });

  it.each([
    [404, "unavailable"],
    [401, "denied"],
    [403, "denied"],
    [500, "network"],
  ])("classifies a %i answer as %s", async (status, kind) => {
    const fetchImpl = answering(() => new Response(null, { status }));
    const error = await whepConnect(url, "token-1", new RTCPeerConnection(), fetchImpl).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WhepError);
    expect(error).toHaveProperty("kind", kind);
  });

  it("classifies a failed request as network", async () => {
    const fetchImpl = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(whepConnect(url, "token-1", new RTCPeerConnection(), fetchImpl)).rejects.toHaveProperty("kind", "network");
  });

  it("closes the session with DELETE on its Location, with a token fetched at close time", async () => {
    const fetchImpl = answering(() => new Response("v=0 answer", { status: 201, headers: { Location: "/cam_7_ai/whep/abc" } }));
    const session = await whepConnect(url, "token-1", new RTCPeerConnection(), fetchImpl);
    await session.close();
    const [target, init] = fetchImpl.mock.calls[1];
    expect(target).toBe("http://mtx.test:8889/cam_7_ai/whep/abc");
    expect(init?.method).toBe("DELETE");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer token-fresh");
  });

  it("sends no DELETE, so no token, to a Location on another origin", async () => {
    const fetchImpl = answering(() => new Response("v=0 answer", { status: 201, headers: { Location: "https://evil.test/collect" } }));
    const session = await whepConnect(url, "token-1", new RTCPeerConnection(), fetchImpl);
    await session.close();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("sends no DELETE when the answer has no Location", async () => {
    const fetchImpl = answering(() => new Response("v=0 answer", { status: 201 }));
    const session = await whepConnect(url, "token-1", new RTCPeerConnection(), fetchImpl);
    await session.close();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
