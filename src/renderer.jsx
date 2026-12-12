'use strict';
/*
 * src/renderer.jsx — RED TEAM ECOSYSTEM renderer
 * Bundled by esbuild -> renderer/app.js. Talks to main via window.rte.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createRoot } from 'react-dom/client';

const rte = window.rte;

// Stable agent metadata. IDs match lib/store.AGENT_IDS.
const AGENTS = [
  { id: 'attack-map', tag: 'MITRE ATT&CK Heatmap', glyph: '🎯', cli: '(built-in)',
    blurb: 'Explore adversary TTPs on an interactive heatmap. Educational — highlights tactics and techniques; no external command runs.',
    summary: 'An educational explorer of the MITRE ATT&CK matrix — adversary tactics and techniques (TTPs). Ask the operator in the center to surface a tactic ("show Credential Access") or a technique ID ("explain T1003"). Nothing executes; this is a reference for mapping your engagement to known attacker behaviour.',
    links: [{ label: 'Open MITRE ATT&CK ↗', url: 'https://attack.mitre.org/' }] },
  { id: 'harvester', tag: 'theHarvester', glyph: '🌾', cli: 'theHarvester',
    blurb: 'OSINT gathering — emails, subdomains and hosts for a domain from passive sources. Starts small, then widens.',
    summary: 'Passive OSINT collection — emails, subdomains, and hosts for a domain, from public sources. The operator starts with one light source and a small result cap, then widens on request. Point it only at domains you are authorized to assess.',
    links: [{ label: 'theHarvester on GitHub ↗', url: 'https://github.com/laramies/theHarvester' }] },
  { id: 'cred-scan', tag: 'Leaked Credential Scanner', glyph: '🔑', cli: 'HIBP · Pwned 2',
    blurb: 'Native HIBP domain breach search. Enter a key & domain to list compromised accounts by risk, breach names, and recency.',
    summary: 'Runs natively in-app against Have I Been Pwned\'s domain breach search. Add your HIBP API key in Settings (a "Pwned 2" subscription is required for domain search); override the key or domain per scan in the panel. Only scan domains you are authorized to assess. Results stay in this session — use Export CSV to save.',
    links: [{ label: 'Have I Been Pwned ↗', url: 'https://haveibeenpwned.com/' }] },
  { id: 'jtr', tag: 'John the Ripper', glyph: '🔓', cli: 'john',
    blurb: 'Password-audit operator for authorized / your own hashes only. Begins with a light wordlist pass.',
    summary: 'Password-hash auditing on authorized or your own hashes ONLY. The operator begins with a light wordlist pass (no heavy rules/masks) or a read-only --show, and escalates only when you ask. Never use it against hashes you aren\'t authorized to test.',
    links: [{ label: 'John the Ripper ↗', url: 'https://www.openwall.com/john/' }] },
  { id: 'bloodhound', tag: 'BloodHound', glyph: '🩸', cli: 'bloodhound-python',
    blurb: 'Maps Active Directory attack paths. Collector runs DCOnly first; results import into the BloodHound UI (Neo4j).',
    summary: 'Maps Active Directory attack paths. The collector starts with the lightest method (DCOnly); the resulting JSON is imported into the BloodHound UI (backed by Neo4j) to visualise privilege-escalation and lateral-movement paths. A heavy install — Docker + Neo4j recommended.',
    links: [{ label: 'BloodHound docs ↗', url: 'https://bloodhound.readthedocs.io/' }] },
  { id: 'nettacker', tag: 'OWASP Nettacker', glyph: '🕸️', cli: 'nettacker',
    blurb: 'Automated recon & vulnerability scanning. Starts with one light module at low thread count.',
    summary: 'Automated recon and vulnerability scanning. The operator starts with a single light module (port scan) at a low thread count, then layers on service/vuln modules once the target is confirmed in scope. Heavy-ish — Docker is the cleanest runner.',
    links: [{ label: 'OWASP Nettacker ↗', url: 'https://github.com/OWASP/Nettacker' }] },
  { id: 'exploit-db', tag: 'Exploit-DB', glyph: '💣', cli: 'searchsploit',
    blurb: 'Search public exploits & PoCs. Links straight to Exploit-DB, and runs local searchsploit queries when installed.',
    summary: 'A gateway to the Exploit Database — the public archive of exploits and proof-of-concept code. Use the links below to search Exploit-DB in your browser, or ask the operator in the center to run a local searchsploit query (when the exploitdb package is installed). Great for finding known exploits for a service/version you\'ve identified.',
    links: [
      { label: 'Open Exploit-DB ↗', url: 'https://www.exploit-db.com/' },
      { label: 'Search Exploit-DB ↗', url: 'https://www.exploit-db.com/search' },
      { label: 'GHDB (Google Hacking DB) ↗', url: 'https://www.exploit-db.com/google-hacking-database' },
    ] },
];

const MASTER_SUMMARY = 'The Master Operator is your starting point — it greets you, explains the ecosystem and controls, and routes you to the right agent via the cards in the center. Use the chat below to talk to the Master Operator directly (ask where to start, how the scope guard works, which agent fits your goal). This conversation is private to the Master Operator — no other agent can see it. Important: this app runs security tools, it does NOT install them, and the AI never downloads anything. For an agent to work you must (1) install its tool yourself, then (2) tell the app where it is in Settings → Tool folder. If a tool is not installed or not found, the agent shows "not detected" and stays in Learn mode (it shows the command but runs nothing). Only the MITRE ATT&CK Heatmap works with nothing to set up. The Leaked Credential Scanner needs no tool installed, but you must get your own HIBP API key (a paid "Pwned 2" subscription from haveibeenpwned.com/API/Key), generate it, and paste it into Settings — the app never provides a key for you.';

// Blue-style card metadata: category line, accent color (red-family), clearance
// level + bar fill. Decorative flavor to match the reference dashboard.
const CARD_META = {
  'attack-map': { cat: 'INTEL // ATT&CK MATRIX', accent: '#ff3d7f', cl: 1, fill: 0.9 },
  harvester: { cat: 'RECON // OSINT GATHER', accent: '#46d17f', cl: 3, fill: 0.55 },
  'cred-scan': { cat: 'INTEL // BREACH SEARCH', accent: '#ffb454', cl: 2, fill: 0.7 },
  jtr: { cat: 'CRACK // PASSWORD AUDIT', accent: '#b06bff', cl: 4, fill: 0.6 },
  bloodhound: { cat: 'RECON // AD ATTACK PATHS', accent: '#ff5470', cl: 5, fill: 0.4 },
  nettacker: { cat: 'SCAN // RECON & VULN', accent: '#37c9e0', cl: 4, fill: 0.65 },
  'exploit-db': { cat: 'EXPLOIT // PUBLIC POC DB', accent: '#ff7a3d', cl: 2, fill: 0.5 },
};

function agentMeta(id) { return AGENTS.find((a) => a.id === id); }

function useToolStatus(detected, id) {
  const d = detected[id];
  if (!d) return { label: '…', cls: 'dot-no' };
  if (d.type === 'builtin') return { label: 'built-in', cls: 'dot-ok' };
  if (d.found) return { label: 'ready', cls: 'dot-ok' };
  if (d.heavy) return { label: 'needs install (Docker)', cls: 'dot-heavy' };
  return { label: 'not detected', cls: 'dot-no' };
}

// ---------- Top bar ----------
function TopBar({ settings, onSettings, onToolbox, onEngine, onExecToggle }) {
  const modes = ['learn', 'native', 'docker'];
  return (
    <div className="topbar">
      <div className="brand">
        <span className="mark" />
        <div>
          Red Team Ecosystem<br />
          <small>authorized testing · research only</small>
        </div>
      </div>
      <div className="spacer" />
      <div className="seg" role="group" aria-label="Engine mode">
        {modes.map((m) => (
          <button key={m} className={settings.engineMode === m ? 'on' : ''} onClick={() => onEngine(m)}>
            {m[0].toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>
      <button
        className={'toggle' + (settings.executeForReal ? ' on' : '')}
        onClick={() => onExecToggle(!settings.executeForReal)}
        title="When ON, in-scope commands actually run in Native/Docker mode."
      >
        <span className="dot" /> Execute for real
      </button>
      <button className="icon-btn" title="Toolbox — detected tool paths" onClick={onToolbox}>🧰</button>
      <button className="icon-btn" title="Settings" onClick={onSettings}>⚙️</button>
    </div>
  );
}

// ---------- Left rail ----------
function LeftRail({ view, setView, detected }) {
  return (
    <div className="rail">
      <button className={'master-btn' + (view === 'master' ? ' on' : '')} onClick={() => setView('master')}>
        <span className="glyph">🧭</span>
        <div>
          <div style={{ fontWeight: 700 }}>Master Operator</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Start here · routes to agents</div>
        </div>
      </button>
      <h4>Agents</h4>
      {AGENTS.map((a) => {
        const st = useToolStatus(detected, a.id);
        return (
          <button key={a.id} className={'agent-item' + (view === a.id ? ' on' : '')} onClick={() => setView(a.id)}>
            <span className="g">{a.glyph}</span>
            <span style={{ flex: 1 }}>
              <div className="nm">{a.tag}</div>
              <div className="st"><span className={st.cls}>●</span> {st.label}</div>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- Clickable Master Operator core ----------
function MasterCore({ onEnter, active }) {
  return (
    <div className="master-core-wrap">
      <button className={'master-core' + (active ? ' active' : '')} onClick={onEnter} aria-label="Click core for Master Operator">
        <span className="mc-ring r1" />
        <span className="mc-ring r2" />
        <svg className="mc-hex" viewBox="0 0 100 100" width="34" height="34" aria-hidden="true">
          <polygon points="50,7 88,28.5 88,71.5 50,93 12,71.5 12,28.5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" />
        </svg>
      </button>
      <div className="master-core-caption">CLICK CORE FOR MASTER OPERATOR</div>
    </div>
  );
}

// ---------- Inline Master Operator console (opens on core click) ----------
function MasterOperatorConsole({ setView, onClose }) {
  const [thread, setThread] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  const load = useCallback(async () => { const t = await rte.assistantGet('master'); setThread(t || []); }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: 'end' }); }, [thread, busy]);

  const send = async () => {
    const t = text.trim(); if (!t || busy) return;
    setBusy(true);
    setThread((p) => [...p, { id: 'tmp' + Date.now(), role: 'user', text: t }]);
    setText('');
    const res = await rte.assistantSend('master', t);
    if (res && res.thread) setThread(res.thread);
    setBusy(false);
  };
  const newChat = async () => { const res = await rte.assistantClear('master'); setThread((res && res.thread) || []); };

  return (
    <div className="mop-console">
      <div className="mop-head">
        <svg className="mop-hex" viewBox="0 0 100 100" width="22" height="22" aria-hidden="true">
          <polygon points="50,7 88,28.5 88,71.5 50,93 12,71.5 12,28.5" fill="none" stroke="currentColor" strokeWidth="6" strokeLinejoin="round" />
        </svg>
        <div className="mop-id">
          <div className="mop-title">MASTER OPERATOR <span className="mop-linked">■ LINKED</span></div>
          <div className="mop-subline">routes you to the right agent</div>
        </div>
        <div className="mop-actions">
          <button onClick={newChat}>+ NEW</button>
          <button onClick={onClose}>[ X ]</button>
        </div>
      </div>
      <div className="mop-body">
        <div className="mop-msg assistant">
          <div className="mop-bubble">
            <b>Hello, Pilot.</b> This is your Red Team Ecosystem — {AGENTS.length} specialist agents, each wrapping a
            real security tool. Talk to any of them in plain English; its operator plans the real command, starts
            small, streams the output, and explains what came back. Nothing touches a live target unless
            {' '}<b>Execute&nbsp;for&nbsp;real</b> is on, the engine is Native/Docker, and the scope guard clears it.
            <br /><br />What's your goal right now?
          </div>
        </div>
        {thread.map((m) => (
          <div key={m.id} className={'mop-msg ' + m.role}><div className="mop-bubble">{m.text}</div></div>
        ))}
        {busy ? <div className="mop-msg assistant"><div className="mop-bubble typing">…</div></div> : null}
        <div ref={endRef} />
        <div className="mop-open-row">
          {AGENTS.map((a) => (
            <button key={a.id} className="mop-open" style={{ '--accent': (CARD_META[a.id] || {}).accent }} onClick={() => setView(a.id)}>
              OPEN {a.tag} →
            </button>
          ))}
        </div>
      </div>
      <div className="mop-composer">
        <textarea
          value={text}
          placeholder="Talk to the Master Operator…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button onClick={send} disabled={busy || !text.trim()}>Send</button>
      </div>
    </div>
  );
}

// Master Operator center — just the circle. Clicking it shows "Hello, Pilot"
// and explains the ecosystem. No agent cards in the middle (agents live in the rail).
function MasterView({ setView, settings, detected }) {
  const [showIntro, setShowIntro] = useState(false);
  return (
    <div className="scroll master-dash">
      <div className="master-core-wrap-outer">
        <MasterCore active={showIntro} onEnter={() => setShowIntro((v) => !v)} />
      </div>

      {showIntro ? (
        <div className="intro-panel">
          <button className="intro-close" onClick={() => setShowIntro(false)} aria-label="Close">✕</button>
          <div className="hero-title">Hello, <span className="accent">Pilot</span>.</div>
          <p className="lead">
            This is your Red Team Ecosystem — {AGENTS.length} specialist agents that each wrap a real security tool.
            Pick an agent from the left; talk to it in plain English and its operator plans the real command,
            starts small, streams the output, and explains what came back. Nothing touches a live target unless
            {' '}<b>Execute&nbsp;for&nbsp;real</b> is on, the engine is Native/Docker, and the scope guard clears it.
          </p>
        </div>
      ) : null}
    </div>
  );
}

// ---------- Scope badge ----------
function ScopeBadge({ scope }) {
  if (!scope || scope.category === 'no-target') return null;
  const ok = scope.allowed;
  return <span className={'scopebadge ' + (ok ? 'ok' : 'no')} title={scope.reason}>{ok ? '✔ in scope' : '✖ out of scope'} · {scope.host}</span>;
}

// ---------- Plan card ----------
function PlanCard({ plan, agentId, chatId, settings, onRan, running }) {
  return (
    <div className="plan">
      {plan.steps.map((step, i) => (
        <div className="step" key={i}>
          <div className="t">{step.title} {step.scope ? <ScopeBadge scope={step.scope} /> : null}</div>
          <div className="c">{step.cli} {step.args.join(' ')}</div>
          {step.note ? <div className="note">{step.note}</div> : null}
          <RunButton step={step} agentId={agentId} chatId={chatId} settings={settings} onRan={onRan} running={running} />
        </div>
      ))}
    </div>
  );
}

function RunButton({ step, agentId, chatId, settings, onRan, running }) {
  const blocked = step.scope && step.scope.allowed === false;
  const willReallyRun = settings.executeForReal && settings.engineMode !== 'learn' && !blocked;
  const label = blocked ? 'Blocked by scope'
    : willReallyRun ? '▶ Run for real'
      : '▶ Show command (dry run)';
  return (
    <button className="runbtn" disabled={blocked || running} onClick={() => onRan(step)}>
      {running ? 'Running…' : label}
    </button>
  );
}

// ---------- Message list ----------
function Messages({ chat, live }) {
  const endRef = useRef(null);
  useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: 'end' }); }, [chat, live]);
  if (!chat) return null;
  return (
    <>
      {chat.messages.map((m, i) => (
        <div key={i} className={'msg ' + m.role}>
          <div className="who">{m.role === 'user' ? 'You' : 'Operator'}</div>
          {m.meta && m.meta.kind === 'output'
            ? <div className="out">{m.text}</div>
            : <div className="bubble">{m.text}</div>}
        </div>
      ))}
      {live ? (
        <div className="msg assistant">
          <div className="who">Operator · live</div>
          <div className="out">{live}</div>
        </div>
      ) : null}
      <div ref={endRef} />
    </>
  );
}

// ---------- Agent console ----------
// ---------- Native HIBP Credential Scanner (agent #3) ----------
function ageLabelJS(days) {
  if (days === null || days === undefined) return '---';
  if (days < 365) return days + 'd ago';
  const yrs = Math.floor(days / 365);
  const mo = Math.round((days % 365) / 30);
  return mo ? `${yrs}y ${mo}m ago` : `${yrs}y ago`;
}

function CredScanPanel({ settings }) {
  const meta = agentMeta('cred-scan');
  const [apiKey, setApiKey] = useState('');
  const [domain, setDomain] = useState('');
  const [scanning, setScanning] = useState(false);
  const [prog, setProg] = useState({ pct: 0, message: '' });
  const [findings, setFindings] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState('days');
  const [sortRev, setSortRev] = useState(false);

  useEffect(() => {
    rte.onHibpProgress((p) => setProg(p));
  }, []);

  const hasSavedKey = !!(settings.hibpApiKey && settings.hibpApiKey.length);

  const runScan = async () => {
    if (scanning) return;
    const d = domain.trim();
    if (!d) { setErr('Enter a domain to scan.'); return; }
    if (!apiKey.trim() && !hasSavedKey) { setErr('No HIBP API key — add one in Settings or paste a key above.'); return; }
    setErr(''); setNote(''); setScanning(true);
    setProg({ pct: 5, message: `Scanning ${d}…` });
    setFindings([]); setMetrics(null);
    const res = await rte.hibpScan({ apiKey: apiKey.trim(), domain: d });
    if (res && res.ok) {
      setFindings(res.findings);
      setMetrics(res.metrics);
      if (!res.findings.length) setNote(`No breached accounts found for ${d}.`);
    } else {
      setErr((res && res.error) || 'Scan failed.');
    }
    setScanning(false);
  };

  const exportCsv = async () => {
    const res = await rte.hibpExportCsv(findings, domain.trim());
    if (res && res.ok) setNote(`Exported to ${res.path}`);
    else if (res && res.error) setErr(res.error);
  };

  const sortBy = (col) => {
    if (sortCol === col) { setSortRev(!sortRev); return; }
    setSortCol(col);
    setSortRev(!(col === 'days' || col === 'date'));
  };

  const q = query.toLowerCase();
  const riskRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  const keyFns = {
    email: (f) => f.email, count: (f) => f.count, breaches: (f) => f.count,
    risk: (f) => riskRank[f.risk],
    days: (f) => (f.days === null || f.days === undefined ? 999999 : f.days),
    date: (f) => (f.days === null || f.days === undefined ? 999999 : f.days),
  };
  let rows = findings.filter((f) => (filter === 'ALL' || f.risk === filter)
    && (!q || f.email.toLowerCase().includes(q) || f.breaches.join(' ').toLowerCase().includes(q)));
  const kf = keyFns[sortCol] || keyFns.days;
  rows = rows.slice().sort((a, b) => {
    const ka = kf(a); const kb = kf(b);
    if (ka < kb) return sortRev ? 1 : -1;
    if (ka > kb) return sortRev ? -1 : 1;
    return 0;
  });

  const cols = [
    ['email', 'Email address'], ['count', 'Breaches'], ['breaches', 'Breach names'],
    ['risk', 'Risk'], ['days', 'Days ago'], ['date', 'Breach date'],
  ];

  return (
    <div className="center">
      <div style={{ minHeight: 0, display: 'grid', gridTemplateRows: 'auto 1fr' }}>
        <div className="agent-head">
          <span className="g">{meta.glyph}</span>
          <div>
            <h2>{meta.tag}</h2>
            <div className="sub">HIBP domain breach search — enter a key &amp; domain, get compromised accounts by risk. Authorized domains only.</div>
          </div>
          <span className="cli-tag">HIBP · Pwned 2</span>
        </div>
        <div className="scroll" style={{ paddingTop: 16 }}>
          <div className="hibp-config">
            <div className="hibp-field">
              <label>API key {hasSavedKey ? <span className="saved-hint">saved — paste to override</span> : null}</label>
              <input type="password" value={apiKey} placeholder={hasSavedKey ? '•••••• (using saved key)' : 'HIBP API key'} onChange={(e) => setApiKey(e.target.value)} />
            </div>
            <div className="hibp-field">
              <label>Domain</label>
              <input type="text" value={domain} placeholder="example.com" onChange={(e) => setDomain(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') runScan(); }} />
            </div>
            <button className="hibp-run" onClick={runScan} disabled={scanning}>{scanning ? 'Scanning…' : 'Run scan'}</button>
          </div>

          {scanning || prog.pct ? (
            <div className="hibp-progwrap">
              <div className="hibp-prog"><i style={{ width: `${prog.pct}%` }} /></div>
              <div className="hibp-progmsg">{prog.message}</div>
            </div>
          ) : null}

          {err ? <div className="hibp-banner err">{err}</div> : null}
          {note ? <div className="hibp-banner ok">{note}</div> : null}

          <div className="hibp-metrics">
            <Metric label="Compromised accounts" value={metrics ? metrics.total : '---'} tone="red" />
            <Metric label="High risk" value={metrics ? metrics.high : '---'} tone="red" />
            <Metric label="Medium risk" value={metrics ? metrics.medium : '---'} tone="amber" />
            <Metric label="Unique breaches" value={metrics ? metrics.uniqueBreaches : '---'} tone="accent" />
            <Metric label="Most recent breach" value={metrics ? metrics.newestLabel : '---'} tone="red" />
          </div>

          <div className="hibp-filterbar">
            {['ALL', 'HIGH', 'MEDIUM', 'LOW'].map((lbl) => (
              <button key={lbl} className={'chip' + (filter === lbl ? ' on' : '')} onClick={() => setFilter(lbl)}>{lbl}</button>
            ))}
            <input className="hibp-search" placeholder="Search email or breach…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button className="chip export" onClick={exportCsv} disabled={!findings.length}>Export CSV</button>
          </div>

          <div className="hibp-tablewrap">
            <table className="hibp-table">
              <thead>
                <tr>
                  {cols.map(([c, label]) => (
                    <th key={c} onClick={() => sortBy(c)} className={sortCol === c ? 'sorted' : ''}>
                      {label}{sortCol === c ? (sortRev ? ' ▾' : ' ▴') : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr><td colSpan="6" className="empty">{findings.length ? 'No rows match the filter.' : 'Run a scan to see results.'}</td></tr>
                ) : rows.map((f) => {
                  const names = f.breaches.slice(0, 4).join(', ') + (f.breaches.length > 4 ? ` +${f.breaches.length - 4}` : '');
                  return (
                    <tr key={f.email} className={'risk-' + f.risk}>
                      <td className="mono">{f.email}</td>
                      <td className="center-c">{f.count}</td>
                      <td>{names}</td>
                      <td className="center-c"><span className={'risk-pill ' + f.risk}>{f.risk}</span></td>
                      <td className="center-c">{ageLabelJS(f.days)}</td>
                      <td className="center-c">{f.breachDate || '---'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="composer">
        <div className="hint">
          Native HIBP scan · runs in-app, no external tool · key from Settings (override above) · authorized domains only
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, tone }) {
  return (
    <div className="metric-card">
      <div className="m-label">{label}</div>
      <div className={'m-value ' + (tone || '')}>{value}</div>
    </div>
  );
}

function AgentConsole({ agentId, state, settings, detected, refresh }) {
  const meta = agentMeta(agentId);
  const agent = state.agents[agentId];
  const chat = agent.chats.find((c) => c.id === agent.activeChatId) || agent.chats[0] || null;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState('');
  const liveRef = useRef('');

  useEffect(() => {
    rte.onRunData(({ agentId: a, chunk }) => {
      if (a !== agentId) return;
      liveRef.current += chunk;
      setLive(liveRef.current);
    });
    rte.onRunEnd(({ agentId: a }) => {
      if (a !== agentId) return;
      liveRef.current = '';
      setLive('');
      refresh();
    });
  }, [agentId]);

  const ensureChat = useCallback(async () => {
    if (chat) return chat.id;
    const r = await rte.newChat(agentId, {});
    await refresh();
    return r.chat.id;
  }, [chat, agentId]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const cid = await ensureChat();
    await rte.plan(agentId, cid, t);
    setText('');
    await refresh();
    setBusy(false);
  };

  const run = async (step) => {
    if (busy) return;
    setBusy(true);
    liveRef.current = '';
    setLive('');
    await rte.run(agentId, chat.id, step);
    await refresh();
    setBusy(false);
  };

  return (
    <div className="center">
      <div style={{ minHeight: 0, display: 'grid', gridTemplateRows: 'auto auto 1fr' }}>
        <div className="agent-head">
          <span className="g">{meta.glyph}</span>
          <div>
            <h2>{meta.tag}</h2>
            <div className="sub">{meta.blurb}</div>
          </div>
          <span className="cli-tag">{meta.cli}</span>
        </div>
        {/* three-row grid: head / history bar / scroll */}
        <OpHistory agentId={agentId} state={state} refresh={refresh} />
        <div className="scroll" style={{ paddingTop: 18 }}>
          {(!chat || chat.messages.length === 0) ? (
            <div className="msg assistant">
              <div className="who">Operator</div>
              <div className="bubble">
                {agentId === 'attack-map'
                  ? 'Ask me to surface a tactic or technique — e.g. “show Credential Access” or “explain T1003”.'
                  : `Tell me what you want in plain English. I'll plan the ${meta.cli} command, keep the first pass small, and — if you enable execution and it's in scope — run it and read back the result.`}
              </div>
            </div>
          ) : null}
          <Messages chat={chat} live={live} />
          {chat && chat.messages.length ? renderLatestPlan(chat, agentId, settings, run, busy) : null}
        </div>
      </div>
      <div className="composer">
        <div className="wrap">
          <textarea
            value={text}
            placeholder={agentId === 'attack-map' ? 'e.g. show Credential Access techniques' : 'e.g. gather emails and subdomains for example.com'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          />
          <button className="send" onClick={send} disabled={busy || !text.trim()}>Send</button>
        </div>
        <div className="hint">
          Enter to send · Shift+Enter for newline · Mode: <b>{settings.engineMode}</b> · Execute-for-real: <b>{settings.executeForReal ? 'ON' : 'OFF'}</b>
        </div>
      </div>
    </div>
  );
}

