<div align="center">

<img src="assets/icon.png" width="96" alt="PathWeaver icon" />

# PathWeaver

**Describe what you want to learn. Claude weaves the path.**

A desktop app for Windows that builds complete, personalized learning roadmaps with Claude, matched to your current level, the level you want to reach, the learning curve you choose and the time you have. You can also build roadmaps entirely by hand.

![Electron](https://img.shields.io/badge/Electron-45-8b5cf6?style=flat-square) ![Claude](https://img.shields.io/badge/Claude-Opus%205.5-22d3ee?style=flat-square) ![License](https://img.shields.io/badge/license-MIT-f472b6?style=flat-square)

<img src="docs/screenshots/home.png" alt="PathWeaver home" width="860" />

</div>

---

## ✦ Features

- **AI roadmap generator.** A 4-step wizard asks for the topic and goal, your **current level → target level** (Zero, Beginner, Intermediate, Advanced, Expert), the **learning curve** (relaxed, balanced or intense), **hours per week × weeks**, and your preferred learning style. Claude then designs a roadmap that skips what you already know, stops at your target and fits your hour budget.
- **Live generation.** You watch the roadmap being built in a terminal-style view as Claude streams it.
- **Refine with Claude.** Ask for changes in plain language, such as "make it more hands-on", "cut the time in half" or "swap Redux for Zustand". Claude rewrites the roadmap and your progress is kept on every topic that stays.
- **AI study guides per topic.** One click gives you a focused lesson for any topic at your level: core ideas, examples, common mistakes, an exercise and a self-check.
- **Manual mode.** Create roadmaps from scratch. Phases, topics, tasks, resources and notes can all be edited inline.
- **Two views.** A **Timeline** with phases and progress, and a **Board** (To do / Doing / Done) with drag & drop.
- **Progress tracking.** Progress is tracked per task, topic, phase and roadmap, with an hour count.
- **Share between PCs:** save one roadmap, or a backup of all of them, as a `.pathweaver` file, progress and notes included. On another PC, double-click the file, drag it onto the window, or use **Importar**.
- **Command palette** (`Ctrl+K`), keyboard shortcuts, and export to **Markdown**.
- **Local-first.** Everything stays on your PC. Your API key is encrypted with Windows DPAPI (Electron `safeStorage`).

<table>
<tr>
<td><img src="docs/screenshots/wizard-level.png" alt="Level picker" /></td>
<td><img src="docs/screenshots/wizard-curve.png" alt="Learning curve" /></td>
</tr>
<tr>
<td><img src="docs/screenshots/roadmap.png" alt="Roadmap timeline" /></td>
<td><img src="docs/screenshots/topic.png" alt="Topic drawer" /></td>
</tr>
</table>

## 🚀 Getting started

### Install (Windows)

Download `PathWeaver-Setup-x.y.z.exe` from the [latest release](https://github.com/kodiq123/pathweaver/releases/latest) and run it. The installer isn't code-signed, so Windows SmartScreen may show a warning: click **More info → Run anyway**. It adds Start menu and desktop shortcuts and opens `.pathweaver` files with the app.

### Run from source

Requirements: **Node.js 20+** and Windows 10/11 (macOS/Linux should work too, but they are untested).

```bash
git clone https://github.com/kodiq123/pathweaver.git
cd pathweaver
npm install
npm start
```

### Connect Claude

Open **Config** (bottom-left, or `Ctrl+,`) and pick one of three connections:

1. **Use my Claude Code (no API needed, the default):** if [Claude Code](https://claude.com/claude-code) is installed and signed in on your PC (standalone, or bundled with the VS Code/Cursor extension), PathWeaver runs it in headless mode (`claude -p`, no tools, structured output). Requests use your own Claude plan and its limits, with no API key or API credits.
2. **Sign in with Claude Console:** open **Config** (bottom-left, or `Ctrl+,`) and click **✦ Entrar com Claude Console**. The app runs Anthropic's official CLI (`ant auth login`), which opens the Claude Console sign-in in your browser. If the CLI isn't installed, the app first downloads it from [anthropics/anthropic-cli](https://github.com/anthropics/anthropic-cli/releases) into its own folder and checks the SHA-256. After you approve, the Anthropic SDK uses that sign-in and renews it automatically. The app never reads or stores the tokens.
3. **API key:** in Config, switch to **Usar chave de API** and paste a key from the [Claude Console](https://platform.claude.com/settings/keys). It is stored encrypted on your machine. The `ANTHROPIC_API_KEY` environment variable also works.

In Config you can also choose the model (**Claude Opus 5.5** by default, Sonnet 5.5, or Haiku 5.5), the effort level and the content language (Portuguese or English).

> Options 2 and 3 use the **Claude API**: a Claude Console account, separate from a claude.ai subscription. Usage is billed to that Console organization, just as with a key. Some claude.ai plans include monthly API credits you can claim on the Console.

### Build the installer

```bash
npm run dist       # NSIS installer in dist/
npm run dist:dir   # unpacked app, no installer
```

## ⌨️ Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command palette |
| `Ctrl+N` | New roadmap with Claude |
| `Ctrl+,` | Settings |
| `Esc` | Close panel or modal |

## 🧠 How the AI part works

- `src/prompts.js` holds the system prompts and a **JSON schema**. Claude returns roadmaps through **structured outputs**, so every response parses into phases → topics → tasks/resources.
- `src/main.js` streams each request with the official [`@anthropic-ai/sdk`](https://www.npmjs.com/package/@anthropic-ai/sdk) and forwards the text to the UI as it arrives. It uses adaptive thinking with a configurable effort level, and server-side refusal fallbacks on supported models.
- When you refine a roadmap, progress (status, completed tasks, notes, guides) is carried over by matching topic titles.

## 🗂 Project structure

```
src/
  main.js          Electron main process: storage, credentials, Claude calls (IPC)
  auth.js          Claude Console sign-in via the official ant CLI
  claudecode.js    "Use my Claude Code" engine (headless claude -p)
  preload.js       Safe bridge between UI and main process
  prompts.js       Prompts + roadmap JSON schema
  renderer/
    index.html     App shell
    styles.css     Dark "vibe coding" theme
    app.js         UI: wizard, timeline/board, drawer, palette, modals
    markdown.js    Tiny, safe Markdown renderer for study guides
assets/icon.png
```

Your data lives in `%APPDATA%/PathWeaver/` (`roadmaps.json`, `settings.json`).

### Moving roadmaps to another PC

- **One roadmap:** open it and click **⇪ Compartilhar**.
- **Everything:** click **⇩ Backup** in the sidebar.

Both save a `.pathweaver` file (plain JSON) with titles, phases, topics, status, completed tasks, notes and study guides. On the other PC, double-click the file, drag it onto the PathWeaver window, or click **⇪ Importar**. Imported roadmaps are added next to the ones already there, never replacing them. Your Claude connection and API key are not included.

---

## 🇧🇷 Em português

O **PathWeaver** é um app desktop que cria roadmaps de estudo completos com o Claude, sob medida para o seu **nível atual**, o **nível que você quer alcançar**, a **curva de aprendizado** (leve, equilibrada ou intensa) e o **tempo disponível**. Você também pode montar roadmaps manualmente.

**Como usar:** `npm install` e depois `npm start`. Em **Config**, escolha **Usar meu Claude Code** para usar sua assinatura do Claude, sem API (ou use o login do Console ou uma chave de API). Depois clique em **✦ Novo roadmap com Claude**, responda aos 4 passos e acompanhe o roadmap sendo gerado ao vivo. Clique em qualquer tópico para marcar tarefas, adicionar recursos e notas ou gerar um **guia de estudo** com o Claude. Use **Refinar com Claude** para ajustar o roadmap em linguagem natural.

**Instalador:** baixe o `PathWeaver-Setup-x.y.z.exe` na [última release](https://github.com/kodiq123/pathweaver/releases/latest). Se o Windows SmartScreen avisar, clique em **Mais informações → Executar assim mesmo** (o instalador não tem assinatura digital).

**Levar para outro PC:** **⇪ Compartilhar** (no roadmap aberto) ou **⇩ Backup** (todos, na barra lateral) salvam um arquivo `.pathweaver` com o progresso, as tarefas e as notas. No outro PC, dê dois cliques no arquivo, arraste-o para a janela ou use **⇪ Importar**.

## License

[MIT](LICENSE)
