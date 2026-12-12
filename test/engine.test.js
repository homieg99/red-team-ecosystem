'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const engine = require('../lib/engine');

test('extractTarget prefers url, then ip, then domain', () => {
  assert.equal(engine.extractTarget('scan https://a.example.com/x'), 'https://a.example.com/x');
  assert.equal(engine.extractTarget('probe 10.0.0.5 now'), '10.0.0.5');
  assert.equal(engine.extractTarget('emails for example.com please'), 'example.com');
  assert.equal(engine.extractTarget('no target here'), null);
});

test('harvester planner starts small and needs a domain', () => {
  const noDomain = engine.planCommands('harvester', 'gather some emails');
  assert.equal(noDomain.needsClarification, true);

  const plan = engine.planCommands('harvester', 'gather emails for example.com');
  assert.equal(plan.steps.length, 1);
  assert.deepEqual(plan.steps[0].args, ['-d', 'example.com', '-b', 'duckduckgo', '-l', '100']);
});

test('jtr planner requires a hash file and defaults to a small pass', () => {
  const q = engine.planCommands('jtr', 'crack some hashes');
  assert.equal(q.needsClarification, true);

  const show = engine.planCommands('jtr', 'show cracked in "C:/h/ntlm.txt"');
  assert.ok(show.steps[0].args.includes('--show'));

  const audit = engine.planCommands('jtr', 'audit /tmp/hashes.txt');
  assert.ok(audit.steps[0].args.includes('/tmp/hashes.txt'));
});

test('nettacker planner uses a single light module first', () => {
  const plan = engine.planCommands('nettacker', 'recon 10.0.0.5');
  assert.deepEqual(plan.steps[0].args, ['-i', '10.0.0.5', '-m', 'port_scan', '-t', '50']);
});

test('attack-map is builtin with no steps', () => {
  const plan = engine.planCommands('attack-map', 'show credential access');
  assert.equal(plan.builtin, true);
  assert.equal(plan.steps.length, 0);
});

test('bloodhound uses the AD domain for -d and the IP for -ns', () => {
  const plan = engine.planCommands('bloodhound', 'map corp.local via DC 10.0.0.10 as user recon');
  const args = plan.steps[0].args;
  const dIdx = args.indexOf('-d');
  const nsIdx = args.indexOf('-ns');
  assert.equal(args[dIdx + 1], 'corp.local'); // domain, not the IP
  assert.equal(args[nsIdx + 1], '10.0.0.10');
  assert.ok(args.includes('-u') && args[args.indexOf('-u') + 1] === 'recon');
  assert.equal(plan.steps[0].target, 'corp.local');
});

test('bloodhound asks for a domain when only an IP is given', () => {
  const q = engine.planCommands('bloodhound', 'collect from 10.0.0.10');
  assert.equal(q.needsClarification, true);
});

test('enforceScope blocks public non-allowlisted targets', () => {
  const plan = engine.planCommands('nettacker', 'recon example.com');
  const guarded = engine.enforceScope(plan, { allowlist: [] });
  assert.equal(guarded.blocked, true);
  assert.equal(guarded.steps[0].scope.allowed, false);

  const ok = engine.enforceScope(plan, { allowlist: ['example.com'] });
  assert.equal(ok.blocked, false);
  assert.equal(ok.steps[0].scope.allowed, true);
});

test('enforceScope auto-allows private targets', () => {
  const plan = engine.planCommands('nettacker', 'recon 10.0.0.5');
  const guarded = engine.enforceScope(plan, { allowlist: [] });
  assert.equal(guarded.blocked, false);
  assert.equal(guarded.steps[0].scope.category, 'private');
});

test('buildInvocation only executes when executeForReal + native/docker + in-scope', () => {
  const plan = engine.enforceScope(engine.planCommands('nettacker', 'recon 10.0.0.5'), { allowlist: [] });
  const step = Object.assign({}, plan.steps[0], { __agentId: 'nettacker' });
  const detected = { nettacker: { found: true, path: '/usr/local/bin/nettacker' } };

  const learn = engine.buildInvocation(step, 'learn', detected, { executeForReal: true });
  assert.equal(learn.willExecute, false); // learn never executes

  const dryNative = engine.buildInvocation(step, 'native', detected, { executeForReal: false });
  assert.equal(dryNative.willExecute, false); // toggle off

  const realNative = engine.buildInvocation(step, 'native', detected, { executeForReal: true });
  assert.equal(realNative.willExecute, true);
  assert.equal(realNative.cmd, '/usr/local/bin/nettacker');

  const docker = engine.buildInvocation(step, 'docker', detected, { executeForReal: true });
  assert.equal(docker.cmd, 'docker');
  assert.ok(docker.args.includes('owasp/nettacker'));
});

test('buildInvocation blocks a real run when scope denied', () => {
  const plan = engine.enforceScope(engine.planCommands('nettacker', 'recon example.com'), { allowlist: [] });
  const step = Object.assign({}, plan.steps[0], { __agentId: 'nettacker' });
  const detected = { nettacker: { found: true, path: '/x/nettacker' } };
  const inv = engine.buildInvocation(step, 'native', detected, { executeForReal: true });
  assert.equal(inv.willExecute, false);
});

test('runStep returns partial output + timedOut on timeout', async () => {
  // Fake spawn: emits one stdout chunk then never closes.
  function fakeSpawn() {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { /* simulate kill; do not emit close */ };
    setImmediate(() => child.stdout.emit('data', Buffer.from('partial line\n')));
    return child;
  }
  const res = await engine.runStep({ cmd: 'x', args: [] }, { timeoutMs: 40, spawn: fakeSpawn });
  assert.equal(res.timedOut, true);
  assert.equal(res.code, null);
  assert.match(res.stdout, /partial line/);
});

test('runStep resolves with exit code on clean close', async () => {
  function fakeSpawn() {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', Buffer.from('done\n'));
      child.emit('close', 0);
    });
    return child;
  }
  const res = await engine.runStep({ cmd: 'x', args: [] }, { timeoutMs: 1000, spawn: fakeSpawn });
  assert.equal(res.timedOut, false);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /done/);
});

test('explainResult wording for timeout vs clean', () => {
  assert.match(engine.explainResult({ title: 'X' }, { timedOut: true }), /timed out/i);
  assert.match(engine.explainResult({ title: 'X' }, { code: 0 }), /cleanly/i);
});

// ---- exploit-db planner (added) ----
test('exploit-db plans a searchsploit query with no network target', () => {
  const plan = engine.planCommands('exploit-db', 'search vsftpd 2.3.4');
  assert.equal(plan.steps[0].cli, 'searchsploit');
  assert.deepEqual(plan.steps[0].args, ['vsftpd', '2.3.4']);
  assert.equal(plan.steps[0].target, null);
});

test('exploit-db asks what to search when empty', () => {
  const q = engine.planCommands('exploit-db', 'search exploit db');
  assert.equal(q.needsClarification, true);
});
