# Role-by-role UI audit

Audit state on 2026-12-09. This is a running checklist; an accessible page smoke check does not count as a complete business-workflow audit.

## Completed checks

| Area                      | Coverage                                                                                                                                                                                           | Result                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Signed-out routes         | Login, registration, password recovery/reset, email verification, invitation, access/security, unknown route; desktop and 390px mobile                                                             | Checked earlier; no horizontal overflow found                       |
| Employee                  | Own assets, requests, notifications, profile at desktop/mobile; photo read-only detail, ticket form and photo attachments, CSV asset export, CSV ticket form, denied direct assignment/edit routes | Page checks passed; photo suite 3/3, QR/ticket/export checks passed |
| Team Lead and Team Member | Team administration, team-scoped asset catalogue and create/edit fields, assignment/transfer eligibility, denied membership and lead-only actions                                                  | Team admin 3/3, team assets 9/9, assignment 6/6                     |
| Store                     | Workspace; synthetic issue-to-staff and receive-return workflow; mobile layout                                                                                                                     | Passed; stock and return state refreshed                            |
| Technician                | Maintenance workspace; ticket progress and internal note; member denied team move                                                                                                                  | Passed; ticket state and note refreshed                             |
| Auditor                   | Create verification cycle, mark asset found with a reason, complete cycle                                                                                                                          | Passed; completed cycle shown in history                            |
| Finance                   | Review queue, approve asset, confirm it leaves pending queue                                                                                                                                       | Passed                                                              |
| Executive                 | Overview, warranty/AMC, insurance and depreciation routes                                                                                                                                          | Passed; routes opened at mobile width                               |
| Insurer                   | Insurance register visibility, no operational controls, denied asset creation                                                                                                                      | Passed                                                              |
| Procurement               | Record purchase and confirm it appears in history; denied asset creation                                                                                                                           | Passed                                                              |
| Super Admin               | Teams, users, role-field permissions and audit page access                                                                                                                                         | Synthetic page checks passed                                        |
| QR and labels             | Sign-in return after scan, report issue with photos, retired asset, A4/thermal previews and print confirmation, untrusted URL rejection, phone scan page                                           | 9/9 browser checks passed                                           |
| Responsive layout         | Specialist primary pages and admin pages at 375px; scan page at 375px; dashboard at 375px                                                                                                          | No document-level horizontal overflow in checked pages              |

## Confirmed fixes

- Asset recipient choices now refresh when a person loses portal eligibility during review, and the stale recipient is cleared before submission. See [AssetAssignTransfer.tsx](../apps/web/src/components/AssetAssignTransfer.tsx).
- The dashboard’s visible Financial year label is now exposed as the dropdown’s accessible name. See [OverviewDashboard.tsx](../apps/web/src/components/OverviewDashboard.tsx).
- Browser checks were aligned with current route names, photo gallery controls, chart format and mobile account menu where older test assumptions no longer matched the UI.

## Blockers and pending work

- The real API-backed browser run requires the isolated Postgres test database. Docker Desktop’s engine is currently unavailable, and no local Postgres service is listening, so `/api/v1/health` returns 500. Do not point tests at the development or production database.
- Two older import/export tests still target a removed `/master-control` page and legacy department bulk import. The current app exposes asset/ticket bulk import and `/admin/imports`; those tests need to be replaced with current-route workflows.
- The full app route catalogue is not yet checked under every role. Continue with team-scoped Team Lead/Team Member pages, Super Admin operations beyond page access, and secondary pages and direct-link boundaries for each role.
- Cross-team and cross-employee data boundaries, API error/loading/empty states, keyboard-only use, and responsive dialogs/tables still need broader checks.

## Verification run in this audit

- Role page/workflow matrix: 9 passed; synthetic Employee, Store, Technician, Auditor, Finance, Insurer, Procurement and Super Admin checks at mobile width.
- Executive secondary reports: 1 passed for warranty/AMC, insurance and depreciation routes.
- QR/scan and labels: 9 passed; synthetic API fixtures.
- Team administration: 3 passed; synthetic API fixtures.
- Team asset workflows: 9 passed; synthetic API fixtures.
- Assignment/transfer: 6 passed; synthetic API fixtures.
- Asset photo: 3 passed; synthetic API fixtures.
- Employee export/ticket form flow: 1 passed; synthetic API fixtures.
- Web unit tests: 19 files, 133 passed.
- Web production build: succeeded. Vite reported existing mixed static/dynamic import and large chunk warnings.
- API-backed system browser test: blocked at setup because local Postgres was unavailable; 500 health response.
