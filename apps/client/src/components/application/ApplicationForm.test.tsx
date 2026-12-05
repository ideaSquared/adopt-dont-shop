import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test-utils/render';
import { ApplicationForm, type CategoryGroup } from './ApplicationForm';

const noopCategories: CategoryGroup[] = [
  {
    category: 'personal_information',
    title: 'About you',
    description: 'Tell us about yourself',
    questions: [],
  },
];

const baseProps = {
  categories: noopCategories,
  currentStep: 1,
  answers: {},
  pet: null,
  onStepComplete: vi.fn(),
  onStepBack: vi.fn(),
  onSubmit: vi.fn(),
  onSaveDraft: vi.fn(),
  onChange: vi.fn(),
  isSubmitting: false,
};

describe('ApplicationForm – Last saved indicator', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the last-saved timestamp persistently after a save, not just while status is "saved"', () => {
    const savedAt = new Date('2026-01-01T12:00:00Z');

    // Even when the auto-save hook has settled back to "idle", a previous save
    // should still be reflected in the UI so the user knows their work is safe.
    render(<ApplicationForm {...baseProps} saveStatus='idle' lastSaved={savedAt} />);

    expect(screen.getByText(/Draft saved/i)).toBeInTheDocument();
    expect(screen.getByText(/just now/i)).toBeInTheDocument();
  });

  it('ticks the "last saved" relative time as real time advances', () => {
    const savedAt = new Date('2026-01-01T12:00:00Z');

    render(<ApplicationForm {...baseProps} saveStatus='idle' lastSaved={savedAt} />);

    expect(screen.getByText(/just now/i)).toBeInTheDocument();

    // Advance time by ~2 minutes; the component's 30s tick should drive a
    // re-render that reflects the new relative timestamp.
    act(() => {
      vi.advanceTimersByTime(120_000);
    });

    expect(screen.getByText(/2 minutes ago/i)).toBeInTheDocument();
  });
});

describe('ApplicationForm – review step answers', () => {
  it('shows a date of birth as 12 April 1990 rather than the ISO string', () => {
    render(
      <ApplicationForm
        {...baseProps}
        categories={[
          {
            category: 'personal_information',
            title: 'About you',
            questions: [
              {
                questionId: 'q1',
                questionKey: 'date_of_birth',
                scope: 'core',
                category: 'personal_information',
                questionType: 'date',
                questionText: 'Date of birth',
                helpText: null,
                placeholder: null,
                options: null,
                isRequired: true,
                isEnabled: true,
                displayOrder: 1,
              },
            ],
          },
        ]}
        currentStep={2}
        answers={{ date_of_birth: '1990-04-12' }}
        saveStatus='idle'
        lastSaved={null}
        referencesConsented={false}
        onReferencesConsentChange={vi.fn()}
      />
    );

    expect(screen.getByText('12 April 1990')).toBeInTheDocument();
    expect(screen.queryByText('1990-04-12')).not.toBeInTheDocument();
  });
});

describe('ApplicationForm – review step wording', () => {
  it('tells the adopter they can pop back to a section with its Edit button', () => {
    render(
      <ApplicationForm
        {...baseProps}
        categories={[]}
        currentStep={1}
        answers={{}}
        saveStatus='idle'
        lastSaved={null}
        referencesConsented={false}
        onReferencesConsentChange={vi.fn()}
      />
    );

    expect(screen.getByText(/press edit on any section to pop back/i)).toBeInTheDocument();
    expect(screen.queryByText(/use back to return/i)).not.toBeInTheDocument();
  });
});

describe('ApplicationForm – review step Edit links', () => {
  const question = (questionKey: string, category: string) => ({
    questionId: questionKey,
    questionKey,
    questionText: `Question ${questionKey}`,
    questionType: 'text' as const,
    category,
    isRequired: false,
    displayOrder: 1,
  });
  const categories: CategoryGroup[] = [
    { category: 'a', title: 'About you', questions: [question('name', 'a')] },
    { category: 'b', title: 'Your home', questions: [question('home', 'b')] },
    { category: 'c', title: 'Unanswered', questions: [question('skipped', 'c')] },
  ];
  const reviewProps = {
    ...baseProps,
    categories,
    currentStep: 4,
    answers: { name: 'Sam', home: 'Flat' },
    saveStatus: 'idle' as const,
    lastSaved: null,
    referencesConsented: false,
    onReferencesConsentChange: vi.fn(),
  };

  it('jumps straight to the section whose Edit button is pressed', async () => {
    const onEditStep = vi.fn();
    render(<ApplicationForm {...reviewProps} onEditStep={onEditStep} />);

    await userEvent.click(screen.getByRole('button', { name: 'Edit Your home' }));

    expect(onEditStep).toHaveBeenCalledWith(2);
  });

  it('offers Edit only for sections that appear in the review', () => {
    render(<ApplicationForm {...reviewProps} onEditStep={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Edit About you' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Unanswered' })).not.toBeInTheDocument();
  });

  it('shows no Edit buttons when the page gives no way to jump', () => {
    render(<ApplicationForm {...reviewProps} />);

    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });
});

describe('ApplicationForm – review step submit', () => {
  const reviewProps = {
    ...baseProps,
    currentStep: 2,
    saveStatus: 'idle' as const,
    lastSaved: null,
    referencesConsented: false,
    onReferencesConsentChange: vi.fn(),
  };

  it('keeps Send tappable (announced as unavailable) and explains what to tick when references are not confirmed', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<ApplicationForm {...reviewProps} onSubmit={onSubmit} />);

    const send = screen.getByRole('button', { name: /send my application/i });
    expect(send).toBeEnabled();
    expect(send).toHaveAttribute('aria-disabled', 'true');

    await user.click(send);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Tick the box above to confirm your references'
    );
  });

  it('submits once references are confirmed', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<ApplicationForm {...reviewProps} referencesConsented onSubmit={onSubmit} />);

    await user.click(screen.getByRole('button', { name: /send my application/i }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
