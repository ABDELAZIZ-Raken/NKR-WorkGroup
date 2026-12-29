// NKR WorkGroup: shows a project's site in the app's browser, beside a thread. A page opens as it
// is; a site that needs a server gets one, in a terminal of that thread the person can stop.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { terminalOutputText } from "@t3tools/client-runtime/state/terminal";
import { type EnvironmentId, type ProjectCare, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";
import { EyeIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { openFileInPreview, openUrlInPreview } from "../../browser/openFileInPreview";
import { isPreviewAvailableFor } from "../../browser/previewRuntime";
import { useDiscoveredPortsState } from "../../portDiscoveryState";
import { assetEnvironment } from "../../state/assets";
import { previewEnvironment } from "../../state/preview";
import { readPreparedConnection } from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { terminalEnvironment } from "../../state/terminal";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { Button } from "../ui/button";
import { siteAddressOf } from "./siteAddress";

export const PREVIEW_TERMINAL = "nkr-preview";
// Installing a project's modules the first time is what takes long.
const START_TIMEOUT_MS = 180_000;
// Output arrives in pieces: an address is taken once it has stopped growing.
const ADDRESS_SETTLE_MS = 400;

export function ProjectPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  /** The folder the site is in: the project, or a Conseil's working copy. */
  readonly cwd: string;
  readonly preview: ProjectCare["preview"];
  /** Null when `cwd` is the project itself. */
  readonly worktreePath?: string | null;
  readonly size?: "xs" | "sm";
}) {
  const { environmentId, preview } = props;
  const threadId = ThreadId.make(props.threadId);
  const threadRef = scopeThreadRef(environmentId, threadId);
  const navigate = useNavigate();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openTerminal = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const writeTerminal = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const closeTerminal = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const [state, setState] = useState<"idle" | "starting" | "waiting" | "opening" | "failed">(
    "idle",
  );
  const busy = state === "starting" || state === "waiting" || state === "opening";
  const { servers } = useDiscoveredPortsState(preview?.kind === "server" ? environmentId : null);
  const started = servers.find(
    (server) =>
      server.terminal?.threadId === threadId && server.terminal.terminalId === PREVIEW_TERMINAL,
  );
  const running =
    useKnownTerminalSessions({ environmentId, threadId })?.some(
      (session) =>
        session.target.terminalId === PREVIEW_TERMINAL && session.state.status === "running",
    ) === true;
  // The site prints its address long before Windows can say which program opened the port.
  const terminal = useEnvironmentQuery(
    state === "waiting"
      ? terminalEnvironment.observe({
          environmentId,
          input: { threadId, terminalId: PREVIEW_TERMINAL },
        })
      : null,
  );
  const printed = terminal.data ? siteAddressOf(terminalOutputText(terminal.data.output)) : null;
  // Claude may have started the site itself while testing it.
  const server = started ?? servers.find((candidate) => candidate.agent?.threadId === threadId);

  const showThread = () =>
    void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
  const showUrl = async (url: string) => {
    const result = await openUrlInPreview({ threadRef, url, openPreview });
    setState(result._tag === "Failure" ? "failed" : "idle");
    if (result._tag !== "Failure") showThread();
  };

  const startedUrl = state === "waiting" ? (started?.url ?? printed ?? undefined) : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the site once the server it started answers
  useEffect(() => {
    if (startedUrl === undefined) return;
    const timer = setTimeout(() => {
      setState("opening");
      void showUrl(startedUrl);
    }, ADDRESS_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [startedUrl]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives up on a server that never answers
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setState("failed"), START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  if (preview === null || !isPreviewAvailableFor(environmentId)) return null;

  const show = async () => {
    if (preview.kind === "page") {
      const connection = readPreparedConnection(environmentId);
      if (connection === null) return setState("failed");
      const result = await openFileInPreview({
        threadRef,
        filePath: preview.file,
        workspaceRoot: props.cwd,
        httpBaseUrl: connection.httpBaseUrl,
        createAssetUrl,
        openPreview,
      });
      setState(result._tag === "Failure" ? "failed" : "idle");
      if (result._tag !== "Failure") showThread();
      return;
    }
    if (server !== undefined) return showUrl(server.url);
    setState("starting");
    // A fresh terminal each time: the last one may still hold a command that failed.
    const target = { threadId, terminalId: PREVIEW_TERMINAL };
    await closeTerminal({ environmentId, input: { ...target, deleteHistory: true } });
    const opened = await openTerminal({
      environmentId,
      input: { ...target, cwd: props.cwd, worktreePath: props.worktreePath ?? null },
    });
    if (opened._tag === "Failure") return setState("failed");
    const written = await writeTerminal({
      environmentId,
      input: { ...target, data: `${preview.command}\r` },
    });
    setState(written._tag === "Failure" ? "failed" : "waiting");
  };

  const size = props.size ?? "sm";
  return (
    <>
      <Button
        size={size}
        variant="outline"
        disabled={busy}
        title={preview.kind === "server" ? preview.command.replace("\r", " ; ") : preview.file}
        onClick={() => void show()}
      >
        {busy ? <LoaderCircleIcon className="animate-spin" aria-hidden /> : <EyeIcon aria-hidden />}
        {busy ? <T>Le site démarre…</T> : <T>Voir le résultat</T>}
      </Button>
      {started !== undefined || running || busy ? (
        <Button
          size={size}
          variant="outline"
          onClick={() => {
            setState("idle");
            void closeTerminal({
              environmentId,
              input: { threadId, terminalId: PREVIEW_TERMINAL },
            });
          }}
        >
          <T>Arrêter le site</T>
        </Button>
      ) : null}
      {state === "failed" ? (
        <span className="text-xs text-destructive-foreground">
          <T>Le site ne s'ouvre pas. Demande à Claude de le lancer.</T>
        </span>
      ) : null}
    </>
  );
}
