-- Link people synced from Zoho People to their reporting manager's account.
-- Zoho gives the manager as "Name EMPLOYEECODE", which the old name-only match never found, so
-- nobody was linked and requests skipped the reporting-manager step. Same rule as the Zoho sync
-- (src/zoho-managers.ts): trailing employee code first, then "name code", then the bare name.
-- Only fills empty links; safe to run more than once.
UPDATE users u
   SET manager_id = (
     SELECT m.id FROM users m
      WHERE m.id <> u.id AND m.merged_into_user_id IS NULL
        AND (
          (m.employee_code IS NOT NULL
            AND lower(m.employee_code) = lower(substring(btrim(u.manager_name) from '(\S+)$')))
          OR lower(btrim(u.manager_name)) = lower(m.display_name || ' ' || coalesce(m.employee_code, ''))
          OR lower(btrim(u.manager_name)) = lower(m.display_name)
        )
      ORDER BY (m.employee_code IS NOT NULL
                 AND lower(m.employee_code) = lower(substring(btrim(u.manager_name) from '(\S+)$'))) DESC,
               (m.zoho_record_id IS NOT NULL) DESC,
               (m.state <> 'DISABLED') DESC,
               m.created_at
      LIMIT 1)
 WHERE u.manager_name IS NOT NULL AND u.manager_id IS NULL AND u.merged_into_user_id IS NULL;
