import Hls from "hls.js";
import { StreamUnavailable, unavailableFor } from "./whep";

// The token getter is read on every request: an HLS session outlives one access token.
export function startHls(url: string, token: () => string, video: HTMLVideoElement): Promise<{ close(): void }> {
  if (!Hls.isSupported()) return Promise.reject(new Error("hls.js not supported"));
  const hls = new Hls({ xhrSetup: (xhr) => xhr.setRequestHeader("Authorization", `Bearer ${token()}`) });
  return new Promise((resolve, reject) => {
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      void video.play().catch(() => {});
      resolve({ close: () => hls.destroy() });
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      hls.destroy();
      const status = data.response?.code ?? 0;
      reject(unavailableFor(status) ?? (status ? new Error(`hls ${status}`) : new StreamUnavailable("waiting")));
    });
    hls.loadSource(new URL(url, window.location.origin).href);
    hls.attachMedia(video);
  });
}
