# עיצוב חשבון חלקי (Partial Invoice Designer)

Single-file web app (`app/index.html`) that takes a partial-invoice PDF for a subcontractor ("חשבון חלקי לקבלן משנה"), exported from the Electra ERP, and builds a designed, editable A4 document for download.

## Running
Open `app/index.html` in a browser. There is no build step and no server.
It needs internet access, because pdf.js and html2pdf.js load from cdnjs.

## Flow
1. **Upload**: drag and drop or pick a PDF (`takePdf`) → `pdfBuf`.
2. **Read**: `readPages` uses pdf.js to extract text items per page (`str, x, y, w, dir`).
3. **Parse**: `parseInvoice(pages)` is deterministic and coordinate-based. It returns `{ header:{company, doc, contractor}, fin, items }`:
   - fixes RTL/LTR text-direction quirks (`fix`) and merges fragments on the same line;
   - company block = top-right of page 1;
   - doc / contractor fields come from label regexes, with order-agnostic fallbacks (`codeLike`, `dateNear`);
   - items table: header columns are found by the "סעיף" and "תאור" headers, and a role is mapped per column (code/desc/unit/cq/prev/cum/pct/cur/price/total).
     - **Row bands:** a row is the band from its top line, the first number left of the description, down to the next top line. In tall rows the code and unit are vertically centred.
     - **Page breaks:** the last band of a page is carried over (`carry`), so a row split across pages is completed by the text above the next page's first row.
     - **Currency marks:** "שח" tokens are dropped before merging, because they glue to the amounts.
     - **Groups:** rows without a price become group names (`groups`);
   - payment page: anchored on "עבודות לפי חוזה". Amounts aligned to the main column go to `payment_rows`, the others are side values (e.g. קיזוז חו"ג).
4. **Render**: `render(data)` + `buildItems` (hierarchical code prefixes → מבנה/פרק/תת פרק headers and subtotals). The document is `contentEditable`.
5. **Checks**: `runChecks` runs these validations: qty×price per line, sum of lines vs "מחיר כולל", payment math, VAT, execution %, missing fields, dates, and non-integer quantities in unit items.
6. **Export**: two paths with the same A4 layout and margins (12/12/12/14 mm).
   - **Browser print (primary, "PDF איכותי / הדפסה"):** `window.print()` produces a vector PDF with sharp, searchable text.
     - **Print CSS:** `@page` adds "page / pages" bottom-left and the account number bottom-right (`#pageStyle`, set per invoice). Rows, cards, signatures and the title bar never split, `thead` repeats, and `document.title` becomes the file name.
     - **No top margin:** `@page` has no top margin, so Chrome never prints its own header (the date and the page title "invoice_…"). The top space is made by the content: `.p1` padding, `margin-top` after each page break, and a 12 mm spacer row (`tr.pspace`) at the top of the items table's repeating `thead`.
     - **Page 1:** page 1 is wrapped in `.p1`. `fitPage1` measures it and, if it is taller than one sheet, scales it down (`--p1z`, at least 70%). The whole first page then fits one sheet, including the summary table.
     - **Page order:** page 1, then a page with "ריכוז לפי מבנה", then a page break and the items table. The items title "פירוט סעיפי החשבון" is a row in its `thead`, so it repeats on every page. The table's column widths come from its `<colgroup>`, because a fixed layout would otherwise take them from the spanning title rows.
   - **Direct download (html2pdf, an image PDF).**
   - **Preview:** `fitPaper` shrinks the A4 page (CSS `zoom`) to the space next to the side panel, so it is never cut off. Print and the direct download use the real size.
   - **Footer counter:** it is `direction:ltr`, so it reads "2 / 9".
   - **Summary block:** the summary (title, cards, table, legend) is one `.sum-block` that is never split across pages. If it doesn't fit on page 1 it moves whole to the next page, in print and in the direct download.
   - **Cards and tables:** the cards above the summary table are a two-column grid. Tables never get wider than the page (`table-layout:fixed`, `max-width:100%`).
   - **Scroll:** the window is scrolled to the top during export, with `scrollX/scrollY: 0`. html2canvas renders blank pages when the window is scrolled.
   - **RTL text:** `#doc.exporting *{letter-spacing:.01px}` forces per-character rendering. Otherwise RTL text loses its spaces.
   - **Repeated header:** `paginateItems` splits the items table into page-sized tables, each with its own header and with page breaks between them. A group heading moves with the row after it. The table is restored after the export. The print dialog repeats `thead` natively.

## Two invoice formats
The ERP exports two layouts, and both are supported.
- **Items table (newer format):** it adds "כמות חוזה מקורית" (role `cq_orig`) and "מצטבר קודם" (`prev`), and activity codes may end in 3 digits.
  - The original qty is vertically centred in tall rows, so it never starts a row band.
  - Credit rows write the minus apart from the amount ("- שח" or a lone "-"). It is attached to the amount, and the token is dropped.
  - A "label:" never merges with an activity code next to it.
- **Payment page (newer format):** it has three columns ("סכום נוכחי", "סכום מצטבר קודם", "סכום מצטבר נוכחי"), found by their headers (`cols3`). Each row carries `cur3/prev3/cum3`, and a row with only a current amount (payable, VAT) is a `period` row.
  - The system's split is used only where it adds up. 0 + 0 against a non-zero cumulative means "not split", so the solver fills it, for example indexation from `idx_cur`.
  - The old "מצטבר פחות קיזוזים וחשבון קודם" check runs only for the single-column format, the one with a "קודם" row.
- **Indexation table:** `fin.idx_table` holds the rows of "טבלת התייקרויות לחשבונות חלקיים":
  - `base` (מדד בסיס …), `row` (one per invoice: חשבון, חודש ביצוע, סכום מצטבר, הסכום להתייקרות, חודש מדד, מדד, אחוז, התייקרות שוטפת), `subtotal` (סה"כ לערך בסיס) and `total` (סה"כ כללי);
  - `buildIdxTable` renders it on its own last page, with this invoice's row highlighted.

## Offline HTML package (package/)
`package/build-zip.sh` builds `package/dist/InvoiceDesigner-HTML.zip`: the app as a folder that opens by double-click, with no internet, server or Python.
- **Contents:** `index.html` is a copy of `app/index.html` with its CDN libraries pointed to `lib/` (pdf.js, pdf.js worker, html2pdf.js). It comes with a Hebrew `קרא אותי.txt`.
- **Worker:** the pdf.js worker is loaded as a plain script, because a page opened from a file cannot start a Web Worker.
- **Single file:** the script also builds `package/dist/InvoiceDesigner.html`, one self-contained file (about 2.4 MB) with the three libraries embedded, for sending as a single attachment.
- **Rebuild:** rebuild after any app change. `dist/` and `build/` are not committed.

## Windows EXE (exe/) – for a Priority procedure
- **What it is:** `exe/invoice-designer.js` is a command-line converter: ERP PDF in, designed PDF out (`--in`, `--out`, `--status`, `--checks`, `--json`, `--log`, `--logo`, `--browser`, `--timeout`). The exit codes are 0 OK, 1 warnings, 2 args/input, 3 not an invoice, 4 render, 5 timeout, 6 no browser. `exe/README.md` (Hebrew) is for the Priority developer.
- **How it works:**
  - It serves `app/index.html` unchanged from a loopback HTTP server, with pdf.js local, so it works offline.
  - It drives the installed Edge/Chrome headless over the DevTools protocol (Node's built-in WebSocket, no dependencies).
  - It calls `window.runHeadless(pdfBase64, {logo})` and prints with `Page.printToPDF`, `preferCSSPageSize`. This is the same engine and print CSS as "PDF איכותי / הדפסה".
- **App hooks:** `window.runHeadless` and `window.PDF_WORKER_SRC` are the app's only EXE-specific parts. They do not change the browser flow.
- **Build:** `exe/build.sh` packs it with Node SEA into `exe/dist/InvoiceDesigner.exe`, the official Windows node.exe plus a blob with the program, index.html and pdf.js. It also builds a Linux build with identical contents for testing. `dist/` and `build/` are not committed.
- **Tests:** `node tests/exe.test.js` (or `EXE=exe/dist/invoice-designer-linux node tests/exe.test.js`) runs it on `tests/fixtures/sample-invoice.pdf`. That is a SYNTHETIC invoice in the ERP layout, generated by `tests/fixtures/make_sample_invoice.py`; it has no customer data.

## Number format and header
- **Numbers:** decimals are shown only when the number has them (`money`: 1,267 / 7.20; `qty`: up to 3 decimals, none when whole). This also applies to index values (109.4, not 109.4000) and percentages.
- **Header:** the company header shows no branch (סניף) line.

## Structures table (ריכוז לפי מבנה)
This table comes right before "פירוט סעיפי החשבון", on the same page. It has one row per top-level structure ("סה"כ למבנה: <code> <name>", with its current amount, Σ סכום נוכחי, and its cumulative amount). A "סה"כ" row is added only when there is more than one structure. `buildItems` collects the rows (`structures`) while it builds the items table.

## Items table (פירוט סעיפים)
Columns are defined in `ITEM_COLS` (display order, header, width, cell value). PDF → app names: סעיף→מספר פעילות, תאור→תאור פעילות, יחידה→יח' מידה, כמות חוזה→כמות חוזה מעודכנת, מצטבר קודם→כמות מצטברת קודמת (role `prev`, when the PDF has it), כמות נוכחית, מחיר יחידה, תשלום %→ביצוע %, כמות מצטברת→כמות מצטברת נוכחית, סה"כ מצטבר→סכום מצטבר.
- **Computed:** `סכום נוכחי` = כמות נוכחית × מחיר יחידה (`curAmt`). It is also summed in subtotals.
- **Empty for now:** `כמות חוזה מקורית` has a header only. The user will define its logic later.
- **Layout:** the table has a fixed layout (`table-layout:fixed`, `width:100%`), so it is always exactly the page width.
  - **Column widths:** the amount columns are sized for amounts in the hundreds of millions, and the description column takes the rest.
  - **Fitting:** `fitNumbers` shrinks any number, activity code or header that is wider than its cell, down to 70%. Only then does it wrap. Header words are never broken in the middle.

## User rules for the summary table – do not break
These were set by the user, and some were broken once and had to be fixed again. `tests/summary.test.js` checks them. Run it before every commit that touches the summary table: `NODE_PATH=$(npm root -g) node tests/summary.test.js`.
1. **Column order**, right to left: תיאור, סכום לחשבון חלקי, + / − / =, מצטבר קודם, מצטבר נוכחי.
2. **Title:** the cards (contract / indexation data) come first, and the title "טבלה מסכמת" sits right above the table.
2a. **Index basket:** every "מדד בסיס …" section of the indexation table is read, with its share: the % written on the line, else the share of the amount subject to indexation. With two or more indices, the הצמדה card lists them all by %, as a table with columns for the index (base month), % הצמדה and base value. The current indexation (`idx_cur`) sums this invoice's row of every index.
2b. **Indexation:**
   - **Grouping:** every row whose text is about indexation goes to the התייקרויות block, matched in any spelling (`IDX_RE`).
   - **Position:** it sits ABOVE "סה"כ כולל התייקרות", also when the invoice subtracts it only after that subtotal.
   - **Subtotal:** in that case the subtotal shown is recalculated to include it.
3. **No blank cells:**
   - a regular row without an amount for this invoice gets סכום לחשבון חלקי = 0 and מצטבר קודם = מצטבר נוכחי;
   - a subtotal without one gets the running sum of the rows above it;
   - when the solver cannot split two rows, the checks panel says so.
4. **Retention** (עכבון) is its own block, last before סיכום.
5. **Deductions:** the deductions block closes with "מצטבר לאחר קיזוזים", which excludes retention.
6. **Hidden rows:** "סה"כ חשבון זה" and the "מצטבר … קודם" rows of סיכום are not shown. The "סה"כ" row covers them.
7. **The pre-VAT total** reads "סה"כ", and every column of it is filled. Each column is the sum of the column as displayed: every subtotal shown sets the running sum, and every + / − row below it adds or subtracts. If the result differs from the invoice's payable, the checks panel says so.
9. **The total is shown once.** A subtotal that closes the last block before סיכום and equals "סה"כ" in every column is not shown. This covers "מצטבר לאחר קיזוזים" and the retention total.
8. **Duplicate row:** "… חשבון נוכחי (מצטבר: X)" is the current amount of the row whose cumulative is X. It is not shown as its own row.

## Summary table (טבלה מסכמת)
`buildSummary(fin.summary)` renders on page 1, below the KPIs. Page 1 has no other financial tables, and the KPIs have no incl.-VAT tile. The data shape is `{ info:{orig, boq, incl_exc, balance, exc_mgr, overrun_mgr, adv_given, adv_left, due_date}, rows:[{label, op:'+'|'-'|'=', cur, cum, prev}], vat_rate }`.
- **Rule:** show only what the invoice contains. Rows render in invoice order, and missing info fields, rows or cards are not shown. Zero values are shown.
- **No data:** with no summary data at all, the full `SUM_TEMPLATE` catalogue renders as an empty template.
- **Blocks:** blocks (עבודות / התייקרויות / קיזוזים וניכויים / סיכום) are assigned by label (`SUM_GROUPS`). A `=` row closes the current block. An unknown `-` row goes to קיזוזים.
  - **Indexation rows:** `IDX_RE` matches התייקרות / התיקרות / הצמדה / מדד, but not "לחישוב", the payable or VAT. See user rule 2.
  - **Retention:** retention (עכבון) is its own block, last before סיכום.
  - **Deductions subtotal:** the block's last `=` row is labelled "מצטבר לאחר קיזוזים" and excludes retention the invoice had already subtracted, so it plus retention = "סה"כ".
  - **Payable:** the payable from the חו"ג table, which is after the offsets, replaces the main table's.
  - **Block order:** blocks are rendered in the fixed order `SUM_ORDER`, so all deductions sit above the payable total.
  - **Offset rows:** the חו"ג offset rows are merged into the main table right after the "קודם" row, and rows that repeat a main label are dropped.
  - **Signs:** the + / − / = column sits between סכום לחשבון חלקי and the cumulative columns.
- **Emphasis:** the pre-VAT total is the emphasised row. It is labelled "סה"כ" and every column is summed, as a running sum over the rows above it in the invoice's own order (a `=` row replaces the sum). The invoice's own figures win. The incl.-VAT total is a quiet row.
- **Parsing:** `parseInvoice` fills `fin.summary` from the payment page (op inferred from the label). The single amount column is split by `splitRows` into cum / prev / cur.
  - **Row kinds:** rows up to the first "קודם" row are cumulative. That row is the previous total. Rows after it are this invoice's amounts.
  - **Current amounts:** for works (עבודות לפי חוזה) it is Σ סכום נוכחי of the BOQ (`boq_cur`), used only when the other works rows are 0. For indexation it is this invoice's "התייקרות שוטפת" in the indexation table (`idx_cur`).
  - **Other rows:** rows with amount 0 → 0.
  - **Solving from subtotals:** each subtotal (=) equals the subtotal before it plus the rows between them. When exactly one value in such a segment is unknown, it is solved, repeated until nothing changes. Two subtotals in a row with the same amount share the current amount. The previous amount is cum − cur.
  - **Signs:** a deduction already written as a negative amount is added as is.
  - **Known current amounts:**
    - a row whose cumulative equals the BOQ total (e.g. the works subtotal) gets `boq_cur`;
    - a percentage row (e.g. "פחות עכבון (5.00%)") is that % of the current amount of the subtotal above it, when the cumulative amounts agree;
    - a current-period row naming its cumulative ("… חשבון נוכחי (מצטבר: 431 003.37)") gives that row's current amount and is then dropped.
  - **Limit:** if two rows in one segment are still unknown, only their sum is determined and they stay blank.
  - **Deductions:** a label starting with "פחות" is a deduction.
  - **Fallbacks:** when the previous total is 0, prev = 0. Otherwise the total right above "קודם" is split by the previous total.
  - **Checks:** `runChecks` compares the computed previous total and invoice amount with the invoice's "מצטבר בחשבון קודם" and "סה"כ לתשלום". The main column becomes `rows`, the חו"ג offset table becomes `offset`, plus contract scope, % execution and index linkage. The ERP writes gershayim as a single quote (סה'כ), which is normalised to ".
- **Columns:** right to left: סכום לחשבון חלקי, מצטבר קודם, מצטבר נוכחי (`SUM_COLS`), so it reads חשבון + קודם = נוכחי. Only columns that have data are shown.

## Notes
- The logo is stored via `window.storage` (the Claude-artifact API). The local fallback shim at the top of the script maps it to `localStorage`.
- `window.__renderDemo(data)` is a test hook: it renders data without a PDF.
- Hebrew UI, `dir="rtl"`. Numbers and Latin codes are wrapped LTR via `T()` / `L()` / `.num`.
- Brand colours are CSS variables in `:root` (navy `#1f3a5f`, amber `#e8a33d`).
