# Finance Dashboard (two depreciation books) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Finance dashboard with Schedule II and Income Tax (per block) depreciation books, data-gap reporting, settings, year closing and Excel/print export.

**Architecture:** A pure calculation module (`finance-books.ts`) is fed by one SQL loader. It produces live figures for open years. Closing a year writes the same figures to `depreciation_schedules` (Schedule II) and `it_block_years` (Income Tax), and a trigger then locks them. The web page reads summary, asset and block endpoints and builds the Excel file in the browser with exceljs.

**Tech Stack:** NestJS 11, PostgreSQL 17, zod, node:test (API); React 19, TanStack Query, Tailwind 4, vitest, exceljs (web).

**Spec:** `docs/superpowers/specs/2026-12-07-finance-dashboard-design.md`

## Global Constraints

- New migrations only: `apps/api/db/migrations/073_finance_books.sql` and later. Never edit 001–072.
- Never commit, branch or push. Never read or print `.env`. Nothing against production.
- Every endpoint calls `assertCan` from `policy.ts`. Asset rows go through `withFieldPermissions(db, req.user, { items })`.
- Tailwind classes only. IAC colours: navy `#333F90`, red `#CC2632`, yellow `#F0C63E`, sky `#6FC0DF`. No hover shadows or movement. Usable at 375 px.
- No new email types. No new npm dependencies.
- Money is rounded to whole rupees. The financial year runs 1 April to 31 March and is named by its start year (`2025` = FY 2025-26).
- Rates are shown as "set by Finance", never as statutory fact.
- Shell: PowerShell. Migrate the test DB with `cd apps/api; npx tsx --import ./test/use-test-database.ts src/cli.ts migrate`.
- Run one integration file with `cd apps/api; $env:NODE_ENV='test'; npm run test:integration:focused -- test/<file>.ts`.

## Review Focus

1. **A closed year with an asset that had no stored row** (it was blocked at closing and fixed later). It must show charge 0 and the flag `NOT_IN_CLOSED_YEAR`, not a recalculated figure. Test in Task 4.
2. **An Income Tax block with no opening WDV entered for 2025.** The block shows `openingMissing: true`, its figures use opening 0, and the Data gaps tab lists it. It must not quietly look complete. Test in Task 2 and Task 3.
3. **An asset put to use after the selected FY, or disposed before it.** It is left out of that year's figures but is not a data gap. Test in Task 2.
4. **An Auditor whose field permissions hide `purchaseCost`.** Asset rows come back without cost, totals are still returned, and no 500 error. Test in Task 3.
5. **Residual value greater than cost, or 0 life** (old imported data). The calculation must not throw or divide by zero: life 0 falls back to the class default, and residual is capped at cost. Test in Task 2.

---

### Task 1: Schema, seeds and the view permission

**Files:**
- Create: `apps/api/db/migrations/073_finance_books.sql`
- Modify: `apps/api/src/policy.ts` (Action union, RULES)
- Modify: `apps/web/src/types.ts` (Action union)
- Modify: `apps/api/test/policy.test.ts` (expected capability sets for finance, executive, auditor)

**Interfaces:**
- Produces:
  - The policy action `'finance.dashboard_view'`, granted as `R(true, false, false, ['FINANCE', 'EXECUTIVE', 'AUDITOR'])`.
  - The tables listed below.

- [ ] **Step 1: Update `policy.test.ts`** so `capabilities()` for Finance, Executive and Auditor includes `'finance.dashboard_view'`, and a team member (no global role) does not. Add:
  ```ts
  assert.equal(can({ roles: ['EMPLOYEE'], teams: [{ teamId: IT, teamCode: 'IT', level: 'LEAD' }] }, 'finance.dashboard_view'), false);
  ```
