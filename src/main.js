// PathWeaver — main process
// Owns persistence (JSON files in userData), secure API-key storage and every call to Claude.
const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk').default;
const prompts = require('./prompts');
const auth = require('./auth');
const claudeCode = require('./claudecode');

// Captured at startup: in sign-in mode these are removed so the SDK uses the `ant auth login` profile.
const ENV_KEY = process.env.ANTHROPIC_API_KEY || '';

const DATA_DIR = () => app.getPath('userData');
const ROADMAPS_FILE = () => path.join(DATA_DIR(), 'roadmaps.json');
const SETTINGS_FILE = () => path.join(DATA_DIR(), 'settings.json');

// authMode: 'claudecode' (the user's own Claude Code, no API needed), 'login' (Claude Console
// sign-in via `ant auth login`) or 'key' (API key). Unset = decide from what exists.
const DEFAULT_SETTINGS = { model: 'claude-opus-5-5', effort: 'high', language: 'pt-BR', apiKeyEnc: null, authMode: null };
// Models that accept the server-side refusal fallback in its "default" form.
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']);

// ---------- persistence ----------
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
const loadRoadmaps = () => readJson(ROADMAPS_FILE(), []);
const saveRoadmaps = (list) => writeJson(ROADMAPS_FILE(), list);
const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE(), {}) });
const saveSettings = (s) => writeJson(SETTINGS_FILE(), s);

function getApiKey() {
  const s = loadSettings();
  if (!s.apiKeyEnc) return null;
  try {
    const buf = Buffer.from(s.apiKeyEnc, 'base64');
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
  } catch { return null; }
}

function authMode() {
  const s = loadSettings();
  if (s.authMode) return s.authMode;
  return s.apiKeyEnc ? 'key' : 'claudecode';
}

function makeClient() {
  if (authMode() === 'key') {
    const key = getApiKey() || ENV_KEY;
    if (!key) throw new Error('NO_KEY');
    return new Anthropic({ apiKey: key });
  }
  // Sign-in mode: with no key or token in the environment, the SDK reads the profile
  // that `ant auth login` stored and refreshes its short-lived token by itself.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  return new Anthropic();
}

const uid = () => crypto.randomUUID().slice(0, 8);

// ---------- Claude helpers ----------
function friendlyError(err) {
  if (/credit balance/i.test(String(err && err.message))) {
    return 'Sua organização no Claude Console está sem créditos. Adicione créditos em platform.claude.com → Billing e tente de novo.';
  }
  const login = authMode() === 'login';
  if (err && err.message === 'CLAUDE_CODE_MISSING') {
    return 'Não encontrei o Claude Code neste PC. Instale o Claude Code (claude.com/claude-code) e faça login nele, ou escolha outra conexão em Configurações.';
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return login ? 'Seu login do Claude expirou ou é inválido. Entre de novo em Configurações.' : 'Chave de API inválida. Verifique em Configurações.';
  }
  if (err instanceof Anthropic.PermissionDeniedError) return 'Sua chave não tem permissão para este modelo.';
  if (err instanceof Anthropic.RateLimitError) return 'Limite de uso atingido. Aguarde um pouco e tente de novo.';
  if (err instanceof Anthropic.APIConnectionError) return 'Sem conexão com a API do Claude. Verifique sua internet.';
  if (err instanceof Anthropic.APIError) return `Erro da API (${err.status ?? '?'}): ${err.message}`;
  const msg = String(err && err.message || err);
  if (msg === 'NO_KEY') return 'Nenhuma chave de API salva. Adicione uma em Configurações ou use "Entrar com Claude".';
  if (/api key|apiKey|authentication|credentials|resolve auth/i.test(msg)) {
    return 'Você ainda não entrou no Claude. Abra Configurações e clique em "Entrar com Claude".';
  }
  if (/credit balance/i.test(msg)) return 'Sua organização no Claude Console está sem créditos. Adicione créditos em platform.claude.com.';
  return msg;
}

const activeStreams = new Map();

