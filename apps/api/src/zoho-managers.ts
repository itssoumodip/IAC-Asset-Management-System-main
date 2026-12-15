/**
 * Zoho People gives each person's reporting manager as text, usually "Name EMPLOYEECODE"
 * (for example "Asha Roy IAC012"), not as a link. This links people to their manager's account:
 * by the trailing employee code first, then the full "name code", then the bare name. Merged
 * duplicates are never chosen, and people synced from Zoho are preferred. When nobody matches,
 * the link stays empty. Run after every Zoho sync, and by migration 080 for people synced before.
 */
export const LINK_MANAGERS_SQL = `
  UPDATE users u
     SET manager_id = (
       SELECT m.id FROM users m
        WHERE m.id <> u.id AND m.merged_into_user_id IS NULL
          AND (
            (m.employee_code IS NOT NULL
              AND lower(m.employee_code) = lower(substring(btrim(u.manager_name) from '(\\S+)$')))
            OR lower(btrim(u.manager_name)) = lower(m.display_name || ' ' || coalesce(m.employee_code, ''))
            OR lower(btrim(u.manager_name)) = lower(m.display_name)
          )
        ORDER BY (m.employee_code IS NOT NULL
                   AND lower(m.employee_code) = lower(substring(btrim(u.manager_name) from '(\\S+)$'))) DESC,
                 (m.zoho_record_id IS NOT NULL) DESC,
                 (m.state <> 'DISABLED') DESC,
                 m.created_at
        LIMIT 1)
   WHERE u.manager_name IS NOT NULL AND u.manager_id IS NULL AND u.merged_into_user_id IS NULL`;
