// NKR WorkGroup: a desktop notification when a Conseil waits for the person or has finished.
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { conversationIdOf, newsOf, requestOf, type NewsSeen } from "./conversations";

const NOTIFY_KEY = "nkr:conseil:notify";
export const useConseilNotify = () => useLocalStorage(NOTIFY_KEY, true, Schema.Boolean);

export function ConseilNotifier() {
  const navigate = useNavigate();
  const [enabled] = useConseilNotify();
  const environmentId = usePrimaryEnvironmentId();
  const live = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.workflowsLive({ environmentId, input: {} }),
  );
  const seen = useRef<NewsSeen | null>(null);
  const data = live.data;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- desktop notifications are an external system fed by the live runs
  useEffect(() => {
    if (data === null || data === undefined) return;
    const { news, next } = newsOf(seen.current, data.runs, data.questions);
    seen.current = next;
    if (
      !enabled ||
      (document.visibilityState === "visible" && document.hasFocus()) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    ) {
      return;
    }
    for (const item of news) {
      try {
        const notification = new Notification(
          item.kind === "question"
            ? "Conseil : à toi de décider"
            : item.kind === "paused"
              ? "Conseil : en pause"
              : "Conseil : c'est prêt",
          { body: requestOf(item.run), tag: item.run.runId },
        );
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          void window.desktopBridge?.revealWindow().catch(() => undefined);
          void navigate({ to: "/conseil", search: { run: conversationIdOf(item.run) } });
        });
      } catch {
        // Some browsers expose Notification but refuse to show one from a page.
      }
    }
  }, [data, enabled, navigate]);
  return null;
}
