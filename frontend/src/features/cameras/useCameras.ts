import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { cameraKeys, cameraListQuery, disableCamera, enableCamera } from "@/api/cameras";
import { ApiError } from "@/api/client";

export const useCameras = (cursor: string | null) => useQuery(cameraListQuery(cursor));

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
