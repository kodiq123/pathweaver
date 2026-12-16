// "Use my Claude Code": runs the Claude Code CLI already installed on this PC in headless
// mode (`claude -p`), so requests go through the user's own Claude Code sign-in and plan.
// No API key or API credits are needed.
const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const isWin = process.platform === 'win32';
const exe = isWin ? 'claude.exe' : 'claude';

function cleanEnv() {
  const env = { ...process.env };
  // Make Claude Code use its own sign-in, not a key that happens to be in the environment.
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

function versionOf(dirName) {
  const m = dirName.match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : [0, 0, 0];
}
const cmpVer = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Candidate paths: the native installer, PATH, then the binary bundled with the VS Code/Cursor extension. */
function candidates() {
  const home = os.homedir();
  const list = [path.join(home, '.local', 'bin', exe)];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) list.push(path.join(dir, exe));
  for (const editor of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf']) {
    const ext = path.join(home, editor, 'extensions');
    if (!fs.existsSync(ext)) continue;
    fs.readdirSync(ext)
      .filter((d) => d.startsWith('anthropic.claude-code-'))
      .sort((a, b) => cmpVer(versionOf(b), versionOf(a)))
      .forEach((d) => list.push(path.join(ext, d, 'resources', 'native-binary', exe)));
  }
  return list;
}

let cached;
async function find() {
  if (cached && fs.existsSync(cached.path)) return cached;
  for (const c of candidates()) {
    if (!fs.existsSync(c)) continue;
    const version = await new Promise((resolve) => {
      execFile(c, ['--version'], { env: cleanEnv(), timeout: 15000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim()));
    });
    if (version && /claude code/i.test(version)) { cached = { path: c, version }; return cached; }
  }
  return null;
}

async function status() {
  const f = await find();
  return f ? { installed: true, version: f.version.replace(/\s*\(Claude Code\)/i, '') } : { installed: false, version: '' };
}

/**
 * Runs one request through Claude Code. Calls onText with streamed text (or partial JSON when a
 * schema is set) and onThinking when the model starts reasoning. Resolves with the final text.
 * Returns { promise, abort }.
 */
function run({ system, user, schema, model, effort }, { onText, onThinking }) {
  let child;
  let aborted = false;
  const promise = (async () => {
    const f = await find();
    if (!f) throw new Error('CLAUDE_CODE_MISSING');
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--system-prompt', system,
      '--tools', '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--model', model,
      '--effort', effort,
    ];
    if (schema) args.push('--json-schema', JSON.stringify(schema));
    // A neutral working folder, so no project's CLAUDE.md or settings shape the answer.
    const cwd = path.join(os.tmpdir(), 'pathweaver-claude');
    fs.mkdirSync(cwd, { recursive: true });
    child = spawn(f.path, args, { cwd, env: cleanEnv(), windowsHide: true });
    if (aborted) child.kill();

    let buf = '';
    let stderr = '';
    let result = null;
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        if (o.type === 'stream_event' && o.event) {
          const ev = o.event;
          if (ev.type === 'content_block_delta' && ev.delta) {
            if (ev.delta.type === 'text_delta' && !schema) onText(ev.delta.text);
            else if (ev.delta.type === 'input_json_delta' && schema) onText(ev.delta.partial_json || '');
          } else if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'thinking') onThinking();
        } else if (o.type === 'result') {
          result = o;
        }
      }
    });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.stdin.end(user);

    const code = await new Promise((resolve) => { child.on('error', () => resolve(-1)); child.on('close', resolve); });
    if (aborted) { const e = new Error('Cancelado.'); e.aborted = true; throw e; }
    if (!result) throw new Error(`O Claude Code encerrou sem resposta (código ${code}). ${stderr.trim().split(/\r?\n/).slice(-2).join(' ')}`.trim());
    if (result.is_error) throw new Error(String(result.result || result.subtype || 'Erro no Claude Code.'));
    if (schema) {
      if (result.structured_output) return JSON.stringify(result.structured_output);
      return String(result.result || '');
    }
    return String(result.result || '');
  })();
  return { promise, abort: () => { aborted = true; if (child) child.kill(); } };
}

module.exports = { status, run };
