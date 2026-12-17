import { createContext, useContext } from "react";
import type { SessionUser } from "./api";

export const UpdateSessionContext = createContext<(user: SessionUser) => void>(() => {});
export const SessionContext = createContext<SessionUser | null>(null);
export const useSession = () => useContext(SessionContext);
export const canManage = (user: SessionUser | null) =>
  user?.role === "owner" || user?.role === "admin";

export function sessionDeadline(token: string) {
  try {
    const payload = token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
    const { exp } = JSON.parse(atob(payload));
    return Number.isFinite(exp) ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}
