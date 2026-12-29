import { createFileRoute } from "@tanstack/react-router";

import { ConseilPage, type ConseilSearch } from "../components/nkr/ConseilPage";

export const Route = createFileRoute("/_chat/conseil")({
  validateSearch: (raw: Record<string, unknown>): ConseilSearch => ({
    run: typeof raw.run === "string" && raw.run.trim() !== "" ? raw.run.slice(0, 200) : undefined,
    project:
      typeof raw.project === "string" && raw.project.trim() !== ""
        ? raw.project.slice(0, 200)
        : undefined,
  }),
  component: ConseilPage,
});
