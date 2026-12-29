import { describe, expect, it } from "vite-plus/test";

import { adviserPolicyOf, askReasonOf, isReadOnlyCommand } from "./nkrGuard.ts";

describe("askReasonOf", () => {
  it.each([
    "rm -rf ../documents",
    "cd site && rm a.txt",
    "ls | xargs -0 rm",
    'bash -c "rm -r x"',
    "FOO=1 /bin/rm x",
    "sudo \\\n  rm x",
    "find . -name '*.log' -delete",
    "find . -exec rm {} +",
    "Get-ChildItem | Remove-Item -Recurse",
    "cmd /c \"del a.txt\"",
    "git clean -fd",
    "node -e \"require('fs').rmSync('x')\"",
    "python -c \"import shutil; shutil.rmtree('x')\"",
    "git push --force origin HEAD~1:master",
    "git push origin master -f",
    "git -C site push --force-with-lease",
    "git push origin +master",
    "git push origin --delete v1",
    "git push origin :v1",
    "git reset --hard",
    "git reset --hard HEAD~3",
    "git checkout -- .",
    "git checkout .",
    "git checkout -f main",
    "git restore .",
    "git restore --staged --worktree a.txt",
    "git switch --discard-changes main",
    "git stash drop",
    "git branch -D main",
    "npx rimraf dist",
    "npx --yes rimraf dist",
    "cmd /c rd /s /q x",
    "cmd.exe /d /c rd /s /q x",
    "powershell -NoProfile -Command Remove-Item x",
    "powershell -enc SQBFAFgA",
    "robocopy a b /MIR",
    "format D:",
    "diskpart /s x.txt",
    "docker volume rm x",
    'sqlite3 a.db "DROP TABLE users"',
  ])("asks before %s", (command) => {
    expect(askReasonOf(command)).toBeDefined();
  });

  it.each([
    "npm test",
    "npm run format",
    "docker run --rm node",
    "git push origin master",
    "git push -u origin feat/f",
    "git push --follow-tags",
    "git push origin HEAD:master",
    "git commit -m 'model' && git log -f",
    "grep -rn confirm src",
    "mkdir -p rd2 && ls del-notes",
    "git checkout main",
    "git checkout -b feat/x",
    "git restore --staged a.txt",
    "git reset HEAD a.txt",
    "git stash",
    "git branch -d old",
    "npm install rimraf",
    "npx vite build",
    "powershell -ExecutionPolicy Bypass -File a.ps1",
    "robocopy a b /E",
    "docker compose up -d",
    'sqlite3 a.db "SELECT 1"',
  ])("lets %s run", (command) => {
    expect(askReasonOf(command)).toBeUndefined();
  });
});

describe("isReadOnlyCommand", () => {
  it.each([
    "git status -s; git diff --stat",
    "git log --all --oneline -n 10",
    "Get-ChildItem -Recurse -File -Exclude node_modules,.git | Select-Object FullName",
    "Get-Content src/a.js",
    "Get-CimInstance Win32_OperatingSystem | Format-List Caption",
  ])("lets %s run", (command) => {
    expect(isReadOnlyCommand(command)).toBe(true);
  });

  it.each([
    "",
    "npm test",
    "node -e 1",
    "Set-Content a.txt x",
    "Get-Content a.txt; Remove-Item a.txt",
    "Get-Content a.txt | Set-Content b.txt",
    "Get-Content a.txt > b.txt",
    "Get-Content (Remove-Item a.txt)",
    "Get-ChildItem | Select-Object @{n='x';e={Remove-Item a.txt}}",
    "git status && rm a.txt",
    "git status\nrm a.txt",
    "git diff --output=a.txt",
    "git log --outp a.txt",
    "git diff --ext-diff",
    "git -c core.pager=x log",
    "git push",
  ])("refuses %s", (command) => {
    expect(isReadOnlyCommand(command)).toBe(false);
  });
});

describe("adviserPolicyOf", () => {
  it("makes only the Conseil's cautious steps read-only", () => {
    const step = { runtimeMode: "approval-required", workflowRun: { workflow: "nkr-conseil" } };
    expect(adviserPolicyOf(step)?.sandboxPolicy.type).toBe("readOnly");
    expect(adviserPolicyOf({ ...step, runtimeMode: "auto" })).toBeUndefined();
    expect(adviserPolicyOf({ ...step, workflowRun: { workflow: "other" } })).toBeUndefined();
    expect(adviserPolicyOf({ runtimeMode: "approval-required" })).toBeUndefined();
  });
});
