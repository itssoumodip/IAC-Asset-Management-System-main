import { Client } from 'pg';
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const db = (await c.query('select current_database() d')).rows[0].d;
  if (!db.endsWith('_test')) throw new Error('not a test db');
  const r = await c.query(`select pid, state, wait_event_type, wait_event, now()-query_start as age, left(query,90) q
    from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() order by query_start`);
  console.log(r.rows);
  await c.end();
})();
