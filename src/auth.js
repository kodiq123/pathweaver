// Sign-in to Claude without an API key, through Anthropic's official CLI (`ant auth login`).
// The CLI stores an OAuth profile (%APPDATA%\Anthropic on Windows) that the Anthropic SDK
// reads automatically, so the app never sees or stores the tokens itself.
const { app, net, shell } = require('electron');
const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const netMod = require('net');

const isWin = process.platform === 'win32';
const ANT_DIR = () => path.join(app.getPath('userData'), 'bin');
const ANT_LOCAL = () => path.join(ANT_DIR(), isWin ? 'ant.exe' : 'ant');

// Where `ant auth login` keeps its profile store.
function configDir() {
  if (process.env.ANTHROPIC_CONFIG_DIR) return process.env.ANTHROPIC_CONFIG_DIR;
  return isWin
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Anthropic')
    : path.join(os.homedir(), '.config', 'anthropic');
}

// The CLI must see the sign-in, not a key from the environment.
function cliEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

function run(file, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(file, args, { env: cliEnv(), timeout, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, out: `${stdout || ''}${stderr || ''}` });
    });
  });
}

let cachedAnt;
/** Finds Anthropic's `ant` (not Apache Ant): the app's own copy first, then PATH. */
async function findAnt() {
  if (cachedAnt && fs.existsSync(cachedAnt)) return cachedAnt;
  const candidates = [ANT_LOCAL()];
  const where = await run(isWin ? 'where' : 'which', ['ant'], 5000);
  if (where.code === 0) candidates.push(...where.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  for (const c of candidates) {
    if (!fs.existsSync(c) || /\.(bat|cmd)$/i.test(c)) continue;
    const v = await run(c, ['--version'], 8000);
    if (v.code === 0 && !/apache/i.test(v.out)) { cachedAnt = c; return c; }
  }
  return null;
}

/** Signed-in state. Reads `ant auth status` (it sends no request); never opens the credentials file. */
async function status() {
  const ant = await findAnt();
  let loggedIn = false;
  let email = '';
  if (ant) {
    const { out } = await run(ant, ['auth', 'status']);
    // Only the Credentials block counts: an "(active) * Profile" row means signed in.
    const creds = out.split(/\n\s*\n/).find((b) => /credentials/i.test(b)) || out;
    loggedIn = /\(active\)\s*\*\s*Profile/i.test(creds);
    const m = out.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
    if (loggedIn && m) email = m[0];
  } else {
    const dir = path.join(configDir(), 'credentials');
    loggedIn = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.json'));
  }
  return { antInstalled: !!ant, loggedIn, email };
}

async function fetchBuffer(url) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'PathWeaver' } });
  if (!res.ok) throw new Error(`Download falhou (${res.status}) em ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Installs the official CLI from its GitHub releases into the app folder, verifying the SHA-256. */
async function installAnt(progress) {
  if (!isWin) {
    throw new Error('Instale o CLI "ant" (github.com/anthropics/anthropic-cli) e tente de novo.');
  }
  progress('Buscando o CLI oficial da Anthropic…');
  const rel = JSON.parse((await fetchBuffer('https://api.github.com/repos/anthropics/anthropic-cli/releases/latest')).toString('utf8'));
  const arch = { x64: 'amd64', arm64: 'arm64', ia32: '386' }[process.arch] || 'amd64';
  const zip = rel.assets.find((a) => a.name.endsWith(`_windows_${arch}.zip`));
  const sums = rel.assets.find((a) => a.name.endsWith('_checksums.txt'));
  if (!zip || !sums) throw new Error('Não encontrei o CLI para Windows na release mais recente.');

  progress(`Baixando ${zip.name}…`);
  const [zipBuf, sumsTxt] = await Promise.all([fetchBuffer(zip.browser_download_url), fetchBuffer(sums.browser_download_url)]);
  const expected = sumsTxt.toString('utf8').split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((p) => p[1] === zip.name)?.[0];
  const actual = crypto.createHash('sha256').update(zipBuf).digest('hex');
  if (!expected || expected.toLowerCase() !== actual) throw new Error('O checksum do download não confere; instalação cancelada.');

  progress('Instalando…');
  fs.mkdirSync(ANT_DIR(), { recursive: true });
  const zipPath = path.join(ANT_DIR(), zip.name);
  fs.writeFileSync(zipPath, zipBuf);
  // Windows 10+ ships bsdtar, which extracts zip files.
  const x = await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zipPath, '-C', ANT_DIR()], 60000);
  fs.rmSync(zipPath, { force: true });
  if (x.code !== 0 || !fs.existsSync(ANT_LOCAL())) throw new Error('Não consegui extrair o CLI.');
  cachedAnt = null;
  return ANT_LOCAL();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = netMod.createServer();
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on('error', reject);
  });
}

const TRUSTED_LOGIN = /^https:\/\/([a-z0-9-]+\.)*(anthropic\.com|claude\.com|claude\.ai)\//i;
let loginChild = null;

/**
 * Runs `ant auth login`, opens the approval page in the browser and resolves when the CLI exits.
 * `progress({stage, message, url})` reports each step to the UI.
 */
async function login(progress) {
  let ant = await findAnt();
  if (!ant) ant = await installAnt((message) => progress({ stage: 'install', message }));

  const port = await freePort();
  progress({ stage: 'start', message: 'Abrindo o login do Claude no navegador…' });
  const child = spawn(ant, ['auth', 'login', '--no-browser', '--callback-port', String(port)], { env: cliEnv(), windowsHide: true });
  loginChild = child;

  let out = '';
  let opened = false;
  let askedCode = false;
  const onData = (d) => {
    out += d.toString();
    const m = out.match(/https:\/\/[^\s"'<>]+/);
    if (m && !opened) {
      opened = true;
      const url = m[0].replace(/[).,]+$/, '');
      if (TRUSTED_LOGIN.test(url)) shell.openExternal(url);
      progress({ stage: 'browser', message: 'Aprove o acesso na aba que abriu no navegador.', url });
    }
    if (!askedCode && /code[^\n]*:\s*$/i.test(out.trimEnd() + ' ')) {
      askedCode = true;
      progress({ stage: 'code', message: 'Cole aqui o código exibido no navegador.' });
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  const code = await new Promise((resolve) => {
    child.on('error', () => resolve(1));
    child.on('close', resolve);
  });
  loginChild = null;
  const st = await status();
  if (code === 0 && st.loggedIn) return { ok: true, status: st };
  const tail = out.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);
  return { ok: false, status: st, error: /timed out/i.test(out) ? 'O login expirou (5 min sem aprovação). Tente de novo.' : (tail || 'O login não foi concluído.') };
}

function sendCode(code) { if (loginChild) loginChild.stdin.write(`${String(code).trim()}\n`); }
function cancel() { if (loginChild) loginChild.kill(); }

async function logout() {
  const ant = await findAnt();
  if (ant) await run(ant, ['auth', 'logout']);
  return status();
}

module.exports = { status, login, sendCode, cancel, logout };
