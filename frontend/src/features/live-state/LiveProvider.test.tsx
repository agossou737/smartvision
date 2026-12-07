import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test, vi } from "vitest";
import { camera } from "@/features/cameras/fixtures";
import { SessionContext } from "@/features/auth/useSession";
import { server } from "@/test/server";
import { LiveProvider } from "./LiveProvider";
import { connectEvents } from "./socket";

vi.mock("./socket", () => ({ connectEvents: vi.fn(() => ({ subscribe: vi.fn(), close: vi.fn() })) }));

test("the socket subscribes to every camera the person can see, whatever the page", async () => {
  server.use(http.get("*/api/v1/cameras", () => HttpResponse.json({ items: [camera({ id: 3 }), camera({ id: 5 })], next_cursor: null })));
  const session = { user: { username: "u", displayName: "U", roles: ["OPERATOR" as const] }, token: async () => "t", logout: () => {} };
  render(
    <SessionContext value={session}>
      <QueryClientProvider client={new QueryClient()}>
        <LiveProvider><p>page</p></LiveProvider>
      </QueryClientProvider>
    </SessionContext>,
  );
  const connection = vi.mocked(connectEvents).mock.results[0].value;
  await vi.waitFor(() => expect(connection.subscribe).toHaveBeenLastCalledWith([3, 5]));
});
