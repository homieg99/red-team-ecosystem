'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const store = require('../lib/store');

function tmpFile() {
  return path.join(os.tmpdir(), `rte_store_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
}

test('defaultState has all seven agents and safe defaults', () => {
  const s = store.defaultState();
  assert.equal(Object.keys(s.agents).length, 7);
  assert.equal(s.settings.executeForReal, false);
  assert.equal(s.settings.scanTimeoutMin, 20);
  assert.equal(s.settings.engineMode, 'learn');
});

test('new chat + add message auto-titles and persists', () => {
  const file = tmpFile();
  let s = store.defaultState();
  const { chat } = store.newChat(s, 'harvester');
  store.addMessage(s, 'harvester', chat.id, { role: 'user', text: 'gather emails for example.com' });
  store.save(file, s);

  const loaded = store.load(file);
  const c = loaded.agents.harvester.chats[0];
  assert.match(c.title, /gather emails/);
  assert.equal(c.messages.length, 1);
  fs.unlinkSync(file);
});

test('delete chat and clear agent', () => {
  let s = store.defaultState();
  const { chat: c1 } = store.newChat(s, 'jtr');
  const { chat: c2 } = store.newChat(s, 'jtr');
  assert.equal(s.agents.jtr.chats.length, 2);
  store.deleteChat(s, 'jtr', c1.id);
  assert.equal(s.agents.jtr.chats.length, 1);
  assert.equal(s.agents.jtr.activeChatId, c2.id);
  store.clearAgent(s, 'jtr');
  assert.equal(s.agents.jtr.chats.length, 0);
  assert.equal(s.agents.jtr.activeChatId, null);
});

test('memory scope: agent vs all', () => {
  let s = store.defaultState();
  const a = store.newChat(s, 'harvester').chat;
  store.addMessage(s, 'harvester', a.id, { role: 'user', text: 'recon example.com' });
  store.setSummary(s, 'harvester', a.id, 'Recon of example.com');
  const b = store.newChat(s, 'nettacker').chat;
  store.addMessage(s, 'nettacker', b.id, { role: 'user', text: 'scan 10.0.0.5' });
  store.setSummary(s, 'nettacker', b.id, 'Scan of 10.0.0.5');

  const justAgent = store.collectMemory(s, 'harvester', 'agent');
  assert.equal(justAgent.every((m) => m.agentId === 'harvester'), true);

  const all = store.collectMemory(s, 'harvester', 'all');
  const ids = new Set(all.map((m) => m.agentId));
  assert.ok(ids.has('harvester') && ids.has('nettacker'));
});

test('load of missing/corrupt file falls back to defaults', () => {
  const missing = store.load('/no/such/path.json');
  assert.equal(Object.keys(missing.agents).length, 7);

  const file = tmpFile();
  fs.writeFileSync(file, '{ not valid json');
  const corrupt = store.load(file);
  assert.equal(Object.keys(corrupt.agents).length, 7);
  fs.unlinkSync(file);
});

test('updateSettings merges without dropping keys', () => {
  let s = store.defaultState();
  store.updateSettings(s, { executeForReal: true, allowlist: ['example.com'] });
  assert.equal(s.settings.executeForReal, true);
  assert.deepEqual(s.settings.allowlist, ['example.com']);
  assert.equal(s.settings.scanTimeoutMin, 20); // untouched
});

// ---- assistant chats + master isolation (added) ----
test('assistant chats are isolated from cross-agent memory', () => {
  let s = store.defaultState();
  // master + an agent get assistant messages
  s = store.addAssistantMessage(s, 'master', { role: 'user', text: 'route me to recon' });
  s = store.addAssistantMessage(s, 'harvester', { role: 'user', text: 'what is OSINT' });
  // give harvester a real operator chat with a title so memory has something to find
  const nc = store.newChat(s, 'harvester', {});
  store.addMessage(s, 'harvester', nc.chat.id, { role: 'user', text: 'gather example.com' });
  const mem = store.collectMemory(s, 'harvester', 'all');
  // memory must never include master content, and assistant threads aren't agents
  assert.ok(!mem.some((m) => m.agentId === 'master'));
  assert.equal(store.assistantThread(s, 'master').length, 1);
  assert.equal(store.assistantThread(s, 'harvester').length, 1);
});

test('clearAssistant empties only that context', () => {
  let s = store.defaultState();
  s = store.addAssistantMessage(s, 'master', { role: 'user', text: 'hi' });
  s = store.addAssistantMessage(s, 'jtr', { role: 'user', text: 'hi' });
  s = store.clearAssistant(s, 'master');
  assert.equal(store.assistantThread(s, 'master').length, 0);
  assert.equal(store.assistantThread(s, 'jtr').length, 1);
});

test('exploit-db is a registered agent id', () => {
  assert.ok(store.AGENT_IDS.includes('exploit-db'));
  assert.ok(store.ASSISTANT_IDS.includes('master'));
  assert.ok(!store.AGENT_IDS.includes('master'));
});
