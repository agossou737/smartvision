import { queryOptions } from "@tanstack/react-query";
import { client } from "./client";
import { toCameraRow } from "./mappers";

export const cameraKeys = {
  lists: () => ["cameras", "list"],
  list: (cursor: string | null) => ["cameras", "list", cursor],
  detail: (id: number) => ["cameras", "detail", id],
};

export const cameraListQuery = (cursor: string | null) =>
  queryOptions({
    queryKey: cameraKeys.list(cursor),
    queryFn: async () => {
      const { data } = await client.GET("/api/v1/cameras", { params: { query: { limit: 50, cursor: cursor ?? undefined } } });
      // the response middleware throws on any error, so a missing body is a broken contract
      if (!data) throw new Error("GET /api/v1/cameras returned no body");
      return { rows: data.items.map(toCameraRow), nextCursor: data.next_cursor };
    },
  });

/** Plain DELETE disables the camera (RM-010); 9a never sends `permanent`. */
export const disableCamera = (id: number) => client.DELETE("/api/v1/cameras/{camera_id}", { params: { path: { camera_id: id } } });

export const enableCamera = (id: number) =>
  client.PATCH("/api/v1/cameras/{camera_id}", { params: { path: { camera_id: id } }, body: { is_enabled: true } });