- [ ] **Step 2: Run** `cd apps/api; npx tsx --test test/policy.test.ts`. Expect FAIL (unknown action / missing from set).
- [ ] **Step 3: Add the action** to `policy.ts` and `apps/web/src/types.ts`.
- [ ] **Step 4: Write `073_finance_books.sql`** (wrapped in `BEGIN; … COMMIT;` like the others):
  - `ALTER TABLE assets ADD COLUMN disposal_proceeds numeric(14,2) CHECK (disposal_proceeds >= 0), ADD COLUMN it_block_code text;`
  - `it_blocks(code text PK, label text NOT NULL, rate_percent numeric(5,2) NOT NULL CHECK (rate_percent BETWEEN 0 AND 100), active boolean NOT NULL DEFAULT true, notes text, version int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now())`. Seed the 8 blocks from spec §5.1 (`BUILDING_RES` 5, `BUILDING` 10, `FURNITURE` 10, `PLANT_MACHINERY` 15, `MOTOR_CAR` 15, `COMPUTERS` 40, `INTANGIBLES` 25, `NO_DEPRECIATION` 0).
  - Add an FK `assets.it_block_code → it_blocks(code)`.
  - `it_block_mappings(id uuid PK DEFAULT gen_random_uuid(), category_code text NOT NULL, asset_type text, block_code text NOT NULL REFERENCES it_blocks(code), version int NOT NULL DEFAULT 1)` plus `CREATE UNIQUE INDEX … ON it_block_mappings(category_code, coalesce(asset_type,''))`. Seed the category rows from §5.1. The Land subcategory goes to `NO_DEPRECIATION`, but only for the `asset_type` values that exist in `reference_values` or `assets` under 'Land & Building'. Use `INSERT … SELECT DISTINCT asset_type FROM assets WHERE category='Land & Building' AND asset_type ILIKE '%land%'`.
  - `companies_act_classes(id uuid PK, category_code text NOT NULL, asset_type text, schedule_ii_entry text NOT NULL, useful_life_years numeric(5,2), residual_percent numeric(5,2) NOT NULL DEFAULT 5 CHECK (residual_percent BETWEEN 0 AND 100), calculation_type text NOT NULL CHECK (calculation_type IN ('SLM','WDV','NONE')), version int NOT NULL DEFAULT 1)`, with the same unique index. Seed from §5.2. The subcategory rows (laptops/desktops 3, servers/network 6, car 8, two-wheeler 10, building 60, land NONE) are inserted from the matching `asset_type` values that exist, selected with `ILIKE` patterns: `%laptop%|%desktop%`, `%server%|%switch%|%router%|%firewall%`, `%car%`, `%scooter%|%bike%|%motor cycle%`, `%land%`, `%building%`.
  - `it_block_years(block_code text REFERENCES it_blocks(code), financial_year_start int, opening_wdv numeric(14,2) NOT NULL, additions_full numeric(14,2), additions_half numeric(14,2), sale_proceeds numeric(14,2), depreciation numeric(14,2), closing_wdv numeric(14,2), possible_gain numeric(14,2), source text NOT NULL CHECK (source IN ('OPENING_ENTRY','CALCULATED')), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (block_code, financial_year_start))`.
  - `depreciation_years(book text CHECK (book IN ('COMPANIES','INCOME_TAX')), financial_year_start int, status text NOT NULL CHECK (status IN ('OPEN','CLOSED')), closed_by uuid REFERENCES users(id), closed_at timestamptz, reason text, PRIMARY KEY (book, financial_year_start))`.
  - `finance_confirmations(item text PK, confirmed_by uuid REFERENCES users(id), confirmed_at timestamptz, note text)`. Seed the items `ENTITY_STATUS`, `IT_RATES`, `SCHEDULE_II_LIVES`, `HALF_RATE_COUNTING`, `WDV_BELOW_RESIDUAL`, `IT_OPENING_WDV` with confirmed_at NULL.
  - The function `finance_closed_year_guard()` and triggers `BEFORE INSERT OR UPDATE OR DELETE` on `depreciation_schedules` (book `COMPANIES`) and `it_block_years` (book `INCOME_TAX`). They raise `'Financial year % is closed for %'` when the row's (old or new) year is CLOSED in `depreciation_years`.
- [ ] **Step 5: Migrate the test DB and run** `npx tsx --test test/policy.test.ts` and `npx tsc --noEmit -p .` in `apps/api` and `apps/web`. Expect PASS.
- [ ] **Step 6: No commit** (project rule).

### Task 2: Calculation module

**Files:**
- Create: `apps/api/src/finance-books.ts`
- Create: `apps/api/test/finance-books.test.ts`; add it to the `"test"` script list in `apps/api/package.json`
- Reuse: `calculateDepreciationCharge` from `apps/api/src/depreciation.ts`

