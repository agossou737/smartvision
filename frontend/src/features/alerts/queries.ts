import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";
import type { Role } from "@/features/auth/useSession";

export type Alert = components["schemas"]["AlertRead"];
export type AlertStatus = "NEW" | "ACKNOWLEDGED" | "RESOLVED";
export type AlertFilters = { status?: AlertStatus; camera_id?: number };
type AlertPage = components["schemas"]["Page_AlertRead_"];

export const ALERT_STATUSES: AlertStatus[] = ["NEW", "ACKNOWLEDGED", "RESOLVED"];
// Same roles as ALERT_HANDLERS in backend/app/api/v1/alerts.py.
export const canHandleAlerts = (roles: Role[]) => roles.some((role) => role === "SUPER_ADMIN" || role === "ADMIN" || role === "SUPERVISOR");
// One primary action per state: NEW is taken in charge, ACKNOWLEDGED is resolved.
export const nextAction = (status: string) => (status === "NEW" ? "acknowledge" : status === "ACKNOWLEDGED" ? "resolve" : undefined);

export function useAlerts(filters: AlertFilters) {
  return useInfiniteQuery({
    queryKey: ["alerts", "list", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrap(api.GET("/api/v1/alerts", { params: { query: { ...filters, cursor: pageParam, limit: 50 } } })),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

// shortcut: no GET /alerts/{id} in the API, so the detail looks among the 200 most recent alerts; add the endpoint if older ones must open.
export function useAlert(alertId: number) {
  return useQuery({
    queryKey: ["alerts", "detail", alertId],
    queryFn: async () => (await unwrap(api.GET("/api/v1/alerts", { params: { query: { limit: 200 } } }))).items.find((item) => item.id === alertId) ?? null,
  });
}

export function useAlertAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ alert, action }: { alert: Alert; action: "acknowledge" | "resolve" }) =>
      unwrap(api.POST(action === "acknowledge" ? "/api/v1/alerts/{alert_id}/acknowledge" : "/api/v1/alerts/{alert_id}/resolve", { params: { path: { alert_id: alert.id } } })),
    onMutate: async ({ alert, action }) => {
      await queryClient.cancelQueries({ queryKey: ["alerts"] });
      const snapshot = queryClient.getQueriesData({ queryKey: ["alerts"] });
      const status = action === "acknowledge" ? "ACKNOWLEDGED" : "RESOLVED";
      const patch = (item: Alert) => (item.id === alert.id ? { ...item, status } : item);
      queryClient.setQueriesData<InfiniteData<AlertPage>>({ queryKey: ["alerts", "list"] }, (data) =>
        data && { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map(patch) })) });
      queryClient.setQueriesData<Alert | null>({ queryKey: ["alerts", "detail", alert.id] }, (data) => data && patch(data));
      return { snapshot };
    },
    onError: (_error, _variables, context) => context?.snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["alerts"] }),
  });
}
