import { createFileRoute } from "@tanstack/react-router";

import { EssentialSettings } from "../components/nkr/EssentialSettings";

export const Route = createFileRoute("/_chat/settings/essentials")({
  component: EssentialSettings,
});
