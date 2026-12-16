/* PathWeaver — renderer */
'use strict';

// ---------- constants ----------
const LEVELS = [
  { name: 'Zero', desc: 'Nunca tive contato' },
  { name: 'Iniciante', desc: 'Conheço termos e o básico' },
  { name: 'Intermediário', desc: 'Faço coisas simples sozinho' },
  { name: 'Avançado', desc: 'Domino a maioria dos tópicos' },
  { name: 'Especialista', desc: 'Domino e ensino outros' },
];
const PACES = [
  { id: 'relaxed', name: 'Leve', desc: 'Curva suave, mais revisão e prática guiada.' },
  { id: 'balanced', name: 'Equilibrada', desc: 'Progressão constante entre teoria e prática.' },
  { id: 'intense', name: 'Intensa', desc: 'Curva íngreme, desafios e projetos cedo.' },
];
const STYLES = ['Prática / exercícios', 'Projetos reais', 'Documentação / leitura', 'Vídeos', 'Cursos estruturados', 'Livros'];
const SUGGESTIONS = ['Python para análise de dados', 'React + TypeScript', 'Machine Learning do zero', 'Inglês para devs', 'Rust para backend', 'UI/UX Design', 'DevOps com Docker e Kubernetes', 'Finanças pessoais'];
const TYPES = { concept: 'Conceito', practice: 'Prática', project: 'Projeto', milestone: 'Marco' };
const STATUS = { todo: 'A fazer', doing: 'Fazendo', done: 'Concluído' };
const MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5 — melhor qualidade (padrão)' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5 — rápido e capaz' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5 — o mais rápido e barato' },
];

// ---------- state ----------
const state = {
  roadmaps: [],
  currentId: null,
  view: 'home', // home | wizard | generating | roadmap
  mode: 'timeline',
  search: '',
  settings: {},
  wizard: null,
  gen: null,
  drawerNodeId: null,
};

// ---------- utils ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const uid = () => Math.random().toString(36).slice(2, 10);
const current = () => state.roadmaps.find((r) => r.id === state.currentId);
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'roadmap';
const allNodes = (r) => r.phases.flatMap((p) => p.nodes);
function stats(r) {
  const nodes = allNodes(r);
  const done = nodes.filter((n) => n.status === 'done');
  const hours = nodes.reduce((a, n) => a + (Number(n.estimatedHours) || 0), 0);
  const doneHours = done.reduce((a, n) => a + (Number(n.estimatedHours) || 0), 0);
  const weeks = r.phases.reduce((a, p) => a + (Number(p.durationWeeks) || 0), 0);
  const pct = hours ? Math.round((doneHours / hours) * 100) : (nodes.length ? Math.round((done.length / nodes.length) * 100) : 0);
  return { total: nodes.length, done: done.length, hours, doneHours, weeks, pct };
}
const phaseStats = (p) => {
  const t = p.nodes.length, d = p.nodes.filter((n) => n.status === 'done').length;
  return { t, d, pct: t ? Math.round((d / t) * 100) : 0 };
};

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<i>${kind === 'ok' ? '✓' : '⚠'}</i><span>${esc(msg)}</span>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, kind === 'err' ? 6000 : 2800);
}

let saveTimer = null;
function persist(r = current(), immediate = false) {
  if (!r) return;
  clearTimeout(saveTimer);
  const run = () => window.pw.roadmaps.save(r).then((saved) => { r.updatedAt = saved.updatedAt; });
  if (immediate) run(); else saveTimer = setTimeout(run, 350);
}
/** Writes any edit still waiting in the debounce before a file is exported. */
async function persistNow() {
  if (!saveTimer) return;
  clearTimeout(saveTimer); saveTimer = null;
  const r = current();
  if (r) { const saved = await window.pw.roadmaps.save(r); r.updatedAt = saved.updatedAt; }
}

function findNode(r, id) {
  for (const p of r.phases) for (const n of p.nodes) if (n.id === id) return { node: n, phase: p };
  return {};
}

// Classifies a "title" key found while Claude streams roadmap JSON: root, phase, node or resource.
function classifyTitle(buf, index, i) {
  if (i === 0) return 'root';
  const before = buf.slice(Math.max(0, index - 80), index);
  if (/"phases"\s*:\s*\[\s*\{\s*$/.test(before) || /\]\s*\}\s*\]\s*\}\s*,\s*\{\s*$/.test(before)) return 'phase';
  if (/"nodes"\s*:\s*\[\s*\{\s*$/.test(before) || /\]\s*\}\s*,\s*\{\s*$/.test(before)) return 'node';
  return 'resource';
}
function decodeJsonString(s) { try { return JSON.parse(`"${s}"`); } catch { return s; } }

// ---------- AI event routing ----------
const aiHandlers = new Map();
window.pw.ai.onEvent(({ requestId, type, payload }) => {
  const h = aiHandlers.get(requestId);
  if (h) h(type, payload);
});

