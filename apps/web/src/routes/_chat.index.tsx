import { createFileRoute, Navigate } from "@tanstack/react-router";

import { HostedEmptyState } from "../components/HostedEmptyState";
import { useEnvironments } from "../state/environments";

// NKR WorkGroup: the app opens on the Conseil, where Claude, ChatGPT and Gemini work together.
function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <Navigate to="/conseil" replace />;
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
