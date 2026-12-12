'use strict';
const test = require('node:test');
const assert = require('node:assert');
const scope = require('../lib/scope');

test('extractHost handles urls, host:port, ipv6 brackets, bare hosts', () => {
  assert.equal(scope.extractHost('https://scanme.example.com/path?a=1'), 'scanme.example.com');
  assert.equal(scope.extractHost('http://10.0.0.5:8080/admin'), '10.0.0.5');
  assert.equal(scope.extractHost('example.com:443'), 'example.com');
  assert.equal(scope.extractHost('[::1]:9000'), '::1');
  assert.equal(scope.extractHost('EXAMPLE.COM'), 'example.com');
  assert.equal(scope.extractHost('  10.1.2.3  '), '10.1.2.3');
});

test('private/lab/loopback ranges are auto-allowed', () => {
  for (const t of ['10.0.0.5', '192.168.1.1', '172.16.5.4', '127.0.0.1', '169.254.10.10', 'localhost', 'box.local', 'dc01.lab', '::1', 'fe80::1']) {
    const d = scope.checkScope(t, []);
    assert.equal(d.allowed, true, `${t} should be auto-allowed`);
    assert.equal(d.category, 'private');
  }
});

test('public target blocked unless allowlisted', () => {
  const blocked = scope.checkScope('https://example.com', []);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.category, 'blocked');

  const allowed = scope.checkScope('https://example.com', ['example.com']);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.category, 'allowlisted');
});

test('allowlist supports wildcard/suffix entries', () => {
  assert.equal(scope.matchesAllowlist('app.example.com', ['*.example.com']), true);
  assert.equal(scope.matchesAllowlist('app.example.com', ['.example.com']), true);
  assert.equal(scope.matchesAllowlist('example.com', ['.example.com']), true);
  assert.equal(scope.matchesAllowlist('evil.com', ['.example.com']), false);
});

test('cidr matching is correct at boundaries', () => {
  assert.equal(scope.inCidr('172.16.0.0', '172.16.0.0/12'), true);
  assert.equal(scope.inCidr('172.31.255.255', '172.16.0.0/12'), true);
  assert.equal(scope.inCidr('172.32.0.1', '172.16.0.0/12'), false);
  assert.equal(scope.inCidr('11.0.0.1', '10.0.0.0/8'), false);
});

test('empty target is rejected', () => {
  const d = scope.checkScope('', []);
  assert.equal(d.allowed, false);
  assert.equal(d.category, 'empty');
});
