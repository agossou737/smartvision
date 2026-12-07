import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { AiConfigurationWrite } from "./schema";

const key = (cameraId?: number) => ["ai-configuration", cameraId ?? "global"];

export function useAiConfiguration(cameraId?: number) {
  return useQuery({
    queryKey: key(cameraId),
    queryFn: () => cameraId === undefined
      ? unwrap(api.GET("/api/v1/ai-configuration"))
      : unwrap(api.GET("/api/v1/cameras/{camera_id}/ai-configuration", { params: { path: { camera_id: cameraId } } })),
  });
}

export function useAiHistory(cameraId?: number) {
  return useQuery({
    queryKey: [...key(cameraId), "history"],
    queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}/ai-configuration/history", { params: { path: { camera_id: cameraId! } } })),
    enabled: cameraId !== undefined,
  });
}

export function useSaveAiConfiguration(cameraId?: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AiConfigurationWrite) => cameraId === undefined
      ? unwrap(api.PUT("/api/v1/ai-configuration", { body }))
      : unwrap(api.PUT("/api/v1/cameras/{camera_id}/ai-configuration", { params: { path: { camera_id: cameraId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ai-configuration"] }),
  });
}
