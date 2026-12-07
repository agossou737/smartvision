import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";

// The badge counts NEW alerts (not yet taken in charge); 100 is enough to show "99+".
export function useOpenAlertsCount(): number {
  const { data } = useQuery({
    queryKey: ["alerts", "open-count"],
    queryFn: () => unwrap(api.GET("/api/v1/alerts", { params: { query: { status: "NEW", limit: 100 } } })),
  });
  return data?.items.length ?? 0;
}
