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
- **Command palette** (`Ctrl+K`), keyboard shortcuts, and export to **Markdown** or **JSON** (plus JSON import).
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

Requirements: **Node.js 20+** and Windows 10/11 (macOS/Linux should work too, but they are untested).

```bash
git clone https://github.com/dionatanf286-hue/pathweaver.git
cd pathweaver
npm install
npm start
```

### Connect Claude

The AI features use the [Claude API](https://platform.claude.com). Set up access in **one** of these ways:

1. **In the app:** open **Config** (bottom-left, or `Ctrl+,`) and paste an API key from the [Claude Console](https://console.anthropic.com/settings/keys). It is stored encrypted on your machine.
2. **Environment variable:** set `ANTHROPIC_API_KEY` before you launch the app.
3. **Anthropic CLI:** run `ant auth login` once. The SDK picks up that profile automatically.

In Config you can also choose the model (**Claude Opus 5.5** by default, Sonnet 5.5, or Haiku 5.5), the effort level (how deeply Claude reasons) and the content language (Portuguese or English).

> API calls are billed to your Anthropic account. Generating a roadmap is a single streamed request.

### Build an installer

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
  main.js          Electron main process: storage, API key, Claude calls (IPC)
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

---

## 🇧🇷 Em português

O **PathWeaver** é um app desktop que cria roadmaps de estudo completos com o Claude, sob medida para o seu **nível atual**, o **nível que você quer alcançar**, a **curva de aprendizado** (leve, equilibrada ou intensa) e o **tempo disponível**. Você também pode montar roadmaps manualmente.

**Como usar:** `npm install` e depois `npm start`. Em **Config**, cole sua chave da API do Claude (ou use `ANTHROPIC_API_KEY` / `ant auth login`). Depois clique em **✦ Novo roadmap com Claude**, responda aos 4 passos e acompanhe o roadmap sendo gerado ao vivo. Clique em qualquer tópico para marcar tarefas, adicionar recursos e notas ou gerar um **guia de estudo** com o Claude. Use **Refinar com Claude** para ajustar o roadmap em linguagem natural.

## License

[MIT](LICENSE)