**Interfaces (Produces):**
```ts
export type Book = 'COMPANIES' | 'INCOME_TAX';
export type Gap = 'NO_COST' | 'NO_DATE' | 'NO_SALE_PROCEEDS' | 'NO_IT_BLOCK' | 'NO_INVOICE'
  | 'DEFAULT_LIFE' | 'DEFAULT_RESIDUAL' | 'RESIDUAL_OVER_5' | 'NOT_IN_CLOSED_YEAR';
export const BLOCKING_GAPS: Record<Book, ReadonlySet<Gap>>;
// COMPANIES: NO_COST, NO_DATE. INCOME_TAX: NO_COST, NO_DATE, NO_SALE_PROCEEDS, NO_IT_BLOCK.
export interface StoredYear { fy: number; opening: number; charge: number; closing: number }
export interface FinanceAsset {
  id: string; assetCode: string; description: string; category: string; assetType: string;
  teamId: string; teamName: string; locationId: string | null; locationName: string | null; status: string;
  cost: number | null; putToUse: string | null; disposalDate: string | null; disposalProceeds: number | null;
  hasInvoice: boolean; ownCalculationType: 'SLM' | 'WDV' | 'NONE' | null; ownRatePercent: number | null;
  ownLifeYears: number | null; ownResidual: number | null; itBlockCode: string | null; stored: StoredYear[];
}
export interface CompaniesClass { categoryCode: string; assetType: string | null; scheduleIIEntry: string;
  usefulLifeYears: number | null; residualPercent: number; calculationType: 'SLM' | 'WDV' | 'NONE' }
export interface ItBlock { code: string; label: string; ratePercent: number }
export interface ItBlockMapping { categoryCode: string; assetType: string | null; blockCode: string }
export function fyStartDate(fy: number): string;           // '2025-04-01'
export function fyEndDate(fy: number): string;             // '2026-03-31'
export function daysInServiceInFy(fy: number, putToUse: string | null, disposal: string | null): number; // inclusive, 0..365 (366-day years capped at 365)
export function wdvRateFromLife(lifeYears: number, residualPercent: number): number; // percent, 2 dp
export function matchClass(asset: FinanceAsset, classes: CompaniesClass[]): CompaniesClass | null; // subcategory row beats category row
export function resolveItBlock(asset: FinanceAsset, mappings: ItBlockMapping[]): string | null; // asset override > subcategory > category
export interface CompaniesRow { assetId: string; fy: number; calculationType: 'SLM'|'WDV'|'NONE'; ratePercent: number;
  lifeYears: number; residual: number; cost: number; opening: number; charge: number; closing: number;
  accumulated: number; lifeUsed: number; lifeLeft: number; fullyDepreciated: boolean; nearingEnd: boolean;
  source: 'STORED' | 'LIVE'; gaps: Gap[] }
export function companiesSchedule(asset: FinanceAsset, cls: CompaniesClass | null, toFy: number): CompaniesRow[];
export function companiesRow(asset: FinanceAsset, cls: CompaniesClass | null, fy: number,
  opts: { today: string; nearingEndYears: number; closed: boolean }): CompaniesRow | null; // null = not in service that year
export interface ItBlockYear { blockCode: string; fy: number; ratePercent: number; opening: number; additionsFull: number;
  additionsHalf: number; saleProceeds: number; depreciation: number; closing: number; possibleGain: number;
  openingMissing: boolean; ceased: boolean; source: 'STORED' | 'LIVE' }
export function itBlockYear(input: { blockCode: string; ratePercent: number; fy: number; opening: number;
  additions: { cost: number; putToUse: string }[]; saleProceeds: number; remainingAssets: number }): ItBlockYear;
export function itNotional(asset: FinanceAsset, ratePercent: number, toFy: number): StoredYear[]; // illustrative per-asset IT WDV
export function assetGaps(asset: FinanceAsset, cls: CompaniesClass | null, blockCode: string | null, fy: number): Gap[];
```

**Algorithm notes (not decided by the signatures):**
- **Precedence of Schedule II inputs:** the asset's own field, then the class value, then life 5 / residual 5% / WDV. A life ≤ 0 counts as missing. Residual = `ownResidual ?? cost × residualPercent/100`, capped at cost. A WDV rate = `ownRatePercent ?? wdvRateFromLife(life, residual/cost×100)`.
- **Opening for `fy`:** a stored row for `fy` wins (source `STORED`, all four figures taken from it). Otherwise the opening is the closing of `fy−1`, from stored or recursive live, starting at the FY of `putToUse` with opening = cost.
- **Closed years:** when `closed` is true and no stored row exists, the row has charge 0, closing = opening, and the gap `NOT_IN_CLOSED_YEAR`.
- **Life used:** `(min(fyEnd, today) − putToUse)` in days ÷ 365, 1 dp, never below 0. Life left = `max(0, life − used)`. Fully depreciated = `closing ≤ residual + 1 || lifeLeft === 0`. Nearing end = `!fullyDepreciated && lifeLeft <= nearingEndYears`.
- **`itBlockYear`:** a = additions with days ≥ 180 (summed cost), h = the others.
  ```
  full = opening + a − sales;  half = h;
  if (full < 0) { half += full; full = 0 }
  if (half < 0) { gain = −half; half = 0 }
  dep = round(full × rate/100) + round(half × rate/200)
  closing = opening + a + h − sales − dep   (0 when gain > 0)
  ceased = remainingAssets === 0 && (opening + a + h) > 0
  ```
  When `ceased`, dep = 0 and closing = 0, and the gain or loss is left for Finance.

