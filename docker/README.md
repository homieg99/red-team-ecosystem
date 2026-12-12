# Docker (headless verification)

The desktop GUI can't run headless, but the tested logic and the renderer build can.

```bash
docker build -f docker/Dockerfile -t red-team-ecosystem:test .
docker run --rm red-team-ecosystem:test
```

This runs `node --check`, the full unit-test suite, and the esbuild renderer
bundle — the same gates CI enforces before packaging.
