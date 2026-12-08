# Prompt for Codex: test "Depreciation section on the home dashboard"

Paste everything below this line into Codex.

---

You are testing a change in the IAC Asset Management portal (monorepo: `apps/api` NestJS 11, `apps/web` React 19 +
Vite + Tailwind 4, PostgreSQL 17). Do not commit, branch or push. Do not read or print `.env` files. Nothing against
production. Use PowerShell (the Bash tool fails on this machine). Background on the accounting rules:
`docs/depreciation-brief-for-finance.md`.

## Most recent changes (test these first)

- **Home dashboard:** `DepreciationSection` is now only a link bar ("Depreciation", with an "Open" label) to `/depreciation`. The report no longer opens inside the dashboard. Shown for super admin, Executive and Finance.
- **"To confirm" list removed:**
  - The list is gone from Depreciation settings (`FinanceBookSettings.tsx`).
  - The "Rates and useful lives are not yet confirmed" banner is gone from the report.
  - The "Finance confirmation" rows are gone from the Excel "Settings used" sheet.
  - The API endpoints and table are left in place, unused by the UI.
- Last run: web tsc clean, 128/128.
## Newest change (test this first)

- **The old Depreciation page is gone.**
  - `/depreciation` now shows the depreciation report (`DepreciationReport` from `components/FinanceDashboard.tsx`), behind `finance.dashboard_view`: super admin, Executive and Finance.
  - The old `components/Depreciation.tsx` (the per-asset run page) is no longer routed. The file is left in place, unused.
- **Sidebar:** "Depreciation" (`/depreciation`) shows for `finance.dashboard_view`. Before, it showed for `asset.finance_edit`. "Depreciation settings" is unchanged.
- **Links:** `depreciationHref({ tab?, fy? })` now returns `/depreciation[?tab=…&fy=…]`. Every depreciation link (Finance home button and attention rows) opens this page. `/finance-dashboard?…` redirects to `/depreciation?…`, keeping the query.
- **Home dashboard:** the collapsible Depreciation section is still there.

Checks:
- The sidebar "Depreciation" opens the full report with tabs, filters, Excel and Print.
- `/depreciation?tab=gaps&fy=2025` opens the Missing data tab for 2025-26.
- Auditor, Team and Employee users see no sidebar entry, and get the not-allowed screen at `/depreciation`.
- Update the expected values in the `depreciationHref` tests below to `/depreciation`, `/depreciation?tab=gaps`, and `/depreciation?fy=2025`.
## Latest changes (test these first)

1. **The section is closed by default.** `DepreciationSection` (in `FinanceDashboard.tsx`) shows a "Depreciation" bar (`aria-expanded`, `aria-controls="depreciation-body"`). Clicking it opens or closes the report. The report and its API calls load only when the section is open. A URL hash of `#depreciation` opens it and scrolls to it. When embedded, the report shows only its buttons (Excel, Print/PDF, Settings) with no second title.
2. **Access is super admin, Executive and Finance only.**
   - `apps/api/src/policy.ts`: `finance.dashboard_view` is `R(true, false, false, ['FINANCE', 'EXECUTIVE'])`. AUDITOR is removed, so the API now returns 403 to Auditors.
   - Tests: `policy.test.ts` now expects the auditor to be refused.
   - `finance-dashboard.integration.test.ts`: Auditors are refused, and the hidden-cost tests use an EXECUTIVE whose `purchaseCost` is hidden through `role_field_permissions` for the length of the test.
   - Last run: API 505/505, finance integration 18/18.
3. **Depreciation settings page:**
   - `DepreciationSettings.tsx`: the title is now "Depreciation settings"; the description, the NONE/SLM hints and the generated-code preview are removed.
   - `FinanceBookSettings.tsx`: the heading is now "Depreciation books"; the explanation paragraphs are removed; "Salvage" is now "Residual"; the panel titles are shorter; "Open (provisional)" is now "Open".
   - `CONFIRMATION_TEXT` is shorter, and the opening WDV source is corrected to the FY 2024-25 computation (it wrongly said 2025-26).
   - Last run: web 128/128.

Extra checks for these:
- The section starts closed for FINANCE, EXECUTIVE and SUPER_ADMIN, and no API call to `/finance-dashboard/*` happens until it is opened.
- AUDITOR sees no section, and calling `/finance-dashboard/summary` directly returns 403.
- The settings page saves rates, opening WDV, mappings, classes, confirmations and year close or reopen as before.
## What changed

The depreciation report (Companies Act Schedule II and Income Tax Act) used to be a separate page,
`/finance-dashboard`. It is now a **section of the home dashboard** (`/dashboard`, anchor `#depreciation`). There is no
separate page and no switch.

1. **Dashboard layout:** `apps/web/src/components/Dashboards.tsx` (`UserDashboard`) passes `<DepreciationSection />` into the existing dashboard slots, only when `can(user, 'finance.dashboard_view')` (FINANCE, EXECUTIVE, super admin):
   - Finance home and Auditor home: through `withInsights(..., financeDashboard)`. The slot now renders **first** among the extras (before warranty and subscriptions).
   - Organisation overview (Executive, super admin): through `OverviewDashboard`'s `financeDashboard` prop.
   - `FinanceOverviewCard` is no longer used by the dashboards.
   - Dev previews (`?as=finance`, `?as=auditor`, `?as=overview`) follow the same rules.