- [ ] **Step 1: Write the failing tests in `finance-books.test.ts`** (node:test, `assert.equal` / `deepEqual`), using these exact names and values:
  - `IT block worked example`: P&M 15%, fy 2025, opening 100000, additions `[{cost:50000,putToUse:'2025-06-10'},{cost:40000,putToUse:'2025-12-15'}]`, sales 10000, remainingAssets 5 → `additionsFull 50000, additionsHalf 40000, depreciation 24000, closing 156000, possibleGain 0`.
  - `180-day edge`: `daysInServiceInFy(2025,'2025-10-03',null) === 180` and that addition gets the full rate (dep on 10000 at 15% alone = 1500). `'2025-10-04'` → 179 and half rate (750).
  - `block going negative`: opening 10000, sales 25000, no additions → `depreciation 0, closing 0, possibleGain 15000`.
  - `block ceased`: remainingAssets 0, opening 5000, sales 2000 → `ceased true, depreciation 0, closing 0`.
  - `Schedule II SLM part year`: cost 100000, ownResidual 5000, life 5, SLM, putToUse '2025-10-01', fy 2025 → charge 9474, closing 90526.
  - `WDV rate from life`: `wdvRateFromLife(3,5) === 63.16`, `(5,5) === 45.07`, `(8,5) === 31.23`, `(15,5) === 18.1`.
  - `stored row wins`: a WDV asset (`ownCalculationType:'WDV', ownRatePercent:63.16`, cost 121000, putToUse '2021-06-01') with `stored:[{fy:2025,opening:2437,charge:1539,closing:898}]` → the 2025 row has source STORED, charge 1539. The 2026 row is live, with opening 898 and charge `round(898 × 0.6316)` = 567.
  - `closed year without stored row`: closed true → charge 0, gaps includes NOT_IN_CLOSED_YEAR.
  - `disposal mid-year`: SLM cost 36500, residual 0, life 5, putToUse '2020-04-01', disposal '2025-06-30' → 91 days → charge `round(7300 × 91/365)` = 1820.
  - `not in service`: putToUse '2026-06-01', fy 2025 → `companiesRow` returns null. Disposal '2024-12-01', fy 2025 → null.
  - `bad legacy data`: ownLifeYears 0 with class life 3 → lifeYears 3. ownResidual 200000 on cost 100000 → residual 100000, charge 0, no throw.
  - `gaps`: no cost → NO_COST. No putToUse → NO_DATE. Disposed in fy with null proceeds → NO_SALE_PROCEEDS. No block → NO_IT_BLOCK. hasInvoice false → NO_INVOICE. Residual 6% → RESIDUAL_OVER_5.
  - `life used/left`: putToUse '2023-04-01', life 3, fy 2025, today '2026-12-07' → lifeUsed 3, lifeLeft 0, fullyDepreciated true. Life 5 → lifeLeft 2, nearingEnd false. With nearingEndYears 2 → true.
  - `opening missing`: covered in Task 3 (block level). Here: `itBlockYear` with opening 0 is accepted.
- [ ] **Step 2: Run** `cd apps/api; npx tsx --test test/finance-books.test.ts`. Expect FAIL (module missing).
- [ ] **Step 3: Implement `finance-books.ts`** per the interfaces and notes.
- [ ] **Step 4: Run** the same command plus `npx tsx --test test/depreciation.test.ts`. Expect all PASS.
- [ ] **Step 5: No commit.**

### Task 3: Read endpoints

**Files:**
- Create: `apps/api/src/finance-dashboard.ts` (`FinanceDashboardService`, `FinanceDashboardController` at `@Controller('finance-dashboard')`, `@UseGuards(SessionGuard)`)
- Modify: `apps/api/src/app.module.ts` (register both, next to Depreciation)
- Create: `apps/api/test/finance-dashboard.integration.test.ts` (same skeleton as `depreciation-run.integration.test.ts`: `IT_TEAM_ID`, `allocateAssetCode`, rolled-back `db.tx`)

