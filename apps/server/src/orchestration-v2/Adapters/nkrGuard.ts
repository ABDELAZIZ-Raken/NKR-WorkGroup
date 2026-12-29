import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";

// NKR WorkGroup: what Claude may never do without the person's OK, whatever the permission mode.
// shortcut: reads the command's text, so a script file that deletes is not seen; a real sandbox would be.
const DELETES = [
  // A delete command where a command can start: line start, after a separator, a quote or a wrapper.
  /(?:^|[;&|(){}`"'\n]|\b(?:sudo|xargs|exec|execdir|command|env|nohup|then|do|else|cmd|powershell|pwsh|wsl|npx|pnpx|bunx|dlx)\b[^;&|\n]*?\s|\b\w+=\S*\s)\s*(?:[\w:./\\~-]*[/\\])?(?:rm|rmdir|unlink|shred|del|erase|rd|ri|remove-item|clear-recyclebin|clear-content|rimraf|del-cli|diskpart|format-volume|clear-disk|mkfs)(?:\.exe)?(?=\s|$)/i,
  /\bfind\b[^;&|\n]*\s-delete\b/i,
  /\bgit\b[^;&|\n]*\sclean\b[^;&|\n]*\s(?:-\w*f|--force)/i,
  /\brobocopy\b[^;&|\n]*\s\/(?:mir|purge|move?)\b/i,
  /\brsync\b[^;&|\n]*\s--(?:delete|remove-source)/i,
  /(?:^|[;&|"'\n]|\/c\s)\s*format(?:\.com)?\s+[a-z]:/i,
  /\bdocker\b[^;&|\n]*\s(?:volume\s+(?:rm|remove|prune)|system\s+prune)\b/i,
  /\b(?:psql|mysql|mariadb|sqlite3|sqlcmd)\b[\s\S]*\b(?:drop\s+(?:table|database|schema)|truncate|delete\s+from)\b/i,
  // Encoded text cannot be read, so it cannot be cleared either.
  /\b(?:powershell|pwsh)(?:\.exe)?\b[^;&|\n]*\s-e(?:nc?|ncodedcommand|c)?\s/i,
  /\b(?:rm|rmdir|unlink)Sync\b|\bfs(?:\.promises)?\.(?:rm|rmdir|unlink)\b|\brmtree\b|\bos\.(?:remove|unlink|rmdir)\b|\.unlink\(|::Delete\(/i,
];
// Work that was never saved as a version cannot be brought back after these.
const DROPS_WORK = [
  /\bgit\b[^;&|\n]*\sreset\b[^;&|\n]*\s--(?:hard|merge)\b/i,
  /\bgit\b[^;&|\n]*\scheckout\b[^;&|\n]*\s(?:--(?=\s)|--force\b|-f\b|\.(?=[\s"']|$))/i,
  /\bgit\b[^;&|\n]*\sswitch\b[^;&|\n]*\s(?:--force\b|--discard-changes\b|-f\b)/i,
  /\bgit\b(?=[^;&|\n]*\srestore\b)(?![^;&|\n]*\s(?:--staged|-S)\b(?![^;&|\n]*\s(?:--worktree|-W)\b))/,
  /\bgit\b[^;&|\n]*\sstash\s+(?:drop|clear)\b/i,
  /\bgit\b[^;&|\n]*\sbranch\b[^;&|\n]*\s(?:-D\b|--delete\s+--force\b)/,
  /\bgit\b[^;&|\n]*\sworktree\s+remove\b[^;&|\n]*\s(?:-f\b|--force\b)/i,
];
const OVERWRITES_ONLINE =
  /\bgit\b[^;&|\n]*\spush\b[^;&|\n]*\s["']?(?:--force|-\w*f|--mirror\b|--delete\b|-d\b|\+\S|:\S)/i;

/** Why this command needs the person's OK, or undefined when it does not. */
export function askReasonOf(command: string): string | undefined {
  const text = command.replace(/[\\`]\r?\n/g, " ");
  if (OVERWRITES_ONLINE.test(text)) {
    return "NKR : cette commande écrase ou supprime une version en ligne du projet.";
  }
  if (DROPS_WORK.some((pattern) => pattern.test(text))) {
    return "NKR : cette commande efface du travail qui n'est peut-être enregistré nulle part.";
  }
  if (DELETES.some((pattern) => pattern.test(text))) {
    return "NKR : cette commande supprime des fichiers, peut-être définitivement.";
  }
  return undefined;
}

export const askBeforeDestroying: HookCallback = (input) => {
  const toolInput = input.hook_event_name === "PreToolUse" ? input.tool_input : undefined;
  const command = (toolInput as { readonly command?: unknown } | undefined)?.command;
  const reason = typeof command === "string" ? askReasonOf(command) : undefined;
  return Promise.resolve(
    reason === undefined
      ? {}
      : {
          hookSpecificOutput: {
            hookEventName: "PreToolUse" as const,
            permissionDecision: "ask" as const,
            permissionDecisionReason: reason,
          },
        },
  );
};

/**
 * ChatGPT and Gemini only advise in the Conseil. Their steps start in the most cautious mode; nobody
 * watches those threads, so what is not a read is refused at once instead of waiting for an answer.
 */
export function adviserPolicyOf(thread: {
  readonly runtimeMode: string;
  readonly workflowRun?: { readonly workflow: string } | undefined;
}) {
  return thread.workflowRun?.workflow === "nkr-conseil" && thread.runtimeMode === "approval-required"
    ? { approvalPolicy: "never" as const, sandboxPolicy: { type: "readOnly" as const } }
    : undefined;
}

const READS =
  /^(?:Get-(?:ChildItem|Content|Item|ItemProperty|CimInstance|PhysicalDisk|Volume|Process|ComputerInfo|Counter|Date|Location)|Test-Path|Select-(?:Object|String)|Sort-Object|Measure-Object|Format-(?:List|Table)|gci|gc|ls|dir|cat|type|pwd|findstr|nvidia-smi\s+--query-\S+|(?:node|npm|git)\s+(?:-v|--version)|git\s+(?:status|diff|log|show|ls-files|blame|rev-parse))(?=\s|$)/i;

/** Whether every part of this command only reads. Anything unusual counts as no. */
export function isReadOnlyCommand(command: string): boolean {
  // Brackets, redirections, & and backticks can run or write something inside a harmless command.
  if (/[(){}<>&`]/.test(command)) return false;
  // Git's own ways to write a file or start a program (it accepts shortened option names).
  if (/\s--(?:ou|ext)/i.test(command)) return false;
  const parts = command.split(/[;|\r\n]/).map((part) => part.trim());
  return parts.some(Boolean) && parts.every((part) => part === "" || READS.test(part));
}
