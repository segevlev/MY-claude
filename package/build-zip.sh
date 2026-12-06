#!/usr/bin/env bash
# Builds package/dist/InvoiceDesigner-HTML.zip (the app as a folder) and package/dist/InvoiceDesigner.html (one self-contained file).
# Both open by double-click, offline.
# app/index.html is copied with its two CDN libraries (pdf.js, html2pdf.js) replaced by local copies in lib/.
set -euo pipefail
cd "$(dirname "$0")"
OUT=dist/InvoiceDesigner-HTML
rm -rf build "$OUT" dist/InvoiceDesigner-HTML.zip
mkdir -p build "$OUT/lib"

# the exact library versions the app loads from the CDN
(cd build && npm pack pdfjs-dist@3.11.174 html2pdf.js@0.10.1 --silent >/dev/null && for f in *.tgz; do mkdir -p "${f%.tgz}" && tar -xzf "$f" -C "${f%.tgz}"; done)
cp build/pdfjs-dist-3.11.174/package/build/pdf.min.js build/pdfjs-dist-3.11.174/package/build/pdf.worker.min.js "$OUT/lib/"
cp build/html2pdf.js-0.10.1/package/dist/html2pdf.bundle.min.js "$OUT/lib/"

# index.html with local libraries. The worker is loaded as a plain script: a page opened from a file
# cannot start a Web Worker, so pdf.js then reads the PDF on the page itself.
sed -e 's#https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>#lib/pdf.min.js"></script><script src="lib/pdf.worker.min.js"></script><script>window.PDF_WORKER_SRC = "lib/pdf.worker.min.js";</script>#' \
    -e 's#https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js#lib/html2pdf.bundle.min.js#' \
    ../app/index.html > "$OUT/index.html"
grep -q 'lib/pdf.min.js' "$OUT/index.html" && grep -q 'lib/html2pdf.bundle.min.js' "$OUT/index.html" && ! grep -q '<script src="https://' "$OUT/index.html" \
  || { echo "CDN references were not replaced – check app/index.html" >&2; exit 1; }

# a single self-contained file as well: the same page with the three libraries embedded, nothing else needed
python3 - "$OUT" dist/InvoiceDesigner.html <<'PY'
import sys, pathlib
out, single = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
html = (out / 'index.html').read_text(encoding='utf-8')
for name in ['pdf.min.js', 'pdf.worker.min.js', 'html2pdf.bundle.min.js']:
    js = (out / 'lib' / name).read_text(encoding='utf-8').replace('</script', '<\\/script')
    tag = f'<script src="lib/{name}"></script>'
    assert tag in html, tag
    html = html.replace(tag, f'<script>/* {name} */\n{js}\n</script>')
assert 'src="lib/' not in html
single.write_text(html, encoding='utf-8')
PY

cp README.txt "$OUT/קרא אותי.txt"
(cd dist && zip -q -r -9 InvoiceDesigner-HTML.zip InvoiceDesigner-HTML)
ls -la dist
