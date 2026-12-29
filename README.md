<p align="center">
  <img src="./nkr/images/banniere.png" alt="NKR WorkGroup : Claude, ChatGPT et Gemini sur le même code" width="100%">
</p>

<p align="center">
  <a href="#un-exemple-réel">Exemple</a> ·
  <a href="#comment-ça-se-passe">Fonctionnement</a> ·
  <a href="#ce-qui-te-protège">Protections</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#english">English</a>
</p>

**NKR WorkGroup est une application Windows où Claude, ChatGPT et Gemini travaillent ensemble sur ton code.** Claude dirige et code, les deux autres relisent, de vrais tests vérifient, et c'est toi qui décides du résultat.

Elle utilise les abonnements que tu as déjà, avec les outils installés sur ton PC.

## Un exemple réel

La demande : _« Ajoute un code promo BIENVENUE qui retire 5 € au total, jamais en dessous de 0. »_

Avant la première ligne de code, ChatGPT et Gemini ont repéré la même faille dans le plan de Claude : certains codes inconnus, comme `toString`, auraient faussé le total du panier. Claude a ensuite codé, et les tests sont passés.

<p align="center">
  <img src="./nkr/images/discussion.png" alt="Discussion : Claude propose un plan, ChatGPT et Gemini font des remarques, la personne lance le code, les tests passent" width="80%">
</p>

À la fin, tu reçois un résumé, la liste des fichiers modifiés et un bouton pour tout annuler :

<p align="center">
  <img src="./nkr/images/resultat.png" alt="Résultat du Conseil : 23 tests sur 23 réussis, trois fichiers modifiés, bouton Annuler" width="80%">
</p>

## Comment ça se passe

1. **Claude lit ton projet et écrit un plan.**
2. **ChatGPT et Gemini critiquent ce plan.** Claude garde ce qui est utile et te montre ce qu'il refuse, avec ses raisons.
3. **Tu valides.** Rien n'est codé avant.
4. **Claude code dans une copie à part**, pas dans ton projet.
5. **Les tests sont lancés pour de vrai**, puis les conseillers relisent le code. S'il y a un problème, Claude corrige, trois tours au maximum.
6. **Tu décides** : mettre le code dans ton projet, le garder pour plus tard ou le jeter.

Si un conseiller n'est pas disponible, c'est indiqué et le travail continue sans lui.

Ce déroulé s'appelle le **Conseil**. Pour une petite retouche, le mode **Direct** fait travailler Claude seul, tout de suite, dans ton projet. En mode **Auto**, NKR choisit entre les deux.

Tu peux aussi poser une simple question, ou demander pourquoi ton PC est lent : les IA regardent sans rien changer.

## Ce qui te protège

- Les conseillers sont en lecture seule pendant leurs avis et leurs relectures.
- Les commandes destructrices reconnues, comme la suppression d'un dossier ou `git reset --hard`, demandent ton accord.
- Le bouton « Annuler » retire le code ajouté. Si tu as modifié les mêmes lignes depuis, il refuse au lieu d'écraser ton travail.
- La télémétrie et les mises à jour automatiques de T3 Code sont désactivées par défaut.

Aucune protection n'est infaillible : garde une sauvegarde de tes projets importants.

## Installation

Il n'y a pas encore d'installeur à télécharger : tu construis l'application toi-même.

**Avant de commencer**, installe [Git](https://git-scm.com), [Node.js](https://nodejs.org) et [Claude Code](https://code.claude.com), puis connecte Claude Code à ton compte. Codex (ChatGPT) et Antigravity (Gemini) sont facultatifs.

Ouvre ensuite PowerShell. Installe [Vite+](https://viteplus.dev), l'outil qui construit l'application, puis rouvre PowerShell :

```powershell
irm https://vite.plus/ps1 | iex
```

Télécharge le projet :

```powershell
git clone -c core.longpaths=true --depth 1 https://github.com/ABDELAZIZ-Raken/T3-NKR.git
cd T3-NKR
```

Construis l'installeur :

```powershell
vp install
$env:NKR_DESKTOP_SKIP_RESOURCE_MONITOR = "true"
vp run dist:desktop:win:x64
```

Il apparaît dans le dossier `release`, sous le nom `NKR-WorkGroup-<version>-x64.exe`. Double-clique dessus pour l'installer.

Pour reconstruire et réinstaller l'application plus tard, double-clique sur `Mettre à jour NKR.cmd`.

<details>
<summary><b>Pour les développeurs</b></summary>

<br>

`vp run dev` lance l'application depuis les sources. Le guide détaillé est dans [docs/operations/00_development.md](./docs/operations/00_development.md).

`NKR_DESKTOP_SKIP_RESOURCE_MONITOR` évite d'installer Rust et Visual Studio Build Tools. Seul le moniteur CPU/mémoire des agents est omis.

Le Conseil est un workflow : [`nkr/workflows/conseil.ts`](./nkr/workflows/conseil.ts). Les modèles par défaut sont en haut du fichier (`DEFAULT_ROLES`). Après une modification, lance `node nkr/scripts/embed-workflows.mjs` avant de reconstruire l'application.

Il se lance aussi en ligne de commande avec `t3 workflow start nkr-conseil --input '…'`. Options principales : `project`, `task`, `testCommand`, `baseRef` (défaut `HEAD`), `maxRounds` (défaut 3), `gemini: false` et `models` (`chief`, `chatgpt`, `gemini`).

T3 Connect est désactivé : `.env.example` ne pointe plus vers les serveurs de T3. La télémétrie se réactive avec `T3CODE_TELEMETRY_ENABLED=true`, mais elle partirait chez T3.

</details>

## English

**NKR WorkGroup is a Windows app where Claude, ChatGPT and Gemini work on your code together.** It runs on the subscriptions you already have, through the tools installed on your PC. The interface is in French.

1. Claude reads your project and writes a plan.
2. ChatGPT and Gemini criticise that plan. Claude keeps what is useful and shows you what it rejects, and why.
3. You approve. No code is written before that.
4. Claude writes the code in a separate copy, not in your project.
5. Your tests really run, then the advisers review the code. Claude fixes problems, for three rounds at most.
6. You decide: put the code in your project, keep it for later, or discard it.

In the example above, the request was a promo code taking €5 off a cart. Both advisers found the same flaw in the plan before any code was written: some unknown codes, such as `toString`, would have broken the cart total.

For small edits, Direct mode lets Claude work alone in your project. Advisers are read-only while they review, and recognised destructive commands ask for your approval. No safeguard is perfect, so keep backups.

There is no installer to download yet. Install Git, Node.js and Claude Code, then run the commands from the [Installation](#installation) section.

## Licence et origine

NKR WorkGroup est un fork **non officiel** de [T3 Code](https://github.com/pingdotgg/t3code). Il n'est ni affilié à T3 Tools, Inc., ni approuvé ou maintenu par cette société. « T3 Code » et « T3 Connect » sont des marques de T3 Tools, Inc.

_NKR WorkGroup is an **unofficial** fork of T3 Code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and "T3 Connect" are trademarks of T3 Tools, Inc._

Le code est sous [licence MIT](./LICENSE), avec le copyright d'origine de T3 Tools Inc. Voir [NOTICE.md](./NOTICE.md) et [TRADEMARK.md](./TRADEMARK.md).
