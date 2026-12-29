// NKR WorkGroup: the app sidebar as a list of Conseil conversations, like a chat app.
import { useLocation, useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import {
  ChevronRightIcon,
  CodeIcon,
  FolderIcon,
  FolderPlusIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  MonitorIcon,
  PlusIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";

import { openCommandPalette } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarChromeFooter, SidebarChromeHeader } from "../sidebar/SidebarChrome";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SidebarContent, useSidebarMobile } from "../ui/sidebar";
import {
  CONSEIL_WORKFLOW,
  type ConseilSearch,
  DELETED_CONSEILS_KEY,
  DeletedConseils,
} from "./ConseilPage";
import {
  asRecord,
  type ConseilConversation,
  folderConversations,
  groupConversations,
  projectRootOf,
  requestOf,
} from "./conversations";
import { isDirectThread } from "./directMode";
import { useSidebarMode } from "./sidebarMode";

export default function ConseilSidebar() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const [, setMode] = useSidebarMode();
  const location = useLocation();
  const address = new URLSearchParams(location.pathname === "/conseil" ? location.searchStr : "");
  const openId = address.get("run");
  const openProjectId = address.get("project");
  const environmentId = usePrimaryEnvironmentId();
  const live = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.workflowsLive({ environmentId, input: {} }),
  );
  const [deleted, setDeleted] = useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    DELETED_CONSEILS_KEY,
    [],
    DeletedConseils,
  );
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun, { label: "conseil stop" });
  const questions = live.data?.questions ?? [];
  const conversations = groupConversations(
    (live.data?.runs ?? []).filter(
      (run) => run.workflow === CONSEIL_WORKFLOW && !deleted.includes(run.runId),
    ),
  );

  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const shown = conversations.filter(
    (conversation) =>
      needle === "" ||
      conversation.runs.some((run) => requestOf(run).toLowerCase().includes(needle)),
  );
  const isStopped = (conversation: ConseilConversation) => {
    const newest = conversation.runs.at(-1)!;
    return newest.endedAt !== null && newest.status !== "completed";
  };
  const threads = useVisibleThreadShells().filter(
    (thread) => thread.environmentId === environmentId && isDirectThread(thread),
  );
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  const archive = useAtomCommand(threadEnvironment.archive, { label: "direct archive" });

  const go = (search: ConseilSearch) => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/conseil", search });
  };
  const open = (id: string | undefined) => go(id === undefined ? {} : { run: id });

  const remove = async (conversation: ConseilConversation) => {
    const running = conversation.runs.filter((run) => run.endedAt === null);
    const label = requestOf(conversation.runs[0]!);
    // oxlint-disable-next-line no-alert -- a one-line confirmation is enough for this list
    const sure = window.confirm(
      running.length > 0
        ? `Arrêter et supprimer la conversation « ${label} » ?`
        : `Supprimer la conversation « ${label} » de ta liste ?`,
    );
    if (!sure || environmentId === null) return;
    for (const run of running) {
      await cancel({
        environmentId,
        input: { runId: run.runId, reason: "Conversation supprimée" },
      });
    }
    setDeleted((current) => [...current, ...conversation.runs.map((run) => run.runId)]);
    const openHere =
      openId === conversation.id || conversation.runs.some((run) => run.runId === openId);
    if (openHere) open(undefined);
  };

  const conseilItem = (conversation: ConseilConversation) => {
    const newest = conversation.runs.at(-1)!;
    const title = requestOf(conversation.runs[0]!);
    const waits = questions.some((question) =>
      conversation.runs.some((run) => run.runId === question.runId),
    );
    const active =
      openId === conversation.id || conversation.runs.some((run) => run.runId === openId);
    const running = newest.endedAt === null;
    const mode = conversation.runs
      .map((run) => asRecord(run.result)?.mode)
      .find((value) => typeof value === "string");
    const ModeIcon =
      mode === "code" || (mode === undefined && projectRootOf(conversation) !== null)
        ? CodeIcon
        : mode === "pc"
          ? MonitorIcon
          : MessageCircleIcon;
    const root = projectRootOf(conversation);
    return {
      root,
      at: Date.parse(newest.startedAt),
      live: waits || running,
      active,
      node: (
        <Row
          key={conversation.id}
          icon={<ModeIcon className="size-3.5" />}
          title={title}
          at={newest.startedAt}
          waits={waits}
          running={running}
          active={active}
          note={
            isStopped(conversation)
              ? " · arrêtée"
              : conversation.runs.length > 1
                ? ` · ${conversation.runs.length} messages`
                : ""
          }
          onOpen={() => open(conversation.id)}
          onRemove={() => void remove(conversation)}
        />
      ),
    };
  };

  const openThread = (thread: EnvironmentThreadShell) => {
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };
  const threadItem = (thread: EnvironmentThreadShell) => {
    const active = location.pathname.split("/").includes(thread.id);
    const running = thread.source.activeRunId !== null;
    const hide = async () => {
      if (running) {
        // oxlint-disable-next-line no-alert -- a one-line message is enough for this list
        window.alert("Claude travaille encore dans cette conversation : arrête-le d'abord.");
        return;
      }
      // oxlint-disable-next-line no-alert -- a one-line confirmation is enough for this list
      const sure = window.confirm(
        `Ranger la conversation « ${thread.title} » ? Tu la retrouveras dans Réglages → Archivées.`,
      );
      if (!sure) return;
      await archive({ environmentId: thread.environmentId, input: { threadId: thread.id } });
      if (active) open(undefined);
    };
    const waits = thread.hasPendingApprovals || thread.hasPendingUserInput;
    const at = thread.latestUserMessageAt ?? thread.createdAt;
    return {
      root: projects.find((project) => project.id === thread.projectId)?.workspaceRoot ?? "",
      at: Date.parse(at),
      live: waits || running,
      active,
      node: (
        <Row
          key={thread.id}
          icon={<ZapIcon className="size-3.5" />}
          title={thread.title}
          at={at}
          waits={waits}
          running={running}
          active={active}
          note=" · Direct"
          onOpen={() => openThread(thread)}
          onRemove={() => void hide()}
        />
      ),
    };
  };

  const total = conversations.length + threads.length;
  const folders = folderConversations(
    [
      ...shown.map(conseilItem),
      ...threads
        .filter((thread) => needle === "" || thread.title.toLowerCase().includes(needle))
        .map(threadItem),
    ],
    projects,
  );
  const searching = needle !== "";
  const isOpen = (items: ReadonlyArray<Listed>) => searching || items.some((item) => item.active);

  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <div className="flex flex-col gap-1 px-2 pb-2">
        <Button size="sm" className="w-full justify-start" onClick={() => open(undefined)}>
          <PlusIcon aria-hidden />
          <T>Nouvelle conversation</T>
        </Button>
      </div>
      <SidebarContent className="min-h-0 px-2">
        {total === 0 ? (
          <p className="px-2 text-xs text-muted-foreground">
            <T>Aucune conversation pour l'instant.</T>
          </p>
        ) : null}
        {total > 5 ? (
          <Input
            size="sm"
            className="mb-2"
            placeholder={gt("Rechercher une conversation")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        ) : null}
        {folders.live.length === 0 ? null : (
          <div className="mb-2">
            <p className={HEADING}>
              <T>En ce moment</T>
            </p>
            {folders.live.map((item) => item.node)}
          </div>
        )}
        <div className="flex items-center justify-between">
          <p className={HEADING}>
            <T>Mes projets</T>
          </p>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => openCommandPalette({ open: "add-project" })}
          >
            <FolderPlusIcon aria-hidden />
            <T>Ajouter</T>
          </Button>
        </div>
        {projects.length === 0 ? (
          <p className="px-2 text-xs text-muted-foreground">
            <T>Ajoute le dossier où tu travailles pour commencer.</T>
          </p>
        ) : null}
        {folders.projects
          .filter(({ items }) => !searching || items.length > 0)
          .map(({ project, items }, index) => (
            <div key={project.id} className="relative">
              <Folder
                icon={<FolderIcon className="size-4 shrink-0" aria-hidden />}
                title={project.title}
                hint={project.workspaceRoot}
                items={items}
                open={index === 0 || project.id === openProjectId || isOpen(items)}
                searching={searching}
              />
              <button
                type="button"
                onClick={() => go({ project: project.id })}
                aria-label={gt("Nouvelle conversation dans {name}", { name: project.title })}
                title={gt("Nouvelle conversation dans {name}", { name: project.title })}
                className="absolute top-1 right-1 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <PlusIcon className="size-3.5" aria-hidden />
              </button>
            </div>
          ))}
        {folders.noProject.length === 0 ? null : (
          <Folder
            icon={<MessageCircleIcon className="size-4 shrink-0" aria-hidden />}
            title="Sans projet"
            items={folders.noProject}
            open={isOpen(folders.noProject)}
            searching={searching}
          />
        )}
        {folders.removed.length === 0 ? null : (
          <Folder
            icon={<FolderIcon className="size-4 shrink-0" aria-hidden />}
            title="Projets retirés"
            items={folders.removed}
            open={isOpen(folders.removed)}
            searching={searching}
          />
        )}
        <button
          type="button"
          onClick={() => setMode("classic")}
          className="mt-3 flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <MessagesSquareIcon className="size-3.5" aria-hidden />
          <T>Conversations à une IA (mode classique)</T>
        </button>
      </SidebarContent>
      <SidebarChromeFooter conseilMode />
    </>
  );
}

