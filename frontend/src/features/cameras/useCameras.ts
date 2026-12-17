import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { cameraDetailQuery, cameraKeys, cameraListQuery, createCamera, disableCamera, enableCamera, updateCamera } from "@/api/cameras";
import { ApiError } from "@/api/client";
import { type CameraDraft, toCameraUpdate } from "@/api/mappers";

export const useCameras = (cursor: string | null) => useQuery(cameraListQuery(cursor));

/** The camera to edit; `id` null (creation or a malformed route id) sends no request. */
export const useCamera = (id: number | null) => useQuery({ ...cameraDetailQuery(id ?? 0), enabled: id !== null });

/** Creates a camera (`id` null) or updates camera `id` with its changed fields, then reloads the lists and that camera. */
export function useSaveCamera(id: number | null) {
  const queryClient = useQueryClient();
  return useMutation({
    // the variables hold the typed address: dropped from the mutation cache as soon as no form observes them (RM-007)
    gcTime: 0,
    mutationFn: async ({ draft, changed }: { draft: CameraDraft; changed: Partial<Record<keyof CameraDraft, boolean>> }) => {
      if (id === null) return createCamera(draft);
      await updateCamera(id, toCameraUpdate(draft, changed));
      return id;
    },
    onSuccess: (savedId) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: cameraKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: cameraKeys.detail(savedId) }),
      ]),
  });
}

/** Disables (RM-010) or re-enables a camera, then reloads the lists and that camera. */
export function useSetCameraEnabled() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, enable }: { id: number; enable: boolean }) => {
      if (enable) await enableCamera(id);
      else await disableCamera(id);
    },
    onSuccess: (_data, { enable }) => toast.success(enable ? t("cameras.toast.enabled") : t("cameras.toast.disabled")),
    onError: (error, { enable }) => {
      if (error instanceof ApiError && error.status === 404) toast.error(t("cameras.toast.not_found"));
      else toast.error(enable ? t("cameras.toast.enable_failed") : t("cameras.toast.disable_failed"));
    },
    // also after a 404, so a camera that vanished leaves the list
    onSettled: (_data, _error, { id }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: cameraKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: cameraKeys.detail(id) }),
      ]),
  });
}
