# Depreciation on the dashboard: brief for Finance

## What it is

The asset portal now works out depreciation on the asset register under both laws. It shows the
results on the **home dashboard**, in a **Depreciation** section further down the page. The section is
shown as a **Depreciation** bar; clicking it opens the Depreciation page. There is no
separate page to hunt for: the full report is also under **Depreciation** in the sidebar.

Who sees it:
- **Finance**: sees everything and can change the settings.
- **Executive**: sees everything, read-only.
- **Super admin**: same as Executive, and can also reopen a closed year.
- **Everyone else, including Auditors**: does not see it, and the server refuses them too.
- If the Field permissions page hides asset cost for Finance or Executive, per-asset amounts are hidden for them.

The financial year runs 1 April to 31 March. The first year is 2025-26.

## Companies Act, Schedule II (asset by asset)

- Each asset category has a **useful life** and a **residual value**, set to 5% of cost by default.
- **Methods:**
  - Straight line: (cost − residual) ÷ useful life.
  - Written down value: the rate is 1 − (residual ÷ cost)^(1 ÷ life). For example, a 3-year life gives 63.16%.
- Depreciation is **pro-rata by days**, counted from the put-to-use date (or the disposal date in the year of sale).
- Under straight line, an asset stops at its residual value. Under WDV, depreciation keeps going below the residual value, as in the existing asset register. Finance should confirm this.
- The 2025-26 figures already in the register (from the import) are kept as they are.

## Income Tax Act (block of assets)

- **Default blocks and rates** (Finance to confirm):

  | Block | Rate |
  |---|---|
  | Residential building | 5% |
  | Other building | 10% |
  | Furniture | 10% |
  | Plant & machinery | 15% |
  | Motor car | 15% |
  | Computers | 40% |
  | Intangibles | 25% |
  | Land | 0% |

- **For each block:** opening WDV + additions − sale proceeds. Depreciation is charged on the result.
- **Additions used for less than 180 days** in the year get **half the rate**.
- **Sale proceeds** are taken off the full-rate part first.
- **If sale proceeds are more than the block's value**, the excess is shown as **short-term capital gain (sec 50)** and the block closes at nil.
- **If no assets are left in a block**, it is marked "block ceased" and Finance works out the gain or loss under sec 50.
- **The opening WDV at 1 April 2025** for each block has to be entered by Finance, from the last return or tax audit report. A block with no opening entry starts from nil.

## What the section shows

- **Summary:**
  - Schedule II: cost, accumulated depreciation, depreciation for the year, net book value.
  - Income Tax: opening WDV, additions, depreciation for the year, closing WDV.
  - Checks: fully depreciated assets, assets whose life ends within a year, assets left out for missing data, blocks with no opening WDV (shown only when there are any), and short-term capital gain (shown only when there is one).
  - Two charts by category: net book value, and depreciation for the year.
- **Schedule II:** every asset with cost, residual value, useful life (total, used, left), method and rate, opening value, depreciation, accumulated depreciation and net book value. Clicking an asset shows its year-by-year schedule.
- **Income Tax:** the block table, with opening WDV, additions (180 days or more, and under 180 days), sale proceeds, depreciation and closing WDV.
- **Missing data:** the assets left out of the figures, and why.
- **Filters:** year, team, category, location. The Income Tax blocks always cover the whole organisation.
- **Excel and Print/PDF:** five sheets: Summary, Schedule II, Income Tax blocks, Missing data, and Settings used.

## Which assets are left out

| Problem | Effect |
|---|---|
| No cost, or no put-to-use / purchase date | Left out of both books |
| Category not mapped to an Income Tax block | Left out of Income Tax |
| Disposed asset with no sale price | Shown on its block; the Income Tax year cannot be closed until it is entered |

## Closing a year

- **Who can close:** Finance closes each book for a year from Depreciation settings.
- **When:** only after 31 March, and only if the year before is closed.
- **Income Tax closing** needs an opening WDV for every block (0 is allowed) and a sale price for every disposal.
- **After closing:** the year's figures are frozen. Editing assets later does not change them.
- **Reopening:** only a super admin can reopen a year, starting with the latest closed year. A reopened year is worked out again from scratch.

## What Finance needs to do or confirm

1. Check the useful life, residual % and method (straight line or WDV) for each category in Depreciation settings.
2. Confirm the Income Tax block rates, and which categories go into which block.
3. Enter the opening WDV for each block at 1 April 2025: the closing WDV in the FY 2024-25 computation of income.
4. Make sure every disposed asset has its sale price.
5. Confirm that depreciation should start from the put-to-use date (the purchase date is used when there is no put-to-use date).
6. Check the 2025-26 figures that came from the register import.

## Not covered (Finance handles these outside the portal)

- Additional depreciation under sec 32(1)(iia).
- Transfer expenses in the sec 50 gain.
- Deferred tax.
- Impairment and revaluation.
- Component accounting.

## Settings page (Finance and super admin)

Depreciation settings now holds only:
- Income Tax block rates and opening WDV.
- Which category goes into which block.
- Schedule II useful life, residual % and method for each category.
- Closing a year.

The long explanations are gone, and "salvage" is now "residual".

## What was removed from the screen, and why

- **Income Tax figures for each asset:** removed from the screen, the asset drawer and Excel. Income Tax depreciation is per block, so per-asset numbers would be made up.
- **Explanatory messages** that repeated the tiles, and internal labels such as "Stored" and "Provisional" on each row. Each book's status (Provisional, or Closed with the date) stays at the top.
- **Book value by team and location charts:** the team and location filters already give these figures.
- **The small "Depreciation snapshot" card** on the Finance home page: the full section is now on the same page.
