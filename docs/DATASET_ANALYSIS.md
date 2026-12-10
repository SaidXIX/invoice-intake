# Dataset Analysis: `samples/`

Analysis of the sample invoice dataset: the README, all 10 invoices and `expected.json`. Every sum was checked by hand.

## 1. Files and formats

| Path | Format |
|---|---|
| `samples/invoices/invoice_01.txt` … `invoice_10.txt` | Plain text, LF line endings. 8 are ASCII; 03 (`°`, `é`) and 08 (`€`) are UTF-8 |
| `samples/expected.json` | A list of 10 expected results with `file`, `status`, `rejection_reason`, `supplier_name`, `invoice_number`, `invoice_date`, `currency`, `total`, `tax_amount` and `line_items[]` (`description`, `quantity`, `unit_price`, `amount`) |
| `samples/README.txt` | Output rules, the validation rule and how accuracy is scored |

There are no PDFs, images or scans. Every input is already text.

### Rules from the README

- `invoice_date` is ISO `YYYY-MM-DD`. It is `null` when the date written on the invoice is not a valid date.
- `currency` is the ISO 4217 code (SAR, USD, EUR, DZD), whatever symbol the invoice uses.
- Numbers are plain decimals with two places.
- A discount is a line item with a negative amount.
- `status` is `"accepted"` or `"rejected"`. A rejected invoice carries a `rejection_reason`; the wording may differ, but the cause must match.
- For a rejected invoice, the fields hold the values as written on the invoice.
- **Validation rule:** an invoice is accepted when the sum of the line item amounts plus the tax amount equals the total, the invoice date is a valid date, and supplier name, invoice number, invoice date, currency and total are present.
- **Accuracy:** score each field per invoice (`supplier_name`, `invoice_number`, `invoice_date`, `currency`, `total`, `tax_amount`, `line_items` with all lines correct, and `status`) and print the accuracy per field over the 10 invoices.

## 2. Per-invoice summary

| File | Template | Supplier | Invoice no. | Date as written → expected | Currency as written → ISO | Lines | Tax | Total | Status |
|---|---|---|---|---|---|---|---|---|---|
| 01 | A | Example Stationery Co. | INV-2026-0142 | `2026-10-05` → 2026-10-05 | `SAR` → SAR | 3 | VAT 15% 240.30 | 1,842.30 | accepted |
| 02 | B | Sample Cloud Hosting LLC | SCH-88213 | `14 October 2026` → 2026-10-14 | `$` → USD | 3 | 0% 0.00 | 545.10 | accepted |
| 03 | D (French) | Demo Fournitures SARL | F-2026/0457 | `03/11/2026` → 2026-11-03 | `DA` → DZD | 3 | TVA 19% 51 224,00 | 320 824,00 | accepted |
| 04 | A | Sample Print Works | PW-00731 | `2026-10-21` → 2026-10-21 | `SAR` → SAR | 2 | VAT 15% 579.00 | 4,539.00 | **rejected** |
| 05 | B | Example Freight Services | EFS/26/1190 | `Oct 28, 2026` → 2026-10-28 | `EUR` → EUR | 3 (incl. discount) | 20% 123.40 | 740.40 | accepted |
| 06 | C | Demo Catering House | DC-5521 | `2026-11-09` → 2026-11-09 | `SR` → SAR | 4 | 15% 311.25 | 2,386.25 | accepted |
| 07 | A | Sample IT Parts Trading | SIP-2026-309 | `31/02/2026` → `null` | `USD` → USD | 2 | VAT 5% 97.20 | 2,041.20 | **rejected** |
| 08 | C | Example Training Institute | ETI-0064 | `12.11.2026` → 2026-11-12 | `€` → EUR | 1 | 0% 0.00 | 4,320.00 | accepted |
| 09 | B | Demo Maintenance Co. | *(none)* → `null` | `2026-11-16` → 2026-11-16 | `SAR` → SAR | 2 | 15% 270.00 | 2,070.00 | **rejected** |
| 10 | A | Sample Translation Bureau | STB-26-0918 | `18 November 2026` → 2026-11-18 | `US$` → USD | 3 | VAT 10% 180.60 | 1,986.60 | accepted |

Every invoice is billed to the same customer, `Demo Client Ltd`.

## 3. Accepted and rejected examples

**7 accepted:** 01, 02, 03, 05, 06, 08, 10. In each, Σ line amounts + tax = total, for example:

