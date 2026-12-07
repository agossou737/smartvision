import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { useSession } from "@/features/auth/useSession";
import { connectEvents } from "./socket";
import { routeMessage, useLiveStore } from "./useLiveStore";

export function LiveProvider({ children }: { children: ReactNode }) {
  const { token } = useSession();
  const queryClient = useQueryClient();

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