**Interfaces:**
- Consumes: everything Task 2 produces.
- Produces (service methods; the controller maps the query string to them):
  ```ts
  type Filters = { fy: number; teamId?: string; category?: string; locationId?: string; search?: string; gap?: Gap };
  summary(req, f: Filters): Promise<{ fy: number; status: Record<Book, 'OPEN'|'CLOSED'>; closedAt: Record<Book, string|null>;
    companies: BookTotals; incomeTax: BookTotals & { blocks: ItBlockYear[] };
    byCategory: Breakdown[]; byTeam: Breakdown[]; byLocation: Breakdown[];
    gaps: { gap: Gap; count: number; cost: number }[];
    notIncluded: Record<Book, { count: number; cost: number }>;
    openingMissingBlocks: string[]; ratesConfirmed: boolean }>
  // BookTotals = { cost, opening, charge, accumulated, bookValue, fullyDepreciated, nearingEnd, assets }
  // Breakdown = { key: string; label: string; cost: number; companiesBookValue: number; itBookValue: number; companiesCharge: number; itCharge: number }
  assets(req, f: Filters & { book: Book; page: number }): Promise<{ items: AssetRowOut[]; total: number; pageSize: 100 }>
  // AssetRowOut: asset identity fields + purchaseCost, residualValue, usefulLifeYears, lifeUsed, lifeLeft, calculationType,
  //   ratePercent, opening, charge, accumulated, bookValue, source, gaps, defaultsUsed: string[], itBlockCode, itNotional (INCOME_TAX only)
  assetSchedule(req, assetId: string): Promise<{ companies: CompaniesRow[]; incomeTax: StoredYear[]; itBlockCode: string|null }>
  itBlocks(req, fy: number): Promise<{ items: ItBlockYear[] }>
  ```
- Routes: `GET /summary`, `GET /assets`, `GET /assets/:id/schedule`, `GET /it-blocks`. All start with `assertCan(req.user, 'finance.dashboard_view')`.

**Notes:**
- One loader, `private loadAssets(f)`. It takes `assets a` (where `removed_at IS NULL`), joins teams, locations and `depreciation_method_rules` on `a.depreciation_method`, an `EXISTS invoice_assets` check, and `json_agg` of `depreciation_schedules` rows. It applies the team, category, location and search (`asset_code`/`description ILIKE`) filters. `putToUse = coalesce(capitalisation_date, purchase_date)`.
- IT blocks are always worked out over **all** assets in the block, ignoring filters, because a block is one figure. The summary's `incomeTax.blocks` ignore the filters and are labelled that way in the UI. The IT figures for each asset and in the breakdowns use `itNotional`.
- The block chain for `fy`: start at the `OPENING_ENTRY` row for 2025, or opening 0 with `openingMissing`. Carry forward year by year, using stored `CALCULATED` rows where present.
- Assets with a blocking gap for a book are left out of that book's totals and added to `notIncluded`.
- Return asset rows through `withFieldPermissions(this.db, req.user, { items })`, with keys `purchaseCost`, `residualValue`, `usefulLifeYears`, `depreciationMethod` so the existing field rules apply.

- [ ] **Step 1: Write the failing integration tests.** Create assets in a rolled-back tx: `ok` (cost 100000, SLM, life 5, residual 5000, purchased 2025-10-01, category 'Office Equipment', invoice number set); `nocost` (cost null); `nodate` (cost 50000, no purchase or capitalisation date). Insert an `it_block_years` OPENING_ENTRY for `PLANT_MACHINERY` fy 2025, opening 100000.
  - `summary counts gaps and leaves them out of totals`: `summary({fy:2025, category:'Office Equipment'})` → `companies.charge` includes 9474 from `ok`. `notIncluded.COMPANIES.count >= 2`. The `gaps` entry for `NO_COST` has count ≥ 1.
  - `IT block uses the opening entry`: `itBlocks(2025)` has `PLANT_MACHINERY` with opening 100000, and `ok` is a full-rate addition (put to use 1 Oct 2025 = 182 days ≥ 180), so `additionsFull` includes 100000. `openingMissing` is false. `COMPUTERS` has `openingMissing` true.
  - `who may see it`: Finance, Executive and Auditor actors (`{ id, roles:['FINANCE'], teams:[] }` and so on) get a result. `{ roles:['EMPLOYEE'], teams:[{teamId: IT_TEAM_ID, teamCode:'IT', level:'LEAD'}] }` rejects with `ForbiddenException`.
  - `auditor with cost hidden`: within the tx, set the AUDITOR field rule to hide `purchaseCost`, using the same table and API `field-permissions.integration.test.ts` uses. `assets()` items have no `purchaseCost`. `summary().companies.cost` is still a number.
  - `asset schedule`: `assetSchedule(ok.id)` returns one companies row for 2025 with charge 9474.
