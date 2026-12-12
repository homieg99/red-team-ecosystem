'use strict';
/*
 * main.js — Electron main process (RED TEAM ECOSYSTEM)
 *
 * Owns the window + all IPC. Business logic lives in lib/ (unit-tested).
 * State is loaded once and persisted to userData on every mutation.
 */

const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const https = require('https');
const fs = require('fs');

const store = require('./lib/store');
const tools = require('./lib/tools');
const engine = require('./lib/engine');
const scope = require('./lib/scope');
const hibp = require('./lib/hibp');

let mainWindow = null;
let splashWindow = null;
let STATE = null;
let STATE_PATH = null;
const SPLASH_MIN_MS = 2600; // keep the banner up at least this long

function persist() {
  try { store.save(STATE_PATH, STATE); } catch (e) { console.error('persist failed', e); }
}

function detectOpts() {
  return {
    platform: process.platform,
    toolFolder: STATE.settings.toolFolder || '',
  };
}

// ---- Optional LLM operator (only used if an API key is set) --------------
// Supports BOTH OpenAI and Anthropic (Claude). The provider is chosen from the
// explicit setting, or auto-detected from the key prefix: sk-ant-... = Claude,
// anything else starting sk-... = OpenAI.
function detectProvider() {
  const explicit = (STATE.settings.apiProvider || '').toLowerCase();
  if (explicit === 'openai' || explicit === 'anthropic') return explicit;
  const key = STATE.settings.apiKey || '';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('sk-')) return 'openai';
  return 'anthropic'; // default
}

function defaultModelFor(provider) {
  return provider === 'openai' ? 'gpt-4o' : 'claude-sonnet-4-6';
}

function llmComplete(system, user) {
  return new Promise((resolve) => {
    const key = STATE.settings.apiKey;
    if (!key) return resolve(null);
    const provider = detectProvider();
    const model = STATE.settings.model || defaultModelFor(provider);

    let hostname;
    let path;
    let headers;
    let body;

    if (provider === 'openai') {
      hostname = 'api.openai.com';
      path = '/v1/chat/completions';
      body = JSON.stringify({
        model,
        max_tokens: 700,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      });
      headers = {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        'content-length': Buffer.byteLength(body),
      };
    } else {
      hostname = 'api.anthropic.com';
      path = '/v1/messages';
      body = JSON.stringify({
        model,
        max_tokens: 700,
        system,
        messages: [{ role: 'user', content: user }],
      });
      headers = {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-length': Buffer.byteLength(body),
      };
    }

    const req = https.request({ hostname, path, method: 'POST', headers }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          let text = null;
          if (provider === 'openai') {
            text = ((j.choices || [])[0] || {}).message
              ? j.choices[0].message.content
              : null;
          } else {
            text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
          }
          resolve(text || null);
        } catch (_e) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.write(body);
    req.end();
  });
}

function createSplash() {
  splashWindow = new BrowserWindow({
    width: 620,
    height: 300,
    frame: false,
    transparent: false,
    backgroundColor: '#0a0203',
    resizable: false,
    center: true,
    alwaysOnTop: true,
    show: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splashWindow.removeMenu();
  splashWindow.loadFile(path.join(__dirname, 'renderer', 'splash.html'));
  splashWindow.on('closed', () => { splashWindow = null; });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#140506',
    icon: path.join(__dirname, 'build', 'icon.png'),
    title: 'Red Team Ecosystem',
    show: false, // shown after load, once the splash has had its moment
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.removeMenu();
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });

  const splashStart = Date.now();
  const reveal = () => {
    const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - splashStart));
    setTimeout(() => {
      if (splashWindow) splashWindow.close();
      if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
    }, wait);
  };
  mainWindow.webContents.once('did-finish-load', reveal);
}

