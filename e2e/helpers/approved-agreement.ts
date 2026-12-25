import type { ApiClient } from '../fixtures/api';
import {
  createAdopterApplication,
  expectOk,
  patchWithCsrf,
  postWithCsrf,
  putWithCsrf,
} from './seeds';

/**
 * Turn adoption agreements on for a throwaway rescue and approve a new application to it, so the
 * adopter is asked to sign. Use a rescue of the test's own: on the shared seeded rescue this would
 * change what other specs see.
 */
export async function createApplicationAwaitingSignature(
  adopterApi: ApiClient,
  rescueApi: ApiClient,
  rescueId: string,
  agreement: { title: string; body: string }
): Promise<{ applicationId: string; petId: string }> {
  const agreementUrl = `/api/v1/rescues/${rescueId}/adoption-agreement`;
  await expectOk(
    await postWithCsrf(rescueApi.context, `${agreementUrl}/template/versions`, agreement),
    'save the agreement'
  );
  await expectOk(
    await putWithCsrf(rescueApi.context, `${agreementUrl}/settings`, { enabled: true }),
    'turn agreements on'
  );
  const created = await createAdopterApplication(adopterApi, rescueApi);
  const applicationUrl = `/api/v1/applications/${created.applicationId}`;
  await expectOk(
    await postWithCsrf(rescueApi.context, `${applicationUrl}/review`, {}),
    'start the review'
  );
  await expectOk(
    await patchWithCsrf(rescueApi.context, `${applicationUrl}/status`, { status: 'approved' }),
    'approve the application'
  );
  return created;
}
