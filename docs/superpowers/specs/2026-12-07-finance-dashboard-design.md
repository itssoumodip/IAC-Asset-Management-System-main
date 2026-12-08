# Finance dashboard: two depreciation books — design

Date: 2026-12-07 · Status: draft for approval · Nothing committed.

## 1. Why

Finance needs to see what IAC's assets are worth today and how much they lose each year, kept two ways:
by the **Companies Act 2013, Schedule II** (for the accounts) and by the **Income Tax Act** (for the
return). For each asset they also need the salvage value, the useful life, how much life is used and
how much is left. Auditors need the same figures, frozen once a year is closed, and exportable.

Right now the portal keeps just one book: the yearly per-asset rows in `depreciation_schedules`. The
import loaded these from Finance's register ("Fixed asset 26-27.xlsx", CONSOLIDATED). They use the
register's WDV rates (63.16% for laptops), so in practice they are the Schedule II book. There is no
Income Tax book, no block of assets, and only Finance can see depreciation.

## 2. Goals, non-goals, anti-goals

**Goals**
- A Finance dashboard page with tabs for **Overview**, **Schedule II**, **Income Tax** and **Data gaps**.
- Every asset in each book shows: cost, salvage value, useful life, life used and life left, this year's
  charge, accumulated depreciation and book value. There is also a year-by-year schedule for each asset.
- The Income Tax book is worked out **per block**, the way the return is.
- Closed years are **stored and locked**. The open year is **worked out live** and marked
  "provisional" (approved approach 3).
- Rates, lives and salvage percentages have defaults that Finance can edit in settings, with a reason
  and an audit trail.
- Filters: financial year, team, category, location. Excel export and a print-to-PDF layout for auditors.
- Finance, Executive and Auditor can see it. Executive and Auditor get read-only access.

**Non-goals (this round)**
- Deferred tax, Ind AS, impairment, revaluation, component accounting.
- Additional depreciation under s.32(1)(iia), which is only for manufacturing.
- Filing or producing the tax return itself.
- Team-lead or requester views.

**Anti-goals (it fails even if it "works" when…)**
- An audited year's figures change because someone later edited an asset.
- Assets with missing cost or dates are quietly left out, so the totals look complete.
- Tax rates are shown as settled law instead of as Finance-confirmed settings.
- Stock or finance figures reach requesters.

## 3. Constraints

NestJS 11 API, React 19, Vite, Tailwind 4 and PostgreSQL 17. New migrations only (from `073_`). Tailwind classes
only, IAC colours, no hover shadows or movement, works at 375 px. Every endpoint checks permissions
through `policy.ts`, and asset fields go through `withFieldPermissions`. No new email types.

## 4. Approaches considered

1. **Stored yearly runs only.** Extend today's Run button. Auditable, but the current year is blank until
   Finance runs it, and edits need a re-run.
2. **Live on every read.** Always current, but editing an asset rewrites past years. Not acceptable for audit.
3. **Closed years locked, open year live. Chosen by the user.** The same calculation code produces the
   live preview and the rows that get stored when Finance closes a year. Executive and Auditor always
   see current figures, and audited years cannot drift.

For the Income Tax book the user chose **per block**. Each asset's share is shown only as
an illustration (see 6.3).

## 5. Default settings (all editable; **Finance must confirm every one**)

> These are starting values taken from the Acts as generally applied. They are not tax advice. The settings
> screen and the dashboard both say "Rates set by Finance on <date>", not "statutory rate".

### 5.1 Income Tax blocks (Appendix I to the IT Rules)

| Block code | Block | Default WDV rate |
|---|---|---|
| `BUILDING_RES` | Buildings, mainly residential | 5% |
| `BUILDING` | Buildings, other | 10% |
| `FURNITURE` | Furniture and fittings, including electrical fittings | 10% |
| `PLANT_MACHINERY` | Plant and machinery, general | 15% |
| `MOTOR_CAR` | Motor cars (not used in a hire business) | 15% |
| `COMPUTERS` | Computers, including computer software | 40% |
| `INTANGIBLES` | Know-how, patents, copyrights, licences | 25% |
| `NO_DEPRECIATION` | Land, and anything not depreciable | 0% |