app.whenReady().then(() => {
  STATE_PATH = path.join(app.getPath('userData'), 'red-team-state.json');
  STATE = store.load(STATE_PATH);
  createSplash();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---- IPC: state & settings ----
ipcMain.handle('state:get', () => STATE);

ipcMain.handle('settings:update', (_e, patch) => {
  store.updateSettings(STATE, patch);
  persist();
  return STATE.settings;
});

ipcMain.handle('tools:detect', () => tools.detectAll(detectOpts()));

ipcMain.handle('scope:check', (_e, target) => scope.checkScope(target, STATE.settings.allowlist || []));

// ---- IPC: chats ----
ipcMain.handle('chat:new', (_e, agentId, opts) => {
  const { chat } = store.newChat(STATE, agentId, opts || {});
  persist();
  return { chat, agent: STATE.agents[agentId] };
});

ipcMain.handle('chat:setActive', (_e, agentId, chatId) => {
  store.setActiveChat(STATE, agentId, chatId);
  persist();
  return STATE.agents[agentId];
});

ipcMain.handle('chat:delete', (_e, agentId, chatId) => {
  store.deleteChat(STATE, agentId, chatId);
  persist();
  return STATE.agents[agentId];
});

ipcMain.handle('agent:clear', (_e, agentId) => {
  store.clearAgent(STATE, agentId);
  persist();
  return STATE.agents[agentId];
});

ipcMain.handle('chat:addMessage', (_e, agentId, chatId, message) => {
  const { message: saved } = store.addMessage(STATE, agentId, chatId, message);
  persist();
  return { agent: STATE.agents[agentId], message: saved };
});

ipcMain.handle('chat:setMemoryScope', (_e, agentId, chatId, memoryScope) => {
  const chat = (STATE.agents[agentId]?.chats || []).find((c) => c.id === chatId);
  if (chat) { chat.memoryScope = memoryScope === 'all' ? 'all' : 'agent'; persist(); }
  return STATE.agents[agentId];
});

// Make an AI (or heuristic) summary of a chat.
ipcMain.handle('summary:make', async (_e, agentId, chatId) => {
  const chat = (STATE.agents[agentId]?.chats || []).find((c) => c.id === chatId);
  if (!chat) return null;
  const transcript = chat.messages.map((m) => `${m.role}: ${m.text}`).join('\n').slice(0, 4000);
  let summary = await llmComplete(
    'You summarize a red-team tool session in one concise sentence. Output only the sentence.',
    `Summarize this ${tools.TOOL_REGISTRY[agentId]?.displayTag || agentId} session:\n${transcript}`,
  );
  if (!summary) {
    // Heuristic fallback.
    const firstUser = chat.messages.find((m) => m.role === 'user');
    summary = firstUser ? `${tools.TOOL_REGISTRY[agentId]?.displayTag || agentId}: ${firstUser.text.slice(0, 80)}` : 'Empty session';
  }
  store.setSummary(STATE, agentId, chatId, summary.trim());
  persist();
  return summary.trim();
});

// ---- IPC: operator plan ----
ipcMain.handle('operator:plan', async (_e, agentId, chatId, text) => {
  // Persist the user's message.
  store.addMessage(STATE, agentId, chatId, { role: 'user', text });

  let plan = engine.planCommands(agentId, text, { settings: STATE.settings });
  plan = engine.enforceScope(plan, STATE.settings);

  // Optionally enrich the explanation with the LLM operator.
  if (STATE.settings.apiKey && !plan.needsClarification && plan.steps.length) {
    const chat = (STATE.agents[agentId]?.chats || []).find((c) => c.id === chatId);
    const memScope = chat && chat.memoryScope === 'all' ? 'all' : 'agent';
    const memory = store.collectMemory(STATE, agentId, memScope)
      .map((m) => `- [${m.agentId}] ${m.title}: ${m.summary}`).join('\n');
    const cmds = plan.steps.map((s) => `${s.cli} ${s.args.join(' ')}`).join('\n');
    const enriched = await llmComplete(
      'You are a careful red-team operator for authorized testing only. Explain, in 2-3 sentences, ' +
      'what the following command does and why starting small is sensible. Do not add new commands.',
      `Agent: ${tools.TOOL_REGISTRY[agentId]?.displayTag}\nUser asked: ${text}\n` +
      (memory ? `Relevant memory (${memScope}):\n${memory}\n` : '') +
      `Planned:\n${cmds}`,
    );
    if (enriched) plan.explanation = enriched.trim();
  }

  // Persist the operator's plan as an assistant message.
  store.addMessage(STATE, agentId, chatId, {
    role: 'assistant',
    text: plan.needsClarification ? plan.question : plan.explanation || 'Plan ready.',
    meta: { kind: 'plan', plan },
  });
  persist();
  return { plan, agent: STATE.agents[agentId] };
});

// ---- IPC: operator run (streamed) ----
ipcMain.handle('operator:run', async (_e, agentId, chatId, step) => {
  const detected = tools.detectAll(detectOpts());
  const s = Object.assign({}, step, { __agentId: agentId });
  const inv = engine.buildInvocation(s, STATE.settings.engineMode, detected, STATE.settings);

  // Guard: refuse to actually execute unless everything lines up.
  if (!inv.willExecute) {
    const reason = STATE.settings.engineMode === 'learn'
      ? 'Learn mode: showing the command only (no execution).'
      : (!STATE.settings.executeForReal
        ? 'Execute-for-real is OFF: showing the command only.'
        : (s.scope && s.scope.allowed === false
          ? `Blocked by scope guard: ${s.scope.reason}`
          : 'Tool not detected or not runnable in this mode.'));
    const text = `» ${inv.display}\n\n${reason}`;
    store.addMessage(STATE, agentId, chatId, { role: 'assistant', text, meta: { kind: 'dryrun', inv } });
    persist();
    return { executed: false, reason, inv, explanation: reason };
  }

  const timeoutMs = (STATE.settings.scanTimeoutMin || 20) * 60 * 1000;
  const wc = mainWindow && mainWindow.webContents;
  if (wc) wc.send('run:start', { agentId, chatId, display: inv.display });

  const result = await engine.runStep(inv, {
    timeoutMs,
    onData: (chunk, streamName) => {
      if (wc) wc.send('run:data', { agentId, chatId, chunk, stream: streamName });
    },
  });

  const explanation = engine.explainResult(step, result);
  const combined = (result.stdout || '') + (result.stderr ? `\n${result.stderr}` : '');
  const outText = `» ${inv.display}\n\n${combined}`.trim() +
    (result.timedOut ? '\n\n⏱ timed out — partial output shown above.' : '');

  store.addMessage(STATE, agentId, chatId, { role: 'assistant', text: outText, meta: { kind: 'output', result } });
  store.addMessage(STATE, agentId, chatId, { role: 'assistant', text: explanation, meta: { kind: 'explain' } });
  persist();
  if (wc) wc.send('run:end', { agentId, chatId, timedOut: result.timedOut, code: result.code });

  return { executed: true, result, explanation, inv };
});

ipcMain.handle('open:external', (_e, url) => shell.openExternal(url));

// ---- Right-side "talk to the AI" assistant chats -------------------------
const CTX_DESC = {
  'attack-map': 'the MITRE ATT&CK Heatmap agent — an educational explorer of adversary tactics and techniques (TTPs)',
  harvester: 'the theHarvester agent — passive OSINT for emails, subdomains, and hosts',
  'cred-scan': 'the Leaked Credential Scanner — HIBP domain breach search',
  jtr: 'the John the Ripper agent — password-hash auditing on authorized/own hashes only',
  bloodhound: 'the BloodHound agent — Active Directory attack-path mapping',
  nettacker: 'the OWASP Nettacker agent — automated recon and vulnerability scanning',
  'exploit-db': 'the Exploit-DB agent — finding public exploits/PoCs via searchsploit and exploit-db.com',
  master: 'the Master Operator — you greet the pilot, explain the ecosystem, and route them to the right agent; you never run commands, and this conversation is private to the Master Operator (no other agent can see it)',
};

function assistantSystem(ctxId) {
  const who = CTX_DESC[ctxId] || 'a red-team agent';
  return (
    `You are the AI assistant for ${who}, inside the Red Team Ecosystem — a desktop app for AUTHORIZED ` +
    `security testing and research ONLY. Give concise, practical, defensive-minded guidance: explain concepts, ` +
    `suggest example commands/flags, and help interpret output. You do NOT execute anything yourself — the ` +
    `operator runs commands behind scope and authorization guards. Keep answers short and useful, and never ` +
    `help target systems the user isn't authorized to test.`
  );
}

function assistantFallback(ctxId, text) {
  const who = CTX_DESC[ctxId] || 'this agent';
  return (
    `No AI API key is set, so the live AI isn't available here yet — add your OpenAI or Claude key in Settings ⚙️ to chat.\n\n` +
    `In the meantime: this is ${who}. ` +
    (ctxId === 'master'
      ? 'Use the agent cards to jump into a tool.'
      : ctxId === 'cred-scan'
        ? 'Enter a HIBP key + domain in the panel and hit Run scan.'
        : 'Type what you want in the operator (center) and I\'ll plan the command.')
  );
}

ipcMain.handle('assistant:get', (_e, ctxId) => store.assistantThread(STATE, ctxId));

ipcMain.handle('assistant:clear', (_e, ctxId) => {
  STATE = store.clearAssistant(STATE, ctxId);
  persist();
  return { ok: true, thread: store.assistantThread(STATE, ctxId) };
});

ipcMain.handle('assistant:send', async (_e, ctxId, text) => {
  const t = String(text || '').trim();
  if (!t) return { ok: false, error: 'empty' };
  STATE = store.addAssistantMessage(STATE, ctxId, { role: 'user', text: t });
  persist();
  const priorTurns = store.assistantThread(STATE, ctxId)
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'User' : 'AI'}: ${m.text}`)
    .join('\n');
  let reply = await llmComplete(assistantSystem(ctxId), `${priorTurns}\nAI:`);
  if (!reply) reply = assistantFallback(ctxId, t);
  STATE = store.addAssistantMessage(STATE, ctxId, { role: 'assistant', text: reply });
  persist();
  return { ok: true, thread: store.assistantThread(STATE, ctxId) };
});
// Runs headless in the main process (no Python, no separate window). Uses the
// saved key from Settings unless a per-scan override is supplied.
ipcMain.handle('hibp:scan', async (_e, opts) => {
  const override = opts || {};
  const apiKey = (override.apiKey && override.apiKey.trim()) || STATE.settings.hibpApiKey || '';
  const domain = (override.domain || '').trim();
  const wc = mainWindow && mainWindow.webContents;
  const onProgress = (pct, message) => {
    if (wc && !wc.isDestroyed()) wc.send('hibp:progress', { pct, message });
  };
  if (!apiKey) return { ok: false, error: 'No HIBP API key. Add one in Settings or paste a per-scan override.' };
  if (!domain) return { ok: false, error: 'Enter a domain to scan.' };
  try {
    return await hibp.scanDomain({ apiKey, domain, fetchImpl: fetch, onProgress });
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

// Export the current findings to CSV via a native save dialog (like the original).
ipcMain.handle('hibp:exportCsv', async (_e, findings, domain) => {
  const rows = Array.isArray(findings) ? findings : [];
  if (!rows.length) return { ok: false, error: 'Nothing to export — run a scan first.' };
  const today = new Date().toISOString().slice(0, 10);
  const res = await dialog.showSaveDialog(mainWindow, {
    defaultPath: `hibp_scan_${(domain || 'domain').replace(/[^\w.-]/g, '_')}_${today}.csv`,
    filters: [{ name: 'CSV files', extensions: ['csv'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
    fs.writeFileSync(res.filePath, hibp.toCsv(rows), 'utf8');
    return { ok: true, path: res.filePath };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});