2. **The report component:** `apps/web/src/components/FinanceDashboard.tsx`.
   - `DepreciationReport({ embedded })` is the report, renamed from `FinanceDashboard`.
   - `DepreciationSection` wraps it in `<section id="depreciation">` and scrolls to it when the URL hash is `#depreciation`.
   - The report keeps its `tab` and `fy` URL parameters (now on `/dashboard`).
   - Tabs: Summary, Schedule II, Income Tax, Missing data.
3. **Report content, cut to the essentials:**
   - Summary tab:
     - Companies Act tiles: Cost, Accumulated depreciation, Depreciation for the year, Net book value.
     - Income Tax tiles: Opening WDV, Additions, Depreciation for the year, Closing WDV.
     - Checks: Fully depreciated, Life ending within a year, Left out: missing data (clicks to the Missing data tab), Blocks without opening WDV (only when more than 0; clicks to the Income Tax tab), Short-term capital gain (sec 50) (only when more than 0).
     - Two charts: net book value by category, and depreciation for the year by category, Schedule II only. Groups with withheld money (null) are left out.
   - **Removed:**
     - Per-asset Income Tax figures: the "illustrative" asset table, the Income Tax chart series, the "IT …" notes on bars, and the Income Tax table in the asset drawer. Income Tax depreciation is per block, so these numbers were made up.
     - The team and location charts.
     - The "not counted" red banners.
     - The "withheld groups" note.
     - The opening-WDV paragraph.
     - The "Stored"/"Provisional" row labels.
   - The yellow "rates not confirmed" note is shorter.
   - Schedule II asset table: the Team and Location columns are removed, "Salvage" is now "Residual value", and the life column reads "Useful life / used / left (years)".
   - Income Tax tab: the block table only, with notes only for opening WDV missing, sale price missing, block ceased, and short-term capital gain.
   - Asset drawer: Schedule II year by year, plus the Income Tax block name.
4. **Excel export:** `apps/web/src/finance-dashboard.ts` `exportSheets` now gives **5 sheets**: Summary, Schedule II, Income Tax blocks, Missing data, Settings used. The "Income Tax (illustrative)" sheet and the "Figures" column are gone, and the labels are corrected. Its test is updated.
5. **Links:** `depreciationHref({ tab?, fy? })` now returns `/dashboard[?tab=…&fy=…]#depreciation`, and every link to the report uses it.
   - Finance home: the "Depreciation report" button and the attention rows.
   - Depreciation page: the header button.
   - Old address: `App.tsx` `OldDepreciationReport` redirects `/finance-dashboard?tab=…&fy=…` to it.
   - Sidebar: the "Depreciation report" entry is removed.
6. **Finance home** (`RoleDashboards.tsx`): the "Depreciation snapshot" card is removed (the full section is on the same page), along with its prior-year query and `yearChange` helper.

No API, database or permission change.

## Before you start

- In `apps/api`, after confirming `DATABASE_URL` is a local/dev database, run `npm run db:migrate`. Migrations 073 and 075 are needed.
- Start the API and web app as usual.

## Automated checks

In `apps/web`:

```powershell
npx tsc --noEmit -p .
```

```powershell
npm test
```

Last run: tsc clean, 128/128 tests.

In `apps/api` (untouched; confirm):

```powershell
npx tsc --noEmit -p .
```

```powershell
npm test
```

Expected: 505/505.

### Tests to add (vitest, `apps/web`)

1. `depreciationHref`:
   - `()` → `/dashboard#depreciation`
   - `({ tab: 'gaps' })` → `/dashboard?tab=gaps#depreciation`
   - `({ tab: 'overview', fy: 2025 })` → `/dashboard?fy=2025#depreciation`
2. `UserDashboard`, using `src/components/SubscriptionInvoices.test.tsx` as the pattern for providers and API mocking:
   - FINANCE, EXECUTIVE and AUDITOR users get a `section#depreciation` with the heading "Depreciation".
   - EMPLOYEE, STORE and TEAM users do not.
3. `exportSheets`: no sheet is named "Income Tax (illustrative)", and no Schedule II header is "Figures".
4. `OldDepreciationReport`:
   - `/finance-dashboard?tab=gaps&fy=2025` → `/dashboard?tab=gaps&fy=2025#depreciation`
   - `?tab=bogus` → `/dashboard#depreciation`

## Manual check in the browser

| Role | Expect on `/dashboard` |
|------|------------------------|
| FINANCE | Finance home, then the Depreciation section below the review queue, before warranty and subscriptions. No snapshot card. |
| EXECUTIVE / SUPER_ADMIN | Organisation overview with the Depreciation section where the Finance card used to be. |
| AUDITOR | No Depreciation section (the API returns 403). |
| Others | No Depreciation section. |

Also check:
- The figures add up:
  - Schedule II: cost − accumulated depreciation = net book value.
  - Income Tax: opening + additions − sale proceeds − depreciation = closing, unless there is a gain.
  - The block table total row matches the Income Tax tiles.
- The tabs, filters, paging, asset drawer, Excel (5 sheets) and Print/PDF all work. Printing hides the filters and tabs.
- Every link to depreciation scrolls to the section. The old `/finance-dashboard` address redirects there.
- There are no leftover words "illustrative", "Stored" or "Provisional" on any row. ("Provisional" stays only on the status badge at the top.)
- At 375 px wide the section is usable.
- House style: Tailwind only, IAC navy `#333F90`, no hover shadows or movement.
- Known minor issue: inside the dashboard the section heading is an `h1`, so there are two `h1`s on the page. Change it to `h2` when embedded if you like (`PageTitle` in `components/ui.tsx` always renders `h1`).

Report back: the commands and results, the tests added, any failures with their errors, and screenshots for Finance and Auditor.
