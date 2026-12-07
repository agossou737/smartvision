import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";

export type Camera = components["schemas"]["CameraRead"];
export type CameraCreate = components["schemas"]["CameraCreate"];
export type CameraUpdate = components["schemas"]["CameraUpdate"];
export type ConnectionTest = { ready: boolean; tracks: string[]; detail: string | null };

const path = (cameraId: number) => ({ params: { path: { camera_id: cameraId } } });

export function useCameras({ cursor }: { cursor?: string } = {}) {
  return useQuery({
    queryKey: ["cameras", "list", cursor ?? null],
    queryFn: () => unwrap(api.GET("/api/v1/cameras", { params: { query: { cursor, limit: 50 } } })),
  });
}

export function useCamera(cameraId: number | undefined) {
  return useQuery({
    queryKey: ["cameras", cameraId],
    queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}", path(cameraId!))),
    enabled: cameraId !== undefined,
  });
}

// The snapshot is authenticated, so it is fetched as a blob and shown through an object URL.
export function useSnapshot(cameraId: number, refreshMs?: number) {
  const query = useQuery({
    queryKey: ["cameras", cameraId, "snapshot"],
    queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}/snapshot", { ...path(cameraId), parseAs: "blob" })) as Promise<Blob>,
    refetchInterval: refreshMs,
    retry: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!query.data) return setUrl(null);
    const objectUrl = URL.createObjectURL(query.data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [query.data]);
  const state: "loading" | "ready" | "unavailable" = query.isPending ? "loading" : url ? "ready" : "unavailable";
  return { url, state };
}

export function useCameraMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["cameras"] });
  return {
    create: useMutation({ mutationFn: (body: CameraCreate) => unwrap(api.POST("/api/v1/cameras", { body })), onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ cameraId, body }: { cameraId: number; body: CameraUpdate }) => unwrap(api.PATCH("/api/v1/cameras/{camera_id}", { ...path(cameraId), body })),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (cameraId: number) => unwrap(api.DELETE("/api/v1/cameras/{camera_id}", { params: { path: { camera_id: cameraId }, query: { permanent: true } } })),
      onSuccess: refresh,
    }),
    test: useMutation({
      mutationFn: (cameraId: number) => unwrap(api.POST("/api/v1/cameras/{camera_id}/test", path(cameraId))) as Promise<ConnectionTest>,
    }),
  };
}
