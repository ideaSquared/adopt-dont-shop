// Whether approving an application for this rescue should prompt the adopter to sign (#1957).
// True only when the rescue has adoption agreements switched on and has published a template, the
// same two preconditions SignAgreement enforces, so the adopter is never told to sign something
// they could not sign. Runs on the approval's transaction client so the answer is consistent with
// the status change it accompanies.
import type { PoolClient } from 'pg';

export async function isAgreementReady(client: PoolClient, rescueId: string): Promise<boolean> {
  const { rows } = await client.query<{ ready: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM rescue_agreement_settings s
        WHERE s.rescue_id = $1
          AND s.enabled
          AND EXISTS (
            SELECT 1
              FROM adoption_agreement_templates t
              JOIN adoption_agreement_template_versions v ON v.template_id = t.template_id
             WHERE t.rescue_id = s.rescue_id
          )
     ) AS ready`,
    [rescueId]
  );
  return rows[0]?.ready === true;
}
