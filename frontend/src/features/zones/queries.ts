import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/api/client";
import type { components } from "@/api/schema";

type Schemas = components["schemas"];
export type Zone = Schemas["ZoneRead"];
export type Space = Schemas["SpaceRead"];
export type ZoneType = NonNullable<Schemas["ZoneUpdate"]["zone_type"]>;
export const ZONE_TYPES: ZoneType[] = ["PARKING", "TRAFFIC", "ENTRY", "EXIT", "RESTRICTED", "LOADING"];

const camera = (cameraId: number) => ({ path: { camera_id: cameraId } });

// openapi-fetch widens the [x, y] tuples of a response to number[][]; the schema types restore them.
export function useZones(cameraId: number) {
  return useQuery({ queryKey: ["cameras", cameraId, "zones"], queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}/zones", { params: camera(cameraId) })) as Promise<Zone[]> });
}

export function useSpaces(cameraId: number) {
  return useQuery({ queryKey: ["cameras", cameraId, "spaces"], queryFn: () => unwrap(api.GET("/api/v1/cameras/{camera_id}/spaces", { params: camera(cameraId) })) as Promise<Space[]> });
}

export function useLayoutMutations(cameraId: number) {
  const queryClient = useQueryClient();
  const zones = () => queryClient.invalidateQueries({ queryKey: ["cameras", cameraId, "zones"] });
  const spaces = () => queryClient.invalidateQueries({ queryKey: ["cameras", cameraId, "spaces"] });
  return {
    createZone: useMutation({ mutationFn: (body: Schemas["ZoneCreate"]) => unwrap(api.POST("/api/v1/cameras/{camera_id}/zones", { params: camera(cameraId), body })), onSuccess: zones }),
    updateZone: useMutation({
      mutationFn: ({ id, body }: { id: number; body: Schemas["ZoneUpdate"] }) =>
        unwrap(api.PATCH("/api/v1/cameras/{camera_id}/zones/{zone_id}", { params: { path: { camera_id: cameraId, zone_id: id } }, body })),
      onSuccess: zones,
    }),
    deleteZone: useMutation({
      mutationFn: (id: number) => unwrap(api.DELETE("/api/v1/cameras/{camera_id}/zones/{zone_id}", { params: { path: { camera_id: cameraId, zone_id: id } } })),
      // A deleted zone detaches its spaces.
      onSuccess: () => Promise.all([zones(), spaces()]),
    }),
    createSpace: useMutation({ mutationFn: (body: Schemas["SpaceCreate"]) => unwrap(api.POST("/api/v1/cameras/{camera_id}/spaces", { params: camera(cameraId), body })), onSuccess: spaces }),
    updateSpace: useMutation({
      mutationFn: ({ id, body }: { id: number; body: Schemas["SpaceUpdate"] }) =>
        unwrap(api.PATCH("/api/v1/cameras/{camera_id}/spaces/{space_id}", { params: { path: { camera_id: cameraId, space_id: id } }, body })),
      onSuccess: spaces,
    }),
    deleteSpace: useMutation({
      mutationFn: (id: number) => unwrap(api.DELETE("/api/v1/cameras/{camera_id}/spaces/{space_id}", { params: { path: { camera_id: cameraId, space_id: id } } })),
      onSuccess: spaces,
    }),
  };
}
