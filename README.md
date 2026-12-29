<h1 align="center">NKR WorkGroup</h1>

<p align="center">Plusieurs agents de code, une seule équipe. · Several coding agents, one team.</p>

> [!IMPORTANT]
> **FR —** NKR WorkGroup est un fork **non officiel** de [T3 Code](https://github.com/pingdotgg/t3code). Il n'est ni affilié à T3 Tools, Inc., ni approuvé ou maintenu par cette société. « T3 Code » et « T3 Connect » sont des marques de T3 Tools, Inc.
>
> **EN —** NKR WorkGroup is an **unofficial** fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and "T3 Connect" are trademarks of T3 Tools, Inc.

## Qu'est-ce que c'est ?

NKR WorkGroup pilote les agents de code installés sur ta machine (Claude Code, Codex, Cursor, OpenCode, etc.) depuis une seule interface, et les fait **travailler ensemble** : un agent planifie, un autre critique le plan, un troisième code, un modèle différent relit, et les tests tranchent.

## Différences avec T3 Code

- Nom, identifiants (`com.nkrworkgroup.app`) et branding propres.
- **Mises à jour automatiques désactivées** : le flux par défaut installerait T3 Code par-dessus ce fork.
- **Télémétrie désactivée par défaut** (réactivable avec `T3CODE_TELEMETRY_ENABLED=true`, mais elle partirait chez T3).
- **T3 Connect désactivé** : `.env.example` ne pointe plus vers les serveurs de T3.

## Le Conseil (Claude dirige, ChatGPT et Gemini conseillent)

Le workflow [`nkr/workflows/conseil.ts`](./nkr/workflows/conseil.ts) fait travailler trois IA avec une hiérarchie :

- **Claude** (chef) : écrit le plan, code, et décide quoi faire des avis des autres.
- **ChatGPT** (Codex `gpt-6-luna`) et **Gemini** (Antigravity) : conseillers et aides. Ils ne modifient jamais le code de Claude.
- **Les tests** : l'arbitre. Le Conseil lance lui-même la commande de test ; rien n'est « terminé » sans tests qui passent.
- **Toi** : tu valides le plan et le résultat.

Déroulé : Gemini explore le projet → Claude planifie → ChatGPT et Gemini donnent leur avis → Claude décide (ses refus te sont montrés) → tu valides → ChatGPT écrit des tests → Claude code dans un worktree isolé → tests + relectures des conseillers → Claude corrige (3 tours max) → tu décides. Rien n'est fusionné automatiquement. Un conseiller indisponible est noté et le Conseil continue sans lui.

**Utilisation** : bouton **Nouveau Conseil** dans l'app (les questions arrivent dans **Workflows → Needs you**). Le Conseil est livré avec l'app : il est installé dans le dossier des workflows au démarrage, et les Workflows sont activés par défaut. Après une modification de `nkr/workflows/conseil.ts`, lance `node nkr/scripts/embed-workflows.mjs` avant de reconstruire l'app.

Options de l'input (CLI `t3 workflow start nkr-conseil --input '…'`) : `project`, `task`, `testCommand`, `baseRef` (défaut `HEAD`), `maxRounds` (défaut 3), `gemini: false`, et `models` (`chief`, `chatgpt`, `gemini`). Les modèles par défaut sont en haut du fichier (`DEFAULT_ROLES`).

## Construire l'installeur Windows

```powershell
$env:NKR_DESKTOP_SKIP_RESOURCE_MONITOR = "true"; vp run dist:desktop:win:x64
```

Le fichier est créé dans `release\NKR-WorkGroup-<version>-x64.exe`. L'option évite d'avoir à installer Rust et Visual Studio Build Tools (seul le moniteur CPU/mémoire des agents est omis).

## Lancer depuis les sources

Prérequis : Node 26 et pnpm (voir `package.json` → `engines` / `packageManager`).

```bash
pnpm install
pnpm dev
```

Le guide détaillé est dans [docs/operations/00_development.md](./docs/operations/00_development.md).

## Licence

Le code source est sous [licence MIT](./LICENSE). Le copyright d'origine de T3 Tools Inc. est conservé, comme l'exige la licence. Voir [NOTICE.md](./NOTICE.md) pour l'origine du projet et [TRADEMARK.md](./TRADEMARK.md) pour la politique de marque de T3 Tools, Inc.