/** Same contract as streamClaude, but through the user's installed Claude Code (no API key). */
async function streamViaClaudeCode(event, requestId, { system, user, schema }, settings) {
  const send = (type, payload) => {
    if (!event.sender.isDestroyed()) event.sender.send('ai:event', { requestId, type, payload });
  };
  let thinkingSent = false;
  const job = claudeCode.run(
    { system, user, schema, model: settings.model, effort: settings.effort },
    { onText: (t) => send('text', t), onThinking: () => { if (!thinkingSent) { thinkingSent = true; send('thinking', null); } } },
  );
  activeStreams.set(requestId, job);
  try {
    return await job.promise;
  } finally {
    activeStreams.delete(requestId);
  }
}

/**
 * Streams one request to Claude, forwarding text deltas to the renderer.
 * Returns the full text. `json` asks for a structured-output response.
 */
async function streamClaude(event, requestId, { system, user, schema }) {
  const settings = loadSettings();
  if (authMode() === 'claudecode') return streamViaClaudeCode(event, requestId, { system, user, schema }, settings);
  const client = makeClient();
  const params = {
    model: settings.model,
    max_tokens: 64000,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { effort: settings.effort },
  };
  if (schema) params.output_config.format = { type: 'json_schema', schema };
  if (FALLBACK_MODELS.has(settings.model)) {
    // On a policy refusal the API re-runs the request on a fallback model inside the same call.
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }

  const send = (type, payload) => {
    if (!event.sender.isDestroyed()) event.sender.send('ai:event', { requestId, type, payload });
  };

  for (let attempt = 0; ; attempt++) {
    let sentText = false;
    const stream = client.beta.messages.stream(params);
    activeStreams.set(requestId, stream);
    try {
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') { sentText = true; send('text', ev.delta.text); }
        else if (ev.type === 'content_block_start' && ev.content_block.type === 'thinking') send('thinking', null);
      }
      return await finish(stream, send);
    } catch (err) {
      // If this account/platform rejects an optional feature, drop it and retry once per feature.
      if (!sentText && attempt < 2 && err instanceof Anthropic.BadRequestError) {
        const msg = String(err.message);
        if (params.fallbacks && /fallback|beta/i.test(msg)) { delete params.fallbacks; delete params.betas; continue; }
        if (params.output_config.format && /format|schema|structured/i.test(msg)) {
          delete params.output_config.format;
          params.system = `${system}\n\nRespond with only one JSON object (no prose, no code fences) that matches this JSON schema:\n${JSON.stringify(schema)}`;
          continue;
        }
      }
      throw err;
    } finally {
      activeStreams.delete(requestId);
    }
  }
}

/** Reads the completed message, turning refusals and truncation into readable errors. */
async function finish(stream, send) {
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal') throw new Error('O Claude recusou este pedido. Tente reformular o tema.');
  if (final.stop_reason === 'max_tokens') throw new Error('A resposta ficou longa demais e foi cortada. Tente um escopo menor.');
  const text = final.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  send('usage', final.usage);
  return text;
}

function parseJson(text) {
  try { return JSON.parse(text); } catch {
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(text.slice(a, b + 1));
    throw new Error('Não consegui interpretar a resposta do Claude.');
  }
}

/** Turns Claude's JSON into a full roadmap object with ids and progress fields. */
function hydrate(raw, base = {}) {
  const now = new Date().toISOString();
  return {
    id: base.id || uid(),
    createdAt: base.createdAt || now,
    updatedAt: now,
    source: base.source || 'ai',
    profile: base.profile || null,
    title: raw.title || base.title || 'Roadmap',
    subject: raw.subject || base.subject || '',
    summary: raw.summary || '',
    prerequisites: raw.prerequisites || [],
    outcomes: raw.outcomes || [],
    phases: (raw.phases || []).map((p) => ({
      id: uid(),
      title: p.title,
      description: p.description || '',
      durationWeeks: Number(p.durationWeeks) || 1,
      nodes: (p.nodes || []).map((n) => ({
        id: uid(),
        title: n.title,
        description: n.description || '',
        type: n.type || 'concept',
        estimatedHours: Number(n.estimatedHours) || 1,
        status: 'todo',
        resources: (n.resources || []).map((r) => ({ title: r.title, url: r.url || '', kind: r.kind || 'doc' })),
        tasks: (n.tasks || []).map((t) => ({ id: uid(), text: t, done: false })),
        notes: '',
        guide: '',
      })),
    })),
  };
}