const HEADING = "px-2 py-1 text-xs font-medium text-muted-foreground";
const SHOWN_PER_FOLDER = 5;

interface Listed {
  readonly active: boolean;
  readonly node: ReactNode;
}

/** A project and its conversations: the latest ones, then the others folded. */
function Folder(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly hint?: string;
  readonly items: ReadonlyArray<Listed>;
  readonly open: boolean;
  readonly searching: boolean;
}) {
  const latest = props.searching ? props.items : props.items.slice(0, SHOWN_PER_FOLDER);
  const older = props.items.slice(latest.length);
  return (
    <details open={props.open} className="group/folder">
      <summary
        title={props.hint}
        className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-sm font-medium hover:bg-accent"
      >
        <ChevronRightIcon
          className="size-3.5 shrink-0 text-muted-foreground group-open/folder:rotate-90"
          aria-hidden
        />
        {props.icon}
        <span className="truncate">{props.title}</span>
        {props.items.length === 0 ? null : (
          <span className="text-xs font-normal text-muted-foreground">{props.items.length}</span>
        )}
      </summary>
      <div className="mb-1 ml-3 border-l pl-1">
        {props.items.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            <T>Rien encore : clique sur + pour commencer.</T>
          </p>
        ) : null}
        {latest.map((item) => item.node)}
        {older.length === 0 ? null : (
          <details open={older.some((item) => item.active)}>
            <summary className="cursor-pointer px-2 py-1 text-xs text-muted-foreground hover:text-foreground">
              Plus anciennes ({older.length})
            </summary>
            {older.map((item) => item.node)}
          </details>
        )}
      </div>
    </details>
  );
}

