-- Apply only to this application's dedicated database, as its schema owner.
-- Creates a NOLOGIN permission role. Provision login credentials separately.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='iac_runtime') THEN CREATE ROLE iac_runtime NOLOGIN; END IF; END $$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO iac_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM iac_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO iac_runtime;
GRANT INSERT,UPDATE ON role_field_permissions TO iac_runtime;
GRANT INSERT,UPDATE ON asset_change_requests TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON asset_identifiers TO iac_runtime;
GRANT INSERT,UPDATE ON reference_values,departments,locations,location_levels,users,assets,asset_photos,assignments,tickets,import_batches,import_rows,notification_groups,data_transfers TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON user_roles,approved_emails,sessions,auth_tokens,mfa_recovery_codes,mfa_enrollments,auth_rate_limits,notification_recipients,idempotency_keys TO iac_runtime;
GRANT INSERT ON audit_events,assignment_events,asset_movements,ticket_updates,email_attempts TO iac_runtime;
GRANT INSERT,UPDATE ON notification_outbox,email_deliveries TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON web_push_subscriptions TO iac_runtime;
GRANT INSERT ON in_app_announcements,in_app_announcement_reads TO iac_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO iac_runtime;
GRANT UPDATE ON SEQUENCE asset_number_seq TO iac_runtime;
GRANT INSERT ON ticket_photos,asset_label_prints TO iac_runtime;
GRANT INSERT,UPDATE ON teams,team_asset_counters,asset_type_policies,user_photos TO iac_runtime;
GRANT INSERT ON zoho_sync_runs TO iac_runtime;
GRANT DELETE ON user_photos TO iac_runtime;
GRANT INSERT,UPDATE ON ticket_category_teams TO iac_runtime;
GRANT INSERT,UPDATE ON invoices TO iac_runtime;
GRANT INSERT ON invoice_assets TO iac_runtime;
-- Attaching a file already on the asset refreshes who linked it and when. Postgres asks for this
-- right on every attach, not only repeats: without it no invoice can be added to an asset.
GRANT UPDATE(linked_by, linked_at) ON invoice_assets TO iac_runtime;
-- Finance discussion is append-only: runtime users may read (granted above) and add entries.
GRANT INSERT ON finance_comments TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON team_memberships TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON team_view_grants TO iac_runtime;
-- No DELETE on assets/custody/tickets; no UPDATE/DELETE on immutable evidence.
-- Reapply explicit grants after new migrations. Do not grant schema ownership.
GRANT INSERT,UPDATE ON inventory_min_stock TO iac_runtime;
-- Team transfers: insert + decision columns only; no DELETE.
GRANT INSERT ON asset_team_transfers TO iac_runtime;
GRANT UPDATE(state, decision_note, decided_by, decided_at) ON asset_team_transfers TO iac_runtime;
-- Dashboard summary and background exports.
GRANT INSERT,UPDATE ON dashboard_daily TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON export_jobs TO iac_runtime;
-- Field permissions page and Categories page (both save from the admin screens).
GRANT INSERT,UPDATE ON role_field_permissions TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON category_policies TO iac_runtime;
GRANT INSERT,DELETE ON category_teams TO iac_runtime;
-- Preventive maintenance: schedules change; completed records are evidence (insert only).
GRANT INSERT,UPDATE ON maintenance_schedules TO iac_runtime;
GRANT INSERT ON maintenance_records TO iac_runtime;
-- Item requests: people create and cancel requests; teams decide and fulfil each line.
GRANT INSERT,UPDATE ON asset_requests TO iac_runtime;
GRANT INSERT,UPDATE ON asset_request_items TO iac_runtime;
-- Approval flow (migration 079): a request sent back for changes may have its lines replaced; the
-- history is append-only evidence; the step-2 approver is one settings row that admins update.
GRANT DELETE ON asset_request_items TO iac_runtime;
GRANT INSERT ON asset_request_events TO iac_runtime;
GRANT UPDATE ON request_approval_settings TO iac_runtime;
-- People & access "Delete user": only people with no history (the API checks every reference
-- first), together with their own read receipts. Everyone else is disabled, never deleted.
GRANT DELETE ON users TO iac_runtime;
GRANT DELETE ON in_app_announcement_reads TO iac_runtime;
-- Verification, depreciation and procurement pages write these (migrations 037-039).
GRANT INSERT,UPDATE ON verification_cycles,verification_items TO iac_runtime;
GRANT INSERT,UPDATE ON depreciation_schedules TO iac_runtime;
-- Depreciation methods: Finance adds, edits and removes their rules. The method's name stays in
-- reference_values (switched off), which is never deleted.
GRANT INSERT,UPDATE,DELETE ON depreciation_method_rules TO iac_runtime;
GRANT INSERT ON purchases TO iac_runtime;
-- Subscriptions: managed by IT; giving and ending a person's seat keeps the row as history.
GRANT INSERT,UPDATE ON subscriptions,subscription_assignments TO iac_runtime;
-- Exchange rates for rupee totals (refreshed by the server from a public rates service).
GRANT INSERT,UPDATE ON exchange_rates TO iac_runtime;
-- Vendors: edited from the Vendors page; reference people are replaced as a set on save.
GRANT INSERT,UPDATE ON vendors TO iac_runtime;
GRANT INSERT,DELETE ON vendor_reference_people TO iac_runtime;
-- More pictures of an asset (front, back, screen…, migration 064): added and removed from the
-- asset page; each change is in the audit log.
GRANT INSERT,DELETE ON asset_extra_photos TO iac_runtime;
-- Email centre (migration 069): each email's on/off switch and edited text, saved by Super Admin.
GRANT INSERT,UPDATE ON email_settings TO iac_runtime;
-- Subscription invoices (migration 070): IT attaches, Finance decides. A Super Admin can delete
-- one attached by mistake (reason in the audit trail); its file in invoices is never erased.
GRANT INSERT,UPDATE,DELETE ON subscription_invoices TO iac_runtime;
-- Subscription logins (migration 072): IT adds, changes and removes them on the subscription form.
GRANT INSERT,UPDATE,DELETE ON subscription_logins TO iac_runtime;
-- Subscription departments (migration 076): replaced as a set on every save (delete, then insert).
-- Without this, adding or editing any subscription fails with a server error.
GRANT INSERT,DELETE ON subscription_departments TO iac_runtime;
-- Finance books (migrations 073 and 075): Finance edits the block and class settings, saves
-- opening values, confirms and closes years; yearly figures are recalculated in place.
GRANT UPDATE ON it_blocks TO iac_runtime;
GRANT INSERT,UPDATE,DELETE ON it_block_mappings TO iac_runtime;
GRANT INSERT,UPDATE ON companies_act_classes TO iac_runtime;
GRANT INSERT,UPDATE ON it_block_years TO iac_runtime;
GRANT INSERT,UPDATE ON depreciation_years TO iac_runtime;
GRANT INSERT,UPDATE ON finance_confirmations TO iac_runtime;
-- Portal notifications (migration 082): one per emailed app user, written with the email; the
-- person marks them read or dismisses them. Never edited or deleted otherwise.
GRANT INSERT ON user_notifications TO iac_runtime;
GRANT UPDATE(read_at, dismissed_at) ON user_notifications TO iac_runtime;
-- A Super Admin removes an IT notice by marking it deleted; the notice itself is never erased.
GRANT UPDATE(deleted_at, deleted_by) ON in_app_announcements TO iac_runtime;
