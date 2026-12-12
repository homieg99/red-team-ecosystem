'use strict';
/*
 * lib/store.js — State store (RED TEAM ECOSYSTEM)
 *
 * Holds settings + per-agent chat history and persists to a JSON file.
 * The disk path is supplied by the caller (main.js uses app.getPath),
 * so this module stays pure and unit-testable with a temp file.
 *
 * State shape:
 * {
 *   version: 1,
 *   settings: { engineMode, executeForReal, scanTimeoutMin, toolFolder, allowlist[], apiKey, model },
 *   agents: {
 *     <agentId>: { chats: [ { id, title, summary, memoryScope, messages:[{role,text,ts,meta}], createdAt, updatedAt } ], activeChatId }
 *   }
 * }
 */

const fs = require('fs');
const path = require('path');

const AGENT_IDS = [
  'attack-map', // MITRE ATT&CK heatmap
  'harvester', // theHarvester
  'cred-scan', // Leaked credential scanner (HIBP)
  'jtr', // John the Ripper
  'bloodhound', // BloodHound
  'nettacker', // OWASP Nettacker
  'exploit-db', // Exploit-DB / searchsploit
];

// Right-side "talk to the AI" chats live in a separate namespace, keyed by
// context. 'master' is included here but deliberately NOT in AGENT_IDS, so the
// master operator's conversation is never pulled into any agent's memory.
const ASSISTANT_IDS = [...AGENT_IDS, 'master'];

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function defaultSettings() {
  return {
    engineMode: 'learn', // 'learn' | 'native' | 'docker'
    executeForReal: false, // safety default OFF
    scanTimeoutMin: 20, // long default per spec
    toolFolder: '', // optional configurable tool folder
    allowlist: [], // authorized public targets
    apiKey: '', // optional LLM key for the AI operator (OpenAI or Anthropic)
    apiProvider: 'auto', // 'auto' | 'openai' | 'anthropic' — auto detects from key prefix
    model: '', // blank = provider default (gpt-4o for OpenAI, claude-sonnet-4-6 for Anthropic)
    hibpApiKey: '', // HIBP API key for the native Credential Scanner (agent #3)
  };
}

function emptyAgent() {
  return { chats: [], activeChatId: null };
}

function defaultState() {
  const agents = {};
  for (const id of AGENT_IDS) agents[id] = emptyAgent();
  const assistant = {};
  for (const id of ASSISTANT_IDS) assistant[id] = { messages: [] };
  return { version: 1, settings: defaultSettings(), agents, assistant };
}

function ensureShape(state) {
  const s = state && typeof state === 'object' ? state : {};
  s.version = 1;
  s.settings = Object.assign(defaultSettings(), s.settings || {});
  s.agents = s.agents || {};
  for (const id of AGENT_IDS) {
    if (!s.agents[id]) s.agents[id] = emptyAgent();
    if (!Array.isArray(s.agents[id].chats)) s.agents[id].chats = [];
    if (!('activeChatId' in s.agents[id])) s.agents[id].activeChatId = null;
  }
  s.assistant = s.assistant || {};
  for (const id of ASSISTANT_IDS) {
    if (!s.assistant[id] || !Array.isArray(s.assistant[id].messages)) s.assistant[id] = { messages: [] };
  }
  return s;
}

function load(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return ensureShape(JSON.parse(raw));
  } catch (_e) {
    return defaultState();
  }
}

function save(filePath, state) {
  const dir = path.dirname(filePath);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (_e) { /* ignore */ }
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(ensureShape(state), null, 2), 'utf8');
  fs.renameSync(tmp, filePath); // atomic-ish write
  return true;
}

// ---- Chat operations (mutate + return the state) ----

