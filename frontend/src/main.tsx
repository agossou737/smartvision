import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { retryUnlessClientError } from "@/api/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./i18n";
import "./index.css";
import { App } from "./App";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: retryUnlessClientError } } });

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