- 01: 1,068.00 + 150.00 + 384.00 = 1,602.00; + 240.30 = 1,842.30 ✓
- 03: 116 000 + 128 000 + 25 600 = 269 600; + 51 224 = 320 824 ✓
- 05: 592.00 + 75.00 − 50.00 = 617.00; + 123.40 = 740.40 ✓ (the discount line is counted)
- 06: 1,280 + 550 + 185 + 60 = 2,075.00; + 311.25 = 2,386.25 ✓
- 10: 1,476.00 + 210.00 + 120.00 = 1,806.00; + 180.60 = 1,986.60 ✓

**3 rejected**, one per cause:

| File | Cause | Evidence |
|---|---|---|
| 04 | Arithmetic | Lines 2,900 + 960 = 3,860, plus VAT 579 = **4,439**, but it states `TOTAL DUE 4,539.00` (100 too much). Subtotal and VAT are right; only the total is wrong. Expected reason: "Line items plus tax do not add up to the stated total." |
| 07 | Invalid date | `Invoice Date: 31/02/2026` → expected `invoice_date: null`. Its sums are correct (849 + 1,095 = 1,944; + 97.20 = 2,041.20). Expected reason: "Invoice date is not a valid date." |
| 09 | Missing field | No invoice number at all (no `Reference:` line, unlike 02 and 05) → `invoice_number: null`. Sums are correct (1,260 + 540 = 1,800; + 270 = 2,070). Expected reason: "Required field missing: invoice number." |

For rejected invoices, the other fields keep the values as written. For example, 04 keeps `total: 4539.0`, not the corrected figure.

## 4. Variations

### Layouts (4 templates)

- **A: column table** (01, 04, 07, 10): supplier on the first line, `TAX INVOICE`, then `Invoice No:` / `Invoice Date:` / `Bill To:` / `Currency:` labels, a fixed-width table (`Description  Qty  Unit Price  Amount`) between dashed rules, then `Subtotal` / `VAT n%` / `TOTAL DUE`.
- **B: numbered "From/To" list** (02, 05, 09): `INVOICE`, `From:` (supplier), `To:` (customer), `Reference:` (invoice number), `Issued on …` (date). Items look like `1. Virtual server, 8 vCPU, monthly - 3 x $ 160.00 = $ 480.00`. Totals: `Net amount` / `Tax (n%)` / `Amount payable`.
- **C: compact pipe-separated** (06, 08): one header line `Demo Catering House | Invoice DC-5521 | 2026-11-09 | Customer: Demo Client Ltd`. Items sit on one line, split by `;`, as `40 x Lunch box, standard @ 32.00 = 1,280.00`. Totals in prose: `Subtotal SR 2,075.00, tax 15% SR 311.25, total SR 2,386.25.`
- **D: French table** (03): `FACTURE N° F-2026/0457`, `Date :`, `Client :`, columns `Désignation / Qté / Prix unitaire / Montant`, totals `Total HT / TVA 19 % / Total TTC`.

### Languages

English, plus French in 03 (`FACTURE`, `Désignation`, `Qté`, `Prix unitaire`, `Montant`, `Total HT`, `TVA`, `Total TTC`).

### Currencies

The output must be an ISO code, whatever the invoice shows:

| As written | Expected | File |
|---|---|---|
| `Currency: SAR` | SAR | 01, 04 |
| `SAR` prefix on amounts | SAR | 09 |
| `SR 2,075.00` | SAR | 06 |
| `$ 480.00` | USD | 02 (bare `$` is ambiguous in general) |
| `Currency: US$` | USD | 10 |
| `Currency: USD` | USD | 07 |
| `EUR 118.40` | EUR | 05 |
| `€ 4,320.00` | EUR | 08 |
| `14 500,00 DA` (suffix) | DZD | 03 |

### Dates

| As written | Style | Expected | File |
|---|---|---|---|
| `2026-10-05` | ISO | 2026-10-05 | 01 (also 04, 06) |
| `14 October 2026` | day, month name | 2026-10-14 | 02 |
| `18 November 2026` | day, month name | 2026-11-18 | 10 |
| `Oct 28, 2026` | US, short month name | 2026-10-28 | 05 |
| `03/11/2026` | DD/MM (read as US MM/DD it would be March 11) | 2026-11-03 | 03 |
| `12.11.2026` | DD.MM | 2026-11-12 | 08 |
| `31/02/2026` | DD/MM, invalid | `null` | 07 |
| `Issued on 2026-11-16` | ISO inside prose | 2026-11-16 | 09 |

### Numbers

| As written | Format | File |
|---|---|---|
| `1,842.30` | comma for thousands, dot for decimals | 01, 04, 06, 07, 10 |
| `269 600,00` | space for thousands, comma for decimals (a plain space U+0020, not a non-breaking one) | 03 |
| `18450` | no separator | 10 |
| `0.08` | sub-unit price | 10 |
| `-50.00` | negative, after the currency (`EUR -50.00`) | 05 |