// ---------- sharing (.pathweaver files) ----------
const SHARE_EXT = 'pathweaver';
const str = (v, max = 20000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const strList = (v) => (Array.isArray(v) ? v.map((x) => str(x, 2000)).filter(Boolean) : []);
const STATUSES = new Set(['todo', 'doing', 'done']);
const NODE_TYPES = new Set(['concept', 'practice', 'project', 'milestone']);

/** Rebuilds an imported roadmap field by field: fresh ids, progress kept, anything unknown dropped. */
function sanitizeRoadmap(r) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.phases)) return null;
  const now = new Date().toISOString();
  return {
    id: uid(),
    createdAt: str(r.createdAt, 40) || now,
    updatedAt: now,
    source: r.source === 'manual' ? 'manual' : 'ai',
    profile: r.profile && typeof r.profile === 'object' ? JSON.parse(JSON.stringify(r.profile)) : null,
    title: str(r.title, 300) || 'Roadmap importado',
    subject: str(r.subject, 300),
    summary: str(r.summary),
    prerequisites: strList(r.prerequisites),
    outcomes: strList(r.outcomes),
    phases: r.phases.filter((p) => p && typeof p === 'object').map((p) => ({
      id: uid(),
      title: str(p.title, 300) || 'Fase',
      description: str(p.description),
      durationWeeks: Math.max(0, Number(p.durationWeeks) || 1),
      nodes: (Array.isArray(p.nodes) ? p.nodes : []).filter((n) => n && typeof n === 'object').map((n) => ({
        id: uid(),
        title: str(n.title, 300) || 'Tópico',
        description: str(n.description),
        type: NODE_TYPES.has(n.type) ? n.type : 'concept',
        estimatedHours: Math.max(0, Number(n.estimatedHours) || 1),
        status: STATUSES.has(n.status) ? n.status : 'todo',
        resources: (Array.isArray(n.resources) ? n.resources : []).filter((x) => x && typeof x === 'object').map((x) => ({
          title: str(x.title, 500), url: /^https?:\/\//i.test(str(x.url)) ? str(x.url, 2000) : '', kind: str(x.kind, 20) || 'doc',
        })),
        tasks: (Array.isArray(n.tasks) ? n.tasks : []).map((t) => (typeof t === 'string'
          ? { id: uid(), text: str(t, 2000), done: false }
          : { id: uid(), text: str(t && t.text, 2000), done: !!(t && t.done) })).filter((t) => t.text),
        notes: str(n.notes, 100000),
        guide: str(n.guide, 200000),
      })),
    })),
  };
}

/** Accepts a .pathweaver bundle, a single roadmap or an array of roadmaps; saves and returns them. */
function importRoadmaps(text) {
  let data;
  try { data = JSON.parse(String(text).replace(/^﻿/, '')); } catch { throw new Error('O arquivo não é um roadmap válido (JSON corrompido).'); }
  const raw = Array.isArray(data) ? data : data && Array.isArray(data.roadmaps) ? data.roadmaps : [data];
  const items = raw.map(sanitizeRoadmap).filter(Boolean);
  if (!items.length) throw new Error('Esse arquivo não contém roadmaps do PathWeaver.');
  saveRoadmaps([...items, ...loadRoadmaps()]);
  return items;
}
function importPaths(paths) {
  const out = [];
  for (const p of paths) {
    const st = fs.statSync(p);
    if (st.size > 50 * 1024 * 1024) throw new Error(`${path.basename(p)} é grande demais.`);
    out.push(...importRoadmaps(fs.readFileSync(p, 'utf8')));
  }
  return out;
}

