#!/usr/bin/env bash
# Builds dist/InvoiceDesigner.exe (Windows x64) – a single file: the official Node.js runtime with this program,
# app/index.html and pdf.js embedded (Node "single executable application", SEA). Runs on Linux or macOS.
# Also builds dist/invoice-designer-linux (same contents) so the packaged program can be tested here.
set -euo pipefail
cd "$(dirname "$0")"
NODE_VERSION=22.11.0                       # the blob and the runtime must be the same Node version
FUSE=NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
mkdir -p build dist

[ -d node_modules/pdfjs-dist ] || npm install --no-audit --no-fund

# 1. the Node runtimes: Linux (to generate the blob, and for the test build) and Windows (the EXE)
if [ ! -x build/node-linux/bin/node ]; then
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz" -o build/node-linux.tar.xz
  mkdir -p build/node-linux && tar -xJf build/node-linux.tar.xz -C build/node-linux --strip-components=1
fi
if [ ! -f build/node.exe ]; then
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/win-x64/node.exe" -o build/node.exe
fi

# 2. the blob: the program + embedded files
cat > build/sea-config.json <<EOF
{
  "main": "invoice-designer.js",
  "output": "build/sea-prep.blob",
  "disableExperimentalSEAWarning": true,
  "useSnapshot": false,
  "useCodeCache": false,
  "assets": {
    "index.html": "../app/index.html",
    "pdf.min.js": "node_modules/pdfjs-dist/build/pdf.min.js",
    "pdf.worker.min.js": "node_modules/pdfjs-dist/build/pdf.worker.min.js"
  }
}
EOF
build/node-linux/bin/node --experimental-sea-config build/sea-config.json

# 3. inject it into the runtimes
cp build/node.exe dist/InvoiceDesigner.exe
npx --yes postject dist/InvoiceDesigner.exe NODE_SEA_BLOB build/sea-prep.blob --sentinel-fuse "$FUSE"
cp build/node-linux/bin/node dist/invoice-designer-linux
npx --yes postject dist/invoice-designer-linux NODE_SEA_BLOB build/sea-prep.blob --sentinel-fuse "$FUSE"

# 4. the delivery folder
cp config.example.json dist/config.json
cp README.md dist/README.md
(cd dist && rm -f InvoiceDesigner-win-x64.zip && zip -q -9 InvoiceDesigner-win-x64.zip InvoiceDesigner.exe config.json README.md)
ls -la dist
