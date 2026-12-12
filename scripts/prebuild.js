'use strict';
/*
 * Clears a stale or read-only renderer/app.js before esbuild writes a fresh one.
 * On Windows, files extracted from a zip can carry the read-only attribute,
 * which makes esbuild fail with "Access is denied". Removing it first avoids that.
 */
const fs = require('fs');
const path = require('path');

const out = path.join(__dirname, '..', 'renderer', 'app.js');
try {
  if (fs.existsSync(out)) {
    try { fs.chmodSync(out, 0o666); } catch (_) { /* best effort: clear read-only */ }
    fs.unlinkSync(out);
  }
} catch (err) {
  // Not fatal — esbuild will surface a clear error if it still can't write.
  console.warn('[prebuild] could not remove old renderer/app.js:', err.message);
}
