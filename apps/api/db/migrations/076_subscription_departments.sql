BEGIN;

CREATE TABLE IF NOT EXISTS subscription_departments (
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  department_id uuid NOT NULL REFERENCES departments(id),
  PRIMARY KEY (subscription_id, department_id)
);

CREATE INDEX IF NOT EXISTS subscription_departments_department
  ON subscription_departments(department_id, subscription_id);

-- Preserve each existing single-department subscription in the new multi-department relation.
INSERT INTO subscription_departments(subscription_id, department_id)
SELECT id, department_id
  FROM subscriptions
 WHERE audience = 'DEPARTMENT'
   AND department_id IS NOT NULL
ON CONFLICT DO NOTHING;

COMMIT;
