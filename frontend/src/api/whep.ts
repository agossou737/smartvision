export type WhepErrorKind = "unavailable" | "denied" | "network";

/** A refused WHEP read: nothing published (404), not authorized (401, 403), or anything else. */
export class WhepError extends Error {
  readonly kind: WhepErrorKind;

  constructor(kind: WhepErrorKind) {
    super(`WHEP read failed: ${kind}`);
    this.kind = kind;
  }
}

export type WhepSession = { close: () => Promise<void> };

export type StreamKind = "ai" | "raw";

/** MediaMTX path of a camera (RM-011): `cam_<id>_ai` annotated, `cam_<id>` raw. */
export const whepUrl = (cameraId: number, stream: StreamKind) =>
  `${import.meta.env.VITE_MEDIAMTX_URL}/cam_${cameraId}${stream === "ai" ? "_ai" : ""}/whep`;

function iceGathered(pc: RTCPeerConnection) {
  return new Promise<void>((resolve) => {
    const check = () => {
      if (pc.iceGatheringState !== "complete") return;
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    pc.addEventListener("icegatheringstatechange", check);
    check();
  });
}

/** Reads a stream over WHEP into `pc`; the token goes in the Authorization header only, never in the URL (RM-012). */
export async function whepConnect(url: string, token: string, pc: RTCPeerConnection, fetchImpl: typeof fetch = fetch): Promise<WhepSession> {
  pc.addTransceiver("video", { direction: "recvonly" });
  await pc.setLocalDescription(await pc.createOffer());
  // no trickle ICE: the offer leaves with all its candidates
  await iceGathered(pc);
  const authorization = { Authorization: `Bearer ${token}` };
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { ...authorization, "Content-Type": "application/sdp" },
    body: pc.localDescription?.sdp,
  }).catch(() => {
    throw new WhepError("network");
  });
  if (response.status === 404) throw new WhepError("unavailable");
  if (response.status === 401 || response.status === 403) throw new WhepError("denied");
  if (!response.ok) throw new WhepError("network");
  await pc.setRemoteDescription({ type: "answer", sdp: await response.text() });
  const location = response.headers.get("Location");
  const resource = location === null ? null : new URL(location, url).href;
  return {
    close: async () => {
      if (resource === null) return;
      // best effort: MediaMTX also drops the session once the peer connection closes
      await fetchImpl(resource, { method: "DELETE", headers: authorization }).catch(() => undefined);
    },
  };
}