Default mapping from portal category to block: IT Hardware and Software License → `COMPUTERS`; Furniture →
`FURNITURE`; Office Equipment, Clinical/Therapy, Security & ELV, Electrical Equipment, Kitchen and Other →
`PLANT_MACHINERY`; Vehicle → `MOTOR_CAR`; Land & Building → `BUILDING`, with the Land subcategory →
`NO_DEPRECIATION`. A mapping can be set by category, overridden by subcategory, and overridden for a
single asset.

**Rules used:**
- The financial year runs 1 April to 31 March.
- Closing WDV of the block = opening WDV + cost of additions − sale money from assets sold in the year − depreciation.
- **Half rate** applies to additions put to use for **less than 180 days** in the year of purchase. Days are counted from
  the put-to-use date to 31 March, both days included. 3 Oct gives 180 days and full rate; 4 Oct gives 179 days and half rate.
- Sale money is taken off the full-rate part first, then off the half-rate part.
- If the block would go negative, depreciation is 0, the block closes at 0, and the excess is shown as a
  possible short-term capital gain for Finance to deal with. If every asset in a block is sold, the block
  is flagged for Finance and no figure is calculated for it.

### 5.2 Schedule II classes (Part C useful lives, residual value 5% of cost)

| Portal category / subcategory | Schedule II entry | Default life | Method |
|---|---|---|---|
| IT Hardware: laptops, desktops | Computers, end-user devices | 3 yrs | WDV |
| IT Hardware: servers, network | Computers, servers and networks | 6 yrs | WDV |
| Office Equipment | Office equipment | 5 yrs | WDV |
| Furniture | Furniture and fittings, general | 10 yrs | WDV |
| Electrical Equipment | Electrical installations and equipment | 10 yrs | WDV |
| Security & ELV | Electrical installations and equipment | 10 yrs | WDV |
| Clinical/Therapy Equipment | Plant and machinery, medical | 13 yrs | WDV |
| Kitchen Equipment, Other | Plant and machinery, general | 15 yrs | WDV |
| Vehicle: car | Motor cars (not hire business) | 8 yrs | WDV |
| Vehicle: two-wheeler | Motor cycles, scooters | 10 yrs | WDV |
| Land & Building: building | Buildings other than factory (RCC) | 60 yrs | WDV |
| Land & Building: land | not depreciated | n/a | NONE |
| Software License | not in Schedule II (intangible, AS 26) | 3 yrs | SLM |

The WDV rate comes from life and residual: `rate = 1 − (residual ÷ cost)^(1 ÷ life)`. With 5% residual this gives
3 yrs → 63.16%, 5 → 45.07%, 6 → 39.30%, 8 → 31.23%, 10 → 25.89%, 13 → 20.58%, 15 → 18.10% and 60 → 4.87%. These match
the register's laptop rate. WDV is the default because the register uses it.

**Order of precedence:** the asset's own fields (`depreciation_method`, `useful_life_years`, `residual_value`)
come first, as the import wrote them. Then the subcategory default, then the category default. The dashboard
marks figures that use a default ("life: default 5 yrs").

**Rules used:**
- Pro-rata by days in the year the asset is put to use (capitalisation date, else purchase date), and up to the
  disposal date in the year it is disposed.
- Days ÷ 365, rounded to whole rupees. This matches today's code and the register.
- SLM never goes below the residual value. WDV keeps going below the residual, the way the register does
  (existing test).

### 5.3 Flags for Finance (shown on the settings page until each is ticked as confirmed)

