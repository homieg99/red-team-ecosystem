'use strict';
/*
 * lib/scope.js — Scope allowlist guard (RED TEAM ECOSYSTEM)
 *
 * Rules:
 *  - Private / lab / loopback ranges are auto-allowed (no listing needed).
 *  - Public targets must appear on the user-managed allowlist.
 *  - URL targets have their host extracted before evaluation.
 *
 * Pure module: no Electron / no disk. Safe to unit-test directly.
 */

// RFC1918 + loopback + link-local + CGNAT + IPv6 loopback/ULA/link-local.
const PRIVATE_V4_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '169.254.0.0/16', // link-local
  '100.64.0.0/10', // CGNAT / lab
  '0.0.0.0/8',
];

// Hostname suffixes that are always lab/local by convention.
const PRIVATE_SUFFIXES = [
  '.local',
  '.lab',
  '.test',
  '.internal',
  '.localhost',
  '.home.arpa',
];

const PRIVATE_EXACT = new Set(['localhost', 'ip6-localhost', 'ip6-loopback']);

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v < 0 || v > 255) return null;
    n = (n * 256) + v;
  }
  return n >>> 0;
}

function inCidr(ip, cidr) {
  const [range, bitsStr] = cidr.split('/');
  const bits = Number(bitsStr);
  const ipInt = ipv4ToInt(ip);
  const rangeInt = ipv4ToInt(range);
  if (ipInt === null || rangeInt === null) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (ipInt & mask) === (rangeInt & mask);
}

function isIpv4(host) {
  return ipv4ToInt(host) !== null;
}

function isIpv6(host) {
  // Loose but adequate: contains ':' and only hex/':' chars (strip zone id).
  const h = host.split('%')[0];
  return h.includes(':') && /^[0-9a-fA-F:]+$/.test(h);
}

function isPrivateIpv6(host) {
  const h = host.split('%')[0].toLowerCase();
  if (h === '::1') return true; // loopback
  if (h.startsWith('fe80')) return true; // link-local
  if (h.startsWith('fc') || h.startsWith('fd')) return true; // ULA fc00::/7
  return false;
}

/**
 * Extract a bare host from a raw target string.
 * Handles: full URLs, host:port, [ipv6], and bare hosts.
 * Returns lowercased host, or the trimmed input if nothing better is found.
 */
function extractHost(rawTarget) {
  if (rawTarget == null) return '';
  let t = String(rawTarget).trim();
  if (!t) return '';

  // If it looks like a URL (has a scheme), parse it.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(t)) {
    try {
      const u = new URL(t);
      return u.hostname.toLowerCase();
    } catch (_e) {
      // fall through to manual parsing
    }
  }

  // Scheme-less URL-ish input like "example.com/path?x=1"
  t = t.split('/')[0];

  // Bracketed IPv6 with optional port: [::1]:8080
  const bracket = t.match(/^\[([^\]]+)\]/);
  if (bracket) return bracket[1].toLowerCase();

  // Strip a trailing :port ONLY when it is unambiguous (single colon => not IPv6).
  const colonCount = (t.match(/:/g) || []).length;
  if (colonCount === 1) {
    t = t.split(':')[0];
  }

  return t.toLowerCase();
}

function isPrivateHost(host) {
  const h = extractHost(host);
  if (!h) return false;
  if (PRIVATE_EXACT.has(h)) return true;
  for (const suf of PRIVATE_SUFFIXES) {
    if (h === suf.slice(1) || h.endsWith(suf)) return true;
  }
  if (isIpv4(h)) {
    return PRIVATE_V4_CIDRS.some((c) => inCidr(h, c));
  }
  if (isIpv6(h)) {
    return isPrivateIpv6(h);
  }
  return false;
}

/**
 * Normalize an allowlist entry to a comparable host.
 */
function normalizeAllowEntry(entry) {
  return extractHost(entry);
}

/**
 * Is `host` covered by an allowlist? Supports exact match and
 * leading-dot / "*." wildcard suffix entries (".example.com" or "*.example.com").
 */
function matchesAllowlist(host, allowlist) {
  const h = extractHost(host);
  for (const raw of allowlist || []) {
    if (!raw) continue;
    let entry = String(raw).trim().toLowerCase();
    if (!entry) continue;
    if (entry.startsWith('*.')) entry = entry.slice(1); // "*.x" -> ".x"
    if (entry.startsWith('.')) {
      const bare = entry.slice(1);
      if (h === bare || h.endsWith(entry)) return true;
    } else {
      if (h === normalizeAllowEntry(entry)) return true;
    }
  }
  return false;
}

/**
 * The guard. Returns a structured decision the engine and UI both use.
 * @param {string} rawTarget    e.g. "https://scanme.example.com/path" or "10.0.0.5"
 * @param {string[]} allowlist  user-managed public allowlist
 * @returns {{allowed:boolean, host:string, reason:string, category:string}}
 */
function checkScope(rawTarget, allowlist = []) {
  const host = extractHost(rawTarget);
  if (!host) {
    return { allowed: false, host: '', reason: 'No target host could be parsed.', category: 'empty' };
  }
  if (isPrivateHost(host)) {
    return {
      allowed: true,
      host,
      reason: `${host} is a private/lab/loopback address — auto-allowed.`,
      category: 'private',
    };
  }
  if (matchesAllowlist(host, allowlist)) {
    return {
      allowed: true,
      host,
      reason: `${host} is on the authorized public allowlist.`,
      category: 'allowlisted',
    };
  }
  return {
    allowed: false,
    host,
    reason: `${host} is a public target and is NOT on the allowlist. Add it in Settings → Scope only if you are authorized to test it.`,
    category: 'blocked',
  };
}

module.exports = {
  extractHost,
  isPrivateHost,
  matchesAllowlist,
  checkScope,
  inCidr, // exported for tests
  PRIVATE_V4_CIDRS,
  PRIVATE_SUFFIXES,
};
