// "waiting": MediaMTX has no publisher on the path yet (404); "forbidden": the auth hook refused (401 or 403).
export class StreamUnavailable extends Error {
  readonly kind: "waiting" | "forbidden";

  constructor(kind: "waiting" | "forbidden") {
    super(kind);
    this.kind = kind;
    this.name = "StreamUnavailable";
  }
}

export function unavailableFor(status: number): StreamUnavailable | undefined {
  if (status === 404) return new StreamUnavailable("waiting");
  if (status === 401 || status === 403) return new StreamUnavailable("forbidden");
  return undefined;
}

const CONNECT_TIMEOUT_MS = 10_000;

function gathered(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => peer.iceGatheringState === "complete" && resolve();
    peer.addEventListener("icegatheringstatechange", done);
    // Host candidates are enough on the local network; do not wait forever for a STUN that is not configured.
    setTimeout(resolve, 2000);
  });
}

function connected(peer: RTCPeerConnection): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (peer.connectionState === "connected") resolve();
      if (peer.connectionState === "failed" || peer.connectionState === "closed") reject(new Error("webrtc connection failed"));
    };
    peer.addEventListener("connectionstatechange", check);
    check();
    setTimeout(() => reject(new Error("webrtc connection timeout")), CONNECT_TIMEOUT_MS);
  });
}

// WHEP (RFC 9725) against MediaMTX: one recvonly video transceiver, the offer sent once ICE gathering is done.
// onEnded fires once if the connection fails or closes after it was up (publisher gone, network cut).
export async function startWhep(url: string, token: string, video: HTMLVideoElement, onEnded?: () => void): Promise<{ close(): void }> {
  const peer = new RTCPeerConnection();
  try {
    peer.addTransceiver("video", { direction: "recvonly" });
    peer.ontrack = (event) => {
      video.srcObject = event.streams[0];
    };
    await peer.setLocalDescription(await peer.createOffer());
    await gathered(peer);
    const response = await fetch(new URL(url, window.location.origin), {
      method: "POST",
      headers: { "Content-Type": "application/sdp", Authorization: `Bearer ${token}` },
      body: peer.localDescription!.sdp,
    });
    const unavailable = unavailableFor(response.status);
    if (unavailable) throw unavailable;
    if (!response.ok) throw new Error(`whep answer ${response.status}`);
    await peer.setRemoteDescription({ type: "answer", sdp: await response.text() });
    await connected(peer);
  } catch (error) {
    peer.close();
    throw error;
  }
  let open = true;
  peer.addEventListener("connectionstatechange", () => {
    if (open && (peer.connectionState === "failed" || peer.connectionState === "closed")) {
      open = false;
      onEnded?.();
    }
  });
  return {
    close: () => {
      open = false;
      peer.close();
    },
  };
}
