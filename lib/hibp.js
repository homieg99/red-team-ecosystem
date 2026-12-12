'use strict';

/**
 * lib/hibp.js — native re-implementation of the user's HIBP Domain Credential
 * Scanner. Pure logic + an injectable fetch so it runs headless inside the
 * Electron main process (no Tkinter window, no Python). Mirrors the original:
 *   1. GET /breacheddomain/{domain}  -> { local-part: [breach names] }
 *   2. GET /breach/{name}            -> { BreachDate: 'YYYY-MM-DD', ... }
 *   3. risk tiers, most-recent breach date, days-ago, summary metrics.
 *
 * The HTTP layer is injected (fetchImpl) so it is fully unit-testable and so
 * main.js can pass Node's global fetch. Nothing here touches Electron or disk.
 */

const HIBP_BASE = 'https://haveibeenpwned.com/api/v3';
const USER_AGENT = 'RedTeamEcosystem-CredScanner/1.0';

function riskLevel(count) {
  if (count >= 4) return 'HIGH';
  if (count >= 2) return 'MEDIUM';
  return 'LOW';
}

function daysSince(dateStr, today = new Date()) {
  if (!dateStr) return null;
  const d = new Date(String(dateStr).slice(0, 10));
  if (Number.isNaN(d.getTime())) return null;
  const ms = today.getTime() - d.getTime();
  return Math.floor(ms / 86400000);
}

function ageLabel(days) {
  if (days === null || days === undefined) return '---';
  if (days < 365) return `${days}d ago`;
  const yrs = Math.floor(days / 365);
  const mo = Math.round((days % 365) / 30);
  return mo ? `${yrs}y ${mo}m ago` : `${yrs}y ago`;
}

/** Turn the /breacheddomain payload into finding rows. */
function buildFindings(domainData, domain) {
  const findings = [];
  for (const [local, breaches] of Object.entries(domainData || {})) {
    const list = Array.isArray(breaches) ? breaches : [];
    findings.push({
      email: `${local}@${domain}`,
      count: list.length,
      breaches: list,
      risk: riskLevel(list.length),
      days: null,
      breachDate: null,
    });
  }
  return findings;
}

/** Attach the most-recent breach date (and days-ago) to each finding. */
function attachDates(findings, breachDates, today = new Date()) {
  for (const f of findings) {
    const dated = f.breaches
      .map((b) => [b, breachDates[b]])
      .filter(([, d]) => d);
    if (dated.length) {
      dated.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)); // newest first
      f.breachDate = dated[0][1];
      f.days = daysSince(dated[0][1], today);
    }
  }
  return findings;
}

function computeMetrics(findings) {
  const high = findings.filter((f) => f.risk === 'HIGH').length;
  const medium = findings.filter((f) => f.risk === 'MEDIUM').length;
  const uniqueBreaches = new Set();
  findings.forEach((f) => f.breaches.forEach((b) => uniqueBreaches.add(b)));
  const vdays = findings.map((f) => f.days).filter((d) => d !== null && d !== undefined);
  return {
    total: findings.length,
    high,
    medium,
    uniqueBreaches: uniqueBreaches.size,
    newestLabel: vdays.length ? ageLabel(Math.min(...vdays)) : '---',
    newestDays: vdays.length ? Math.min(...vdays) : null,
  };
}

async function hibpGet(path, apiKey, fetchImpl) {
  const res = await fetchImpl(HIBP_BASE + path, {
    headers: { 'hibp-api-key': apiKey, 'user-agent': USER_AGENT },
  });
  return res;
}

/** Map HIBP HTTP status codes to friendly, actionable messages. */
function messageForStatus(status) {
  if (status === 401) return 'Invalid HIBP API key.';
  if (status === 403) return 'Access denied — a HIBP "Pwned 2" subscription is required for domain search.';
  if (status === 429) return 'Rate limited by HIBP — wait a moment and try again.';
  return `HIBP API error (HTTP ${status}).`;
}

