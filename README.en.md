<p align="center">
  <img src="./nkr/images/banniere.png" alt="NKR WorkGroup: three AIs on the same code" width="100%">
</p>

<h3 align="center">Claude codes. ChatGPT and Gemini review. You decide.</h3>

<p align="center">
  A Windows app that makes the AIs you already subscribe to work together. The interface is in French.
</p>

<p align="center"><a href="./README.md">Français</a></p>

<br>

## Two reviewers before the first line of code

Here, the request was a promo code for a shopping cart. ChatGPT and Gemini found the same flaw in Claude's plan: **typing `toString` instead of the promo code would have made the cart total impossible to calculate.** Claude changed its plan before coding, and tests now cover this case.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./nkr/images/demo-dark.gif">
  <img src="./nkr/images/demo-light.gif" alt="Animation: Claude proposes a plan, ChatGPT and Gemini report a flaw, the person starts the code, the tests pass, then the person puts the code in their project" width="100%">
</picture>

<p align="center"><sub>A real run, shortened and sped up. The AIs worked for about 5 minutes.</sub></p>

<br>

## A tested result you can undo

You see what changed and whether the tests pass. If you don't like the result, the undo button (« Annuler ») takes it out of your project. If you have changed the same lines since, NKR refuses rather than overwrite your work.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./nkr/images/resultat-dark.png">
  <img src="./nkr/images/resultat-light.png" alt="Result: 23 of 23 tests pass, three files changed, with an undo button" width="100%">
</picture>

<br>

## How it works

1. **Plan.** Claude reads your project and explains what it will do.
2. **Advice.** ChatGPT and Gemini criticise the plan. You also see the remarks Claude rejects.
3. **Code.** You approve, then Claude codes in a copy of your project.
4. **Tests.** The tests really run and the code is reviewed. Claude fixes problems if needed.
5. **Your decision.** Put the code in your project, keep it for later, or discard it.

This is **Conseil** mode. For small edits, **Direct** mode lets Claude work alone in your project. **Auto** mode picks one for you.

## Safety

- ChatGPT and Gemini are read-only while they give advice.
- Recognised destructive commands, such as deleting a folder, ask for your approval.
- T3 Code's telemetry and automatic updates are off by default.

No safeguard is perfect, so keep a backup of important projects.

## Installation

1. Install [Git](https://git-scm.com) and [Claude Code](https://code.claude.com). To sign in to Claude Code, open PowerShell and run `claude auth login`.
2. Download the `.exe` file from the [latest release](https://github.com/ABDELAZIZ-Raken/NKR-WorkGroup/releases/latest).
3. Double-click it to install NKR WorkGroup.
4. In the app, click **Ajouter un projet** (add a project) and choose your folder. **Paramètres → Essentiel** shows which AIs are connected.

The installer is not signed, so Windows may show a warning. If you downloaded it from this page, click **More info**, then **Run anyway**.

Codex (ChatGPT) and Antigravity (Gemini) are optional. To update, download and run the new installer.

## Licence

[MIT](./LICENSE), with the original T3 Tools Inc. copyright.

<sub>NKR WorkGroup is an <b>unofficial</b> fork of <a href="https://github.com/pingdotgg/t3code">T3 Code</a>. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and "T3 Connect" are trademarks of T3 Tools, Inc. See <a href="./NOTICE.md">NOTICE.md</a> and <a href="./TRADEMARK.md">TRADEMARK.md</a>.</sub>