1. **Entity status.** If IAC is a charitable trust or institution, s.11(6) does not allow tax depreciation on assets
   whose cost was already claimed as application of income. If IAC is not a company, Schedule II may not
   apply as law, though it is still useful for the accounts. **Finance or the auditor must confirm which books apply.**
2. Every rate, life and mapping in 5.1 and 5.2. The ones most open to judgement: Clinical/Therapy (13 vs 15 yrs; some medical
   equipment has a 40% tax rate), Security & ELV, Electrical Equipment (fittings at 10% vs plant at 15%), Kitchen.
3. How 180 days is counted, and the order in which sale money is taken off.
4. Whether WDV below the residual value continues as in the register.
5. Each block's **opening WDV at 1 April 2025**, from the 2025-26 computation of income.

## 6. How the numbers are worked out

One pure TypeScript module, `apps/api/src/finance-books.ts`, with no database access, so it can be unit-tested.

### 6.1 Inputs, per asset
Cost, put-to-use date (capitalisation, else purchase), disposal date and **sale money** (new column),
status, category and subcategory, own method, life and residual, IT block override, and the previous year's stored
Schedule II row if there is one.

### 6.2 Schedule II, per asset, for financial year `fy`
- **Opening** = the stored closing figure for `fy−1` (closed year, or the register's 2025-26 row). If there is no stored
  row, the module recalculates each year from cost, starting at the put-to-use date, and marks it "recomputed, no
  register figure".
- **Charge** = `calculateDepreciationCharge` (existing). Days run from the in-service date in the first year, and up to the
  disposal date in the year of disposal.
- **Closing** = opening − charge. **Accumulated** = cost − closing.
- **Life used** = years from put-to-use to the earlier of the year end and today, to one decimal place. **Life left** = life − used, never below 0.
- **Fully depreciated** = closing ≤ residual (within ₹1), or life left = 0. **Nearing end of life** = life left ≤ 1 year
  (configurable).

### 6.3 Income Tax, per block, for `fy`
- **Opening** = the stored closing figure for `fy−1`, else Finance's opening entry for the first year.
- **Additions** = assets in the block put to use during `fy`, split into ≥180 days and <180 days.
- **Sales** = sale money of assets in the block disposed of during `fy`.
- Charge and closing follow 5.1.
- **Per-asset illustration:** a notional IT WDV for each asset (cost, rate each year, half rate in the first year if
  under 180 days). The asset table shows it, with a "difference to block" line, so totals still tie to the
  block. It is labelled "illustrative, not used in the return".

### 6.4 Data gaps (block or warn)
| Gap | Effect |
|---|---|
| No cost | **Blocks** both books. The asset is left out of the totals and counted in "not included". |
| No put-to-use date (neither capitalisation nor purchase) | **Blocks** both books. |
| Disposed but no sale money | **Blocks** the IT block for that year. Warning only on Schedule II. |
| No IT block mapping | **Blocks** the IT book for that asset. |
| No invoice (no `invoice_number` and no `invoice_assets` link) | Warning only, but shown prominently for audit. |
| No own life or residual (default used) | Warning ("default used"). |
| Residual > 5% of cost | Warning: Schedule II needs a justification in the notes. |

Every total card shows "₹X of cost (N assets) not included because of data gaps". This links to the Data gaps tab.

## 7. Database (new migrations only)

`073_finance_books.sql`
- `assets.disposal_proceeds numeric(14,2) CHECK (>=0)`, nullable.
- `assets.it_block_code text`, nullable, referencing `it_blocks(code)`.
- `it_blocks(code PK, label, rate_percent numeric(5,2) CHECK 0..100, active, notes, version, updated_at)`, seeded from 5.1.
- `it_block_mappings(id, category_code, asset_type NULL, block_code, UNIQUE(category_code, asset_type))`, seeded.
- `companies_act_classes(id, category_code, asset_type NULL, schedule_ii_entry, useful_life_years, residual_percent
  numeric(5,2) CHECK 0..100, calculation_type SLM|WDV|NONE, version, UNIQUE(category_code, asset_type))`, seeded from 5.2.
- `it_block_years(block_code, financial_year_start, opening_wdv, additions_full, additions_half, sale_proceeds,
  depreciation, closing_wdv, possible_gain, source OPENING_ENTRY|CALCULATED, PRIMARY KEY(block_code, fy))`.
- `depreciation_years(book COMPANIES|INCOME_TAX, financial_year_start, status OPEN|CLOSED, closed_by, closed_at,
  reason, PRIMARY KEY(book, fy))`.
- `finance_confirmations(item text PK, confirmed_by, confirmed_at, note)` for the flags in 5.3.
- A trigger blocks INSERT, UPDATE and DELETE on `depreciation_schedules` and `it_block_years` for a CLOSED year.
  The existing `POST /depreciation/run` therefore refuses a closed year.

`depreciation_schedules` is left as it is and stays the Schedule II book. The register's 2025-26 rows are its
first stored year.

## 8. API (`apps/api/src/finance-dashboard.ts`, `/finance-dashboard`)

New policy actions:
- `finance.dashboard_view` for SUPER_ADMIN, FINANCE, EXECUTIVE and AUDITOR.
- Settings, opening entries and closing a year use the existing `depreciation.manage_methods` (Finance).
- **Reopening** a closed year is SUPER_ADMIN only, with a reason.

| Method | Path | What it returns or does |
|---|---|---|
| GET | `/summary?fy&teamId&category&locationId` | Cards for both books, breakdowns by category, team and location, gap counts, and year status (provisional or closed). |
| GET | `/assets?fy&book&…filters&search&gap&page` | Asset rows with the fields in goal 2, paged. |
| GET | `/assets/:id/schedule` | Year-by-year rows for both books, from the first year to `fy`. |
| GET | `/it-blocks?fy` | Block table: opening, additions full and half, sales, rate, charge, closing, possible gain. |
| GET | `/export?fy&…filters` | All export data as JSON (not paged). The web builds the `.xlsx` with exceljs, as `transfer-files.ts` does, because the API has no exceljs. Sheets: Summary, Schedule II, Income Tax blocks, Income Tax (illustrative), Data gaps, Settings used. |
| GET/PATCH | `/settings/it-blocks`, `/settings/it-block-mappings`, `/settings/companies-classes` | Edit with `version` and `reason`. Every change is audited. |
| PUT | `/it-blocks/:code/opening` | Opening WDV for the first year, with a reason. |
| POST | `/years/:book/:fy/close` · `/years/:book/:fy/reopen` | Close writes the live figures to the stored tables and locks them. Reopen is super admin only. |
| POST | `/confirmations/:item` | Finance ticks a 5.3 flag as confirmed. |

Masking: Auditor and Executive responses go through `withFieldPermissions`. If a role can't see `purchaseCost`,
that column comes back masked, and the totals are still shown.

## 9. Web

- **Nav:** "Finance dashboard" (`/finance`) for `finance.dashboard_view`. The existing Depreciation page stays and links to it.
- **Filter bar:** financial year (FY 2025-26 …), team, category, location, plus a "Provisional" or "Closed on <date>" badge.
- **Overview tab:** stat tiles for total cost, book value (Schedule II and IT side by side), this year's charge (both),
  accumulated, fully depreciated count, nearing end of life count, and "not included: ₹X / N assets".
  BarList charts: book value by category, by team, by location. A PairedColumnChart compares Schedule II and IT
  charges by category.
- **Schedule II tab:** asset table (asset code, description, category, team, location, put to use, cost, salvage,
  life, life used, life left, method/rate, opening, charge, accumulated, book value, flags). Clicking a row opens the asset
  schedule panel.
- **Income Tax tab:** block table on top, the illustrative asset table below, and the opening-WDV entry for Finance.
- **Data gaps tab:** a count card per gap (6.4). Clicking one filters the list, and each asset links to its edit page.
- **Settings:** two new sections on Depreciation settings, "Schedule II classes" and "Income Tax blocks & mapping",
  plus the 5.3 confirmation checklist.
- **Export:** an Excel button, and a Print button using a print stylesheet that gives a clean A4 landscape PDF from the browser.
- **At 375 px:** tiles stack in one column, tables scroll sideways with the asset code column kept in place, and filters fold into a sheet.
- Executive and Auditor don't see edit, close or opening controls.

## 10. Tests

**Unit tests (`apps/api/test/finance-books.test.ts`), with worked examples:**
- IT block: P&M 15%, opening ₹1,00,000, addition A ₹50,000 put to use 10 Jun 2025, addition B ₹40,000 put to use 15 Dec 2025
  (107 days, half rate), sale ₹10,000. Full-rate base 1,40,000 → 21,000. Half 40,000 × 7.5% → 3,000. Charge **24,000**. Closing **1,56,000**.
- 180-day edge: 3 Oct 2025 → full rate; 4 Oct 2025 → half rate.
- Block going negative: opening 10,000, sale 25,000 → charge 0, closing 0, possible gain 15,000.
- Schedule II SLM: cost 1,00,000, residual 5,000, 5 yrs, in service 1 Oct 2025 (182 days) → **9,474**.
- WDV rate from life: 3 yrs and 5% → 63.16%. The register laptop example (existing) still passes.
- Disposal mid-year: pro-rata up to the disposal date.
- Life used and left, fully depreciated, nearing end.

**Integration tests (`finance-dashboard.integration.test.ts`):**
- Summary and asset rows from seeded assets. Gaps are counted and left out of totals.
- Permissions: Finance, Executive and Auditor get 200. Team member and requester get 403. Executive gets 403 on PATCH, close and opening.
- Closing a year stores the rows and locks them. Editing an asset then leaves the closed figures unchanged. `/depreciation/run` refuses
  a closed year. Reopen is super admin only.
- Settings changes are audited, and the version is checked.
- The export returns an xlsx with the expected sheets.

**Web vitest:** tab switching, card values, the gap banner, read-only controls for Auditor, and filters building the query string.

**Commands:** `npx tsc --noEmit -p .` in both apps; `npm test` and the focused integration tests in `apps/api`; `npm test` in `apps/web`.

## 11. Rollout order

1. Migration 073 and seeds, and the policy action. No UI yet.
2. `finance-books.ts` and unit tests.
3. Read endpoints, export and integration tests.
4. Settings, opening entries, close and reopen, and the lock trigger, with tests.
5. Web dashboard and vitest.
6. Settings UI and the confirmation checklist.
7. **Finance (not code):** confirm the 5.3 items, enter the block opening WDVs at 1 April 2025, and fix data gaps, using
   the portal-vs-sheet report from the other session. Then close FY 2025-26 in both books after comparing with the register.

## 12. Calls I made (please check)

- `depreciation_schedules` stays the Schedule II book, with no `book` column. The IT book lives at block level.
- The per-asset IT figures are only an illustration.
- Days ÷ 365 even in leap years, as in today's code and the register.
- Software is treated as an intangible on SLM over 3 years for Schedule II, and in the 40% computers block for tax.
- Reopening a closed year is super admin only.
- A stored Schedule II row always wins over the live calculation, in open years too. That keeps the register's
  2025-26 figures. Live figures fill only the years that have no stored row.
- The Income Tax block table always covers all assets. Filters apply only to the asset tables and breakdowns.
- PDF comes from the browser's print, not a server PDF library (no new dependency).
- The calculation runs in TypeScript over the filtered assets for each request. At tens of thousands of rows this is
  fast enough. If it ever isn't, the summary can be cached per filter and FY.

## 13. Left to the builder

Component layout details, file split inside the web components, SQL for loading inputs, paging size, and
the exact Excel column order (it should follow the register's column order where possible).
