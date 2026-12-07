import Hls from "hls.js";
import { StreamUnavailable, unavailableFor } from "./whep";

// The token getter is read on every request: an HLS session outlives one access token.
// onEnded fires on a fatal error once playback has started; before that the promise rejects.
export function startHls(url: string, token: () => string, video: HTMLVideoElement, onEnded?: () => void): Promise<{ close(): void }> {
  if (!Hls.isSupported()) return Promise.reject(new Error("hls.js not supported"));
  const hls = new Hls({ xhrSetup: (xhr) => xhr.setRequestHeader("Authorization", `Bearer ${token()}`) });
  let started = false;
  return new Promise((resolve, reject) => {
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      started = true;
      void video.play().catch(() => {});
      resolve({ close: () => hls.destroy() });
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      hls.destroy();
      if (started) return onEnded?.();
      const status = data.response?.code ?? 0;
      reject(unavailableFor(status) ?? (status ? new Error(`hls ${status}`) : new StreamUnavailable("waiting")));
    });
    hls.loadSource(new URL(url, window.location.origin).href);
    hls.attachMedia(video);
  });
}