// ---------- sidebar ----------
function renderSidebar() {
  const q = state.search.trim().toLowerCase();
  const list = state.roadmaps.filter((r) => !q || r.title.toLowerCase().includes(q) || (r.subject || '').toLowerCase().includes(q));
  const s = state.settings;
  const keyOk = !!s.connected;
  $('#sidebar').innerHTML = `
    <div class="sb-top">
      <button class="btn primary" data-action="new-ai"><span class="spark">✦</span> Novo roadmap com Claude</button>
      <button class="btn" data-action="new-manual">＋ Criar do zero</button>
      <div class="sb-search"><input id="sb-q" placeholder="Filtrar roadmaps" value="${esc(state.search)}" /></div>
    </div>
    <div class="sb-label"><span>Meus roadmaps</span><span>${state.roadmaps.length}</span></div>
    <div class="sb-list">
      ${list.length ? list.map((r) => {
        const st = stats(r);
        return `<button class="sb-item ${r.id === state.currentId && state.view === 'roadmap' ? 'active' : ''}" data-action="open" data-id="${r.id}">
          <span class="ring" style="--p:${st.pct}"></span>
          <span class="meta"><span class="name">${esc(r.title)}</span><span class="sub">${st.pct}% · ${st.done}/${st.total} tópicos</span></span>
        </button>`;
      }).join('') : `<div class="sb-empty">${q ? 'Nada encontrado.' : 'Nenhum roadmap ainda.<br/>Crie o primeiro ✦'}</div>`}
    </div>
    <div class="sb-bottom">
      <button class="btn ghost sm" data-action="home" title="Início">⌂ Início</button>
      <button class="btn ghost sm" data-action="import" title="Importar arquivo .pathweaver (ou arraste-o para a janela)">⇪ Importar</button>
      <button class="btn ghost sm" data-action="export-all" title="Salvar todos os roadmaps num arquivo para levar a outro PC">⇩ Backup</button>
      <button class="btn ghost sm" data-action="settings" title="${keyOk ? 'Conectado ao Claude' : 'Não conectado ao Claude'}"><span class="key-dot ${keyOk ? 'ok' : ''}"></span> Config</button>
    </div>`;
  const input = $('#sb-q');
  input.oninput = (e) => { state.search = e.target.value; renderSidebar(); const i = $('#sb-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); };
}

// ---------- views ----------
function render() {
  renderSidebar();
  const main = $('#main');
  if (state.view === 'home') main.innerHTML = viewHome();
  else if (state.view === 'wizard') main.innerHTML = viewWizard();
  else if (state.view === 'generating') main.innerHTML = viewGenerating();
  else if (state.view === 'roadmap') {
    if (!current()) { state.view = 'home'; return render(); }
    main.innerHTML = viewRoadmap();
    bindRoadmap();
  }
  bindView();
}

function viewHome() {
  const recent = state.roadmaps.slice(0, 6);
  return `<div class="page">
    <div class="hero">
      <div class="path">~/pathweaver <b>main</b> · powered by Claude</div>
      <h1>Descreva o que quer aprender.<br/><span class="grad-text">O Claude tece o caminho.</span></h1>
      <p>Roadmaps completos sob medida para o seu nível atual, o nível que você quer alcançar e o tempo que você tem. Ou monte o seu do zero, do seu jeito.</p>
      <form class="prompt-box" id="quick-form">
        <span class="caret">›</span>
        <input id="quick-input" placeholder="ex: quero aprender Python para ciência de dados" autocomplete="off" />
        <button class="btn primary" type="submit"><span class="spark">✦</span> Começar</button>
      </form>
      <div class="suggests">${SUGGESTIONS.map((s) => `<button class="chip" data-action="suggest" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
    </div>
    <div class="start-grid">
      <button class="card start-card featured" data-action="new-ai"><div class="ico">✦</div><h3>Gerar com Claude</h3><p>Um assistente de 4 passos calibra nível, curva de aprendizado e tempo — e o Claude monta tudo.</p></button>
      <button class="card start-card" data-action="new-manual"><div class="ico">✎</div><h3>Criar do zero</h3><p>Comece em branco e monte fases, tópicos, tarefas e recursos manualmente.</p></button>
      <button class="card start-card" data-action="import"><div class="ico">⇪</div><h3>Importar roadmap</h3><p>Abra um arquivo .pathweaver vindo de outro PC (ou arraste-o para cá) e continue de onde parou.</p></button>
    </div>
    ${recent.length ? `<div class="section-title"><h2>Continuar de onde parou</h2></div>
    <div class="recent-grid">${recent.map((r) => {
      const st = stats(r);
      return `<button class="card recent" data-action="open" data-id="${r.id}">
        <div class="path">${r.source === 'ai' ? '✦ gerado' : '✎ manual'} · ${st.weeks} sem · ${Math.round(st.hours)}h</div>
        <h4>${esc(r.title)}</h4>
        <div class="muted" style="font-size:12.5px">${st.done}/${st.total} tópicos · ${st.pct}%</div>
        <div class="bar"><i style="width:${st.pct}%"></i></div>
      </button>`;
    }).join('')}</div>` : ''}
  </div>`;
}

// ---------- wizard ----------
function newWizard(subject = '') {
  state.wizard = { step: subject ? 1 : 0, subject, goal: '', currentLevel: 0, targetLevel: 3, pace: 'balanced', hoursPerWeek: 6, weeks: 12, styles: ['Prática / exercícios', 'Projetos reais'], context: '' };
  state.view = 'wizard';
  render();
}

function curveSvg(w) {
  // learning curve from current to target level, shaped by pace
  const W = 760, H = 100, pad = 8;
  const k = { relaxed: 0.55, balanced: 1, intense: 1.9 }[w.pace];
  const y0 = H - pad - (w.currentLevel / 4) * (H - pad * 2);
  const y1 = H - pad - (w.targetLevel / 4) * (H - pad * 2);
  const pts = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const e = 1 - Math.pow(1 - t, 1 + k) ; // ease-out; intense rises earlier
    const s = w.pace === 'relaxed' ? t * t * (3 - 2 * t) : e;
    pts.push(`${(pad + t * (W - pad * 2)).toFixed(1)},${(y0 + (y1 - y0) * s).toFixed(1)}`);
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100" preserveAspectRatio="none">
    <defs><linearGradient id="cg" x1="0" x2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset=".55" stop-color="#22d3ee"/><stop offset="1" stop-color="#f472b6"/></linearGradient>
    <linearGradient id="cf" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#8b5cf6" stop-opacity=".25"/><stop offset="1" stop-color="#8b5cf6" stop-opacity="0"/></linearGradient></defs>
    ${[0, 1, 2, 3, 4].map((l) => `<line x1="0" x2="${W}" y1="${H - pad - (l / 4) * (H - pad * 2)}" y2="${H - pad - (l / 4) * (H - pad * 2)}" stroke="rgba(255,255,255,.05)"/>`).join('')}
    <polygon points="${pad},${H} ${pts.join(' ')} ${W - pad},${H}" fill="url(#cf)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="url(#cg)" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function viewWizard() {
  const w = state.wizard;
  const names = ['Tema', 'Nível', 'Ritmo & tempo', 'Estilo'];
  const pills = names.map((n, i) => `<div class="step-pill ${i < w.step ? 'done' : ''} ${i === w.step ? 'cur' : ''}"><span class="n">${i < w.step ? '✓' : i + 1}</span>${n}</div>`).join('');
  let body = '';
  if (w.step === 0) {
    body = `<h2>O que você quer aprender?</h2><p class="lead">Seja específico: quanto mais contexto, mais preciso o roadmap.</p>
      <div class="field"><label>Tema</label><input class="input" id="wz-subject" value="${esc(w.subject)}" placeholder="ex: Desenvolvimento web com React e TypeScript" autofocus /></div>
      <div class="suggests" style="margin-top:-8px">${SUGGESTIONS.slice(0, 6).map((s) => `<button class="chip" data-action="wz-suggest" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <div class="field"><label>Objetivo (opcional)</label><input class="input" id="wz-goal" value="${esc(w.goal)}" placeholder="ex: conseguir minha primeira vaga como dev front-end" /></div>`;
  } else if (w.step === 1) {
    const lv = (which, val) => `<div class="levels">${LEVELS.map((l, i) => `<button class="level ${val === i ? 'on' : ''} ${which === 'target' && i <= w.currentLevel ? 'locked' : ''}" data-action="wz-level" data-which="${which}" data-v="${i}">
      <div class="lv-bars">${[0, 1, 2, 3, 4].map((b) => `<i class="${b <= i ? 'f' : ''}"></i>`).join('')}</div><b>${l.name}</b><span>${l.desc}</span></button>`).join('')}</div>`;
    body = `<h2>Onde você está e aonde quer chegar?</h2><p class="lead">O Claude pula o que você já sabe e para exatamente no nível que você escolher.</p>
      <div class="field"><label>Seu nível atual em “${esc(w.subject)}”</label>${lv('current', w.currentLevel)}</div>
      <div class="field"><label>Nível que quer alcançar</label>${lv('target', w.targetLevel)}</div>`;
  } else if (w.step === 2) {
    const total = w.hoursPerWeek * w.weeks;
    body = `<h2>Qual curva de aprendizado você quer?</h2><p class="lead">Defina a intensidade e o tempo disponível — o roadmap cabe no seu orçamento de horas.</p>
      <div class="paces">${PACES.map((p) => `<button class="pace ${w.pace === p.id ? 'on' : ''}" data-action="wz-pace" data-v="${p.id}"><b>${p.name}</b><span>${p.desc}</span></button>`).join('')}</div>
      <div class="card curve">${curveSvg(w)}</div>
      <div class="slider-row">
        <div class="field"><label>Horas por semana</label><div class="slider-val" id="v-hpw">${w.hoursPerWeek}<small> h/sem</small></div><input type="range" min="1" max="40" value="${w.hoursPerWeek}" id="wz-hpw" /></div>
        <div class="field"><label>Duração</label><div class="slider-val" id="v-weeks">${w.weeks}<small> semanas</small></div><input type="range" min="2" max="52" value="${w.weeks}" id="wz-weeks" /></div>
      </div>
      <div class="budget"><span>orçamento total</span><b id="v-total">≈ ${total} horas de estudo</b></div>`;
  } else {
    body = `<h2>Como você aprende melhor?</h2><p class="lead">Escolha quantos quiser. Conte também o que já sabe — isso evita repetição.</p>
      <div class="suggests" style="margin:0">${STYLES.map((s) => `<button class="chip ${w.styles.includes(s) ? 'on' : ''}" data-action="wz-style" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <div class="field"><label>Contexto extra (opcional)</label><textarea class="textarea" id="wz-context" placeholder="ex: já sei lógica de programação e um pouco de JavaScript; prefiro conteúdo gratuito; quero focar em mercado de trabalho">${esc(w.context)}</textarea></div>
      <div class="card" style="padding:16px 18px"><dl class="review">
        <dt>tema</dt><dd>${esc(w.subject)}</dd>
        <dt>objetivo</dt><dd>${esc(w.goal || '—')}</dd>
        <dt>nível</dt><dd>${LEVELS[w.currentLevel].name} → <b class="grad-text">${LEVELS[w.targetLevel].name}</b></dd>
        <dt>curva</dt><dd>${PACES.find((p) => p.id === w.pace).name} · ${w.hoursPerWeek}h/sem × ${w.weeks} semanas ≈ ${w.hoursPerWeek * w.weeks}h</dd>
      </dl></div>`;
  }
  const last = w.step === 3;
  return `<div class="page wizard">
    <div class="path">~/pathweaver/<b>novo-roadmap</b> · assistente</div>
    <div class="steps">${pills}</div>
    <div class="card wz-body">${body}</div>
    <div class="wz-foot">
      <button class="btn ghost" data-action="${w.step === 0 ? 'home' : 'wz-back'}">${w.step === 0 ? 'Cancelar' : '← Voltar'}</button>
      <button class="btn ${last ? 'primary lg' : 'primary'}" data-action="${last ? 'wz-generate' : 'wz-next'}">${last ? '<span class="spark">✦</span> Gerar meu roadmap' : 'Continuar →'}</button>
    </div>
  </div>`;
}

function captureWizard() {
  const w = state.wizard;
  if (!w) return;
  const g = (id) => $(id);
  if (g('#wz-subject')) w.subject = g('#wz-subject').value.trim();
  if (g('#wz-goal')) w.goal = g('#wz-goal').value.trim();
  if (g('#wz-context')) w.context = g('#wz-context').value.trim();
}

// ---------- generating ----------
function startGeneration() {
  const w = state.wizard;
  const requestId = uid();
  state.gen = { requestId, lines: [], buffer: '', titles: 0, chars: 0, started: Date.now() };
  state.view = 'generating';
  render();
  const log = (text, cls = '') => {
    const body = $('#term-body');
    if (!body) return;
    const el = document.createElement('div');
    el.className = `l ${cls}`;
    el.textContent = text;
    body.insertBefore(el, $('#term-cursor'));
    body.scrollTop = body.scrollHeight;
  };
  log(`$ pathweaver generate --topic "${w.subject}"`, 'c-d');
  log(`› nível ${LEVELS[w.currentLevel].name.toLowerCase()} → ${LEVELS[w.targetLevel].name.toLowerCase()} · curva ${PACES.find((p) => p.id === w.pace).name.toLowerCase()} · ${w.hoursPerWeek * w.weeks}h`, 'c-d');
  log(`› conectando ao ${state.settings.model}…`, 'c-v');

  let thinkingShown = false, firstText = true;
  const titleRe = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  aiHandlers.set(requestId, (type, payload) => {
    const g = state.gen;
    if (!g || g.requestId !== requestId) return;
    if (type === 'thinking' && !thinkingShown) { thinkingShown = true; log('› claude está analisando seu perfil e planejando a curva…', 'c-c'); }
    if (type === 'text') {
      if (firstText) { firstText = false; log('› montando o roadmap:', 'c-c'); }
      g.buffer += payload; g.chars += payload.length;
      titleRe.lastIndex = 0;
      const found = [...g.buffer.matchAll(titleRe)];
      for (let i = g.titles; i < found.length; i++) {
        const kind = classifyTitle(g.buffer, found[i].index, i);
        const t = decodeJsonString(found[i][1]);
        if (kind === 'root') log(`◆ ${t}`, 'c-p');
        else if (kind === 'phase') log(`\n▸ ${t}`, 'c-v');
        else if (kind === 'node') log(`   + ${t}`, '');
      }
      g.titles = found.length;
      const c = $('#gen-chars'); if (c) c.textContent = `${g.chars.toLocaleString('pt-BR')} chars`;
    }
  });
  const timer = setInterval(() => {
    const t = $('#gen-time');
    if (!t || !state.gen) return clearInterval(timer);
    t.textContent = `${Math.floor((Date.now() - state.gen.started) / 1000)}s`;
  }, 500);

  window.pw.ai.generate({ requestId, profile: { ...w } }).then((res) => {
    clearInterval(timer);
    aiHandlers.delete(requestId);
    if (!res.ok) {
      log(`✗ ${res.error}`, 'c-r');
      const f = $('#gen-actions');
      if (f) f.innerHTML = `<button class="btn" data-action="wz-retry">← Voltar ao assistente</button><button class="btn" data-action="settings">Configurações</button>`;
      state.gen = null;
      return;
    }
    log('✓ roadmap pronto.', 'c-g');
    state.roadmaps.unshift(res.roadmap);
    state.gen = null;
    state.wizard = null;
    setTimeout(() => openRoadmap(res.roadmap.id), 700);
  });
}

function viewGenerating() {
  return `<div class="page wizard">
    <div class="path">~/pathweaver/<b>gerando</b></div>
    <h1 style="font:700 30px var(--display);letter-spacing:-.6px;margin:14px 0 20px">Tecendo seu roadmap<span class="grad-text">…</span></h1>
    <div class="card term">
      <div class="term-head"><span class="dots"><i></i><i></i><i></i></span>claude — ${esc(state.settings.model)}</div>
      <div class="term-body" id="term-body"><span class="cursor" id="term-cursor"></span></div>
      <div class="term-foot"><span id="gen-time">0s</span><span class="shimmer"></span><span id="gen-chars">0 chars</span></div>
    </div>
    <div class="wz-foot" id="gen-actions"><button class="btn ghost" data-action="gen-cancel">Cancelar</button><span class="muted" style="font-size:12.5px">Roadmaps completos levam em torno de 1–3 minutos.</span></div>
  </div>`;
}

// ---------- roadmap view ----------
function nodeCard(n, extra = '') {
  const tdone = n.tasks.filter((t) => t.done).length;
  return `<button class="card node t-${n.type} ${n.status}" data-action="node" data-id="${n.id}" ${extra}>
    <div class="n-top"><span class="badge">${TYPES[n.type] || n.type}</span><span class="n-hours">${n.estimatedHours}h</span></div>
    <div class="n-title">${esc(n.title)}</div>
    ${n.description ? `<div class="n-desc">${esc(n.description)}</div>` : ''}
    <div class="n-foot"><span class="status-dot ${n.status}"></span>${STATUS[n.status]}${n.tasks.length ? ` · ${tdone}/${n.tasks.length}` : ''}${n.guide ? '<span class="guide-flag">✦ guia</span>' : ''}</div>
  </button>`;
}

function viewRoadmap() {
  const r = current();
  const st = stats(r);
  const firstOpen = r.phases.findIndex((p) => p.nodes.some((n) => n.status !== 'done'));
  const phases = r.phases.map((p, i) => {
    const ps = phaseStats(p);
    const cls = ps.t && ps.d === ps.t ? 'complete' : i === firstOpen ? 'active' : '';
    return `<section class="phase ${cls}" data-phase="${p.id}">
      <div class="rail"><div class="num">${ps.t && ps.d === ps.t ? '✓' : String(i + 1).padStart(2, '0')}</div></div>
      <div>
        <div class="phase-head">
          <div class="info">
            <div class="phase-kicker">Fase ${String(i + 1).padStart(2, '0')} · <span contenteditable="true" data-edit="phase-weeks" data-id="${p.id}">${p.durationWeeks}</span> semana(s)</div>
            <div class="phase-title" contenteditable="true" data-edit="phase-title" data-id="${p.id}">${esc(p.title)}</div>
            <p class="phase-desc" contenteditable="true" data-edit="phase-desc" data-id="${p.id}" data-placeholder="Descrição da fase">${esc(p.description)}</p>
          </div>
          <div class="phase-actions">
            <button class="icon-btn" title="Mover para cima" data-action="phase-up" data-id="${p.id}">↑</button>
            <button class="icon-btn" title="Mover para baixo" data-action="phase-down" data-id="${p.id}">↓</button>
            <button class="icon-btn" title="Excluir fase" data-action="phase-del" data-id="${p.id}">✕</button>
          </div>
          <div class="phase-progress">${ps.d}/${ps.t} · ${ps.pct}%<div class="bar"><i style="width:${ps.pct}%"></i></div></div>
        </div>
        <div class="nodes">
          ${p.nodes.map((n) => nodeCard(n)).join('')}
          <button class="add-node" data-action="node-add" data-id="${p.id}">＋ adicionar tópico</button>
        </div>
      </div>
    </section>`;
  }).join('');

  const board = ['todo', 'doing', 'done'].map((s) => {
    const items = r.phases.flatMap((p, i) => p.nodes.filter((n) => n.status === s).map((n) => ({ n, i })));
    return `<div class="card col" data-col="${s}">
      <div class="col-head"><span class="status-dot ${s}"></span>${STATUS[s]}<span class="count">${items.length}</span></div>
      ${items.map(({ n, i }) => nodeCard(n, `draggable="true" data-drag="${n.id}"`).replace('<div class="n-title">', `<div class="phase-ref">fase ${String(i + 1).padStart(2, '0')}</div><div class="n-title">`)).join('')}
    </div>`;
  }).join('');

  const prof = r.profile;
  return `<div class="page">
    <div class="rm-head">
      <div class="path">~/roadmaps/<b>${slug(r.title)}</b> · ${r.source === 'ai' ? '✦ gerado com Claude' : '✎ criado manualmente'}${prof ? ` · ${LEVELS[prof.currentLevel].name} → ${LEVELS[prof.targetLevel].name}` : ''}</div>
      <h1 class="rm-title" contenteditable="true" data-edit="title">${esc(r.title)}</h1>
      <p class="rm-summary" contenteditable="true" data-edit="summary" data-placeholder="Resumo do roadmap">${esc(r.summary || '')}</p>
    </div>
    <div class="stats">
      <div class="card stat"><div class="k">Progresso</div><div class="v">${st.pct}%</div><div class="bar"><i style="width:${st.pct}%"></i></div></div>
      <div class="card stat"><div class="k">Tópicos</div><div class="v">${st.done}<span class="muted" style="font-size:16px">/${st.total}</span></div></div>
      <div class="card stat"><div class="k">Horas</div><div class="v">${Math.round(st.doneHours)}<span class="muted" style="font-size:16px">/${Math.round(st.hours)}h</span></div></div>
      <div class="card stat"><div class="k">Duração</div><div class="v">${st.weeks}<span class="muted" style="font-size:16px"> sem</span></div></div>
    </div>
    ${(r.outcomes?.length || r.prerequisites?.length) ? `<div class="meta-row">
      <div class="card meta-box"><h5>Ao final você vai</h5><ul>${(r.outcomes || []).map((o) => `<li>${esc(o)}</li>`).join('') || '<li>—</li>'}</ul></div>
      <div class="card meta-box"><h5>Pré-requisitos</h5><ul>${(r.prerequisites || []).map((o) => `<li>${esc(o)}</li>`).join('') || '<li>Nenhum</li>'}</ul></div>
    </div>` : ''}
    <div class="toolbar">
      <div class="seg"><button class="${state.mode === 'timeline' ? 'on' : ''}" data-action="mode" data-v="timeline">≡ Timeline</button><button class="${state.mode === 'board' ? 'on' : ''}" data-action="mode" data-v="board">▦ Board</button></div>
      <span class="sp"></span>
      <button class="btn primary" data-action="refine"><span class="spark">✦</span> Refinar com Claude</button>
      <button class="btn" data-action="phase-add">＋ Fase</button>
      <button class="btn" data-action="export-md">⇩ Markdown</button>
      <button class="btn" data-action="export-share" title="Salva um arquivo .pathweaver com o roadmap e o seu progresso — abra em outro PC">⇪ Compartilhar</button>
      <button class="btn danger" data-action="rm-del" title="Excluir roadmap">🗑</button>
    </div>
    ${state.mode === 'timeline'
      ? `<div class="timeline">${phases || '<div class="empty-state">Nenhuma fase ainda. Clique em “＋ Fase”.</div>'}</div>`
      : `<div class="board">${board}</div>`}
  </div>`;
}

function bindRoadmap() {
  const r = current();
  document.querySelectorAll('[data-edit]').forEach((el) => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && el.dataset.edit !== 'summary' && el.dataset.edit !== 'phase-desc') { e.preventDefault(); el.blur(); }
    });
    el.addEventListener('blur', () => {
      const v = el.innerText.trim();
      const kind = el.dataset.edit;
      const p = r.phases.find((x) => x.id === el.dataset.id);
      if (kind === 'title') r.title = v || 'Sem título';
      else if (kind === 'summary') r.summary = v;
      else if (kind === 'phase-title' && p) p.title = v || 'Fase';
      else if (kind === 'phase-desc' && p) p.description = v;
      else if (kind === 'phase-weeks' && p) p.durationWeeks = Math.max(0, parseFloat(v.replace(',', '.')) || 0);
      persist(r, true);
      if (kind === 'title' || kind === 'phase-weeks') render();
    });
  });
  // board drag & drop
  document.querySelectorAll('[data-drag]').forEach((el) => {
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', el.dataset.drag); });
  });
  document.querySelectorAll('[data-col]').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      const { node } = findNode(r, e.dataTransfer.getData('text/plain'));
      if (node) { node.status = col.dataset.col; persist(r, true); render(); }
    });
  });
}

function openRoadmap(id) {
  state.currentId = id;
  state.view = 'roadmap';
  closeDrawer();
  render();
  $('#main').scrollTop = 0;
}

// ---------- drawer ----------
function openDrawer(nodeId) {
  state.drawerNodeId = nodeId;
  renderDrawer();
  $('#drawer').classList.add('open');
}
function closeDrawer() {
  state.drawerNodeId = null;
  $('#drawer').classList.remove('open');
}

function renderDrawer() {
  const r = current();
  if (!r || !state.drawerNodeId) return;
  const { node: n, phase } = findNode(r, state.drawerNodeId);
  if (!n) return closeDrawer();
  const d = $('#drawer');
  const streaming = d.dataset.streaming === n.id;
  d.innerHTML = `
    <div class="dr-head">
      <select class="select" id="dr-type" style="width:150px;padding:6px 10px">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${n.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <span class="path">${esc(phase.title)}</span>
      <span class="sp"></span>
      <button class="icon-btn" data-action="node-del" title="Excluir tópico">🗑</button>
      <button class="icon-btn" data-action="drawer-close" title="Fechar (Esc)">✕</button>
    </div>
    <div class="dr-body">
      <textarea class="dr-title" id="dr-title" rows="1">${esc(n.title)}</textarea>
      <div class="status-seg">${Object.entries(STATUS).map(([k, v]) => `<button class="${n.status === k ? 'on' : ''}" data-s="${k}" data-action="node-status"><span class="status-dot ${k}"></span>${v}</button>`).join('')}</div>
      <div class="field"><label>Descrição</label><textarea class="textarea" id="dr-desc" placeholder="O que estudar e por quê">${esc(n.description)}</textarea></div>
      <div class="row2"><div class="field"><label>Horas estimadas</label><input class="input" id="dr-hours" type="number" min="0" step="0.5" value="${n.estimatedHours}" /></div><div></div></div>

      <div class="field"><label>Tarefas · ${n.tasks.filter((t) => t.done).length}/${n.tasks.length}</label>
        <div class="tasks">${n.tasks.map((t) => `<div class="task ${t.done ? 'done' : ''}"><button class="check ${t.done ? 'on' : ''}" data-action="task-toggle" data-id="${t.id}">✓</button><span class="tx">${esc(t.text)}</span><button class="icon-btn del" data-action="task-del" data-id="${t.id}">✕</button></div>`).join('')}</div>
        <form class="add-row" id="task-form"><input class="input" id="task-new" placeholder="Nova tarefa…" /><button class="btn sm" type="submit">＋</button></form>
      </div>

      <div class="field"><label>Recursos</label>
        <div class="tasks">${n.resources.map((res, i) => `<div class="res"><span class="kind">${esc(res.kind || 'link')}</span><span class="rt">${res.url
          ? `<span class="link" data-action="open-url" data-url="${esc(res.url)}" title="${esc(res.url)}">${esc(res.title)}</span>`
          : `<span class="link" data-action="open-search" data-q="${esc(res.title)}" title="Pesquisar na web">${esc(res.title)} ↗</span>`}</span><button class="icon-btn del" data-action="res-del" data-i="${i}">✕</button></div>`).join('')}</div>
        <form class="add-row" id="res-form"><input class="input" id="res-title" placeholder="Título" /><input class="input" id="res-url" placeholder="https://…" /><button class="btn sm" type="submit">＋</button></form>
      </div>

      <div class="ai-box">
        <div class="ai-box-head"><span class="grad-text">✦</span><b>Guia de estudo com Claude</b>
          ${streaming ? `<button class="btn sm" data-action="guide-cancel">Parar</button>` : `<button class="btn sm ${n.guide ? '' : 'primary'}" data-action="guide">${n.guide ? 'Regerar' : 'Gerar guia'}</button>`}
        </div>
        <div class="md" id="guide-md">${n.guide ? window.renderMarkdown(n.guide) : `<p class="muted" style="font-size:12.5px">Uma aula focada neste tópico, no seu nível: conceitos, exemplos, erros comuns, exercício e autoavaliação.</p>`}</div>
      </div>

      <div class="field"><label>Minhas anotações</label><textarea class="textarea" id="dr-notes" style="min-height:120px" placeholder="Anote insights, dúvidas, links…">${esc(n.notes)}</textarea></div>
    </div>`;

  const bindText = (sel, key, transform = (v) => v) => {
    $(sel, d).addEventListener('input', (e) => { n[key] = transform(e.target.value); persist(r); refreshMainSoon(); });
  };
  const titleEl = $('#dr-title', d);
  const fit = () => { titleEl.style.height = 'auto'; titleEl.style.height = titleEl.scrollHeight + 'px'; };
  requestAnimationFrame(fit);
  titleEl.addEventListener('input', fit);
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); } });
  bindText('#dr-title', 'title');
  bindText('#dr-desc', 'description');
  bindText('#dr-notes', 'notes');
  bindText('#dr-hours', 'estimatedHours', (v) => Math.max(0, parseFloat(v) || 0));
  $('#dr-type', d).addEventListener('change', (e) => { n.type = e.target.value; persist(r, true); render(); });
  $('#task-form', d).addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#task-new', d).value.trim();
    if (!v) return;
    n.tasks.push({ id: uid(), text: v, done: false });
    persist(r, true); renderDrawer(); render(); $('#task-new').focus();
  });
  $('#res-form', d).addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#res-title', d).value.trim();
    let url = $('#res-url', d).value.trim();
    if (!title && !url) return;
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    n.resources.push({ title: title || url, url, kind: url ? 'link' : 'search' });
    persist(r, true); renderDrawer();
  });
}

let refreshTimer = null;
function refreshMainSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    const sc = $('#main').scrollTop;
    const focused = document.activeElement;
    if (focused && $('#main').contains(focused)) return;
    render();
    $('#main').scrollTop = sc;
  }, 500);
}

function streamGuide() {
  const r = current();
  const { node } = findNode(r, state.drawerNodeId);
  if (!node) return;
  const requestId = uid();
  const d = $('#drawer');
  d.dataset.streaming = node.id;
  d.dataset.req = requestId;
  renderDrawer();
  let buf = '';
  const md = () => $('#guide-md');
  md().innerHTML = '<p class="muted mono" style="font-size:12px">› claude está preparando sua aula… <span class="cursor"></span></p>';
  aiHandlers.set(requestId, (type, payload) => {
    if (type !== 'text') return;
    buf += payload;
    if (state.drawerNodeId === node.id && md()) md().innerHTML = window.renderMarkdown(buf) + '<span class="cursor"></span>';
  });
  window.pw.ai.explain({ requestId, roadmap: r, nodeId: node.id }).then((res) => {
    aiHandlers.delete(requestId);
    delete d.dataset.streaming;
    if (res.ok) { node.guide = res.text; persist(r, true); toast('Guia de estudo pronto ✦'); }
    else toast(res.error, 'err');
    if (state.drawerNodeId === node.id) renderDrawer();
    render();
  });
}

// ---------- modals ----------
function modal(html, { wide = false, onMount } = {}) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay" data-overlay><div class="modal ${wide ? 'wide' : ''}">${html}</div></div>`;
  root.querySelector('[data-overlay]').addEventListener('mousedown', (e) => { if (e.target.dataset.overlay !== undefined && !root.dataset.locked) closeModal(); });
  onMount && onMount(root);
}
function closeModal() { const root = $('#modal-root'); root.innerHTML = ''; delete root.dataset.locked; }

function confirmModal(title, text, okLabel = 'Excluir') {
  return new Promise((resolve) => {
    modal(`<div class="modal-head"><h3>${esc(title)}</h3></div><div class="modal-body"><p class="muted" style="margin:0">${esc(text)}</p></div>
      <div class="modal-foot"><button class="btn ghost" id="c-no">Cancelar</button><button class="btn danger" id="c-yes">${esc(okLabel)}</button></div>`, {
      onMount: (root) => {
        $('#c-no', root).onclick = () => { closeModal(); resolve(false); };
        $('#c-yes', root).onclick = () => { closeModal(); resolve(true); };
        $('#c-yes', root).focus();
      },
    });
  });
}

function manualModal() {
  modal(`<div class="modal-head"><h3>✎ Novo roadmap do zero</h3></div>
    <form id="manual-form"><div class="modal-body">
      <div class="field"><label>Título</label><input class="input" id="m-title" placeholder="ex: Meu caminho para Data Engineer" required /></div>
      <div class="field"><label>Tema</label><input class="input" id="m-subject" placeholder="ex: Engenharia de dados" /></div>
      <div class="field"><label>Primeiras fases (uma por linha, opcional)</label><textarea class="textarea" id="m-phases" placeholder="Fundamentos&#10;Prática guiada&#10;Projeto final"></textarea></div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn primary" type="submit">Criar roadmap</button></div></form>`, {
    onMount: (root) => {
      $('#m-title', root).focus();
      $('[data-close]', root).onclick = closeModal;
      $('#manual-form', root).onsubmit = async (e) => {
        e.preventDefault();
        const title = $('#m-title', root).value.trim() || 'Novo roadmap';
        const names = $('#m-phases', root).value.split('\n').map((s) => s.trim()).filter(Boolean);
        const r = {
          id: uid(), source: 'manual', title, subject: $('#m-subject', root).value.trim(), summary: '',
          prerequisites: [], outcomes: [], profile: null, createdAt: new Date().toISOString(),
          phases: (names.length ? names : ['Fase 1']).map((t) => ({ id: uid(), title: t, description: '', durationWeeks: 2, nodes: [] })),
        };
        await window.pw.roadmaps.save(r);
        state.roadmaps.unshift(r);
        closeModal();
        openRoadmap(r.id);
        toast('Roadmap criado. Clique nos textos para editar.');
      };
    },
  });
}

function refineModal() {
  const r = current();
  const chips = ['Deixe mais prático, com mais projetos', 'Reduza para metade do tempo', 'Adicione um projeto final de portfólio', 'Aprofunde os tópicos avançados', 'Priorize recursos gratuitos', 'Divida tópicos grandes em menores'];
  modal(`<div class="modal-head"><h3><span class="grad-text">✦</span> Refinar com Claude</h3></div>
    <div class="modal-body" id="refine-body">
      <p class="muted" style="margin:0">Descreva a mudança. O Claude reescreve o roadmap e seu progresso é mantido nos tópicos que continuarem.</p>
      <textarea class="textarea" id="refine-text" placeholder="ex: troque a fase de Redux por Zustand e adicione testes com Vitest"></textarea>
      <div class="suggests" style="margin:0">${chips.map((c) => `<button class="chip" data-chip="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    </div>
    <div class="modal-foot" id="refine-foot"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="refine-go"><span class="spark">✦</span> Aplicar</button></div>`, {
    wide: true,
    onMount: (root) => {
      const ta = $('#refine-text', root);
      ta.focus();
      root.querySelectorAll('[data-chip]').forEach((c) => { c.onclick = () => { ta.value = c.dataset.chip; ta.focus(); }; });
      $('[data-close]', root).onclick = closeModal;
      $('#refine-go', root).onclick = () => {
        const instruction = ta.value.trim();
        if (!instruction) return ta.focus();
        const requestId = uid();
        root.dataset.locked = '1';
        $('#refine-body', root).innerHTML = `<div class="card term"><div class="term-head"><span class="dots"><i></i><i></i><i></i></span>claude — refinando</div>
          <div class="term-body" id="rf-body" style="height:260px"><div class="l c-d">$ pathweaver refine "${esc(instruction)}"</div><div class="l c-v">› ${esc(state.settings.model)} reescrevendo o roadmap…</div><span class="cursor" id="rf-cursor"></span></div>
          <div class="term-foot"><span class="shimmer"></span><span id="rf-chars">0 chars</span></div></div>`;
        $('#refine-foot', root).innerHTML = `<button class="btn ghost" id="rf-cancel">Cancelar</button>`;
        $('#rf-cancel', root).onclick = () => window.pw.ai.cancel(requestId);
        let buf = '', seen = 0;
        const titleRe = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
        aiHandlers.set(requestId, (type, payload) => {
          if (type !== 'text') return;
          buf += payload;
          const body = $('#rf-body'); if (!body) return;
          const found = [...buf.matchAll(titleRe)];
          for (let i = seen; i < found.length; i++) {
            const kind = classifyTitle(buf, found[i].index, i);
            if (kind === 'resource') continue;
            const el = document.createElement('div');
            el.className = `l ${kind === 'phase' ? 'c-v' : kind === 'root' ? 'c-p' : ''}`;
            el.textContent = `${kind === 'phase' ? '▸ ' : kind === 'root' ? '◆ ' : '   + '}${decodeJsonString(found[i][1])}`;
            body.insertBefore(el, $('#rf-cursor'));
          }
          seen = found.length;
          body.scrollTop = body.scrollHeight;
          $('#rf-chars').textContent = `${buf.length.toLocaleString('pt-BR')} chars`;
        });
        window.pw.ai.refine({ requestId, roadmap: r, instruction }).then((res) => {
          aiHandlers.delete(requestId);
          closeModal();
          if (!res.ok) return toast(res.error, 'err');
          const i = state.roadmaps.findIndex((x) => x.id === r.id);
          state.roadmaps[i] = res.roadmap;
          closeDrawer();
          render();
          toast('Roadmap atualizado ✦');
        });
      };
    },
  });
}

async function settingsModal() {
  const s = await window.pw.settings.get();
  state.settings = s;
  let mode = s.authMode;
  const L = s.login || {};
  const CC = s.claudeCode || {};

  const ccCard = () => `
    <button class="auth-opt ${mode === 'claudecode' ? 'on' : ''}" data-mode="claudecode">
      <span class="auth-ico">❯</span>
      <span class="auth-txt"><b>Usar meu Claude Code</b><small>Usa sua assinatura do Claude, sem API e sem créditos extras.</small></span>
      <span class="auth-state ${CC.installed ? 'ok' : ''}">${CC.installed ? `● v${esc(CC.version)}` : '○ não encontrado'}</span>
    </button>`;
  const ccPanel = () => CC.installed
    ? `<div class="note"><b style="color:var(--green)">Claude Code encontrado</b> (v${esc(CC.version)}). O PathWeaver usa o Claude Code deste PC, com o login e os limites do seu plano. Não precisa de chave nem de créditos de API.</div>`
    : `<div class="note">Não encontrei o Claude Code neste PC. Instale-o (<span class="link grad-text" style="cursor:pointer" data-url="https://claude.com/claude-code">claude.com/claude-code</span>) ou a extensão do VS Code e faça login nele, depois reabra esta tela.</div>`;

  const loginCard = () => `
    <button class="auth-opt ${mode === 'login' ? 'on' : ''}" data-mode="login">
      <span class="auth-ico">✦</span>
      <span class="auth-txt"><b>Entrar com Claude Console</b><small>Login de API pelo navegador, sem chave. Requer créditos de API.</small></span>
      <span class="auth-state ${L.loggedIn ? 'ok' : ''}">${L.loggedIn ? '● conectado' : '○ desconectado'}</span>
    </button>`;
  const keyCard = () => `
    <button class="auth-opt ${mode === 'key' ? 'on' : ''}" data-mode="key">
      <span class="auth-ico">⚿</span>
      <span class="auth-txt"><b>Usar chave de API</b><small>Cole uma chave sk-ant-… do Claude Console.</small></span>
      <span class="auth-state ${s.hasKey || s.hasEnvKey ? 'ok' : ''}">${s.hasKey ? '● salva' : s.hasEnvKey ? '● ambiente' : '○ nenhuma'}</span>
    </button>`;
  const loginPanel = () => L.loggedIn
    ? `<div class="note"><b style="color:var(--green)">Conectado</b>${L.email ? ` como <b>${esc(L.email)}</b>` : ''}. O app usa este login para falar com o Claude.
        <div style="margin-top:10px;display:flex;gap:8px"><button class="btn sm" id="a-relogin">Entrar com outra conta</button><button class="btn sm danger" id="a-logout">Sair</button></div></div>`
    : `<div class="note" id="a-flow">Clique para abrir o login do Claude no navegador. Se o CLI oficial da Anthropic (<code>ant</code>) não estiver instalado, o app instala automaticamente${L.antInstalled ? ' <span style="color:var(--green)">(já instalado)</span>' : ''}.
        <div style="margin-top:10px"><button class="btn primary" id="a-login"><span class="spark">✦</span> Entrar com Claude Console</button></div></div>`;
  const keyPanel = () => `
    <div class="field"><label>Chave da API ${s.hasKey ? `<span class="mono" style="color:var(--green);text-transform:none;letter-spacing:0">· salva (${esc(s.keyHint)})</span>` : ''}</label>
      <input class="input mono" id="s-key" type="password" placeholder="${s.hasKey ? 'Deixe em branco para manter a atual' : 'sk-ant-…'}" autocomplete="off" />
    </div>
    <div class="note">A chave fica criptografada neste PC (Windows DPAPI).${s.hasEnvKey ? ' <b style="color:var(--green)">ANTHROPIC_API_KEY detectada no ambiente.</b>' : ''}
      Crie uma em <span class="link grad-text" style="cursor:pointer" data-url="https://platform.claude.com/settings/keys">platform.claude.com</span>.
      ${s.hasKey ? '<button class="btn ghost sm" id="s-clear" style="margin-left:6px">Remover chave</button>' : ''}</div>`;

  modal(`<div class="modal-head"><h3>⚙ Configurações</h3></div>
    <div class="modal-body">
      <div class="field"><label>Conexão com o Claude</label><div class="auth-opts" id="auth-opts"></div></div>
      <div id="auth-panel" style="display:grid;gap:12px"></div>
      <div class="field"><label>Modelo</label><select class="select" id="s-model">${MODELS.map((m) => `<option value="${m.id}" ${s.model === m.id ? 'selected' : ''}>${m.name}</option>`).join('')}</select></div>
      <div class="row2">
        <div class="field"><label>Profundidade (effort)</label><select class="select" id="s-effort">${['low', 'medium', 'high', 'xhigh'].map((e) => `<option value="${e}" ${s.effort === e ? 'selected' : ''}>${{ low: 'Baixa — mais rápido', medium: 'Média', high: 'Alta — recomendado', xhigh: 'Máxima — mais lento' }[e]}</option>`).join('')}</select></div>
        <div class="field"><label>Idioma do conteúdo</label><select class="select" id="s-lang"><option value="pt-BR" ${s.language === 'pt-BR' ? 'selected' : ''}>Português (BR)</option><option value="en" ${s.language === 'en' ? 'selected' : ''}>English</option></select></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="s-save">Salvar</button></div>`, {
    onMount: (root) => {
      const draw = () => {
        $('#auth-opts', root).innerHTML = ccCard() + loginCard() + keyCard();
        $('#auth-panel', root).innerHTML = mode === 'claudecode' ? ccPanel() : mode === 'login' ? loginPanel() : keyPanel();
        root.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { mode = b.dataset.mode; draw(); }; });
        const u = root.querySelector('[data-url]'); if (u) u.onclick = (e) => window.pw.openExternal(e.target.dataset.url);
        const clear = $('#s-clear', root);
        if (clear) clear.onclick = async () => { await window.pw.settings.set({ apiKey: '' }); refresh(); toast('Chave removida.'); };
        const lo = $('#a-logout', root);
        if (lo) lo.onclick = async () => { lo.disabled = true; await window.pw.auth.logout(); refresh(); toast('Você saiu do Claude.'); };
        const go = $('#a-login', root) || $('#a-relogin', root);
        if (go) go.onclick = () => startLogin();
      };
      const refresh = async () => {
        const n = await window.pw.settings.get();
        Object.assign(s, n); Object.assign(L, n.login || {});
        state.settings = n; renderSidebar(); draw();
      };
      const startLogin = () => {
        const panel = $('#auth-panel', root);
        root.dataset.locked = '1';
        panel.innerHTML = `<div class="card term"><div class="term-body" id="a-log" style="height:auto;max-height:160px;padding:12px 14px"><div class="l c-v">› iniciando login…</div><span class="cursor" id="a-cur"></span></div></div>
          <div id="a-extra"></div><div style="display:flex;gap:8px"><button class="btn ghost sm" id="a-cancel">Cancelar login</button></div>`;
        const log = (t, cls = '') => { const b = $('#a-log', root); if (!b) return; const el = document.createElement('div'); el.className = `l ${cls}`; el.textContent = t; b.insertBefore(el, $('#a-cur', root)); };
        $('#a-cancel', root).onclick = () => window.pw.auth.cancel();
        const off = window.pw.auth.onProgress((p) => {
          log(`› ${p.message}`, p.stage === 'browser' ? 'c-c' : '');
          const extra = $('#a-extra', root);
          if (p.stage === 'browser' && p.url && extra) {
            extra.innerHTML = `<button class="btn sm" id="a-open">Abrir a página de login de novo ↗</button>`;
            $('#a-open', root).onclick = () => window.pw.openExternal(p.url);
          }
          if (p.stage === 'code' && extra) {
            extra.innerHTML = `<form class="add-row" id="a-code-f"><input class="input mono" id="a-code" placeholder="Código do navegador" autocomplete="off" /><button class="btn sm primary" type="submit">Enviar</button></form>`;
            $('#a-code-f', root).onsubmit = (e) => { e.preventDefault(); window.pw.auth.sendCode($('#a-code', root).value); log('› código enviado, aguardando…'); };
            $('#a-code', root).focus();
          }
        });
        window.pw.auth.login().then(async (res) => {
          off(); delete root.dataset.locked;
          if (res.ok) { mode = 'login'; toast(`Conectado ao Claude${res.status && res.status.email ? ` como ${res.status.email}` : ''} ✦`); }
          else toast(res.error || 'Login não concluído.', 'err');
          await refresh();
        });
      };
      draw();
      $('[data-close]', root).onclick = closeModal;
      $('#s-save', root).onclick = async () => {
        const patch = { authMode: mode, model: $('#s-model', root).value, effort: $('#s-effort', root).value, language: $('#s-lang', root).value };
        const k = $('#s-key', root);
        if (k && k.value.trim()) patch.apiKey = k.value.trim();
        await window.pw.settings.set(patch);
        state.settings = await window.pw.settings.get();
        closeModal(); renderSidebar();
        toast(state.settings.connected ? 'Configurações salvas.' : 'Salvo, mas o Claude ainda não está conectado.', state.settings.connected ? 'ok' : 'err');
      };
    },
  });
}

// ---------- command palette ----------
function openPalette() {
  const root = $('#palette-root');
  const cmds = [
    { i: '✦', t: 'Novo roadmap com Claude', k: 'Ctrl N', run: () => newWizard() },
    { i: '✎', t: 'Novo roadmap do zero', run: manualModal },
    { i: '⌂', t: 'Ir para o início', run: () => { state.view = 'home'; closeDrawer(); render(); } },
    { i: '⇪', t: 'Importar roadmap (.pathweaver / .json)', run: importRoadmap },
    { i: '⇩', t: 'Exportar todos os roadmaps (backup para outro PC)', run: exportAll },
    { i: '⚙', t: 'Configurações', k: 'Ctrl ,', run: settingsModal },
    ...(current() && state.view === 'roadmap' ? [
      { i: '✦', t: 'Refinar roadmap atual com Claude', run: refineModal },
      { i: '▦', t: 'Alternar Timeline / Board', run: () => { state.mode = state.mode === 'timeline' ? 'board' : 'timeline'; render(); } },
      { i: '⇩', t: 'Exportar roadmap atual em Markdown', run: () => exportRoadmap('md') },
      { i: '⇪', t: 'Compartilhar roadmap atual (.pathweaver)', run: shareRoadmap },
    ] : []),
    ...state.roadmaps.map((r) => ({ i: '→', t: `Abrir: ${r.title}`, run: () => openRoadmap(r.id) })),
  ];
  let sel = 0, filtered = cmds;
  root.innerHTML = `<div class="overlay" data-overlay><div class="palette"><input id="pal-q" placeholder="Digite um comando ou o nome de um roadmap…" autocomplete="off" /><div class="pal-list" id="pal-list"></div></div></div>`;
  const draw = () => {
    $('#pal-list').innerHTML = filtered.map((c, i) => `<button class="pal-item ${i === sel ? 'sel' : ''}" data-i="${i}"><span class="pi">${c.i}</span><span class="pt">${esc(c.t)}</span>${c.k ? `<kbd>${c.k}</kbd>` : ''}</button>`).join('') || '<div class="sb-empty">Nada encontrado</div>';
    const s = $('#pal-list .sel'); s && s.scrollIntoView({ block: 'nearest' });
  };
  const close = () => { root.innerHTML = ''; };
  const run = (c) => { close(); c && c.run(); };
  draw();
  const q = $('#pal-q');
  q.focus();
  q.oninput = () => { const v = q.value.toLowerCase(); filtered = cmds.filter((c) => c.t.toLowerCase().includes(v)); sel = 0; draw(); };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, filtered.length - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') run(filtered[sel]);
    else if (e.key === 'Escape') close();
  };
  root.querySelector('[data-overlay]').addEventListener('mousedown', (e) => {
    const item = e.target.closest('.pal-item');
    if (item) return run(filtered[+item.dataset.i]);
    if (e.target.dataset.overlay !== undefined) close();
  });
}

// ---------- export / import ----------
function toMarkdown(r) {
  const st = stats(r);
  const lines = [`# ${r.title}`, '', r.summary || '', '', `> ${st.total} tópicos · ~${Math.round(st.hours)}h · ${st.weeks} semanas · ${st.pct}% concluído`, ''];
  if (r.outcomes?.length) { lines.push('## Ao final você vai', ...r.outcomes.map((o) => `- ${o}`), ''); }
  if (r.prerequisites?.length) { lines.push('## Pré-requisitos', ...r.prerequisites.map((o) => `- ${o}`), ''); }
  r.phases.forEach((p, i) => {
    lines.push(`## Fase ${i + 1} — ${p.title} (${p.durationWeeks} sem)`, '', p.description || '', '');
    p.nodes.forEach((n) => {
      lines.push(`### ${n.status === 'done' ? '✅' : n.status === 'doing' ? '🔄' : '⬜'} ${n.title} · ${TYPES[n.type] || n.type} · ${n.estimatedHours}h`, '', n.description || '', '');
      n.tasks.forEach((t) => lines.push(`- [${t.done ? 'x' : ' '}] ${t.text}`));
      if (n.resources.length) { lines.push('', '**Recursos:**'); n.resources.forEach((res) => lines.push(res.url ? `- [${res.title}](${res.url})` : `- ${res.title} (pesquisar)`)); }
      if (n.notes) lines.push('', `**Notas:** ${n.notes}`);
      lines.push('');
    });
  });
  lines.push('---', '_Gerado com PathWeaver_');
  return lines.join('\n');
}
const ipcMsg = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
async function exportRoadmap(ext) {
  const r = current();
  const content = ext === 'md' ? toMarkdown(r) : JSON.stringify(r, null, 2);
  if (await window.pw.file.export({ name: slug(r.title), content, ext })) toast(`Exportado como .${ext}`);
}
async function shareRoadmap() {
  const r = current();
  if (!r) return;
  await persistNow();
  try {
    const res = await window.pw.roadmaps.exportFile({ ids: [r.id], name: slug(r.title) });
    if (res) toast(`Salvo em ${res.file}. Abra esse arquivo no PathWeaver de outro PC.`, 'ok');
  } catch (e) { toast(ipcMsg(e), 'err'); }
}
async function exportAll() {
  if (!state.roadmaps.length) return toast('Você ainda não tem roadmaps.', 'err');
  await persistNow();
  try {
    const d = new Date().toISOString().slice(0, 10);
    const res = await window.pw.roadmaps.exportFile({ name: `pathweaver-backup-${d}` });
    if (res) toast(`${res.count} roadmap${res.count > 1 ? 's' : ''} salvo${res.count > 1 ? 's' : ''} em ${res.file}.`, 'ok');
  } catch (e) { toast(ipcMsg(e), 'err'); }
}
/** Adds freshly imported roadmaps to the list and opens the first one. */
function receiveImported(list) {
  if (!list || !list.length) return;
  state.roadmaps.unshift(...list);
  if (list.length === 1) openRoadmap(list[0].id);
  else { state.view = 'home'; closeDrawer(); render(); }
  toast(list.length === 1 ? `Importado: ${list[0].title}` : `${list.length} roadmaps importados.`, 'ok');
}
async function importRoadmap() {
  try { receiveImported(await window.pw.roadmaps.importFile()); }
  catch (e) { toast(ipcMsg(e), 'err'); }
}

// ---------- actions ----------
const actions = {
  'win-min': () => window.pw.win.minimize(),
  'win-max': () => window.pw.win.maximize(),
  'win-close': () => window.pw.win.close(),
  palette: openPalette,
  home: () => { state.view = 'home'; closeDrawer(); render(); },
  'new-ai': () => { closeDrawer(); newWizard(); },
  'new-manual': manualModal,
  import: importRoadmap,
  settings: settingsModal,
  open: (el) => openRoadmap(el.dataset.id),
  suggest: (el) => newWizard(el.dataset.v),
  'wz-suggest': (el) => { $('#wz-subject').value = el.dataset.v; $('#wz-subject').focus(); },
  'wz-next': () => {
    captureWizard();
    const w = state.wizard;
    if (w.step === 0 && !w.subject) { toast('Diga o que você quer aprender.', 'err'); return $('#wz-subject').focus(); }
    w.step++; render();
  },
  'wz-back': () => { captureWizard(); state.wizard.step--; render(); },
  'wz-level': (el) => {
    const w = state.wizard, v = +el.dataset.v;
    if (el.dataset.which === 'current') { w.currentLevel = v; if (w.targetLevel <= v) w.targetLevel = Math.min(4, v + 1); }
    else w.targetLevel = v;
    if (w.currentLevel === 4) { w.currentLevel = 3; w.targetLevel = 4; toast('Já é especialista? Vamos mirar no topo a partir do avançado.'); }
    render();
  },
  'wz-pace': (el) => { state.wizard.pace = el.dataset.v; render(); },
  'wz-style': (el) => {
    captureWizard();
    const s = state.wizard.styles, v = el.dataset.v;
    state.wizard.styles = s.includes(v) ? s.filter((x) => x !== v) : [...s, v];
    render();
  },
  'wz-generate': () => { captureWizard(); startGeneration(); },
  'wz-retry': () => { state.view = 'wizard'; render(); },
  'gen-cancel': () => { if (state.gen) window.pw.ai.cancel(state.gen.requestId); },
  mode: (el) => { state.mode = el.dataset.v; render(); },
  node: (el) => openDrawer(el.dataset.id),
  'drawer-close': closeDrawer,
  refine: refineModal,
  'export-md': () => exportRoadmap('md'),
  'export-share': shareRoadmap,
  'export-all': exportAll,
  'rm-del': async () => {
    const r = current();
    if (!(await confirmModal('Excluir roadmap?', `“${r.title}” e todo o progresso serão apagados.`))) return;
    await window.pw.roadmaps.remove(r.id);
    state.roadmaps = state.roadmaps.filter((x) => x.id !== r.id);
    state.view = 'home'; closeDrawer(); render(); toast('Roadmap excluído.');
  },
  'phase-add': () => {
    const r = current();
    const p = { id: uid(), title: `Fase ${r.phases.length + 1}`, description: '', durationWeeks: 2, nodes: [] };
    r.phases.push(p); persist(r, true); state.mode = 'timeline'; render();
    const el = document.querySelector(`[data-edit="phase-title"][data-id="${p.id}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus(); document.execCommand('selectAll'); }
  },
  'phase-up': (el) => movePhase(el.dataset.id, -1),
  'phase-down': (el) => movePhase(el.dataset.id, 1),
  'phase-del': async (el) => {
    const r = current();
    const p = r.phases.find((x) => x.id === el.dataset.id);
    if (p.nodes.length && !(await confirmModal('Excluir fase?', `“${p.title}” tem ${p.nodes.length} tópico(s) que serão apagados.`))) return;
    r.phases = r.phases.filter((x) => x.id !== p.id); persist(r, true); render();
  },
  'node-add': (el) => {
    const r = current();
    const p = r.phases.find((x) => x.id === el.dataset.id);
    const n = { id: uid(), title: 'Novo tópico', description: '', type: 'concept', estimatedHours: 2, status: 'todo', resources: [], tasks: [], notes: '', guide: '' };
    p.nodes.push(n); persist(r, true); render(); openDrawer(n.id);
    setTimeout(() => { const t = $('#dr-title'); t.focus(); t.select(); }, 280);
  },
  'node-del': async () => {
    const r = current();
    const { node, phase } = findNode(r, state.drawerNodeId);
    if (!(await confirmModal('Excluir tópico?', `“${node.title}” será removido.`))) return;
    phase.nodes = phase.nodes.filter((n) => n.id !== node.id);
    persist(r, true); closeDrawer(); render();
  },
  'node-status': (el) => {
    const r = current(); const { node } = findNode(r, state.drawerNodeId);
    node.status = el.dataset.s;
    if (node.status === 'done' && node.tasks.length && node.tasks.every((t) => !t.done)) node.tasks.forEach((t) => { t.done = true; });
    persist(r, true); renderDrawer(); render();
  },
  'task-toggle': (el) => {
    const r = current(); const { node } = findNode(r, state.drawerNodeId);
    const t = node.tasks.find((x) => x.id === el.dataset.id); t.done = !t.done;
    if (node.tasks.every((x) => x.done)) node.status = 'done';
    else if (node.tasks.some((x) => x.done) && node.status === 'todo') node.status = 'doing';
    else if (node.status === 'done') node.status = 'doing';
    persist(r, true); renderDrawer(); render();
  },
  'task-del': (el) => {
    const r = current(); const { node } = findNode(r, state.drawerNodeId);
    node.tasks = node.tasks.filter((x) => x.id !== el.dataset.id); persist(r, true); renderDrawer(); render();
  },
  'res-del': (el) => {
    const r = current(); const { node } = findNode(r, state.drawerNodeId);
    node.resources.splice(+el.dataset.i, 1); persist(r, true); renderDrawer();
  },
  'open-url': (el) => window.pw.openExternal(el.dataset.url),
  'open-search': (el) => window.pw.openExternal(`https://www.google.com/search?q=${encodeURIComponent(el.dataset.q)}`),
  guide: streamGuide,
  'guide-cancel': () => { const d = $('#drawer'); if (d.dataset.req) window.pw.ai.cancel(d.dataset.req); },
};

function movePhase(id, dir) {
  const r = current();
  const i = r.phases.findIndex((p) => p.id === id), j = i + dir;
  if (j < 0 || j >= r.phases.length) return;
  [r.phases[i], r.phases[j]] = [r.phases[j], r.phases[i]];
  persist(r, true); render();
}

function bindView() {
  const form = $('#quick-form');
  if (form) form.onsubmit = (e) => { e.preventDefault(); const v = $('#quick-input').value.trim(); newWizard(v); };
  const hpw = $('#wz-hpw'), wk = $('#wz-weeks');
  const upd = () => {
    const w = state.wizard;
    w.hoursPerWeek = +hpw.value; w.weeks = +wk.value;
    $('#v-hpw').innerHTML = `${w.hoursPerWeek}<small> h/sem</small>`;
    $('#v-weeks').innerHTML = `${w.weeks}<small> semanas</small>`;
    $('#v-total').textContent = `≈ ${w.hoursPerWeek * w.weeks} horas de estudo`;
  };
  if (hpw) { hpw.oninput = upd; wk.oninput = upd; }
  const subj = $('#wz-subject');
  if (subj) { subj.focus(); subj.onkeydown = (e) => { if (e.key === 'Enter') actions['wz-next'](); }; }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && actions[el.dataset.action]) { e.preventDefault(); actions[el.dataset.action](el); return; }
  const a = e.target.closest('a[data-external]');
  if (a) { e.preventDefault(); window.pw.openExternal(a.dataset.external); }
});

document.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  else if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); closeDrawer(); newWizard(); }
  else if (ctrl && e.key === ',') { e.preventDefault(); settingsModal(); }
  else if (e.key === 'Escape') {
    if ($('#palette-root').innerHTML) $('#palette-root').innerHTML = '';
    else if ($('#modal-root').innerHTML && !$('#modal-root').dataset.locked) closeModal();
    else if (state.drawerNodeId) closeDrawer();
  }
});

// Drop a .pathweaver (or .json) anywhere on the window to import it.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
document.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); if (++dragDepth === 1) document.body.classList.add('drop-on'); });
document.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('drop-on'); } });
document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
document.addEventListener('drop', async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0; document.body.classList.remove('drop-on');
  const files = [...e.dataTransfer.files].filter((f) => /\.(pathweaver|json)$/i.test(f.name));
  if (!files.length) return toast('Arraste um arquivo .pathweaver exportado do PathWeaver.', 'err');
  const got = [];
  for (const f of files) {
    try { got.push(...await window.pw.roadmaps.importText(await f.text())); }
    catch (err) { toast(`${f.name}: ${ipcMsg(err)}`, 'err'); }
  }
  receiveImported(got);
});
window.pw.roadmaps.onOpened(({ roadmaps, error }) => (error ? toast(ipcMsg(error), 'err') : receiveImported(roadmaps)));

// ---------- boot ----------
(async function boot() {
  [state.roadmaps, state.settings] = await Promise.all([window.pw.roadmaps.list(), window.pw.settings.get()]);
  render();
  try { receiveImported(await window.pw.roadmaps.pendingOpen()); } catch (e) { toast(ipcMsg(e), 'err'); }
  if (!state.settings.connected) {
    setTimeout(() => toast('Conecte o Claude em Config.'), 800);
  }
})();
