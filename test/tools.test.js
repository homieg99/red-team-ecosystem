'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const tools = require('../lib/tools');

test('registry keeps stable ids mapped to display tag and cli', () => {
  assert.equal(tools.TOOL_REGISTRY.jtr.cli, 'john');
  assert.equal(tools.TOOL_REGISTRY.jtr.displayTag, 'John the Ripper');
  assert.equal(tools.TOOL_REGISTRY.harvester.cli, 'theHarvester');
  assert.equal(Object.keys(tools.TOOL_REGISTRY).length, 7);
});

test('childEnv forces UTF-8', () => {
  const env = tools.childEnv();
  assert.equal(env.PYTHONIOENCODING, 'utf-8');
  assert.equal(env.PYTHONUTF8, '1');
});

test('builtin tool is always found without a runner', () => {
  const r = tools.detectTool(tools.TOOL_REGISTRY['attack-map'], { runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.equal(r.found, true);
  assert.equal(r.method, 'builtin');
});

test('detects via where/which first', () => {
  const runner = (cmd, args) => {
    if ((cmd === 'where' || cmd === 'which')) return { status: 0, stdout: '/usr/bin/john\n', stderr: '' };
    return { status: 1, stdout: '', stderr: '' };
  };
  const r = tools.detectTool(tools.TOOL_REGISTRY.jtr, { platform: 'linux', runner });
  assert.equal(r.found, true);
  assert.equal(r.method, 'which');
  assert.equal(r.path, '/usr/bin/john');
});

test('falls back to python scripts dir when PATH lookup misses', () => {
  // Create a fake Scripts dir with a theHarvester binary.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scripts_'));
  fs.writeFileSync(path.join(dir, 'theHarvester'), '#!/bin/sh\n');
  const runner = (cmd, args) => {
    if (cmd === 'which' || cmd === 'where') return { status: 1, stdout: '', stderr: '' };
    if ((cmd === 'python3' || cmd === 'python' || cmd === 'py') && args[0] === '-c') {
      return { status: 0, stdout: dir + '\n', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: '' };
  };
  const r = tools.detectTool(tools.TOOL_REGISTRY.harvester, { platform: 'linux', runner });
  assert.equal(r.found, true);
  assert.equal(r.method, 'python-scripts');
  assert.equal(r.path, path.join(dir, 'theHarvester'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('GOPATH and GOBIN are queried separately', () => {
  const calls = [];
  const runner = (cmd, args) => {
    if (cmd === 'go' && args[0] === 'env') {
      calls.push(args[1]);
      return { status: 0, stdout: '', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: '' };
  };
  // Use a spec with goBin enabled.
  const spec = Object.assign({}, tools.TOOL_REGISTRY.jtr, { goBin: true });
  tools.detectTool(spec, { platform: 'linux', runner });
  assert.deepEqual(calls, ['GOPATH', 'GOBIN']);
});

test('py script-style tool resolves via tool folder + sets cwd', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pytool_'));
  fs.writeFileSync(path.join(dir, 'my_tool.py'), 'print("ok")');
  const spec = { id: 'demo-py', displayTag: 'Demo', cli: null, type: 'py', scriptFiles: ['my_tool.py'], install: {} };
  const r = tools.detectTool(spec, { platform: 'win32', toolFolder: dir, runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.equal(r.found, true);
  assert.equal(r.type, 'py');
  assert.equal(r.cwd, dir);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('cred-scan is a native builtin (no external tool required)', () => {
  const r = tools.detectTool(tools.TOOL_REGISTRY['cred-scan'], { platform: 'win32' });
  assert.equal(r.type, 'builtin');
  assert.equal(r.found, true);
});

test('configurable settings folder is the last-resort finder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolfolder_'));
  fs.writeFileSync(path.join(dir, 'john.exe'), 'x');
  const runner = () => ({ status: 1, stdout: '', stderr: '' }); // everything else misses
  const r = tools.detectTool(tools.TOOL_REGISTRY.jtr, { platform: 'win32', toolFolder: dir, runner });
  assert.equal(r.found, true);
  assert.equal(r.method, 'settings-folder');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('unfound tool returns found:false with a tried[] trail', () => {
  const r = tools.detectTool(tools.TOOL_REGISTRY.nettacker, { platform: 'linux', runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.equal(r.found, false);
  assert.ok(Array.isArray(r.tried) && r.tried.length > 0);
});

test('exploit-db detects searchsploit natively (or reports not-found cleanly)', () => {
  const r = tools.detectTool(tools.TOOL_REGISTRY['exploit-db'], { platform: 'linux', runner: () => ({ status: 1, stdout: '', stderr: '' }) });
  assert.equal(r.type, 'native');
  assert.equal(r.cli, 'searchsploit');
  assert.equal(typeof r.found, 'boolean');
});