/**
 * Run a full domain scan.
 * @param {object} opts
 *   apiKey, domain           - required
 *   fetchImpl                - injected fetch(url,{headers}) -> {ok,status,json()}
 *   onProgress(pct, message) - optional progress callback
 *   today                    - optional Date (tests)
 * @returns {Promise<{ok:boolean, findings?, metrics?, error?}>}
 */
async function scanDomain(opts) {
  const { apiKey, domain, fetchImpl, onProgress = () => {}, today = new Date() } = opts;
  if (!apiKey || !domain) {
    return { ok: false, error: 'Both an API key and a domain are required.' };
  }

  onProgress(5, `Scanning ${domain}...`);

  // 1) domain breach search
  let domainData;
  try {
    const res = await hibpGet(`/breacheddomain/${encodeURIComponent(domain)}`, apiKey, fetchImpl);
    if (res.status === 404) {
      domainData = {}; // no breached accounts on this domain
    } else if (!res.ok) {
      return { ok: false, error: messageForStatus(res.status) };
    } else {
      domainData = await res.json();
    }
  } catch (err) {
    return { ok: false, error: `Network error contacting HIBP: ${err.message}` };
  }

  const findings = buildFindings(domainData, domain);

  // 2) enrich unique breach names with dates
  const allNames = Array.from(new Set(findings.flatMap((f) => f.breaches)));
  const breachDates = {};
  for (let i = 0; i < allNames.length; i += 1) {
    const name = allNames[i];
    try {
      const res = await hibpGet(`/breach/${encodeURIComponent(name)}`, apiKey, fetchImpl);
      if (res.ok) {
        const detail = await res.json();
        breachDates[name] = detail.BreachDate || null;
      } else {
        breachDates[name] = null;
      }
    } catch {
      breachDates[name] = null;
    }
    onProgress(5 + Math.round(((i + 1) / Math.max(allNames.length, 1)) * 90), `Enriching breach dates... ${i + 1}/${allNames.length}`);
  }

  attachDates(findings, breachDates, today);
  const metrics = computeMetrics(findings);
  onProgress(100, `Scan complete — ${findings.length} compromised accounts found.`);
  return { ok: true, findings, metrics };
}

/** Filter + sort findings for the table (mirrors the Tkinter view logic). */
function viewFindings(findings, { filter = 'ALL', query = '', sortCol = 'days', sortRev = false } = {}) {
  const q = query.toLowerCase();
  let rows = findings.filter((f) => {
    const passFilter = filter === 'ALL' || f.risk === filter;
    const passQuery = !q || f.email.toLowerCase().includes(q) || f.breaches.join(' ').toLowerCase().includes(q);
    return passFilter && passQuery;
  });
  const riskRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  const keyFns = {
    email: (f) => f.email,
    count: (f) => f.count,
    breaches: (f) => f.count,
    risk: (f) => riskRank[f.risk],
    days: (f) => (f.days === null || f.days === undefined ? 999999 : f.days),
    date: (f) => (f.days === null || f.days === undefined ? 999999 : f.days),
  };
  const keyFn = keyFns[sortCol] || keyFns.days;
  rows = rows.slice().sort((a, b) => {
    const ka = keyFn(a);
    const kb = keyFn(b);
    if (ka < kb) return sortRev ? 1 : -1;
    if (ka > kb) return sortRev ? -1 : 1;
    return 0;
  });
  return rows;
}

/** Build a CSV string matching the original export columns. */
function toCsv(findings) {
  const header = ['Email', 'Breach Count', 'Risk', 'Most Recent Breach Date', 'Days Ago', 'Breach Names'];
  const esc = (v) => {
    const s = String(v === null || v === undefined ? '' : v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.map(esc).join(',')];
  for (const f of findings) {
    lines.push([
      f.email,
      f.count,
      f.risk,
      f.breachDate || '',
      f.days === null || f.days === undefined ? '' : f.days,
      f.breaches.join('; '),
    ].map(esc).join(','));
  }
  return lines.join('\r\n');
}

module.exports = {
  HIBP_BASE,
  riskLevel,
  daysSince,
  ageLabel,
  buildFindings,
  attachDates,
  computeMetrics,
  messageForStatus,
  scanDomain,
  viewFindings,
  toCsv,
};
