import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";

export type VehicleSession = components["schemas"]["SessionRead"];
export type VehicleEventRow = components["schemas"]["EventRead"];
export type SessionFilters = { camera_id?: number; category?: string; state?: VehicleSession["state"]; from?: string; to?: string };

export function useSessions(filters: SessionFilters) {
  return useInfiniteQuery({
    queryKey: ["sessions", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrap(api.GET("/api/v1/sessions", { params: { query: { ...filters, state: filters.state as never, cursor: pageParam, limit: 50 } } })),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export function useVehicleSession(sessionId: string) {
  return useQuery({
    queryKey: ["sessions", "detail", sessionId],
    queryFn: () => unwrap(api.GET("/api/v1/sessions/{session_id}", { params: { path: { session_id: sessionId } } })),
  });
}

export function useSessionEvents(sessionId: string) {
  return useQuery({
    queryKey: ["events", { session_id: sessionId }],
    queryFn: () => unwrap(api.GET("/api/v1/events", { params: { query: { session_id: sessionId, limit: 200 } } })),
  });
}
