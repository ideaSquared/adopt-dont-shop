import { ApiService, createHttpError } from '@adopt-dont-shop/lib.api';

import { SignAgreementFormSchema } from '../../adoption-agreement';
import { ApplicationsService } from '../applications-service';

const TO_SIGN = {
  templateVersionId: 'ver-1',
  title: 'Adoption agreement',
  body: 'I will care for {{pet_name}}.',
  petName: 'Biscuit',
  rescueName: 'Happy Tails',
};
const SIGNED = { agreementId: 'agr-1', signedAt: '2026-06-01T10:00:00.000Z' };

describe('adoption agreement', () => {
  const api = new ApiService();
  const service = new ApplicationsService(api);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the agreement to sign, or null when there is nothing to sign', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValueOnce({ success: true, data: TO_SIGN });
    expect(await service.getAgreementToSign('app-1')).toEqual(TO_SIGN);
    expect(get).toHaveBeenCalledWith('/api/v1/applications/app-1/agreement/to-sign');

    get.mockResolvedValueOnce({ success: true, data: null });
    expect(await service.getAgreementToSign('app-1')).toBeNull();
  });

  it('returns the signed agreement, or null when the application is unsigned', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValueOnce({ success: true, data: SIGNED });
    expect(await service.getSignedAgreement('app-1')).toEqual(SIGNED);

    get.mockRejectedValueOnce(createHttpError(404, 'agreement not found'));
    expect(await service.getSignedAgreement('app-1')).toBeNull();
  });

  it('does not report a failed lookup as unsigned', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(createHttpError(503, 'down'));
    await expect(service.getSignedAgreement('app-1')).rejects.toMatchObject({ status: 503 });
  });

  it('signs the version the adopter was shown', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ success: true, data: SIGNED });
    const request = {
      templateVersionId: 'ver-1',
      typedName: 'Jamie Rivers',
      consent: true,
    } as const;

    expect(await service.signAgreement('app-1', request)).toEqual(SIGNED);
    expect(post).toHaveBeenCalledWith('/api/v1/applications/app-1/agreement/sign', request);
  });

  it('returns the agreement status for rescue staff', async () => {
    const status = {
      enabled: true,
      awaitingSignature: false,
      agreement: { ...SIGNED, templateVersionNumber: 2 },
    };
    const get = vi.spyOn(api, 'get').mockResolvedValue({ success: true, data: status });
    expect(await service.getAgreementStatus('app-1')).toEqual(status);
    expect(get).toHaveBeenCalledWith('/api/v1/applications/app-1/agreement/status');
  });

  it('downloads the PDF unchanged', async () => {
    vi.spyOn(api, 'fetchRaw').mockResolvedValue(new Response('%PDF-1.7'));
    const pdf = await service.downloadSignedAgreement('app-1');
    expect(await pdf.text()).toBe('%PDF-1.7');
  });
});

describe('SignAgreementFormSchema', () => {
  it('trims the typed name', () => {
    const parsed = SignAgreementFormSchema.parse({ typedName: '  Jo  ', consent: true });
    expect(parsed.typedName).toBe('Jo');
  });

  it.each([
    ['a one-letter name', { typedName: ' J ', consent: true }],
    ['a name over 200 characters', { typedName: 'a'.repeat(201), consent: true }],
    ['no consent', { typedName: 'Jamie Rivers', consent: false }],
  ])('rejects %s', (_label, form) => {
    expect(SignAgreementFormSchema.safeParse(form).success).toBe(false);
  });
});