### Labels for the same field

- Invoice number: `Invoice No:`, `Reference:`, `FACTURE N°`, `Invoice DC-5521` (inline)
- Date: `Invoice Date:`, `Issued on`, `Date :`, bare value in a pipe field
- Supplier: first line, `From:`, first pipe field
- Customer (must not be taken as supplier): `Bill To:`, `To:`, `Client :`, `Customer:`
- Total: `TOTAL DUE`, `Amount payable`, `Total TTC`, `total`
- Tax: `VAT 15%`, `Tax (0%)`, `TVA 19 %`, `tax 15%`
- Subtotal: `Subtotal`, `Net amount`, `Total HT`

Tax rates seen: 0, 5, 10, 15, 19 and 20%.

## 5. Duplicates and edge cases

### Duplicates

**None.** All 10 invoices have different suppliers and invoice numbers. The only repetition is shared templates (01, 04, 07 and 10 look nearly the same) and the shared customer. A real service should still detect duplicates, for example by supplier + invoice number, possibly also date and total, but this sample does not test it.

### Edge cases that would break a naive parser

- **`Total HT` contains the word "Total"** (03). Matching the first "Total" picks the subtotal, not the total (`Total TTC`).
- **Commas inside descriptions:** `Brochure printing, 1,000 copies` (04), `Virtual server, 8 vCPU, monthly` (02), `Lunch box, standard` (06). Splitting on commas breaks these, and `1,000` must stay part of the text, not become a quantity. In 06, items are separated by `;` but descriptions still contain commas.
- **Discount as a line item** (05): `Loyalty discount - 1 x EUR -50.00 = EUR -50.00`. It must stay a line with a negative unit price and amount, not be dropped.
- **0% tax** (02, 08): `tax_amount` must be `0.0`, not `null`.
- **Float precision:** 18450 × 0.08 and sums like 1068 + 150 + 384 need decimal arithmetic or a tolerance when comparing to the total.
- **The check uses line items + tax = total**, not the printed subtotal. In 04 the subtotal matches the lines; only the total is wrong.
- **A missing field must come back as `null`** (09). An extractor, especially an LLM, must not invent a number or reuse another value such as the customer name.
- **An invalid date should be parsed, then rejected.** `31/02/2026` looks well formed, so a regex alone will accept it.
- **Supplier vs customer:** the supplier is the first line (A, D), the `From:` line (B) or the first pipe field (C). It must not be confused with the `Bill To:` / `To:` / `Client :` / `Customer:` value (`Demo Client Ltd` on every invoice).
- **Values that need inference:** the date order (03, 07, 08) depends on locale, which here can only be inferred from language or currency. The currency in 02, 05, 06, 08 and 09 is shown only as a symbol or code on amounts, never as a labelled field.
- **Qty × unit price = amount holds on every line** in all 10 samples, so it can serve as an extra guard on line extraction.
- **Number output:** `expected.json` serializes numbers as JSON numbers (`1842.3`), while the README asks for two decimal places; comparisons should be numeric, not string-based. Quantities are integers.
- **Not exercised here, but likely in general:** more than one rejection cause at once (which reason to report, or all of them?), rounding differences of ±0.01, multi-page or OCR'd input, more than one tax rate, amounts with tax included, and duplicate submissions.

## 6. What a general-purpose invoice extraction service must handle

1. **Layout-independent field finding:** label synonyms across languages (`Invoice No` / `Reference` / `Facture N°`), headers on one line or several, and tables, numbered lists or inline prose for line items.
2. **Locale-aware number parsing:** comma or dot as the decimal mark, space, comma or dot as the thousands mark, negatives, and currency symbols before or after the amount. Output plain decimals with 2 places.
3. **Robust date parsing:** ISO, month names (full and short, ideally in several languages), and numeric DD/MM vs MM/DD resolved from locale clues. Then a calendar check, giving `null` for impossible dates.
4. **Currency mapping:** symbols and local abbreviations (`$`, `US$`, `€`, `SR`, `DA`) to ISO 4217, with a rule for ambiguous symbols.
5. **Line-item structure:** description (which may contain commas and numbers), quantity, unit price and amount, with discounts kept as negative lines. Checking qty × price = amount per line is a useful extra guard.
6. **Validation:** required fields present (supplier, number, date, currency, total), a valid date, and Σ line amounts + tax = total using decimal arithmetic. Return `accepted` or `rejected` with a reason.
7. **Honest nulls:** report missing values as missing, never guessed.
8. **Accuracy scoring** per field (supplier, number, date, currency, total, tax, line_items all-or-nothing, status) over the set, as the README requires.
9. **Duplicate detection and multiple-error reporting:** not tested by this sample, but expected in production.
