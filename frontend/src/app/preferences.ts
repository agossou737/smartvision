import { create } from "zustand";
import { persist } from "zustand/middleware";

type Theme = "light" | "dark";

export const usePreferences = create<{ theme: Theme; toggleTheme(): void }>()(
  persist(
    (set) => ({ theme: "light", toggleTheme: () => set((state) => ({ theme: state.theme === "light" ? "dark" : "light" })) }),
    { name: "smart-vision-preferences", partialize: (state) => ({ theme: state.theme }) },
  ),
);