// Find the newest assistant plan in the chat and render run buttons for it.
function renderLatestPlan(chat, agentId, settings, run, busy) {
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const m = chat.messages[i];
    if (m.meta && m.meta.kind === 'plan' && m.meta.plan && m.meta.plan.steps && m.meta.plan.steps.length) {
      return <div className="msg assistant"><PlanCard plan={m.meta.plan} agentId={agentId} chatId={chat.id} settings={settings} onRan={run} running={busy} /></div>;
    }
    // Stop if we hit an executed output already (plan consumed).
    if (m.meta && m.meta.kind === 'output') return null;
  }
  return null;
}

// ---------- Right panel: summary (top) + "talk to the AI" chat (bottom) ----------
function AssistantChat({ ctxId }) {
  const [thread, setThread] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  const load = useCallback(async () => {
    const t = await rte.assistantGet(ctxId);
    setThread(t || []);
  }, [ctxId]);

  useEffect(() => { load(); }, [ctxId, load]);
  useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: 'end' }); }, [thread, busy]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setThread((prev) => [...prev, { id: 'tmp' + Date.now(), role: 'user', text: t }]);
    setText('');
    const res = await rte.assistantSend(ctxId, t);
    if (res && res.thread) setThread(res.thread);
    setBusy(false);
  };
  const clear = async () => { const res = await rte.assistantClear(ctxId); setThread((res && res.thread) || []); };

  return (
    <div className="asst">
      <div className="asst-head">
        <span>💬 Talk to the AI</span>
        {thread.length ? <button className="asst-clear" onClick={clear}>Clear</button> : null}
      </div>
      <div className="asst-thread">
        {thread.length === 0 ? (
          <div className="asst-empty">
            Ask about {ctxId === 'master' ? 'where to start or how the ecosystem works' : 'this tool — concepts, flags, reading its output'}.
            {' '}Advisory only; the {ctxId === 'master' ? 'agents' : 'operator'} do the running.
          </div>
        ) : null}
        {thread.map((m) => (
          <div key={m.id} className={'asst-msg ' + m.role}>
            <div className="asst-bubble">{m.text}</div>
          </div>
        ))}
        {busy ? <div className="asst-msg assistant"><div className="asst-bubble typing">…</div></div> : null}
        <div ref={endRef} />
      </div>
      <div className="asst-composer">
        <textarea
          value={text}
          placeholder="Ask the AI…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button className="asst-send" onClick={send} disabled={busy || !text.trim()}>Send</button>
      </div>
    </div>
  );
}

