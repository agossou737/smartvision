import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { useSession } from "@/features/auth/useSession";
import { useCameras } from "@/features/cameras/queries";
import { connectEvents } from "./socket";
import { routeMessage, useLiveStore } from "./useLiveStore";

export function LiveProvider({ children }: { children: ReactNode }) {
  const { token } = useSession();
  const queryClient = useQueryClient();
  const cameraIds = useCameras().data?.items.map((camera) => camera.id).join(",");

  // Every page needs ALERT_UPDATED (sidebar badge, dashboard, alerts) and the hub only sends it per camera:
  // subscribe to every camera the person can see, once, instead of page by page.
  useEffect(() => {
    if (cameraIds !== undefined) useLiveStore.getState().watchCameras(cameraIds ? cameraIds.split(",").map(Number) : []);
  }, [cameraIds]);

  useEffect(() => {
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    const connection = connectEvents({
      url: `${scheme}://${window.location.host}/ws`,
      token,
      onMessage: (message) => routeMessage(message, queryClient),
      onStatus: (status) => useLiveStore.setState({ status }),
    });
    connection.subscribe(useLiveStore.getState().cameraIds);
    const unsubscribe = useLiveStore.subscribe((state, previous) => {
      if (state.cameraIds !== previous.cameraIds) connection.subscribe(state.cameraIds);
    });
    return () => {
      unsubscribe();
      connection.close();
    };
  }, [token, queryClient]);

  return children;
}