let rendererReady = false;
const pendingOpen = [];
const shareFilesIn = (argv) => argv.slice(1).filter((a) => /\.(pathweaver|json)$/i.test(a) && fs.existsSync(a));
/** A .pathweaver opened from Explorer: import now if the UI is up, else queue it. */
function openSharedFiles(files) {
  if (!files.length) return;
  const win = BrowserWindow.getAllWindows()[0];
  if (!rendererReady || !win) { pendingOpen.push(...files); return; }
  try { win.webContents.send('roadmaps:opened', { roadmaps: importPaths(files) }); }
  catch (err) { win.webContents.send('roadmaps:opened', { error: err.message }); }
}

/** Keeps progress (status, done tasks, notes, guides) when Claude rewrites a roadmap. */
function mergeProgress(oldR, newR) {
  const byTitle = new Map();
  oldR.phases.forEach((p) => p.nodes.forEach((n) => byTitle.set(n.title.trim().toLowerCase(), n)));
  newR.phases.forEach((p) => p.nodes.forEach((n) => {
    const old = byTitle.get(n.title.trim().toLowerCase());
    if (!old) return;
    n.status = old.status;
    n.notes = old.notes;
    n.guide = old.guide;
    const doneTasks = new Set(old.tasks.filter((t) => t.done).map((t) => t.text.trim().toLowerCase()));
    n.tasks.forEach((t) => { if (doneTasks.has(t.text.trim().toLowerCase())) t.done = true; });
  }));
  return newR;
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('roadmaps:list', () => loadRoadmaps());
  ipcMain.handle('roadmaps:save', (_e, roadmap) => {
    const list = loadRoadmaps();
    roadmap.updatedAt = new Date().toISOString();
    const i = list.findIndex((r) => r.id === roadmap.id);
    if (i >= 0) list[i] = roadmap; else list.unshift(roadmap);
    saveRoadmaps(list);
    return roadmap;
  });
  ipcMain.handle('roadmaps:delete', (_e, id) => {
    saveRoadmaps(loadRoadmaps().filter((r) => r.id !== id));
    return true;
  });

  ipcMain.handle('settings:get', async () => {
    const { apiKeyEnc, ...rest } = loadSettings();
    const key = getApiKey();
    const [login, cc] = await Promise.all([
      auth.status().catch(() => ({ antInstalled: false, loggedIn: false, email: '' })),
      claudeCode.status().catch(() => ({ installed: false, version: '' })),
    ]);
    const mode = authMode();
    return {
      ...rest,
      authMode: mode,
      login,
      claudeCode: cc,
      hasKey: !!key,
      keyHint: key ? `${key.slice(0, 7)}…${key.slice(-4)}` : '',
      hasEnvKey: !!ENV_KEY,
      connected: mode === 'claudecode' ? cc.installed : mode === 'login' ? login.loggedIn : !!(key || ENV_KEY),
    };
  });

  ipcMain.handle('auth:login', async (event) => {
    const progress = (p) => { if (!event.sender.isDestroyed()) event.sender.send('auth:progress', p); };
    try {
      const res = await auth.login(progress);
      if (res.ok) saveSettings({ ...loadSettings(), authMode: 'login' });
      return res;
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('auth:code', (_e, code) => auth.sendCode(code));
  ipcMain.handle('auth:cancel', () => auth.cancel());
  ipcMain.handle('auth:logout', () => auth.logout());
  ipcMain.handle('settings:set', (_e, patch) => {
    const s = loadSettings();
    if ('apiKey' in patch) {
      const k = (patch.apiKey || '').trim();
      s.apiKeyEnc = k
        ? (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(k) : Buffer.from(k)).toString('base64')
        : null;
      delete patch.apiKey;
    }
    saveSettings({ ...s, ...patch });
    return true;
  });

  ipcMain.handle('ai:cancel', (_e, requestId) => {
    const s = activeStreams.get(requestId);
    if (s) s.abort();
    return true;
  });

  ipcMain.handle('ai:generate', async (event, { requestId, profile }) => {
    try {
      const lang = loadSettings().language;
      const text = await streamClaude(event, requestId, {
        system: prompts.generatorSystem(lang),
        user: prompts.generatorUser(profile),
        schema: prompts.ROADMAP_SCHEMA,
      });
      const roadmap = hydrate(parseJson(text), { source: 'ai', profile });
      const list = loadRoadmaps(); list.unshift(roadmap); saveRoadmaps(list);
      return { ok: true, roadmap };
    } catch (err) {
      return { ok: false, error: (err instanceof Anthropic.APIUserAbortError || err.aborted) ? 'Geração cancelada.' : friendlyError(err) };
    }
  });

  ipcMain.handle('ai:refine', async (event, { requestId, roadmap, instruction }) => {
    try {
      const lang = loadSettings().language;
      const text = await streamClaude(event, requestId, {
        system: prompts.refineSystem(lang),
        user: prompts.refineUser(roadmap, instruction),
        schema: prompts.ROADMAP_SCHEMA,
      });
      const next = mergeProgress(roadmap, hydrate(parseJson(text), roadmap));
      const list = loadRoadmaps();
      const i = list.findIndex((r) => r.id === next.id);
      if (i >= 0) list[i] = next; else list.unshift(next);
      saveRoadmaps(list);
      return { ok: true, roadmap: next };
    } catch (err) {
      return { ok: false, error: (err instanceof Anthropic.APIUserAbortError || err.aborted) ? 'Cancelado.' : friendlyError(err) };
    }
  });

  ipcMain.handle('ai:explain', async (event, { requestId, roadmap, nodeId }) => {
    try {
      const lang = loadSettings().language;
      let node, phase;
      roadmap.phases.forEach((p) => p.nodes.forEach((n) => { if (n.id === nodeId) { node = n; phase = p; } }));
      if (!node) throw new Error('Tópico não encontrado.');
      const text = await streamClaude(event, requestId, {
        system: prompts.tutorSystem(lang),
        user: prompts.tutorUser(roadmap, phase, node),
      });
      return { ok: true, text };
    } catch (err) {
      return { ok: false, error: (err instanceof Anthropic.APIUserAbortError || err.aborted) ? 'Cancelado.' : friendlyError(err) };
    }
  });

  // Share roadmaps as a .pathweaver file (JSON inside) — one roadmap or a full backup.
  ipcMain.handle('roadmaps:exportFile', async (e, { ids, name }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const all = loadRoadmaps();
    const list = ids && ids.length ? all.filter((r) => ids.includes(r.id)) : all;
    if (!list.length) throw new Error('Nenhum roadmap para exportar.');
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: `${name || 'roadmap'}.${SHARE_EXT}`,
      filters: [
        { name: 'Roadmap do PathWeaver', extensions: [SHARE_EXT] },
        { name: 'JSON', extensions: ['json'] },
      ],
    });
    if (canceled || !filePath) return null;
    writeJson(filePath, { format: 'pathweaver', version: 1, exportedAt: new Date().toISOString(), roadmaps: list });
    return { count: list.length, file: path.basename(filePath) };
  });
  ipcMain.handle('roadmaps:importFile', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      filters: [{ name: 'Roadmap do PathWeaver', extensions: [SHARE_EXT, 'json'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (canceled || !filePaths.length) return [];
    return importPaths(filePaths);
  });
  ipcMain.handle('roadmaps:importText', (_e, text) => importRoadmaps(text));
  // Files the app was opened with (double-click on a .pathweaver), queued until the UI is ready.
  ipcMain.handle('roadmaps:pendingOpen', () => {
    rendererReady = true;
    const files = pendingOpen.splice(0);
    return files.length ? importPaths(files) : [];
  });

  ipcMain.handle('file:export', async (e, { name, content, ext }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: `${name}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, content, 'utf8');
    return true;
  });
  ipcMain.handle('open:external', (_e, url) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  ipcMain.on('win:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.on('win:maximize', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.isMaximized() ? w.unmaximize() : w.maximize();
  });
  ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());
}

// ---------- window ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1040,
    minHeight: 680,
    frame: false,
    backgroundColor: '#07070c',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// One window: opening a .pathweaver while the app runs hands the file to the running instance.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    openSharedFiles(shareFilesIn(argv));
  });
  pendingOpen.push(...shareFilesIn(process.argv));
}

app.whenReady().then(() => {
  if (!gotLock) return;
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
