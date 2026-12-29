<p align="center">
  <img src="./nkr/images/banniere.png" alt="NKR WorkGroup : trois IA sur le même code" width="100%">
</p>

<h3 align="center">Claude code. ChatGPT et Gemini relisent. Tu décides.</h3>

<p align="center">
  Une application Windows qui fait travailler ensemble les IA auxquelles tu es déjà abonné.
</p>

<p align="center">
  <a href="#installation"><b>Installation</b></a> &nbsp;·&nbsp;
  <a href="#comment-ça-marche">Comment ça marche</a> &nbsp;·&nbsp;
  <a href="./README.en.md">English</a>
</p>

<br>

## Deux relecteurs avant la première ligne de code

Ici, la demande était d'ajouter un code promo à un panier. ChatGPT et Gemini ont repéré la même faille dans le plan de Claude : **taper `toString` à la place du code promo aurait rendu le total du panier incalculable.** Claude a changé son plan avant de coder, et des tests vérifient maintenant ce cas.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./nkr/images/demo-dark.gif">
  <img src="./nkr/images/demo-light.gif" alt="Animation : Claude propose un plan, ChatGPT et Gemini signalent une faille, la personne lance le code, les tests passent, puis la personne met le code dans son projet" width="100%">
</picture>

<p align="center"><sub>Un vrai Conseil, raccourci et accéléré. Les IA ont travaillé environ 5 minutes.</sub></p>

<br>

## Un résultat testé, que tu peux annuler

Tu vois ce qui a changé et si les tests passent. Si le résultat ne te plaît pas, le bouton « Annuler » le retire de ton projet. Si tu as modifié les mêmes lignes entre-temps, NKR refuse plutôt que d'écraser ton travail.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./nkr/images/resultat-dark.png">
  <img src="./nkr/images/resultat-light.png" alt="Résultat du Conseil : 23 tests sur 23 réussis, trois fichiers modifiés et un bouton Annuler" width="100%">
</picture>

<br>

## Comment ça marche

1. **Plan.** Claude lit ton projet et explique ce qu'il va faire.
2. **Avis.** ChatGPT et Gemini critiquent le plan. Tu vois aussi les remarques que Claude refuse.
3. **Code.** Tu donnes ton accord, puis Claude code dans une copie de ton projet.
4. **Tests.** Les tests sont vraiment lancés et le code est relu. Claude corrige si besoin.
5. **Ta décision.** Tu mets le code dans ton projet, tu le gardes pour plus tard ou tu le jettes.

C'est le mode **Conseil**. Pour une petite retouche, le mode **Direct** laisse Claude travailler seul dans ton projet. Le mode **Auto** choisit pour toi.

## Sécurité

- ChatGPT et Gemini sont en lecture seule quand ils donnent leur avis.
- Les commandes destructrices reconnues, comme la suppression d'un dossier, demandent ton accord.
- La télémétrie et les mises à jour automatiques de T3 Code sont désactivées par défaut.

Aucune protection n'est infaillible : garde une sauvegarde de tes projets importants.

## Installation

1. Installe [Git](https://git-scm.com) et [Claude Code](https://code.claude.com). Pour connecter Claude Code à ton compte, ouvre PowerShell et lance `claude auth login`.
2. Télécharge le fichier `.exe` de la [dernière version](https://github.com/ABDELAZIZ-Raken/NKR-WorkGroup/releases/latest).
3. Double-clique dessus pour installer NKR WorkGroup.
4. Dans l'application, clique sur **Ajouter un projet** et choisis ton dossier. **Paramètres → Essentiel** indique quelles IA sont connectées.

L'installeur n'est pas signé : Windows peut afficher un avertissement. Si tu l'as bien téléchargé depuis cette page, clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Codex (ChatGPT) et Antigravity (Gemini) sont facultatifs. Pour une nouvelle version, télécharge et lance le nouvel installeur.

<details>
<summary><b>Pour les développeurs</b></summary>

<br>

**Construire l'installeur soi-même** (environ 10 minutes). Il faut aussi [Node.js](https://nodejs.org) et [Vite+](https://viteplus.dev), qui s'installe avec `irm https://vite.plus/ps1 | iex`. Dans une nouvelle fenêtre PowerShell :

```powershell
git clone -c core.longpaths=true --depth 1 https://github.com/ABDELAZIZ-Raken/NKR-WorkGroup.git
cd NKR-WorkGroup
vp install
$env:NKR_DESKTOP_SKIP_RESOURCE_MONITOR = "true"
vp run dist:desktop:win:x64
```

Le fichier est créé dans `release`. Ensuite, `Mettre à jour NKR.cmd` reconstruit et réinstalle l'application.

`vp run dev` lance l'application depuis les sources. Le guide détaillé est dans [docs/operations/00_development.md](./docs/operations/00_development.md).

`NKR_DESKTOP_SKIP_RESOURCE_MONITOR` évite d'installer Rust et Visual Studio Build Tools. Seul le moniteur CPU/mémoire des agents est omis.

Le Conseil est un workflow : [`nkr/workflows/conseil.ts`](./nkr/workflows/conseil.ts). Les modèles par défaut sont en haut du fichier (`DEFAULT_ROLES`). Après une modification, lance `node nkr/scripts/embed-workflows.mjs` avant de reconstruire l'application.

Il se lance aussi en ligne de commande avec `t3 workflow start nkr-conseil --input '…'`. Options principales : `project`, `task`, `testCommand`, `baseRef` (défaut `HEAD`), `maxRounds` (défaut 3), `gemini: false` et `models` (`chief`, `chatgpt`, `gemini`).

T3 Connect est désactivé : `.env.example` ne pointe plus vers les serveurs de T3. La télémétrie se réactive avec `T3CODE_TELEMETRY_ENABLED=true`, mais elle partirait chez T3.

</details>

## Licence

Code sous [licence MIT](./LICENSE), avec le copyright d'origine de T3 Tools Inc.

<sub>NKR WorkGroup est un fork <b>non officiel</b> de <a href="https://github.com/pingdotgg/t3code">T3 Code</a>. Il n'est ni affilié à T3 Tools, Inc., ni approuvé ou maintenu par cette société. « T3 Code » et « T3 Connect » sont des marques de T3 Tools, Inc. Voir <a href="./NOTICE.md">NOTICE.md</a> et <a href="./TRADEMARK.md">TRADEMARK.md</a>.</sub>