- [ ] **Step 2: Migrate the test DB, then run** `npm run test:integration:focused -- test/finance-dashboard.integration.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement the service, controller and module registration.**
- [ ] **Step 4: Run** the focused test and `npx tsc --noEmit -p .`. Expect PASS.
- [ ] **Step 5: No commit.**

### Task 4: Settings, opening entries, confirmations, closing and reopening

**Files:**
- Modify: `apps/api/src/finance-dashboard.ts`
- Modify: `apps/api/src/depreciation.ts`. `run()` must turn the closed-year trigger error into `ConflictException('That financial year is closed')`.
- Test: extend `finance-dashboard.integration.test.ts`; add one case to `depreciation-run.integration.test.ts`

**Interfaces (Produces):**
```ts
settings(req): Promise<{ itBlocks: (ItBlock & {active:boolean; notes:string|null; version:number})[];
  mappings: (ItBlockMapping & {id:string; version:number})[]; classes: (CompaniesClass & {id:string; version:number})[];
  confirmations: { item: string; confirmedAt: string|null; confirmedBy: string|null; note: string|null }[];
  openings: { blockCode: string; openingWdv: number }[] }>
updateItBlock(req, code, body: { label; ratePercent; active; notes?; version; reason })
upsertMapping(req, body: { id?; categoryCode; assetType: string|null; blockCode; version?; reason })
deleteMapping(req, id, reason)
upsertClass(req, body: { id?; categoryCode; assetType: string|null; scheduleIIEntry; usefulLifeYears: number|null;
  residualPercent; calculationType; version?; reason })
