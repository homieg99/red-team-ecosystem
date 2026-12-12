'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const hibp = require('../lib/hibp');

// A fake fetch driven by a route map: { 'url-substring': {status, body} }
function fakeFetch(routes) {
  return async (url) => {
    for (const key of Object.keys(routes)) {
      if (url.includes(key)) {
        const r = routes[key];
        return {
          ok: r.status >= 200 && r.status < 300,
          status: r.status,
          json: async () => r.body,
        };
      }
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
}

test('riskLevel tiers by breach count', () => {
  assert.equal(hibp.riskLevel(1), 'LOW');
  assert.equal(hibp.riskLevel(2), 'MEDIUM');
  assert.equal(hibp.riskLevel(3), 'MEDIUM');
  assert.equal(hibp.riskLevel(4), 'HIGH');
  assert.equal(hibp.riskLevel(9), 'HIGH');
});

test('daysSince and ageLabel', () => {
  const today = new Date('2026-01-31T00:00:00Z');
  assert.equal(hibp.daysSince('2026-01-01', today), 30);
  assert.equal(hibp.daysSince(null, today), null);
  assert.equal(hibp.daysSince('not-a-date', today), null);
  assert.equal(hibp.ageLabel(30), '30d ago');
  assert.equal(hibp.ageLabel(365), '1y ago');
  assert.equal(hibp.ageLabel(400), '1y 1m ago');
  assert.equal(hibp.ageLabel(null), '---');
});

test('buildFindings maps local parts to emails with risk', () => {
  const data = { alice: ['A', 'B', 'C', 'D'], bob: ['A'] };
  const f = hibp.buildFindings(data, 'corp.com');
  const alice = f.find((x) => x.email === 'alice@corp.com');
  const bob = f.find((x) => x.email === 'bob@corp.com');
  assert.equal(alice.count, 4);
  assert.equal(alice.risk, 'HIGH');
  assert.equal(bob.risk, 'LOW');
});

test('attachDates picks the most recent breach date', () => {
  const findings = hibp.buildFindings({ alice: ['Old', 'New'] }, 'corp.com');
  hibp.attachDates(findings, { Old: '2015-01-01', New: '2022-06-30' }, new Date('2023-06-30'));
  assert.equal(findings[0].breachDate, '2022-06-30');
  assert.equal(findings[0].days, 365);
});

test('computeMetrics summarizes findings', () => {
  const findings = hibp.buildFindings({ a: ['A', 'B', 'C', 'D'], b: ['A', 'B'], c: ['A'] }, 'x.com');
  hibp.attachDates(findings, { A: '2020-01-01', B: '2021-01-01', C: '2022-01-01', D: '2023-01-01' }, new Date('2024-01-01'));
  const m = hibp.computeMetrics(findings);
  assert.equal(m.total, 3);
  assert.equal(m.high, 1);
  assert.equal(m.medium, 1);
  assert.equal(m.uniqueBreaches, 4);
  assert.notEqual(m.newestLabel, '---');
});

test('scanDomain end-to-end with fake fetch, streams progress', async () => {
  const routes = {
    '/breacheddomain/': { status: 200, body: { alice: ['LinkedIn', 'Adobe', 'Canva', 'Dropbox'], bob: ['Adobe'] } },
    '/breach/LinkedIn': { status: 200, body: { BreachDate: '2012-05-05' } },
    '/breach/Adobe': { status: 200, body: { BreachDate: '2013-10-04' } },
    '/breach/Canva': { status: 200, body: { BreachDate: '2019-05-24' } },
    '/breach/Dropbox': { status: 200, body: { BreachDate: '2012-07-01' } },
  };
  const progress = [];
  const out = await hibp.scanDomain({
    apiKey: 'k', domain: 'corp.com', fetchImpl: fakeFetch(routes),
    onProgress: (p, m) => progress.push([p, m]), today: new Date('2020-05-24'),
  });
  assert.equal(out.ok, true);
  assert.equal(out.findings.length, 2);
  const alice = out.findings.find((f) => f.email === 'alice@corp.com');
  assert.equal(alice.risk, 'HIGH');
  assert.equal(alice.breachDate, '2019-05-24'); // most recent of her four
  assert.equal(out.metrics.uniqueBreaches, 4);
  assert.equal(progress[progress.length - 1][0], 100);
});

test('scanDomain treats 404 as no breached accounts', async () => {
  const out = await hibp.scanDomain({
    apiKey: 'k', domain: 'clean.com', fetchImpl: fakeFetch({ '/breacheddomain/': { status: 404, body: {} } }),
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.findings, []);
  assert.equal(out.metrics.total, 0);
});

test('scanDomain surfaces 401 and 403 with friendly messages', async () => {
  const bad = await hibp.scanDomain({
    apiKey: 'k', domain: 'x.com', fetchImpl: fakeFetch({ '/breacheddomain/': { status: 401, body: {} } }),
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Invalid HIBP API key/);

  const denied = await hibp.scanDomain({
    apiKey: 'k', domain: 'x.com', fetchImpl: fakeFetch({ '/breacheddomain/': { status: 403, body: {} } }),
  });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /Pwned 2/);
});

test('scanDomain requires apiKey and domain', async () => {
  const r = await hibp.scanDomain({ apiKey: '', domain: 'x.com', fetchImpl: fakeFetch({}) });
  assert.equal(r.ok, false);
  assert.match(r.error, /API key and a domain/);
});

test('viewFindings filters, searches, and sorts', () => {
  const findings = hibp.buildFindings({ a: ['A', 'B', 'C', 'D'], b: ['A', 'B'], c: ['A'] }, 'x.com');
  const high = hibp.viewFindings(findings, { filter: 'HIGH' });
  assert.equal(high.length, 1);
  const searched = hibp.viewFindings(findings, { query: 'b@' });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].email, 'b@x.com');
  const byCount = hibp.viewFindings(findings, { sortCol: 'count', sortRev: true });
  assert.equal(byCount[0].count, 4);
});

test('toCsv escapes and includes all rows', () => {
  const findings = hibp.buildFindings({ alice: ['A,B', 'C'] }, 'x.com');
  hibp.attachDates(findings, { 'A,B': '2020-01-01', C: '2021-01-01' }, new Date('2022-01-01'));
  const csv = hibp.toCsv(findings);
  const lines = csv.split('\r\n');
  assert.match(lines[0], /^Email,Breach Count/);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"A,B; C"/); // breach names joined + quoted due to comma
});
