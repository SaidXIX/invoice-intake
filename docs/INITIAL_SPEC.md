Create `docs/SPEC.md` for the invoice intake service.
Use `docs/DATASET_ANALYSIS.md`, `samples/README.txt`, and `samples/expected.json` as the sources of truth.
This is an implementation specification for a general-purpose invoice extraction service, not a parser designed specifically for the ten sample invoices.
1. Objective
Build a reusable service that accepts supplier invoice text and extracts structured invoice data using an LLM.
2. Technology

* Node.js
* TypeScript
* PostgreSQL
* Docker and Docker Compose
* An LLM provider accessed through an abstraction

3. Input
An API request containing invoice text.
4. Extracted fields

* supplier_name
* invoice_number
* invoice_date (ISO YYYY-MM-DD or null)
* currency (ISO 4217 or null)
* total
* tax_amount
* line_items:
   * description
   * quantity
   * unit_price
   * amount

Missing or uncertain values must not be fabricated.
5. Extraction behavior
The service must handle different invoice layouts, languages, date formats, number formats, currency representations, and line-item structures.
It must preserve negative discount lines and distinguish suppliers from customers.
6. Validation
An invoice is accepted only when:

* Supplier name is present.
* Invoice number is present.
* Invoice date is valid.
* Currency is present.
* Total is present.
* Sum of line-item amounts plus tax equals total.

Use decimal-safe monetary arithmetic.
Rejected invoices must be persisted with their extracted values and rejection reasons.
7. Response
Return the extracted invoice fields alongside:

* status
* rejection_reason
* warnings
* processing_metadata (provider, model, token usage, estimated cost, processing duration)

Keep processing metadata optional when unavailable.
8. Persistence
Store accepted and rejected extraction results in PostgreSQL.
9. Evaluation
Provide one command that processes the ten supplied invoices, compares results with expected.json, and reports accuracy for:

* supplier_name
* invoice_number
* invoice_date
* currency
* total
* tax_amount
* line_items
* status

Also report cost per document.
10. Integration
The extraction functionality must be reusable independently of the HTTP transport layer.
Expose a clean API contract and keep the LLM provider replaceable.
11. Engineering constraints

* No supplier-specific hardcoded parsing rules.
* No fabricated invoice values.
* Separate extraction from deterministic validation.
* Handle LLM failures and malformed responses.
* Keep implementation appropriate for the three-hour assessment.

12. Acceptance criteria
The service must:

* Start with one Docker Compose command.
* Expose an invoice extraction API.
* Persist accepted and rejected results.
* Process all ten sample invoices.
* Produce the required field-level accuracy and cost report.

13. Prompt Management and Caching

* Keep system instructions and extraction schemas stable and separate from invoice-specific input.
* Place variable invoice content after the reusable prompt instructions.
* Use provider-supported prompt caching when available.
* Do not assume caching is active; verify provider support and cache usage from API responses.
* Track cached input tokens separately when reported by the provider.
* Measure and report the impact of caching on token consumption and estimated cost.
* Keep prompt templates versioned so extraction behavior is reproducible.
* Avoid unnecessary changes to stable prompt content that could invalidate provider caches.

Do not write application code or install dependencies.
Do not modify any other existing files.