/**
 * Referees can be emailed by the rescue (#1937), so the application form has to say so where the
 * adopter gives the referee's details, before they submit. Covers both layouts of the form: the
 * guided steps and the one-page quick apply.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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

const NOTICE =
  /the rescue may contact your references about your application, by email or phone\. please check they are happy with that first\./i;

const makeQuestion = (overrides: Partial<Question> & { questionKey: string }): Question => ({
  questionId: `id-${overrides.questionKey}`,
  scope: 'core',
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

const garden = makeQuestion({ questionKey: 'garden', questionText: 'Garden' });
const referee = makeQuestion({
  questionKey: 'reference_contact',
  questionText: 'How to contact your reference',
  category: 'references_verification',
});

const server = setupServer();

const serveQuestions = (questions: Question[]) =>
  server.use(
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
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});

describe('telling the adopter that their references may be contacted', () => {
  it('says so on the references step of the guided form, and only there', async () => {
    // A required question with no saved answer puts the adopter on the guided form.
    serveQuestions([{ ...garden, isRequired: true }, referee]);
    const user = userEvent.setup();
    render(<ApplicationPage />);

    await user.type(await screen.findByLabelText('Garden (required)'), 'Lawn');
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByText('How to contact your reference')).toBeInTheDocument();
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });

  it('says so on quick apply without the adopter opening the references section', async () => {
    serveQuestions([garden, referee]);
    const user = userEvent.setup();
    render(<ApplicationPage />);

    const section = await screen.findByRole('button', { name: /references/i });
    expect(section).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);

    await user.click(section);

    expect(screen.getByText('How to contact your reference')).toBeInTheDocument();
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
  });

  it('says nothing about references when the rescue does not ask for any', async () => {
    serveQuestions([garden]);
    render(<ApplicationPage />);

    expect(await screen.findByRole('button', { name: /your home/i })).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });
});
