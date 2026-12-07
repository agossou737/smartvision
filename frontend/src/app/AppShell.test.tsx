import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { SessionContext, type Session } from "@/features/auth/useSession";
import { AppShell } from "./AppShell";

const session: Session = {
  user: { username: "afi", displayName: "Afi Dossou", roles: ["SUPERVISOR"] },
  token: async () => "t",
  logout: () => {},
};

function renderShell(openAlerts: number) {
  const router = createMemoryRouter([{ path: "/", element: <AppShell openAlerts={openAlerts} />, children: [{ index: true, element: <p>content</p> }] }]);
  render(<SessionContext value={session}><RouterProvider router={router} /></SessionContext>);
}

test("the sidebar shows the display name and the role label", () => {
  renderShell(0);
  const nav = screen.getByRole("navigation", { name: "Navigation principale" });
  expect(nav).toHaveTextContent("Afi Dossou");
  expect(nav).toHaveTextContent("Superviseur");
});

test("the alerts badge appears only above zero", () => {
  renderShell(0);
  expect(screen.queryByText("3")).not.toBeInTheDocument();
});

test("the alerts badge shows the open count", () => {
  renderShell(3);
  expect(screen.getByRole("link", { name: /Alertes/ })).toHaveTextContent("3");
});

test("the shell mounts the toast region every screen announces to", () => {
  renderShell(0);
  expect(screen.getByRole("region", { name: /^Notifications/ })).toBeInTheDocument();
});
