// The cms slice of the staging demo purge (packages/events/src/demo-purge.ts).
// Content is not deleted: a tester may have edited real pages. As with GDPR
// erasure, a purged user is only removed from the authorship columns.

import type { PoolClient } from 'pg';

import type { DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds }: DemoUsersPurgedPayload
): Promise<void> {
  await client.query(
    `UPDATE cms_content SET author_id = NULL, updated_at = now() WHERE author_id = ANY($1::uuid[])`,
    [userIds]
  );
  await client.query(
    `UPDATE cms_content SET last_modified_by = NULL, updated_at = now()
      WHERE last_modified_by = ANY($1::uuid[])`,
    [userIds]
  );
}