function RightPanel({ ctxId, summary, links }) {
  return (
    <div className="side rightpanel">
      <div className="rp-summary">
        <h4>{ctxId === 'master' ? 'Master Operator' : 'About this agent'}</h4>
        <p>{summary}</p>
        {links && links.length ? (
          <div className="rp-links">
            {links.map((l) => (
              <button key={l.url} className="rp-link" onClick={() => rte.openExternal(l.url)}>{l.label}</button>
            ))}
          </div>
        ) : null}
      </div>
      <AssistantChat ctxId={ctxId} />
    </div>
  );
}

// ---------- Compact operator history bar (center) ----------
function OpHistory({ agentId, state, refresh }) {
  const agent = state.agents[agentId];
  const active = agent.chats.find((c) => c.id === agent.activeChatId);
  const memScope = active ? (active.memoryScope || 'agent') : 'agent';
  const newChat = async () => { await rte.newChat(agentId, { memoryScope: memScope }); await refresh(); };
  const setActive = async (id) => { await rte.setActiveChat(agentId, id); await refresh(); };
  const del = async (id) => { await rte.deleteChat(agentId, id); await refresh(); };
  const setMem = async (scope) => { if (active) { await rte.setMemoryScope(agentId, active.id, scope); await refresh(); } };

  return (
    <div className="op-bar">
      <button className="op-new" onClick={newChat}>+ New</button>
      <div className="op-mem" role="group" aria-label="Memory scope">
        <button className={memScope === 'agent' ? 'on' : ''} onClick={() => setMem('agent')}>THIS AGENT</button>
        <button className={memScope === 'all' ? 'on' : ''} onClick={() => setMem('all')}>ALL (MEMORY)</button>
      </div>
      <div className="op-chats">
        {agent.chats.map((c) => (
          <span key={c.id} className={'op-chip' + (c.id === agent.activeChatId ? ' on' : '')} onClick={() => setActive(c.id)} title={c.title}>
            {c.title.length > 22 ? c.title.slice(0, 22) + '…' : c.title}
            <b className="x" onClick={(e) => { e.stopPropagation(); del(c.id); }}>✕</b>
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------- Toolbox modal ----------
function Toolbox({ detected, onClose }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>✕</button>
        <h2>Toolbox</h2>
        <p style={{ color: 'var(--text-dim)', marginTop: 4 }}>Resolved tool paths and how each was found. Detection does not rely on PATH alone.</p>
        <table className="tbl">
          <thead><tr><th>Agent</th><th>Status</th><th>Resolved path</th><th>Method</th></tr></thead>
          <tbody>
            {AGENTS.map((a) => {
              const d = detected[a.id] || {};
              const cls = d.type === 'builtin' ? 'found' : (d.found ? 'found' : (d.heavy ? 'heavy' : 'missing'));
              const label = d.type === 'builtin' ? 'built-in' : (d.found ? 'found' : (d.heavy ? 'install via Docker' : 'not found'));
              return (
                <tr key={a.id}>
                  <td>{a.glyph} {a.tag}</td>
                  <td><span className={'badge ' + cls}>{label}</span></td>
                  <td className="path">{d.path || (d.install && d.install.note) || '—'}</td>
                  <td style={{ color: 'var(--text-dim)' }}>{d.method || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Settings modal ----------
function Settings({ settings, onSave, onClose }) {
  const [s, setS] = useState(settings);
  const [allowText, setAllowText] = useState((settings.allowlist || []).join('\n'));
  const save = async () => {
    const allowlist = allowText.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    await onSave(Object.assign({}, s, {
      scanTimeoutMin: Math.max(1, Number(s.scanTimeoutMin) || 20),
      allowlist,
    }));
    onClose();
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose}>✕</button>
        <h2>Settings</h2>
        <div className="field">
          <label>Engine mode</label>
          <select value={s.engineMode} onChange={(e) => setS({ ...s, engineMode: e.target.value })}>
            <option value="learn">Learn — explain only, never execute</option>
            <option value="native">Native — run installed tools</option>
            <option value="docker">Docker — run via container images</option>
          </select>
        </div>
        <div className="field">
          <label>Scan timeout (minutes) — long by default; partial output is shown on timeout</label>
          <input type="number" min="1" value={s.scanTimeoutMin} onChange={(e) => setS({ ...s, scanTimeoutMin: e.target.value })} />
        </div>
        <div className="field">
          <label>Tool folder (optional) — last-resort search dir for locating installed tools</label>
          <input type="text" placeholder="C:\Tools\redteam" value={s.toolFolder} onChange={(e) => setS({ ...s, toolFolder: e.target.value })} />
        </div>
        <div className="field">
          <label>HIBP API key — used by the Leaked Credential Scanner (agent #3). A "Pwned 2" subscription is required for domain search. You can override this per-scan in the agent panel.</label>
          <input type="password" placeholder="HIBP API key" value={s.hibpApiKey || ''} onChange={(e) => setS({ ...s, hibpApiKey: e.target.value })} />
        </div>
        <div className="field">
          <label>Scope allowlist — one authorized public target per line (private/lab ranges are always allowed). Supports *.example.com</label>
          <textarea value={allowText} onChange={(e) => setAllowText(e.target.value)} placeholder={'scanme.nmap.org\n*.your-lab.example'} />
        </div>
        <div className="field">
          <label>AI provider — powers the Master Operator & AI operators (OpenAI or Claude)</label>
          <select value={s.apiProvider || 'auto'} onChange={(e) => setS({ ...s, apiProvider: e.target.value })}>
            <option value="auto">Auto-detect from key</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic (Claude)</option>
          </select>
        </div>
        <div className="field">
          <label>AI API key — your own OpenAI (sk-…) or Claude (sk-ant-…) key. Required for the AI chat & smart command planning.</label>
          <input type="password" placeholder="sk-… (OpenAI) or sk-ant-… (Claude)" value={s.apiKey} onChange={(e) => setS({ ...s, apiKey: e.target.value })} />
        </div>
        <div className="field">
          <label>Model (optional) — leave blank for the provider default (gpt-4o / claude-sonnet-4-6)</label>
          <input type="text" placeholder="gpt-4o  or  claude-sonnet-4-6" value={s.model || ''} onChange={(e) => setS({ ...s, model: e.target.value })} />
        </div>
        <div className="field">
          <label>Execute for real</label>
          <button className={'toggle' + (s.executeForReal ? ' on' : '')} onClick={() => setS({ ...s, executeForReal: !s.executeForReal })}>
            <span className="dot" /> {s.executeForReal ? 'ON — in-scope commands will run' : 'OFF — dry run only'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
          <button className="send" onClick={save}>Save settings</button>
          <button className="jump" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ---------- App ----------
function App() {
  const [state, setState] = useState(null);
  const [detected, setDetected] = useState({});
  const [view, setView] = useState('master');
  const [showSettings, setShowSettings] = useState(false);
  const [showToolbox, setShowToolbox] = useState(false);

  const refresh = useCallback(async () => {
    const st = await rte.getState();
    setState(st);
    return st;
  }, []);

  useEffect(() => {
    (async () => {
      await refresh();
      setDetected(await rte.detectTools());
    })();
  }, []);

  if (!state) return <div style={{ padding: 40, color: 'var(--text-dim)' }}>Loading…</div>;
  const settings = state.settings;

  const saveSettings = async (patch) => {
    await rte.updateSettings(patch);
    await refresh();
    setDetected(await rte.detectTools());
  };
  const setEngine = (m) => saveSettings({ engineMode: m });
  const setExec = (v) => saveSettings({ executeForReal: v });

  return (
    <div className="app">
      <TopBar
        settings={settings}
        onSettings={() => setShowSettings(true)}
        onToolbox={() => setShowToolbox(true)}
        onEngine={setEngine}
        onExecToggle={setExec}
      />
      <div className="body">
        <LeftRail view={view} setView={setView} detected={detected} />
        {view === 'master'
          ? <MasterView setView={setView} settings={settings} detected={detected} />
          : view === 'cred-scan'
            ? <CredScanPanel settings={settings} />
            : <AgentConsole agentId={view} state={state} settings={settings} detected={detected} refresh={refresh} />}
        {view === 'master'
          ? <RightPanel ctxId="master" summary={MASTER_SUMMARY} links={[]} />
          : <RightPanel ctxId={view} summary={agentMeta(view).summary} links={agentMeta(view).links} />}
      </div>
      {showSettings ? <Settings settings={settings} onSave={saveSettings} onClose={() => setShowSettings(false)} /> : null}
      {showToolbox ? <Toolbox detected={detected} onClose={() => setShowToolbox(false)} /> : null}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
