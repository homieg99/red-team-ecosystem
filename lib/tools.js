'use strict';
/*
 * lib/tools.js — Tool detection & registry (RED TEAM ECOSYSTEM)
 *
 * Windows gotchas solved here (see README "Windows notes"):
 *   1. PATH at app launch is stale -> never rely on PATH alone.
 *   2. Detection order: where/which -> known dirs -> Go bins -> Python
 *      scripts dir -> configurable Settings folder.
 *   3. `go env GOPATH` and `go env GOBIN` are queried SEPARATELY. Combining
 *      them into one call misaligns output when GOBIN is empty.
 *   4. Python console scripts live in sysconfig scripts dir, resolved via
 *      `py -c "import sysconfig; print(sysconfig.get_path('scripts'))"`.
 *   5. Script-style tools (a cloned repo run via `py tool.py`) use type:'py'
 *      with the script's folder as cwd.
 *   6. Every child process gets UTF-8 forced (PYTHONIOENCODING/PYTHONUTF8)
 *      so Python banners don't crash on Windows cp1252.
 *   7. Agent IDs are STABLE. id -> displayTag -> real cli name are mapped so a
 *      rename of the display/tool never breaks detection or history.
 *
 * The process runner is injectable so this module is unit-testable with no
 * real binaries present.
 */

const path = require('path');
const fs = require('fs');
const cp = require('child_process');

// ---- Stable registry. Keyed by stable agent id (never rename the key). ----
const TOOL_REGISTRY = {
  'attack-map': {
    id: 'attack-map',
    displayTag: 'MITRE ATT&CK Heatmap',
    cli: null, // educational dashboard — no external binary required
    type: 'builtin',
    install: { note: 'No install needed. TTP data ships with the app (educational).' },
  },
  harvester: {
    id: 'harvester',
    displayTag: 'theHarvester',
    cli: 'theHarvester',
    type: 'native',
    pyScript: true,
    winDirs: [],
    nixDirs: ['/usr/bin', '/usr/local/bin'],
    install: {
      pip: 'pip install theHarvester',
      docker: 'docker run --rm docker.io/library/theharvester',
      note: 'Installs a console script into the Python Scripts dir.',
    },
  },
  'cred-scan': {
    id: 'cred-scan',
    displayTag: 'Leaked Credential Scanner (HIBP)',
    cli: null, // native in-app — no external binary or Python required
    type: 'builtin',
    install: {
      note: 'Built in. Add your HIBP API key in Settings (a "Pwned 2" subscription is required for domain search), then enter a domain in the agent panel.',
    },
  },
  jtr: {
    id: 'jtr',
    displayTag: 'John the Ripper',
    cli: 'john',
    type: 'native',
    winDirs: [
      'C\\\\johntheripper\\\\run',
      'C:\\\\john\\\\run',
      'C:\\\\Program Files\\\\john\\\\run',
      'C:\\\\Tools\\\\john\\\\run',
    ],
    nixDirs: ['/usr/bin', '/usr/sbin', '/usr/local/bin', '/opt/john/run'],
    install: {
      choco: 'choco install johntheripper  (admin shell required)',
      note: 'Authorized / own hashes only.',
    },
  },
  bloodhound: {
    id: 'bloodhound',
    displayTag: 'BloodHound',
    cli: 'bloodhound-python', // the Python collector; SharpHound.exe is the .NET one
    type: 'native',
    pyScript: true,
    winDirs: [
      'C:\\\\Tools\\\\BloodHound',
      'C:\\\\BloodHound',
    ],
    nixDirs: ['/usr/bin', '/usr/local/bin'],
    goBin: false,
    heavy: true,
    install: {
      pip: 'pip install bloodhound   (collector)',
      docker: 'BloodHound CE ships as docker compose (needs a Neo4j database)',
      note: 'Heavy install: the app/DB is cleanest via Docker + Neo4j.',
    },
  },
  nettacker: {
    id: 'nettacker',
    displayTag: 'OWASP Nettacker',
    cli: 'nettacker',
    type: 'native',
    pyScript: true,
    winDirs: [],
    nixDirs: ['/usr/local/bin', '/usr/bin'],
    heavy: true,
    install: {
      docker: 'docker run owasp/nettacker   (cleanest path)',
      pip: 'pip install OWASP-Nettacker',
      note: 'Heavy install: Docker is the recommended runner.',
    },
  },
  'exploit-db': {
    id: 'exploit-db',
    displayTag: 'Exploit-DB (searchsploit)',
    cli: 'searchsploit',
    type: 'native',
    winDirs: [
      'C:\\Tools\\exploitdb',
      'C:\\exploitdb',
    ],
    nixDirs: ['/usr/bin', '/usr/local/bin', '/opt/exploitdb', '/usr/share/exploitdb'],
    install: {
      note: 'Optional. Works as a reference hub without any install. For local search, install the exploitdb package so `searchsploit` is available.',
      linux: 'sudo apt install exploitdb   (or: git clone https://gitlab.com/exploit-database/exploitdb)',
      win: 'Clone https://gitlab.com/exploit-database/exploitdb and point the Tool folder at it.',
    },
  },
};

/**
 * Environment for every child process. Forces UTF-8 so Python tools that print
 * Unicode banners don't crash on Windows cp1252.
 */
function childEnv(extra = {}) {
  return Object.assign({}, process.env, {
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
  }, extra);
}

// Default synchronous runner (injectable). Returns {status, stdout, stderr}.
function defaultRunner(cmd, args, opts = {}) {
  try {
    const r = cp.spawnSync(cmd, args, {
      encoding: 'utf8',
      timeout: opts.timeout || 8000,
      windowsHide: true,
      env: childEnv(),
      cwd: opts.cwd,
    });
    return {
      status: typeof r.status === 'number' ? r.status : (r.error ? 1 : 0),
      stdout: r.stdout || '',
      stderr: r.stderr || '',
      error: r.error || null,
    };
  } catch (e) {
    return { status: 1, stdout: '', stderr: String(e && e.message), error: e };
  }
}

