import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/main';
import { Db } from '../src/db';
import { InsightsService } from '../src/insights';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Asset pieces integration requires a database name ending _test');

/** Counts follow pieces: a batch of 61 chairs counts 61; 1,253 m of cable counts 1. */
describe('asset counts in pieces', { skip: !connection, concurrency: false }, () => {
  let app: INestApplication, db: Db, insights: InsightsService;
  const tag = `pieces-${randomUUID()}`;
  let teamId: string;

  before(async () => {
    process.env.DATABASE_URL = connection;
    app = await createApp();
    db = app.get(Db);
    insights = app.get(InsightsService);
    // Team codes and prefixes are 2-5 capital letters.
    const letters = `Q${Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('')}`;
    const [team] = await db.query(
      `INSERT INTO teams(code,name,asset_code_prefix) VALUES($1,$2,$1) RETURNING id`,
      [letters, `${tag} team`],
    );
    teamId = team.id;
    const insert = (code: string, quantity: number, unit: string | null, cost: number) =>
      db.query(
        `INSERT INTO assets(asset_code,category,asset_type,description,ownership_type,status,condition,risk_level,
                            owning_team_id,quantity,quantity_unit,purchase_cost,currency)
         VALUES($1,'Furniture','Chair',$2,'Owned','In Use','Good','Low',$3,$4,$5,$6,'INR')`,
        [code, `${tag} ${code}`, teamId, quantity, unit, cost],
      );
    // Asset codes carry the team prefix: IAC-<prefix>-000001.
    await insert(`IAC-${letters}-000001`, 61, null, 6100);
    await insert(`IAC-${letters}-000002`, 1253, 'm', 50000);
    await insert(`IAC-${letters}-000003`, 1, null, 900);
  });

  after(async () => {
    await app?.close();
  });

  it('knows pieces per record', async () => {
    const rows = await db.query(
      `SELECT asset_code, pieces FROM assets WHERE description LIKE $1 ORDER BY asset_code`,
      [`${tag}%`],
    );
    assert.deepEqual(rows.map((r: any) => r.pieces), [61, 1, 1]);
  });

  it('counts pieces in asset insights, keeps the value, and counts records for what is missing', async () => {
    const admin = { id: randomUUID(), roles: ['SUPER_ADMIN'], teams: [] };
    const result: any = await insights.insights({ user: admin } as any, teamId);
    assert.equal(result.total, 63);
    assert.equal(result.live, 63);
    assert.equal(Math.round(result.liveValue), 57000);
    assert.equal(result.completeness.total, 3);
    assert.equal(result.byType.find((t: any) => t.label === 'Chair')?.count, 63);
  });
});