/** One conversation of the list, a Conseil or a Direct one. */
function Row(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly at: string;
  readonly waits: boolean;
  readonly running: boolean;
  readonly active: boolean;
  readonly note: string;
  readonly onOpen: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const { waits, running } = props;
  return (
    <div
      className={cn(
        "group flex items-center rounded-md hover:bg-accent",
        props.active && "bg-accent",
      )}
    >
      <button
        type="button"
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
      >
        <span
          aria-hidden
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-lg",
            waits
              ? "bg-primary text-primary-foreground"
              : running
                ? "bg-info/15 text-info-foreground"
                : "bg-muted text-muted-foreground",
          )}
        >
          {props.icon}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate" title={props.title}>
            {props.title}
          </span>
          <span
            className={cn("text-xs", waits ? "font-medium text-primary" : "text-muted-foreground")}
          >
            {waits
              ? "À toi de décider"
              : running
                ? "En cours…"
                : `${timeOf(props.at)}${props.note}`}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={props.onRemove}
        aria-label={gt("Supprimer cette conversation")}
        title={gt("Supprimer cette conversation")}
        className="mr-1 shrink-0 rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
      >
        <Trash2Icon className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function timeOf(iso: string) {
  const at = new Date(iso);
  const sameDay = new Date().toDateString() === at.toDateString();
  return sameDay
    ? at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : at.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}