setOpening(req, blockCode, body: { openingWdv: number; reason })   // fy fixed at 2025 (first year)
confirm(req, item, body: { note?: string })
closeYear(req, book: Book, fy: number, body: { reason })
reopenYear(req, book: Book, fy: number, body: { reason })
```
Routes: `GET /settings`, `PATCH /settings/it-blocks/:code`, `POST /settings/it-block-mappings`, `DELETE /settings/it-block-mappings/:id`, `POST /settings/companies-classes`, `PUT /it-blocks/:code/opening`, `POST /confirmations/:item`, `POST /years/:book/:fy/close`, `POST /years/:book/:fy/reopen`.

**Rules:**
- `settings` needs `finance.dashboard_view`. Every write needs `depreciation.manage_methods`, except `reopenYear`, which is `system.admin` (super admin only).
- Each write is zod `.strict()`, takes a `reason` (1–1000 characters), checks `version` with `assertVersion` where it applies, and calls `db.audit(c, req.user, 'finance_books', null, '<ACTION>', { before, after, reason })`.
- `closeYear`:
  - Refuses with `ConflictException` if `fy−1` is not closed, unless `fy−1 < 2025`.
  - Refuses if the year is already closed.
  - COMPANIES: upserts `depreciation_schedules` with the live `companiesRow` for every asset without a blocking gap, where `opening > 0` and the calculation type is not NONE.
  - INCOME_TAX: upserts `it_block_years` with source `CALCULATED`. The 2025 `OPENING_ENTRY` row keeps its source and has its computed columns filled.
  - Then inserts or updates `depreciation_years` to CLOSED. All in one transaction.
- `reopenYear` sets OPEN (stored rows are kept).

- [ ] **Step 1: Write the failing tests:**
  - `closing locks the year`: close COMPANIES 2025 → `depreciation_schedules` has the `ok` row with charge 9474. Then update `ok.purchase_cost` to 200000 → `assets({fy:2025, book:'COMPANIES'})` still shows charge 9474, source STORED.
  - `closed year without stored row`: after closing, set `nocost.purchase_cost = 10000` → its 2025 row has charge 0 and gap NOT_IN_CLOSED_YEAR.
  - `run refuses a closed year`: `DepreciationService.run(…, {financialYearStart:2025, method:'WDV'})` rejects with ConflictException.
  - `only super admin reopens`: Finance `reopenYear` → Forbidden. SUPER_ADMIN → status OPEN.
  - `executive is read-only`: Executive `updateItBlock`, `setOpening`, `closeYear` → Forbidden. Executive `settings()` works.
  - `settings are versioned and audited`: `updateItBlock('PLANT_MACHINERY', {ratePercent:15, version: 99, …})` → version conflict. With the right version → `audit_log` has `finance_books` / `IT_BLOCK_UPDATED` with the reason.
  - `cannot skip a year`: close 2026 while 2025 is open → Conflict.
- [ ] **Step 2: Run the focused tests.** Expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both focused files plus `npx tsc --noEmit -p .`. Expect PASS.
- [ ] **Step 5: No commit.**

### Task 5: Export data endpoint

**Files:**
- Modify: `apps/api/src/finance-dashboard.ts`
- Test: extend `finance-dashboard.integration.test.ts`

**Interfaces (Produces):**
`exportData(req, f: Filters): Promise<{ generatedAt: string; fy: number; status: Record<Book,'OPEN'|'CLOSED'>; summary: <summary() result>; companies: AssetRowOut[]; incomeTax: AssetRowOut[]; blocks: ItBlockYear[]; gaps: AssetRowOut[]; settings: <settings() result> }>`
(not paged; field-masked). Route: `GET /finance-dashboard/export`. Permission: `finance.dashboard_view`.

- [ ] **Step 1: Test** `export returns every sheet`. The keys above are all present. `companies` contains `ok`. `gaps` contains `nocost`.
- [ ] **Step 2: Run** and expect FAIL. **Step 3: Implement** by reusing `summary`, `assets` without paging, `itBlocks` and `settings`. **Step 4: Run** and expect PASS. **No commit.**

### Task 6: Web dashboard

**Files:**
- Create: `apps/web/src/finance-dashboard.ts` (pure helpers)
- Create: `apps/web/src/finance-dashboard.test.ts`
- Create: `apps/web/src/components/FinanceDashboard.tsx`
- Modify: `apps/web/src/App.tsx`. Add a SideLink "Finance dashboard" to `/finance` shown when `can(user,'finance.dashboard_view')`, and a `<Route element={<Guard action="finance.dashboard_view" />}><Route path="/finance" …/></Route>`.
- Modify: `apps/web/src/components/Depreciation.tsx`. Add a link to `/finance`.
- Reuse: `StatTile`, `BarList`, `PairedColumnChart`, `TableView` from `./charts`; `Panel`, `PageTitle`, `Select`, `Loading`, `ErrorNotice`, `Empty`, `buttonClass`, `tableWrapClass`, `tableClass`, `cx` from `./ui`; `formatInr` from `../admin-insights`; the exceljs workbook pattern in `apps/web/src/transfer-files.ts`.

**Interfaces (Produces, in `finance-dashboard.ts`):**
```ts
export function currentFy(today: Date): number;              // Apr–Dec → year, Jan–Mar → year−1
export function fyLabel(fy: number): string;                 // 2025 → 'FY 2025-26'
export function fyOptions(today: Date, first = 2025): number[]; // first..currentFy, newest first
export function financeQuery(f: { fy: number; teamId?: string; category?: string; locationId?: string; search?: string; gap?: string; book?: string; page?: number }): string; // '?fy=2025&teamId=…', omits empty values
export const GAP_LABELS: Record<string, string>; // NO_COST 'No cost', NO_DATE 'No purchase or put-to-use date', NO_SALE_PROCEEDS 'Disposed, no sale price', NO_IT_BLOCK 'No Income Tax block', NO_INVOICE 'No invoice', DEFAULT_LIFE 'Default life used', DEFAULT_RESIDUAL 'Default salvage used', RESIDUAL_OVER_5 'Salvage above 5% of cost', NOT_IN_CLOSED_YEAR 'Not in the closed year'
export function notIncludedLine(n: { count: number; cost: number }): string; // '' when count 0, else '₹1,23,456 of cost (3 assets) not included because of data gaps'
export function exportSheets(data: ExportData): { name: string; headers: string[]; rows: (string | number | null)[][] }[];
// sheets in order: 'Summary', 'Schedule II', 'Income Tax blocks', 'Income Tax (illustrative)', 'Data gaps', 'Settings used'
export async function downloadFinanceWorkbook(data: ExportData): Promise<void>; // exceljs, file name `finance-books-FY2025-26.xlsx`
```

**Page:**
- Title "Finance dashboard".
- Filter bar: FY, team, category and location `Select`s, plus a status badge ("Provisional" in yellow `#F0C63E` / "Closed on dd Mon yyyy" in navy).
- Tabs, as buttons with `aria-selected`: Overview · Schedule II · Income Tax · Data gaps.
- **Overview:** StatTiles for total cost; book value for Schedule II and IT; charge this year for both; accumulated; fully depreciated; nearing end. Then the red `#CC2632` not-included line linking to the Data gaps tab. Then the BarLists by category, team and location, and a PairedColumnChart of the charge by category.
- **Schedule II and Income Tax tabs:** paged tables (100 rows) with the spec §9 columns. The asset code column is sticky (`sticky left-0 bg-white`). Clicking a row opens an asset schedule panel (`GET /assets/:id/schedule`). The IT tab shows the block table first, with the caption "Blocks cover all assets; filters apply to the table below". The illustrative table carries the label "Illustrative, not used in the return".
- **Data gaps tab:** gap count cards; clicking one sets `gap` in the query. Asset codes link to `/assets/:id`.
- Excel and Print buttons. Print uses `print:` Tailwind variants to hide the navigation and filters.
- Banner when `ratesConfirmed` is false: "Rates and lives are Finance-set defaults awaiting confirmation."
- Executive and Auditor see no edit, close or opening controls (`can(user,'depreciation.manage_methods')`).
- 375 px: tiles `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`, tables in `tableWrapClass` with horizontal scroll, filters wrapped with `flex-wrap`.

