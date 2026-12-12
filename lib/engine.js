'use strict';
/*
 * lib/engine.js — Operator + execution engine (RED TEAM ECOSYSTEM)
 *
 * Responsibilities:
 *   - planCommands(): plain-English -> concrete plan (the "AI operator").
 *       Starts scans small, asks a clarifying question when a target is missing.
 *   - enforceScope(): every step's target is checked against the allowlist.
 *   - buildInvocation(): resolves a step for Learn / Native / Docker mode.
 *   - runStep(): executes with a long, configurable timeout; on timeout it
 *       returns PARTIAL output + timedOut:true (never a null exit).
 *
 * Real execution only happens when: mode is native|docker AND executeForReal
 * is true AND the scope guard allowed the target. Otherwise the engine returns
 * a dry-run plan (Learn mode behaviour).
 */

const cp = require('child_process');
const scope = require('./scope');
const { childEnv } = require('./tools');

const DOCKER_IMAGES = {
  harvester: 'docker.io/library/theharvester',
  nettacker: 'owasp/nettacker',
  bloodhound: 'specterops/bloodhound',
};

// ---- Target extraction --------------------------------------------------

const URL_RE = /\bhttps?:\/\/[^\s'"]+/i;
const DOMAIN_RE = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b/i;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;

function extractTarget(text) {
  if (!text) return null;
  const url = text.match(URL_RE);
  if (url) return url[0];
  const ip = text.match(IPV4_RE);
  if (ip) return ip[0];
  const dom = text.match(DOMAIN_RE);
  if (dom) return dom[0];
  return null;
}

function extractPath(text) {
  if (!text) return null;
  // quoted path first
  const q = text.match(/["']([^"']+\.(?:txt|lst|hash|json|csv|pot))["']/i);
  if (q) return q[1];
  const m = text.match(/(?:[A-Za-z]:\\|\/)[^\s"']+\.(?:txt|lst|hash|json|csv|pot)/);
  return m ? m[0] : null;
}

function clar(question) {
  return { needsClarification: true, question, steps: [] };
}

// ---- Per-agent planners -------------------------------------------------
// Each returns { steps: [...], explanation } or a clarifying question.
// Steps: { title, target?, cli, args[], type, note? }

const PLANNERS = {
  'attack-map': (text) => ({
    steps: [],
    builtin: true,
    explanation:
      'This is the MITRE ATT&CK heatmap — an educational TTP explorer. There is no external ' +
      'command to run. Ask me to highlight a tactic (e.g. "show Credential Access") or a ' +
      'technique ID (e.g. "explain T1003") and I will surface it on the heatmap.',
  }),

  harvester: (text) => {
    const target = extractTarget(text);
    if (!target) {
      return clar('Which domain should theHarvester enumerate? e.g. "gather emails for example.com".');
    }
    const domain = scope.extractHost(target);
    // Start small: one fast passive source, capped result count.
    return {
      steps: [{
        title: `OSINT sweep of ${domain} (small, passive)`,
        target: domain,
        cli: 'theHarvester',
        args: ['-d', domain, '-b', 'duckduckgo', '-l', '100'],
        type: 'native',
        note: 'Starting small: one passive source, 100 results. Widen with more -b sources once this looks right.',
      }],
      explanation:
        `I'll run theHarvester against ${domain} using a single passive source (DuckDuckGo) and a ` +
        `100-result cap first. That keeps the first pass quick and quiet; we can add sources ` +
        `(bing, crtsh, etc.) or raise -l afterwards.`,
    };
  },

  'cred-scan': (text) => ({
    steps: [],
    builtin: true,
    explanation:
      'The Leaked Credential Scanner runs natively in its own panel — no command to plan here. ' +
      'Enter (or override) your HIBP API key and a domain, then hit Run scan. It queries Have I Been ' +
      "Pwned's domain breach search and lists compromised accounts by risk, breach names, and recency — " +
      'a defensive/awareness check for domains you are authorized to assess.',
  }),

  jtr: (text) => {
    const hashFile = extractPath(text);
    const wantsShow = /\bshow\b|already|cracked/i.test(text);
    if (!hashFile) {
      return clar(
        'Point me at the hash file you are authorized to audit (your own / in-scope hashes only). ' +
        'e.g. "audit C:\\\\hashes\\\\ntlm.txt with rockyou".',
      );
    }
    if (wantsShow) {
      return {
        steps: [{
          title: `Show already-cracked entries in ${hashFile}`,
          target: null,
          cli: 'john',
          args: ['--show', hashFile],
          type: 'native',
          note: 'Read-only: lists what is already cracked. No cracking performed.',
        }],
        explanation: `I'll list previously cracked entries for ${hashFile} with \`john --show\`. Nothing is cracked in this step.`,
      };
    }
    return {
      steps: [{
        title: `Audit ${hashFile} (small wordlist pass first)`,
        target: null,
        cli: 'john',
        args: ['--wordlist=-', '--rules=none', hashFile],
        type: 'native',
        note: 'Authorized/own hashes ONLY. Starts with a plain wordlist pass (no heavy rules/masks). Supply your wordlist path to replace "-".',
      }],
      explanation:
        `Authorized/own hashes only. I'll start with a single wordlist pass and no rule mangling against ` +
        `${hashFile} — the smallest useful audit. We can escalate to rules/masks after the baseline.`,
    };
  },

  bloodhound: (text) => {
    // The AD domain is a name (corp.local), NOT the DC IP — extract each separately.
    const domain = (text.match(DOMAIN_RE) || [])[0];
    const dcIp = (text.match(IPV4_RE) || [])[0];
    const user = (text.match(/\buser[:=\s]+([\w.$-]+)/i) || [])[1];
    if (!domain) {
      return clar(
        'For BloodHound collection I need the AD domain (and ideally the DC IP + a set of ' +
        'authorized credentials). e.g. "map corp.local via DC 10.0.0.10 as user recon".',
      );
    }
    const args = ['-d', domain, '-c', 'DCOnly'];
    if (user) args.push('-u', user);
    if (dcIp) args.push('-ns', dcIp);
    return {
      steps: [{
        title: `Collect AD data for ${domain} (DCOnly, light)`,
        target: domain,
        cli: 'bloodhound-python',
        args,
        type: 'native',
        note: 'Starts with -c DCOnly (talks to the DC only) — the lightest collection method. Ingest the JSON into BloodHound/Neo4j to view attack paths.',
      }],
      explanation:
        `I'll run the BloodHound Python collector against ${domain} using the DCOnly method first — the ` +
        `lightest-touch collection. The resulting JSON gets imported into the BloodHound UI (backed by ` +
        `Neo4j) to visualise attack paths. Credentials are passed as flags you supply; I won't invent them.`,
    };
  },

  nettacker: (text) => {
    const target = extractTarget(text);
    if (!target) {
      return clar('What should OWASP Nettacker scan? Give a host, IP, or URL — e.g. "recon 10.0.0.5".');
    }
    const host = scope.extractHost(target);
    return {
      steps: [{
        title: `Light recon of ${host} (port scan first)`,
        target: host,
        cli: 'nettacker',
        args: ['-i', host, '-m', 'port_scan', '-t', '50'],
        type: 'native',
        note: 'Starts with a single light module (port_scan) at low thread count. Add modules once the target is confirmed in scope.',
      }],
      explanation:
        `I'll start Nettacker against ${host} with just the port_scan module at a low thread count — a ` +
        `small first pass. We can layer on service/vuln modules afterwards, once scope is confirmed.`,
    };
  },

  'exploit-db': (text) => {
    // Local database search (searchsploit). No network target -> scope n/a.
    const terms = text
      .replace(/\b(search|find|look ?up|exploit[s]?|for|in|the|db|database|please)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!terms) {
      return clar('What should I search Exploit-DB for? e.g. "search vsftpd 2.3.4" or "wordpress 5.7 rce". You can also open the Exploit-DB website from the panel on the right.');
    }
    const args = terms.split(' ').filter(Boolean);
    return {
      steps: [{
        title: `Search Exploit-DB for "${terms}"`,
        target: null,
        cli: 'searchsploit',
        args,
        type: 'native',
        note: 'Local search of the Exploit-DB copy via searchsploit (no network target). If searchsploit isn\'t installed, use the Exploit-DB website link on the right.',
      }],
      explanation:
        `I'll query your local Exploit-DB mirror with \`searchsploit ${terms}\` to list matching public exploits/PoCs. ` +
        `This is a local database lookup — no target is scanned. If the tool isn't installed, the panel on the right ` +
        `links straight to exploit-db.com so you can search there instead.`,
    };
  },
};

/**
 * The AI operator. Turns plain English into a concrete plan for one agent.
 * ctx: { settings }
 */
function planCommands(agentId, plainEnglish, ctx = {}) {
  const planner = PLANNERS[agentId];
  if (!planner) {
    return { agentId, error: `No operator registered for agent "${agentId}".`, steps: [] };
  }
  const text = String(plainEnglish || '');
  const result = planner(text);
  return Object.assign({ agentId, needsClarification: false, steps: [] }, result);
}

/**
 * Attach a scope decision to each step that has a target.
 * Steps without a network target (hash audits, HIBP lookups) are marked n/a.
 */
function enforceScope(plan, settings = {}) {
  const allowlist = settings.allowlist || [];
  const steps = (plan.steps || []).map((step) => {
    if (!step.target) {
      return Object.assign({}, step, { scope: { allowed: true, category: 'no-target', reason: 'No network target.' } });
    }
    const decision = scope.checkScope(step.target, allowlist);
    return Object.assign({}, step, { scope: decision });
  });
  const blocked = steps.filter((s) => s.scope && s.scope.allowed === false);
  return Object.assign({}, plan, { steps, blocked: blocked.length > 0, blockedSteps: blocked });
}

/**
 * Resolve a concrete invocation for a step given the engine mode and the
 * detected tool path. Returns { cmd, args, cwd, display, willExecute, mode }.
 */
function buildInvocation(step, mode, detected = {}, settings = {}) {
  const info = detected[step.__agentId] || detected[step.id] || {};
  const executeForReal = !!settings.executeForReal;
  const willExecute = executeForReal && (mode === 'native' || mode === 'docker') &&
    (!step.scope || step.scope.allowed !== false);

  if (mode === 'docker') {
    const image = DOCKER_IMAGES[step.__agentId];
    const cmd = 'docker';
    const args = ['run', '--rm', image || step.cli, ...step.args];
    return { cmd, args, cwd: undefined, display: `${cmd} ${args.join(' ')}`, willExecute: willExecute && !!image, mode };
  }

  if (step.type === 'py') {
    // Script-style tool: `py <script> <args>` in the script's folder.
    const launcher = process.platform === 'win32' ? 'py' : 'python3';
    const script = info.path && info.path !== '(built-in)' ? info.path : '<script.py>';
    const cmd = launcher;
    const args = [script, ...step.args];
    return { cmd, args, cwd: info.cwd, display: `${cmd} ${args.map(String).join(' ')}`, willExecute, mode };
  }

  // native
  const bin = info.path && info.found ? info.path : step.cli;
  return { cmd: bin, args: step.args.slice(), cwd: info.cwd, display: `${bin} ${step.args.join(' ')}`, willExecute, mode };
}

/**
 * Execute one step with streaming + a long, configurable timeout.
 * On timeout: kills the child and resolves with { timedOut:true } and whatever
 * output was captured — never a null/hung result.
 *
 * @param {object} inv        from buildInvocation
 * @param {object} opts       { timeoutMs, onData(chunk,stream), spawn }
 * @returns {Promise<{code, stdout, stderr, timedOut, error}>}
 */
function runStep(inv, opts = {}) {
  const timeoutMs = opts.timeoutMs || 20 * 60 * 1000; // 20 min default
  const spawn = opts.spawn || cp.spawn;
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    let child;

    const finish = (code, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, error: error ? String(error.message || error) : null });
    };

    try {
      child = spawn(inv.cmd, inv.args, {
        env: childEnv(),
        cwd: inv.cwd,
        windowsHide: true,
        shell: false,
      });
    } catch (e) {
      return finish(1, e);
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch (_e) { /* ignore */ }
      // Resolve with partial output + a clear timed-out marker.
      finish(null, null);
    }, timeoutMs);

    if (child.stdout) {
      child.stdout.on('data', (d) => {
        const s = d.toString('utf8');
        stdout += s;
        if (opts.onData) opts.onData(s, 'stdout');
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (d) => {
        const s = d.toString('utf8');
        stderr += s;
        if (opts.onData) opts.onData(s, 'stderr');
      });
    }
    child.on('error', (e) => finish(1, e));
    child.on('close', (code) => finish(code));
  });
}

/**
 * Short natural-language explanation of a finished run, for the operator to
 * hand back to the user.
 */
function explainResult(step, result) {
  if (result.timedOut) {
    return `⏱ ${step.title} timed out at the configured limit. Showing partial output above — ` +
      `raise the scan timeout in Settings, or narrow the scope, then re-run.`;
  }
  if (result.error) {
    return `The step "${step.title}" could not start: ${result.error}. Check that the tool is installed ` +
      `and detected in the Toolbox, or switch engine mode.`;
  }
  if (result.code === 0) {
    return `${step.title} finished cleanly (exit 0). Review the output above; ask me to widen the scan or ` +
      `move to the next phase when ready.`;
  }
  return `${step.title} exited with code ${result.code}. That is often normal for these tools (e.g. ` +
    `"nothing found" is a non-zero code). Read the output above and tell me what to try next.`;
}

module.exports = {
  DOCKER_IMAGES,
  extractTarget,
  extractPath,
  planCommands,
  enforceScope,
  buildInvocation,
  runStep,
  explainResult,
  PLANNERS,
};
