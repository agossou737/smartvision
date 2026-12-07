import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";

export type User = components["schemas"]["UserRead"];

// shortcut: one page of 200 accounts, enough for a site's staff; switch to cursor pages if accounts grow past it.
export function useUsers() {
  return useQuery({
    queryKey: ["users"],
    queryFn: () => unwrap(api.GET("/api/v1/users", { params: { query: { limit: 200 } } })),
  });
}

export function useSaveGrants() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, cameraIds }: { userId: number; cameraIds: number[] }) =>
      unwrap(api.PUT("/api/v1/users/{user_id}/cameras", { params: { path: { user_id: userId } }, body: { camera_ids: cameraIds } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });
}

export function useAudit() {
  return useInfiniteQuery({
    queryKey: ["audit"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrap(api.GET("/api/v1/audit", { params: { query: { cursor: pageParam, limit: 50 } } })),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}
