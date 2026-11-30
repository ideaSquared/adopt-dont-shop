/**
 * Two-stage applications (ADS-1465, step 3): a rescue is two-stage only when at
 * least one enabled question has stage `enquiry`. The adopter then sees, must
 * answer and submits only the enquiry questions. A rescue with no enquiry
 * question keeps the single-stage form: every question, every required answer.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test-utils/render';
import type { Question } from '@/components/application/QuestionField';

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => vi.fn(), useParams: () => ({ petId: 'pet-1' }) };
});

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => ({
      user: { userId: 'u-1', email: 'a@b.c' },
      isAuthenticated: true,
      isLoading: false,
    }),
  };
});

import { ApplicationPage } from '@/pages/ApplicationPage';

const makeQuestion = (overrides: Partial<Question> & { questionKey: string }): Question => ({
  questionId: `id-${overrides.questionKey}`,
  scope: 'rescue_specific',
  category: 'household_information',
  questionType: 'text',
  questionText: overrides.questionKey,
  helpText: null,
  placeholder: null,
  options: null,
  isRequired: false,
  isEnabled: true,
  displayOrder: 1,
  ...overrides,
});

let questions: Question[] = [];
let submittedBody: Record<string, unknown> | null = null;
let savedDraft: Record<string, unknown> | null = null;

const server = setupServer(
  http.get('*/api/v1/csrf-token', () => HttpResponse.json({ csrfToken: 'test-token' })),
  http.get('*/api/v1/pets/:petId', () =>
    HttpResponse.json({
      success: true,
      data: {
        pet_id: 'pet-1',
        name: 'Luna',
        rescue_id: 'rescue-1',
        rescue: { name: 'Happy Paws' },
      },
    })
  ),
  http.get('*/api/v1/applications', () => HttpResponse.json({ success: true, data: [] })),
  http.get('*/api/v1/rescues/:rescueId/questions', () =>
    HttpResponse.json({ success: true, data: questions })
  ),
  http.get('*/api/v1/applications/drafts/:petId', () =>
    HttpResponse.json({ success: false }, { status: 404 })
  ),
  http.put('*/api/v1/applications/drafts/:petId', async ({ request }) => {
    savedDraft = ((await request.json()) as { answers: Record<string, unknown> }).answers;
    return HttpResponse.json({
      success: true,
      data: { petId: 'pet-1', answers: savedDraft, updatedAt: new Date().toISOString() },
    });
  }),
  http.post('*/api/v1/applications', async ({ request }) => {
    submittedBody = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ success: true, data: { id: 'app-1' } }, { status: 201 });
  }),
  http.get('*/api/v1/users/application-defaults', () =>
    HttpResponse.json({ success: false }, { status: 404 })
  ),
  http.all('*/api/v1/*', () => HttpResponse.json({ success: true, data: {} }))
);

// jsdom makes apiService use relative URLs, which Node's fetch cannot resolve,
// so give them an origin for MSW to intercept.
const nodeFetch = globalThis.fetch;

beforeAll(() => {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    nodeFetch(
      typeof input === 'string' && input.startsWith('/') ? `http://localhost${input}` : input,
      init
    )
  );
  Element.prototype.scrollIntoView = vi.fn();
  server.listen({ onUnhandledRequest: 'bypass' });
});
beforeEach(() => {
  submittedBody = null;
  savedDraft = null;
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const fillAndSubmit = async (labels: string[]) => {
  const user = userEvent.setup();
  for (const label of labels) {
    await user.type(await screen.findByLabelText(label), 'answer');
  }
  await user.click(screen.getByRole('button', { name: /continue/i }));
  await user.click(await screen.findByRole('checkbox'));
  await user.click(screen.getByRole('button', { name: /send|submit/i }));
};

describe('two-stage application form', () => {
  it('shows every question and requires every required one when no question is enquiry-stage', async () => {
    questions = [
      makeQuestion({ questionKey: 'garden', questionText: 'Garden', isRequired: true }),
      makeQuestion({ questionKey: 'work_hours', questionText: 'Work hours', isRequired: true }),
      makeQuestion({ questionKey: 'extra', questionText: 'Extra', stage: 'full' }),
    ];
    render(<ApplicationPage />);

    expect(await screen.findByText('Garden')).toBeInTheDocument();
    expect(screen.getAllByText('Work hours').length).toBeGreaterThan(0);
    expect(screen.getByText('Extra')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Garden (required)'), 'big');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    expect(screen.getAllByText('Work hours').length).toBeGreaterThan(0);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('treats questions with no stage at all as single-stage', async () => {
    questions = [makeQuestion({ questionKey: 'garden', questionText: 'Garden', isRequired: true })];
    render(<ApplicationPage />);
    expect(await screen.findByText('Garden')).toBeInTheDocument();
  });

  it('shows only enquiry questions when the rescue has at least one', async () => {
    questions = [
      makeQuestion({
        questionKey: 'garden',
        questionText: 'Garden',
        stage: 'enquiry',
        isRequired: true,
      }),
      makeQuestion({ questionKey: 'vet', questionText: 'Vet practice', stage: 'full' }),
      makeQuestion({ questionKey: 'refs', questionText: 'References' }),
    ];
    render(<ApplicationPage />);

    expect(await screen.findByText('Garden')).toBeInTheDocument();
    expect(screen.queryByText('Vet practice')).not.toBeInTheDocument();
    expect(screen.queryByText('References')).not.toBeInTheDocument();
  });

  it('does not count a disabled enquiry question as making the rescue two-stage', async () => {
    questions = [
      makeQuestion({
        questionKey: 'garden',
        questionText: 'Garden',
        stage: 'enquiry',
        isEnabled: false,
      }),
      makeQuestion({
        questionKey: 'vet',
        questionText: 'Vet practice',
        stage: 'full',
        isRequired: true,
      }),
    ];
    render(<ApplicationPage />);
    expect(await screen.findByText('Vet practice')).toBeInTheDocument();
  });

  it('requires and submits only enquiry answers for a two-stage rescue', async () => {
    questions = [
      makeQuestion({
        questionKey: 'garden',
        questionText: 'Garden',
        stage: 'enquiry',
        isRequired: true,
      }),
      makeQuestion({
        questionKey: 'vet',
        questionText: 'Vet practice',
        stage: 'full',
        isRequired: true,
      }),
      // A hidden core question that applyConditionalDefaults would default to false.
      makeQuestion({
        questionKey: 'landlord_permission',
        questionText: 'Landlord permission',
        stage: 'full',
      }),
    ];
    render(<ApplicationPage />);

    await fillAndSubmit(['Garden (required)']);

    await vi.waitFor(() => expect(submittedBody).not.toBeNull());
    expect(submittedBody?.answers).toEqual({ garden: 'answer' });
  });

  it('saves only enquiry answers in the draft for a two-stage rescue', async () => {
    questions = [
      makeQuestion({
        questionKey: 'garden',
        questionText: 'Garden',
        stage: 'enquiry',
        isRequired: true,
      }),
      makeQuestion({ questionKey: 'landlord_permission', questionText: 'Landlord', stage: 'full' }),
    ];
    render(<ApplicationPage />);

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Garden (required)'), 'answer');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(await screen.findByRole('button', { name: /save for later/i }));

    await vi.waitFor(() => expect(savedDraft).toEqual({ garden: 'answer' }));
  });
});
