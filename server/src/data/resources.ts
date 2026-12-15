import { pool } from '../db.js';

export type Resource = { id: string; name: string };

export async function createResource(
  orgId: string,
  name: string,
): Promise<Resource> {
  const result = await pool.query<Resource>(
    `INSERT INTO resources (org_id, name) VALUES ($1, $2)
     RETURNING id, name`,
    [orgId, name],
  );
  return result.rows[0];
}

export async function listResources(orgId: string): Promise<Resource[]> {
  const result = await pool.query<Resource>(
    `SELECT id, name
     FROM resources WHERE org_id = $1 ORDER BY id`,
    [orgId],
  );
  return result.rows;
}

export async function getResource(
  orgId: string,
  resourceId: string,
): Promise<Resource | null> {
  const result = await pool.query<Resource>(
    `SELECT id, name
     FROM resources WHERE org_id = $1 AND id = $2`,
    [orgId, resourceId],
  );
  return result.rows[0] ?? null;
}

export async function renameResource(
  orgId: string,
  resourceId: string,
  name: string,
): Promise<Resource | null> {
  const result = await pool.query<Resource>(
    `UPDATE resources SET name = $3 WHERE org_id = $1 AND id = $2
     RETURNING id, name`,
    [orgId, resourceId, name],
  );
  return result.rows[0] ?? null;
}
