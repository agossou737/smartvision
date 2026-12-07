import { createContext, useContext } from "react";

export const ROLES = ["SUPER_ADMIN", "ADMIN", "SUPERVISOR", "OPERATOR"] as const;
export type Role = (typeof ROLES)[number];

export type Session = {
  user: { username: string; displayName: string; roles: Role[] };
  token(): Promise<string>;
  logout(): void;
};

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside AuthProvider");
  return session;
}

// The highest role names the person in the sidebar.
export function primaryRole(roles: Role[]): Role | undefined {
  return ROLES.find((role) => roles.includes(role));
}
