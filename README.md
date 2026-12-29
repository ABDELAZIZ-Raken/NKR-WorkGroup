<p align="center">
  <img src="./nkr/images/banniere.png" alt="NKR WorkGroup : Claude, ChatGPT et Gemini sur le même code" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-x64-2f6bff" alt="Windows x64">
  <img src="https://img.shields.io/badge/interface-fran%C3%A7ais-2f6bff" alt="Interface en français">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/licence-MIT-0f7a5a" alt="Licence MIT"></a>
  <a href="./NOTICE.md"><img src="https://img.shields.io/badge/fork_non_officiel-T3_Code-c96442" alt="Fork non officiel de T3 Code"></a>
</p>

<p align="center">
  <a href="#-le-conseil">Le Conseil</a> ·
  <a href="#-trois-façons-de-travailler">Modes</a> ·
  <a href="#️-ce-qui-te-protège">Protections</a> ·
  <a href="#-installation">Installation</a> ·
  <a href="#-in-english">English</a>
</p>

**NKR WorkGroup fait travailler Claude, ChatGPT et Gemini ensemble sur ton code, depuis une seule application.** Claude dirige et code. Les deux autres relisent et donnent leur avis. Toi, tu valides.

L'application utilise les abonnements que tu as déjà, avec les outils installés sur ton PC.

<p align="center">
  <img src="./nkr/images/accueil.jpg" alt="Écran d'accueil de NKR WorkGroup" width="90%">
</p>

## 🧠 Le Conseil

Une IA seule peut se tromper avec assurance. Le Conseil fait vérifier son travail par d'autres modèles, puis par de vrais tests.

<p align="center">
  <img src="./nkr/images/etapes.svg" alt="1. Plan, 2. Avis, 3. Ton accord, 4. Code, 5. Contrôle, 6. Ta décision" width="100%">
</p>

| Qui            | Rôle       | Ce qu'il fait                                                   |
| -------------- | ---------- | --------------------------------------------------------------- |
| 🟠 **Claude**  | Chef       | Écrit le plan, code, et tranche entre les avis                  |
| 🟢 **ChatGPT** | Conseiller | Critique le plan, relit le code, écrit des tests s'il en manque |
| 🟣 **Gemini**  | Conseiller | Explore le projet, critique le plan, relit le code              |
| 🧪 **Tests**   | Arbitre    | Lancés par le Conseil lui-même, pas seulement promis par une IA |
| 👤 **Toi**     | Décideur   | Valides le plan, puis choisis quoi faire du résultat            |

Si un conseiller n'est pas disponible, c'est indiqué et le Conseil continue sans lui.

### À quoi ça ressemble

Tu poses ta question, et tu reçois une seule réponse claire, avec le niveau d'accord entre les IA :

<p align="center">
  <img src="./nkr/images/reponse.jpg" alt="Réponse du Conseil à une demande de revue de code" width="90%">
</p>

Tu veux savoir qui a dit quoi ? Toute la discussion est là :

<p align="center">
  <img src="./nkr/images/discussion.jpg" alt="Discussion entre Claude et ChatGPT" width="90%">
</p>

<sub>Réponses d'un vrai Conseil sur un petit projet d'exemple, raccourcies pour la capture. Seuls Claude et ChatGPT y participaient.</sub>

## ⚡ Trois façons de travailler

| Mode          | Pour quoi                                                       |
| ------------- | --------------------------------------------------------------- |
| **Auto**      | NKR choisit : Direct pour une retouche, Conseil si c'est risqué |
| **Conseil**   | Les changements importants : plus sûr, plus lent                |
| **⚡ Direct** | Claude seul, tout de suite, dans ton projet                     |

Tu peux aussi poser une simple question, ou demander « pourquoi mon PC est lent ? » : les IA regardent sans rien changer.

## 🛡️ Ce qui te protège

- **Les conseillers sont en lecture seule** pendant leurs avis et leurs relectures.
- **Le code du Conseil est écrit dans une copie à part.** Il n'arrive dans ton projet que si tu cliques sur « Mettre dans mon projet ».
- **Les commandes destructrices reconnues demandent ton accord** (suppression de dossiers, `git reset --hard`, etc.).
- **Un bouton « Annuler »** retire ce que Claude a changé, sans toucher à tes propres modifications.
- **Télémétrie et mises à jour automatiques de T3 Code désactivées** par défaut.

> [!NOTE]
> Ces protections réduisent les risques, mais aucune n'est infaillible. Garde une sauvegarde de tes projets importants.

## 🚀 Installation

Il n'y a pas encore d'installeur à télécharger : l'application se construit depuis ce dépôt.

**Il te faut** Windows 64 bits, Git, [Node.js](https://nodejs.org) 26, [pnpm](https://pnpm.io) 12 et [Vite+](https://viteplus.dev) (`vp`), plus au moins Claude Code connecté à ton compte. Codex (ChatGPT) et Antigravity (Gemini) sont facultatifs.

```powershell
pnpm install
```

```powershell
$env:NKR_DESKTOP_SKIP_RESOURCE_MONITOR = "true"; vp run dist:desktop:win:x64
```

L'installeur est créé dans `release\NKR-WorkGroup-<version>-x64.exe`. L'option évite d'installer Rust et Visual Studio Build Tools : seul le moniteur CPU/mémoire des agents est omis.

**Déjà installé ?** Double-clique sur `Mettre à jour NKR.cmd` pour reconstruire et réinstaller l'application.

<details>
<summary><b>🔧 Pour les développeurs</b></summary>

<br>

Lancer depuis les sources :

```bash
pnpm install
pnpm dev
```

Le guide détaillé est dans [docs/operations/00_development.md](./docs/operations/00_development.md).

Le Conseil est un workflow : [`nkr/workflows/conseil.ts`](./nkr/workflows/conseil.ts). Les modèles par défaut sont en haut du fichier (`DEFAULT_ROLES`). Après une modification, lance ceci avant de reconstruire l'application :

```bash
node nkr/scripts/embed-workflows.mjs
```

Il se lance aussi en ligne de commande avec `t3 workflow start nkr-conseil --input '…'`. Options principales : `project`, `task`, `testCommand`, `baseRef` (défaut `HEAD`), `maxRounds` (défaut 3), `gemini: false` et `models` (`chief`, `chatgpt`, `gemini`).

T3 Connect est désactivé : `.env.example` ne pointe plus vers les serveurs de T3. La télémétrie se réactive avec `T3CODE_TELEMETRY_ENABLED=true`, mais elle partirait chez T3.

</details>

## 🌍 In English

NKR WorkGroup is a Windows desktop app that makes several coding agents work as one team. Claude plans and writes the code, ChatGPT and Gemini review it in read-only mode, real tests check the result, and you approve the plan and the final change. It runs on the subscriptions you already have. The interface is in French.

## 📄 Licence et origine

NKR WorkGroup est un fork **non officiel** de [T3 Code](https://github.com/pingdotgg/t3code). Il n'est ni affilié à T3 Tools, Inc., ni approuvé ou maintenu par cette société. « T3 Code » et « T3 Connect » sont des marques de T3 Tools, Inc.

_NKR WorkGroup is an **unofficial** fork of T3 Code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and "T3 Connect" are trademarks of T3 Tools, Inc._

Le code est sous [licence MIT](./LICENSE), avec le copyright d'origine de T3 Tools Inc. Voir [NOTICE.md](./NOTICE.md) et [TRADEMARK.md](./TRADEMARK.md).
