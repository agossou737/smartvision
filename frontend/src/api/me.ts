import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { client } from "./client";
import { toMe } from "./mappers";

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async () => toMe((await client.GET("/api/v1/me")).data),
  retry: false,
  staleTime: Infinity,
});

/** The signed-in user; SessionGate renders the app only once this query has succeeded. */
export const useMe = () => useSuspenseQuery(meQuery).data;
