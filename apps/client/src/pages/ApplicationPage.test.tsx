/**
 * ApplicationPage loads the pet, the rescue's questions and the adopter's saved
 * defaults before showing the form, and sends adopters who already have an
 * active application for the pet to that application instead.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@/test-utils/render';
import type { Question } from '@/components/application/QuestionField';

const navigateMock = vi.fn();
const getPetByIdMock = vi.fn();
const apiGetMock = vi.fn();
const getDefaultsMock = vi.fn();

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => navigateMock,
    useParams: () => ({ petId: 'pet-1' }),
  };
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

vi.mock('@/services', () => ({
  petService: { getPetById: (...args: unknown[]) => getPetByIdMock(...args) },
  apiService: { get: (...args: unknown[]) => apiGetMock(...args), post: vi.fn() },
}));

vi.mock('@/services/applicationProfileService', () => ({
  applicationProfileService: {
    getApplicationDefaults: () => getDefaultsMock(),
    updateApplicationDefaults: vi.fn(),
  },
}));

vi.mock('@/hooks/useApplicationDraft', () => ({
  useApplicationDraft: () => ({
    saveStatus: 'idle',
    lastSaved: null,
    scheduleSave: vi.fn(),
    saveNow: vi.fn(),
    clearDraft: vi.fn(),
    loadedDraft: null,
  }),
}));

vi.mock('@/components/application', () => ({
  ApplicationForm: ({
    categories,
    currentStep,
    onStepComplete,
    onStepBack,
    onEditStep,
  }: {
    categories: { title: string; questions: { questionKey: string }[] }[];
    currentStep: number;
    onStepComplete: (answers: Record<string, unknown>) => void;
    onStepBack: () => void;
    onEditStep: (step: number) => void;
  }) => (
    <>
      <div data-testid='application-form'>
        {categories
          .map(c => `${c.title}:${c.questions.map(q => q.questionKey).join(',')}`)
          .join('|')}
      </div>
      <output data-testid='current-step'>{currentStep}</output>
      <button onClick={() => onStepComplete({})}>mock continue</button>
      <button onClick={onStepBack}>mock back</button>
      <button onClick={() => onEditStep(2)}>mock edit step 2</button>
    </>
  ),
  ApplicationProgress: () => <div data-testid='application-progress' />,
  QuickApplyView: () => <div data-testid='quick-apply' />,
}));

import { ApplicationPage } from './ApplicationPage';

const pet = { pet_id: 'pet-1', name: 'Luna', rescue_id: 'rescue-1' };

const question: Question = {
  questionId: 'q-1',
  questionKey: 'garden_description',
  scope: 'rescue_specific',
  category: 'household_information',
  questionType: 'text',
  questionText: 'Describe your garden',
  helpText: null,
  placeholder: null,
  options: null,
  isRequired: true,
  isEnabled: true,
  displayOrder: 1,
};

const mockApi = (applications: unknown[], questions: Question[] = [question]) => {
  apiGetMock.mockImplementation((url: string) =>
    url.includes('/questions')
      ? Promise.resolve({ data: questions })
      : Promise.resolve({ data: applications })
  );
};

const inCategory = (category: string, questionKey: string, displayOrder = 1): Question => ({
  ...question,
  questionId: `id-${questionKey}`,
  questionKey,
  category,
  displayOrder,
});

const formSteps = async (): Promise<string[]> =>
  ((await screen.findByTestId('application-form')).textContent ?? '').split('|');

describe('ApplicationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPetByIdMock.mockResolvedValue(pet);
    getDefaultsMock.mockResolvedValue(null);
  });

  it('shows the guided form for the pet once the questions have loaded', async () => {
    mockApi([]);

    render(<ApplicationPage />);

    expect(await screen.findByTestId('application-form')).toHaveTextContent('Your home');
    expect(screen.getByRole('heading', { name: /get you adopting luna/i })).toBeInTheDocument();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('sends the adopter to their active application instead of showing the form', async () => {
    mockApi([{ id: 'app-9', petId: 'pet-1', status: 'submitted' }]);

    render(<ApplicationPage />);

    await waitFor(() => {
      expect(navigateMock).toHaveBeenCalledWith('/applications/app-9', {
        state: { message: 'You already have an active application for this pet.' },
      });
    });
  });

  it('offers a retry when the application information cannot be loaded', async () => {
    const user = userEvent.setup();
    getPetByIdMock.mockRejectedValueOnce(new Error('boom'));
    mockApi([]);

    render(<ApplicationPage />);

    expect(await screen.findByText(/failed to load application information/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByTestId('application-form')).toBeInTheDocument();
  });

  describe('how the questions are grouped into steps', () => {
    const everyCategory = [
      inCategory('personal_information', 'name'),
      inCategory('household_information', 'home'),
      inCategory('pet_ownership_experience', 'past_pets'),
      inCategory('lifestyle_compatibility', 'activity'),
      inCategory('pet_care_commitment', 'vet'),
      inCategory('references_verification', 'referee'),
      inCategory('final_acknowledgments', 'agree'),
    ];

    it('puts each topic on its own screen instead of one long pet-experience step', async () => {
      mockApi([], everyCategory);

      render(<ApplicationPage />);

      expect(await formSteps()).toEqual([
        'About you 👋:name',
        'Your home 🏠:home',
        'Your pets & experience 🐾:past_pets',
        'Your lifestyle 🏡:activity,vet',
        'Your references 📝:referee',
        'About Luna ❤️:agree',
      ]);
    });

    it('keeps every question, in display order within its screen', async () => {
      mockApi(
        [],
        [
          inCategory('lifestyle_compatibility', 'second', 2),
          inCategory('pet_care_commitment', 'third', 1),
          inCategory('lifestyle_compatibility', 'first', 1),
        ]
      );

      render(<ApplicationPage />);

      expect(await formSteps()).toEqual(['Your lifestyle 🏡:first,second,third']);
    });

    describe('editing a section from the review step', () => {
      const threeSections = () =>
        mockApi(
          [],
          [
            inCategory('personal_information', 'name'),
            inCategory('household_information', 'home'),
            inCategory('final_acknowledgments', 'agree'),
          ]
        );
      const currentStep = () => screen.getByTestId('current-step').textContent;

      it('returns to the review step after the edited section is continued', async () => {
        threeSections();
        render(<ApplicationPage />);
        await formSteps();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'mock continue' }));
        await user.click(screen.getByRole('button', { name: 'mock continue' }));
        await user.click(screen.getByRole('button', { name: 'mock continue' }));
        expect(currentStep()).toBe('4');

        await user.click(screen.getByRole('button', { name: 'mock edit step 2' }));
        expect(currentStep()).toBe('2');

        await user.click(screen.getByRole('button', { name: 'mock continue' }));
        expect(currentStep()).toBe('4');
      });

      it('goes forward normally once the user leaves the edited section with Back', async () => {
        threeSections();
        render(<ApplicationPage />);
        await formSteps();
        const user = userEvent.setup();
        for (let i = 0; i < 3; i += 1) {
          await user.click(screen.getByRole('button', { name: 'mock continue' }));
        }

        await user.click(screen.getByRole('button', { name: 'mock edit step 2' }));
        await user.click(screen.getByRole('button', { name: 'mock back' }));
        expect(currentStep()).toBe('1');

        await user.click(screen.getByRole('button', { name: 'mock continue' }));
        expect(currentStep()).toBe('2');
      });
    });

    it('gives a rescue with only a few questions only the screens it needs', async () => {
      mockApi(
        [],
        [inCategory('personal_information', 'name'), inCategory('final_acknowledgments', 'agree')]
      );

      render(<ApplicationPage />);

      expect(await formSteps()).toEqual(['About you 👋:name', 'About Luna ❤️:agree']);
    });

    it('puts a rescue’s custom questions on an extras screen before the last one', async () => {
      mockApi(
        [],
        [
          inCategory('personal_information', 'name'),
          inCategory('rescue_custom', 'custom'),
          inCategory('final_acknowledgments', 'agree'),
        ]
      );

      render(<ApplicationPage />);

      expect(await formSteps()).toEqual([
        'About you 👋:name',
        'A few extras 🧩:custom',
        'About Luna ❤️:agree',
      ]);
    });
  });
});
