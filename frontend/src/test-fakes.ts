/** Stand-in for RTCPeerConnection, which jsdom lacks: install it with `vi.stubGlobal("RTCPeerConnection", FakePeer)`. */
export class FakePeer {
  static instances: FakePeer[] = [];
  iceGatheringState: RTCIceGatheringState = "new";
  connectionState: RTCPeerConnectionState = "new";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  transceivers: { kind: string; init: RTCRtpTransceiverInit | undefined }[] = [];
  closed = false;
  ontrack: ((event: RTCTrackEvent) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  private listeners = new Set<() => void>();

  constructor() {
    FakePeer.instances.push(this);
  }

  addTransceiver(kind: string, init?: RTCRtpTransceiverInit) {
    this.transceivers.push({ kind, init });
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: "v=0 offer" };
  }

  async setLocalDescription(description: RTCSessionDescriptionInit) {
    this.localDescription = description;
    // candidates arrive after the offer, as in a browser
    setTimeout(() => {
      this.localDescription = { type: "offer", sdp: "v=0 offer\r\na=candidate:1" };
      this.iceGatheringState = "complete";
      this.listeners.forEach((listener) => listener());
    });
  }

  async setRemoteDescription(description: RTCSessionDescriptionInit) {
    this.remoteDescription = description;
  }

  addEventListener(_type: "icegatheringstatechange", listener: () => void) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "icegatheringstatechange", listener: () => void) {
    this.listeners.delete(listener);
  }

  close() {
    this.closed = true;
  }
}