function binNames(cli, isWin) {
  if (!cli) return [];
  if (!isWin) return [cli];
  // On Windows a console entry point could be .exe, .cmd, or .bat.
  return [`${cli}.exe`, `${cli}.cmd`, `${cli}.bat`, cli];
}

function firstExisting(dirs, names) {
  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of names) {
      const full = path.join(dir, name);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      } catch (_e) { /* ignore */ }
    }
  }
  return null;
}

// Query Go bin directories. GOPATH and GOBIN are queried SEPARATELY on purpose.
function goBinDirs(runner) {
  const dirs = [];
  const gp = runner('go', ['env', 'GOPATH']);
  if (gp.status === 0 && gp.stdout.trim()) {
    dirs.push(path.join(gp.stdout.trim().split(/\r?\n/)[0], 'bin'));
  }
  const gb = runner('go', ['env', 'GOBIN']);
  if (gb.status === 0 && gb.stdout.trim()) {
    dirs.push(gb.stdout.trim().split(/\r?\n/)[0]); // may be empty -> skipped by trim check
  }
  return dirs.filter(Boolean);
}

// Resolve the Python Scripts directory via sysconfig.
function pythonScriptsDirs(runner, isWin) {
  const dirs = [];
  const launchers = isWin ? ['py', 'python', 'python3'] : ['python3', 'python'];
  const code = "import sysconfig;print(sysconfig.get_path('scripts'))";
  for (const launcher of launchers) {
    const r = runner(launcher, ['-c', code]);
    if (r.status === 0 && r.stdout.trim()) {
      dirs.push(r.stdout.trim().split(/\r?\n/)[0]);
      break; // first working launcher wins
    }
  }
  return dirs.filter(Boolean);
}

/**
 * Detect one tool.
 * @param {object} spec        registry entry
 * @param {object} opts        { platform, toolFolder, runner }
 * @returns {{id, displayTag, cli, type, found, path, cwd, method, tried[], install}}
 */
function detectTool(spec, opts = {}) {
  const platform = opts.platform || process.platform;
  const isWin = platform === 'win32';
  const runner = opts.runner || defaultRunner;
  const toolFolder = opts.toolFolder || '';
  const tried = [];
  const base = {
    id: spec.id,
    displayTag: spec.displayTag,
    cli: spec.cli,
    type: spec.type,
    install: spec.install,
    heavy: !!spec.heavy,
  };

  if (spec.type === 'builtin') {
    return Object.assign({}, base, { found: true, path: '(built-in)', method: 'builtin', tried });
  }

  // Script-style tool: look for the repo script in the tool folder / known dirs.
  if (spec.type === 'py') {
    const searchDirs = [toolFolder, ...(spec.winDirs || []), ...(spec.nixDirs || [])].filter(Boolean);
    tried.push({ method: 'script-folder', dirs: searchDirs });
    const scriptPath = firstExisting(searchDirs, spec.scriptFiles || []);
    if (scriptPath) {
      return Object.assign({}, base, {
        found: true,
        path: scriptPath,
        cwd: path.dirname(scriptPath),
        method: 'script-folder',
        tried,
      });
    }
    return Object.assign({}, base, { found: false, path: null, method: null, tried });
  }

  const names = binNames(spec.cli, isWin);

  // 1) where / which
  const locator = isWin ? 'where' : 'which';
  const loc = runner(locator, [spec.cli]);
  tried.push({ method: locator, status: loc.status });
  if (loc.status === 0 && loc.stdout.trim()) {
    const hit = loc.stdout.trim().split(/\r?\n/)[0].trim();
    if (hit) return Object.assign({}, base, { found: true, path: hit, method: locator, tried });
  }

  // 2) known install dirs
  const knownDirs = isWin ? (spec.winDirs || []) : (spec.nixDirs || []);
  tried.push({ method: 'known-dirs', dirs: knownDirs });
  let hit = firstExisting(knownDirs, names);
  if (hit) return Object.assign({}, base, { found: true, path: hit, method: 'known-dirs', tried });

  // 3) Go bins (GOPATH & GOBIN separately)
  if (spec.goBin) {
    const gdirs = goBinDirs(runner);
    tried.push({ method: 'go-bins', dirs: gdirs });
    hit = firstExisting(gdirs, names);
    if (hit) return Object.assign({}, base, { found: true, path: hit, method: 'go-bins', tried });
  }

  // 4) Python scripts dir
  if (spec.pyScript) {
    const pdirs = pythonScriptsDirs(runner, isWin);
    tried.push({ method: 'python-scripts', dirs: pdirs });
    hit = firstExisting(pdirs, names);
    if (hit) return Object.assign({}, base, { found: true, path: hit, method: 'python-scripts', tried });
  }

  // 5) configurable Settings folder
  if (toolFolder) {
    tried.push({ method: 'settings-folder', dir: toolFolder });
    hit = firstExisting([toolFolder], names);
    if (hit) return Object.assign({}, base, { found: true, path: hit, method: 'settings-folder', tried });
  }

  return Object.assign({}, base, { found: false, path: null, method: null, tried });
}

function detectAll(opts = {}) {
  const out = {};
  for (const id of Object.keys(TOOL_REGISTRY)) {
    out[id] = detectTool(TOOL_REGISTRY[id], opts);
  }
  return out;
}

module.exports = {
  TOOL_REGISTRY,
  childEnv,
  defaultRunner,
  binNames,
  goBinDirs,
  pythonScriptsDirs,
  detectTool,
  detectAll,
};