- [ ] **Step 1: Write the failing vitest tests:**
  - `currentFy`: 2026-03-31 → 2025, 2026-04-01 → 2026.
  - `fyLabel(2025)` → 'FY 2025-26'.
  - `fyOptions(new Date('2026-12-07'))` → [2026, 2025].
  - `financeQuery({fy:2025, teamId:'', category:'Furniture'})` → '?fy=2025&category=Furniture'.
  - `notIncludedLine({count:0,cost:0})` → ''. `({count:3,cost:123456})` contains '₹1,23,456' and '3 assets'.
  - `exportSheets(sample)` returns the 6 names in order. The 'Schedule II' headers start with ['Asset code','Description','Category','Team','Location','Put to use','Cost','Salvage','Life (yrs)','Life used','Life left'], and each row has as many cells as the header.
- [ ] **Step 2: Run** `cd apps/web; npx vitest run src/finance-dashboard.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement the helpers, then the page and routes.**
- [ ] **Step 4: Run** the vitest file and `npx tsc --noEmit -p .` in `apps/web`. Expect PASS.
- [ ] **Step 5: Check it in the browser** at 1280 px and 375 px (preview_start for the web dev server) as a Finance user and as an Auditor. Take a screenshot as proof.
- [ ] **Step 6: No commit.**

### Task 7: Settings UI

**Files:**
- Create: `apps/web/src/components/FinanceBookSettings.tsx`
- Modify: `apps/web/src/components/DepreciationSettings.tsx`. Render `<FinanceBookSettings />` below the methods section.
- Test: add `settingsDirty`/validation helper tests to `apps/web/src/finance-dashboard.test.ts`

**Interfaces:**
- Consumes the Task 4 routes.
- Produces in `finance-dashboard.ts`: `validateRate(v: string): string | null` (error text, or null; 0–100, ≤ 2 dp) and `validateLife(v: string): string | null` (> 0, ≤ 100, or blank = none).

**Sections:**
1. **Confirmation checklist:** the 6 items with plain-language text from spec §5.3, a "Mark confirmed" button and a note field.
2. **Income Tax blocks:** an editable rate table, the opening WDV at 1 Apr 2025 for each block, and the category/subcategory → block mapping table with add and remove.
3. **Schedule II classes:** an editable life / residual % / method table. The derived WDV rate is shown read-only, worked out with the same formula (port `wdvRateFromLife` to `finance-dashboard.ts` and test 3 yrs → 63.16).
4. **Year closing:** the status of each book per FY. "Close year" (Finance) and "Reopen" (super admin) ask for a reason, with a confirm dialog.

Every save prompts for a reason and sends `version`. Errors show through `ErrorNotice`.

- [ ] **Step 1: Write the failing vitest tests:** `validateRate('15')` null, `('101')` error, `('12.345')` error. `validateLife('0')` error, `('')` null. `wdvRateFromLife(3,5)` 63.16.
- [ ] **Step 2: Run** and expect FAIL. **Step 3: Implement.** **Step 4: Run** vitest and tsc and expect PASS. Check the browser at 375 px. **No commit.**

### Task 8: Full verification

- [ ] `cd apps/api; npx tsc --noEmit -p .; npm test`. Expect 0 errors and all PASS.
- [ ] `cd apps/api; $env:NODE_ENV='test'; npm run test:integration:focused -- test/finance-dashboard.integration.test.ts test/depreciation-run.integration.test.ts test/depreciation-methods.integration.test.ts test/policy.test.ts test/field-permissions.integration.test.ts`. Expect all PASS.
- [ ] `cd apps/web; npx tsc --noEmit -p .; npm test`. Expect all PASS.
- [ ] Report what Finance must do next (spec §11 step 7). Do not commit.