function newChat(state, agentId, { memoryScope = 'agent' } = {}) {
  const s = ensureShape(state);
  const agent = s.agents[agentId];
  if (!agent) throw new Error(`Unknown agent: ${agentId}`);
  const chat = {
    id: uid('chat'),
    title: 'New chat',
    summary: '',
    memoryScope, // 'agent' -> THIS AGENT ; 'all' -> ALL AGENTS (MEMORY)
    messages: [],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  agent.chats.unshift(chat);
  agent.activeChatId = chat.id;
  return { state: s, chat };
}

function getActiveChat(state, agentId) {
  const s = ensureShape(state);
  const agent = s.agents[agentId];
  if (!agent) return null;
  if (!agent.activeChatId && agent.chats.length === 0) {
    return newChat(s, agentId).chat;
  }
  if (!agent.activeChatId) {
    agent.activeChatId = agent.chats[0].id;
  }
  return agent.chats.find((c) => c.id === agent.activeChatId) || agent.chats[0];
}

function setActiveChat(state, agentId, chatId) {
  const s = ensureShape(state);
  const agent = s.agents[agentId];
  if (agent && agent.chats.some((c) => c.id === chatId)) {
    agent.activeChatId = chatId;
  }
  return s;
}

function addMessage(state, agentId, chatId, message) {
  const s = ensureShape(state);
  const agent = s.agents[agentId];
  if (!agent) throw new Error(`Unknown agent: ${agentId}`);
  const chat = agent.chats.find((c) => c.id === chatId);
  if (!chat) throw new Error(`Unknown chat: ${chatId}`);
  const msg = Object.assign({ role: 'user', text: '', ts: nowIso(), meta: null }, message);
  chat.messages.push(msg);
  chat.updatedAt = nowIso();
  // Auto-title from the first user message.
  if (chat.title === 'New chat' && msg.role === 'user' && msg.text) {
    chat.title = msg.text.slice(0, 48) + (msg.text.length > 48 ? '…' : '');
  }
  return { state: s, chat, message: msg };
}

function setSummary(state, agentId, chatId, summary) {
  const s = ensureShape(state);
  const chat = (s.agents[agentId]?.chats || []).find((c) => c.id === chatId);
  if (chat) {
    chat.summary = summary;
    chat.updatedAt = nowIso();
  }
  return s;
}

function deleteChat(state, agentId, chatId) {
  const s = ensureShape(state);
  const agent = s.agents[agentId];
  if (!agent) return s;
  agent.chats = agent.chats.filter((c) => c.id !== chatId);
  if (agent.activeChatId === chatId) {
    agent.activeChatId = agent.chats[0] ? agent.chats[0].id : null;
  }
  return s;
}

function clearAgent(state, agentId) {
  const s = ensureShape(state);
  if (s.agents[agentId]) {
    s.agents[agentId].chats = [];
    s.agents[agentId].activeChatId = null;
  }
  return s;
}

/**
 * Build the memory context handed to the AI operator.
 * scope 'agent' -> only this agent's chats; 'all' -> every agent's chats.
 * Returns a compact list of {agentId, title, summary}.
 */
function collectMemory(state, agentId, scope) {
  const s = ensureShape(state);
  const out = [];
  const ids = scope === 'all' ? Object.keys(s.agents) : [agentId];
  for (const id of ids) {
    for (const chat of s.agents[id].chats) {
      if (chat.summary || chat.title !== 'New chat') {
        out.push({ agentId: id, title: chat.title, summary: chat.summary });
      }
    }
  }
  return out;
}

// ---- Right-side "talk to the AI" assistant chats (per context) ----------
function assistantThread(state, ctxId) {
  const s = ensureShape(state);
  return (s.assistant[ctxId] && s.assistant[ctxId].messages) || [];
}

function addAssistantMessage(state, ctxId, message) {
  const s = ensureShape(state);
  if (!s.assistant[ctxId]) s.assistant[ctxId] = { messages: [] };
  s.assistant[ctxId].messages.push(Object.assign({ id: uid('am'), at: nowIso() }, message));
  return s;
}

function clearAssistant(state, ctxId) {
  const s = ensureShape(state);
  s.assistant[ctxId] = { messages: [] };
  return s;
}

function updateSettings(state, patch) {
  const s = ensureShape(state);
  s.settings = Object.assign({}, s.settings, patch || {});
  return s;
}

module.exports = {
  AGENT_IDS,
  ASSISTANT_IDS,
  defaultState,
  ensureShape,
  load,
  save,
  newChat,
  getActiveChat,
  setActiveChat,
  addMessage,
  setSummary,
  deleteChat,
  clearAgent,
  collectMemory,
  assistantThread,
  addAssistantMessage,
  clearAssistant,
  updateSettings,
  uid,
};
