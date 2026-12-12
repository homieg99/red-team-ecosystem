# Red Team Ecosystem — headless lib/CI image.
# The Electron GUI is desktop-only; this image runs the unit tests and the
# renderer bundle build so CI (and you) can verify the logic without a display.
FROM node:22-slim

WORKDIR /app
COPY package.json ./
# Only esbuild is needed to build the renderer headlessly; electron is skipped.
RUN npm install --no-audit --no-fund esbuild@^0.24.0 react@18.3.1 react-dom@18.3.1

COPY . .
RUN node --check main.js && node --check preload.js
RUN node --test
RUN npx esbuild src/renderer.jsx --bundle --outfile=renderer/app.js --loader:.jsx=jsx --format=iife --jsx=automatic

CMD ["node", "--test"]
