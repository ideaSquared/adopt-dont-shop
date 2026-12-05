/**
 * Behavioral tests for Questions Builder feature (Rescue App)
 *
 * Tests rescue staff-facing behavior through the public interface:
 * - Staff can view all application questions (core and custom)
 * - Staff can add new custom questions
 * - Staff can edit existing custom questions
 * - Staff can delete custom questions
 * - Staff can enable/disable questions
 * - Staff can reorder questions within a category
 * - Staff can use question templates
 * - Staff sees validation errors when creating invalid questions
 * - Staff can configure conditional logic for questions
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { within } from '@testing-library/react';
import { renderWithProviders, screen, waitFor, userEvent } from '../test-utils';
import QuestionsBuilder from '../components/rescue/QuestionsBuilder';

vi.mock('../services/libraryServices', () => ({
  apiService: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('@adopt-dont-shop/lib.utils', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.utils')>(
    '@adopt-dont-shop/lib.utils'
  );
  return {
    ...actual,
    getApiBaseUrl: () => 'http://localhost:5000',
    isDevelopment: () => false,
  };
});

// ADS-586: Override the global lib.components mock with a controllable
// `useConfirm` so tests can simulate accept/reject of the destructive delete
// confirmation. The other exports kept here match the global mock so existing
// rendering still works.
const confirmFn = vi.fn().mockResolvedValue(true);
vi.mock('@adopt-dont-shop/lib.components', async () => {
  const React = await import('react');
  return {
    lightTheme: {},
    darkTheme: {},
    ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
    Card: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('div', props, children as React.ReactNode),
    Button: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('button', props, children as React.ReactNode),
    Alert: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement('div', { role: 'alert', ...props }, children as React.ReactNode),
    Input: ({ children: _children, ...props }: Record<string, unknown>) =>
      React.createElement('input', props),
    TextArea: ({ children: _children, ...props }: Record<string, unknown>) =>
      React.createElement('textarea', props),
    CheckboxInput: ({
      label: _label,
      description: _description,
      ...props
    }: Record<string, unknown>) => React.createElement('input', { type: 'checkbox', ...props }),
    FormField: ({
      label,
      htmlFor,
      error,
      description,
      children,
    }: {
      label?: string;
      htmlFor?: string;
      error?: string;
      description?: string;
      children?: React.ReactNode;
    }) =>
      React.createElement(
        'div',
        null,
        label ? React.createElement('label', { htmlFor }, label) : null,
        children,
        error ? React.createElement('p', { role: 'alert' }, error) : null,
        !error && description ? React.createElement('p', null, description) : null
      ),
    SelectInput: ({
      label,
      options,
      value,
      helperText,
      onChange,
    }: {
      label?: string;
      options: Array<{ value: string; label: string }>;
      value?: string;
      helperText?: string;
      onChange?: (value: string) => void;
    }) =>
      React.createElement(
        'div',
        null,
        React.createElement(
          'select',
          {
            'aria-label': label,
            value,
            onChange: (e: { target: { value: string } }) => onChange?.(e.target.value),
          },
          ...options.map(option =>
            React.createElement('option', { key: option.value, value: option.value }, option.label)
          )
        ),
        helperText ? React.createElement('p', null, helperText) : null
      ),
    useConfirm: () => ({
      isOpen: false,
      confirm: confirmFn,
      confirmProps: {
        isOpen: false,
        onClose: () => {},
        onConfirm: () => {},
        message: '',
      },
    }),
    ConfirmDialog: () => null,
  };
});

import { apiService } from '../services/libraryServices';

const RESCUE_ID = 'rescue-uuid-123';

const mockCoreQuestion = {
  questionId: 'core-q-1',
  rescueId: null,
  questionKey: 'full_name',
  scope: 'APPLICATION_QUESTION_SCOPE_CORE',
  category: 'personal_information',
  questionType: 'text',
  questionText: 'What is your full name?',
  helpText: null,
  placeholder: null,
  options: null,
  validationRules: null,
  displayOrder: 0,
  isEnabled: true,
  isRequired: true,
  conditionalLogic: null,
};

const mockCustomQuestion = {
  questionId: 'custom-q-1',
  rescueId: RESCUE_ID,
  questionKey: 'garden_size',
  scope: 'APPLICATION_QUESTION_SCOPE_RESCUE_SPECIFIC',
  category: 'household_information',
  questionType: 'text',
  questionText: 'What is the size of your garden?',
  helpText: 'Approximate area in square metres',
  placeholder: null,
  options: null,
  validationRules: null,
  displayOrder: 0,
  isEnabled: true,
  isRequired: false,
  conditionalLogic: null,
};

const mockConditionalQuestion = {
  questionId: 'custom-q-2',
  rescueId: RESCUE_ID,
  questionKey: 'containment_plan',
  scope: 'APPLICATION_QUESTION_SCOPE_RESCUE_SPECIFIC',
  category: 'household_information',
  questionType: 'text',
  questionText: 'Without a fence, how will you contain the dog?',
  helpText: null,
  placeholder: null,
  options: null,
  validationRules: null,
  displayOrder: 1,
  isEnabled: true,
  isRequired: false,
  conditionalLogic: { showWhen: { questionKey: 'has_fence', operator: 'is_false' } },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiService.get).mockResolvedValue({
    data: [mockCoreQuestion, mockCustomQuestion],
  });
  vi.mocked(apiService.post).mockResolvedValue({ success: true, question: mockCustomQuestion });
  vi.mocked(apiService.put).mockResolvedValue({ success: true, question: mockCustomQuestion });
  vi.mocked(apiService.patch).mockResolvedValue({ success: true });
  vi.mocked(apiService.delete).mockResolvedValue({ success: true });
});

describe('Questions Builder - Behavioral Tests', () => {
  describe('Loading questions', () => {
    it('shows a loading state while questions are fetched', () => {
      vi.mocked(apiService.get).mockImplementation(() => new Promise(() => undefined));
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      expect(screen.getByText(/loading questions/i)).toBeInTheDocument();
    });

    it('displays core and custom questions once loaded', async () => {
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText('What is your full name?')).toBeInTheDocument();
        expect(screen.getByText('What is the size of your garden?')).toBeInTheDocument();
      });
    });

    it('labels core questions as non-editable', async () => {
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText('Core question')).toBeInTheDocument();
      });
    });

    it('shows an error message when loading fails', async () => {
      vi.mocked(apiService.get).mockRejectedValue(new Error('Network error'));
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText(/network error/i)).toBeInTheDocument();
      });
    });

    it('shows question help text when available', async () => {
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText('Approximate area in square metres')).toBeInTheDocument();
      });
    });

    it('shows conditional badge on questions with conditional logic', async () => {
      vi.mocked(apiService.get).mockResolvedValue({
        data: [mockCustomQuestion, mockConditionalQuestion],
      });

      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText('Conditional')).toBeInTheDocument();
      });
    });
  });

  describe('Adding a custom question', () => {
    it('opens the question form when Add Question is clicked', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId('add-question-btn')).toBeInTheDocument();
      });

      await user.click(screen.getByTestId('add-question-btn'));

      expect(screen.getByTestId('question-form')).toBeInTheDocument();
      expect(screen.getByText('Add New Question')).toBeInTheDocument();
    });

    it('auto-generates question key from question text', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      const textInput = screen.getByTestId('question-text-input');
      await user.type(textInput, 'Do you have a garden?');

      const keyInput = screen.getByTestId('question-key-input') as HTMLInputElement;
      expect(keyInput.value).toBe('do_you_have_a_garden');
    });

    it('keeps the question key and conditional logic out of sight until asked for', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      expect(screen.getByTestId('question-advanced-options')).not.toHaveAttribute('open');
      await user.click(screen.getByText('Advanced options'));
      expect(screen.getByTestId('question-advanced-options')).toHaveAttribute('open');
    });

    it('opens the advanced options when one of them has an error', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));
      await user.type(screen.getByTestId('question-text-input'), 'Valid question text here');
      await user.click(screen.getByTestId('conditional-logic-input'));
      await user.paste('not valid json at all');
      expect(screen.getByTestId('question-advanced-options')).not.toHaveAttribute('open');

      await user.click(screen.getByTestId('save-question-btn'));

      expect(screen.getByTestId('question-advanced-options')).toHaveAttribute('open');
      expect(screen.getByText(/must be valid json/i)).toBeInTheDocument();
    });

    it('shows question templates for quick creation', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      expect(screen.getByText('Quick templates')).toBeInTheDocument();
      expect(screen.getByText('Years of pet experience')).toBeInTheDocument();
      expect(screen.getByText('Current living situation')).toBeInTheDocument();
    });

    it('populates the form when a template is selected', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));
      await user.click(screen.getByTestId('template-hours-alone-per-day'));

      const textInput = screen.getByTestId('question-text-input') as HTMLInputElement;
      expect(textInput.value).toContain('hours per day');
    });

    it('creates a question when the form is submitted with valid data', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      await user.type(screen.getByTestId('question-text-input'), 'Do you have outdoor space?');

      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(vi.mocked(apiService.post)).toHaveBeenCalledWith(
          expect.stringContaining(`/rescues/${RESCUE_ID}/questions`),
          expect.objectContaining({ questionText: 'Do you have outdoor space?' })
        );
      });
    });

    it('shows success message after creating a question', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));
      await user.type(screen.getByTestId('question-text-input'), 'Do you have outdoor space?');
      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(screen.getByText(/question created successfully/i)).toBeInTheDocument();
      });
    });

    it('cancels form and returns to list view', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      expect(screen.getByTestId('question-form')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /cancel/i }));

      expect(screen.queryByTestId('question-form')).not.toBeInTheDocument();
    });
  });

  describe('Form validation', () => {
    it('shows error when question text is too short', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      await user.type(screen.getByTestId('question-text-input'), 'Hi?');
      await user.click(screen.getByTestId('save-question-btn'));

      expect(screen.getByText(/must be at least 5 characters/i)).toBeInTheDocument();
      expect(vi.mocked(apiService.post)).not.toHaveBeenCalled();
    });

    it('shows error when question key contains invalid characters', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      await user.type(screen.getByTestId('question-text-input'), 'Valid question text here');
      const keyInput = screen.getByTestId('question-key-input');
      await user.clear(keyInput);
      await user.type(keyInput, 'invalid-KEY!');

      await user.click(screen.getByTestId('save-question-btn'));

      expect(
        screen.getByText(/only lowercase letters, numbers, and underscores/i)
      ).toBeInTheDocument();
    });

    it('shows error when conditional logic is invalid JSON', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      await user.type(screen.getByTestId('question-text-input'), 'Valid question text here');

      const conditionalInput = screen.getByTestId('conditional-logic-input');
      await user.clear(conditionalInput);
      await user.paste('not valid json at all');

      await user.click(screen.getByTestId('save-question-btn'));

      expect(screen.getByText(/must be valid json/i)).toBeInTheDocument();
    });
  });

  describe('Editing questions', () => {
    it('opens the edit form pre-populated with existing question data', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`edit-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      await user.click(screen.getByTestId(`edit-${mockCustomQuestion.questionId}`));

      const textInput = screen.getByTestId('question-text-input') as HTMLInputElement;
      expect(textInput.value).toBe('What is the size of your garden?');
      expect(screen.getByText('Edit Question')).toBeInTheDocument();
    });

    it('submits updated data when the edit form is saved', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`edit-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      await user.click(screen.getByTestId(`edit-${mockCustomQuestion.questionId}`));

      const textInput = screen.getByTestId('question-text-input');
      await user.clear(textInput);
      await user.type(textInput, 'Updated question text here');

      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(vi.mocked(apiService.put)).toHaveBeenCalledWith(
          expect.stringContaining(
            `/rescues/${RESCUE_ID}/questions/${mockCustomQuestion.questionId}`
          ),
          expect.objectContaining({ questionText: 'Updated question text here' })
        );
      });
    });

    it('shows success message after updating a question', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`edit-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      await user.click(screen.getByTestId(`edit-${mockCustomQuestion.questionId}`));
      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(screen.getByText(/question updated successfully/i)).toBeInTheDocument();
      });
    });
  });

  describe('Deleting questions', () => {
    it('deletes a question after confirmation', async () => {
      const user = userEvent.setup();
      confirmFn.mockResolvedValueOnce(true);

      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`delete-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      await user.click(screen.getByTestId(`delete-${mockCustomQuestion.questionId}`));

      await waitFor(() => {
        expect(vi.mocked(apiService.delete)).toHaveBeenCalledWith(
          expect.stringContaining(
            `/rescues/${RESCUE_ID}/questions/${mockCustomQuestion.questionId}`
          )
        );
      });
    });

    it('does not delete when confirmation is cancelled', async () => {
      const user = userEvent.setup();
      confirmFn.mockResolvedValueOnce(false);

      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`delete-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      await user.click(screen.getByTestId(`delete-${mockCustomQuestion.questionId}`));

      // Give the async confirm() promise a tick to resolve before asserting.
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(vi.mocked(apiService.delete)).not.toHaveBeenCalled();
    });
  });

  describe('Enabling and disabling questions', () => {
    it('disables an enabled question when the Disable button is clicked', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`toggle-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      expect(screen.getByTestId(`toggle-${mockCustomQuestion.questionId}`)).toHaveTextContent(
        'Disable'
      );

      await user.click(screen.getByTestId(`toggle-${mockCustomQuestion.questionId}`));

      expect(vi.mocked(apiService.put)).toHaveBeenCalledWith(
        expect.stringContaining(`/rescues/${RESCUE_ID}/questions/${mockCustomQuestion.questionId}`),
        { isEnabled: false }
      );
    });

    it('shows Enable button for disabled questions', async () => {
      const disabledQuestion = { ...mockCustomQuestion, isEnabled: false };
      vi.mocked(apiService.get).mockResolvedValue({
        data: [disabledQuestion],
      });

      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`toggle-${disabledQuestion.questionId}`)).toHaveTextContent(
          'Enable'
        );
      });
    });
  });

  describe('Reordering questions', () => {
    it('moves a question up when the up arrow is clicked', async () => {
      const question2 = {
        ...mockCustomQuestion,
        questionId: 'custom-q-2',
        questionText: 'Second question in category',
        displayOrder: 1,
      };
      vi.mocked(apiService.get).mockResolvedValue({
        data: [mockCustomQuestion, question2],
      });

      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`move-up-${question2.questionId}`)).toBeInTheDocument();
      });

      await user.click(screen.getByTestId(`move-up-${question2.questionId}`));

      expect(vi.mocked(apiService.patch)).toHaveBeenCalledWith(
        expect.stringContaining(`/rescues/${RESCUE_ID}/questions/reorder`),
        expect.objectContaining({
          questions: expect.arrayContaining([
            expect.objectContaining({ questionId: question2.questionId }),
            expect.objectContaining({ questionId: mockCustomQuestion.questionId }),
          ]),
        })
      );
    });

    it('disables the up arrow for the first question in a category', async () => {
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByTestId(`move-up-${mockCustomQuestion.questionId}`)).toBeInTheDocument();
      });

      expect(screen.getByTestId(`move-up-${mockCustomQuestion.questionId}`)).toBeDisabled();
    });
  });

  describe('Question required/optional configuration', () => {
    it('shows required badge for required questions', async () => {
      vi.mocked(apiService.get).mockResolvedValue({
        data: [{ ...mockCustomQuestion, isRequired: true }],
      });

      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText('Required')).toBeInTheDocument();
      });
    });

    it('shows optional badge for non-required questions', async () => {
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => {
        expect(screen.getByText('Optional')).toBeInTheDocument();
      });
    });

    it('can mark a question as required when creating', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await waitFor(() => expect(screen.getByTestId('add-question-btn')).toBeInTheDocument());
      await user.click(screen.getByTestId('add-question-btn'));

      await user.type(screen.getByTestId('question-text-input'), 'Required question text');
      await user.click(screen.getByTestId('question-required-checkbox'));
      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(vi.mocked(apiService.post)).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ isRequired: true })
        );
      });
    });
  });

  describe('Application stage', () => {
    const enquiryQuestion = {
      ...mockCustomQuestion,
      questionId: 'custom-q-enq',
      questionText: 'Why do you want to adopt?',
      displayOrder: 1,
      stage: 'enquiry',
    };

    it('lists each custom question with a text label for its stage', async () => {
      vi.mocked(apiService.get).mockResolvedValue({
        data: [{ ...mockCustomQuestion, stage: 'full' }, enquiryQuestion],
      });
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      const enquiryCard = await screen.findByTestId('question-custom-q-enq');
      expect(within(enquiryCard).getByText('Enquiry stage')).toBeInTheDocument();
      const fullCard = screen.getByTestId('question-custom-q-1');
      expect(within(fullCard).getByText('Full application stage')).toBeInTheDocument();
    });

    it('treats a question from an older response without a stage as full application stage', async () => {
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      const card = await screen.findByTestId('question-custom-q-1');
      expect(within(card).getByText('Full application stage')).toBeInTheDocument();
    });

    it('defaults a new question to the full application stage and explains the stages', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await user.click(await screen.findByTestId('add-question-btn'));

      expect(screen.getByRole('combobox', { name: 'Application stage' })).toHaveValue('full');
      expect(screen.getByText(/shown to every adopter on the first, short enquiry/i)).toBeVisible();

      await user.type(screen.getByTestId('question-text-input'), 'Do you have outdoor space?');
      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(vi.mocked(apiService.post)).toHaveBeenCalledWith(
          expect.stringContaining(`/rescues/${RESCUE_ID}/questions`),
          expect.objectContaining({ stage: 'full' })
        );
      });
    });

    it('creates a question in the enquiry stage when staff choose it', async () => {
      const user = userEvent.setup();
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await user.click(await screen.findByTestId('add-question-btn'));
      await user.type(screen.getByTestId('question-text-input'), 'Why do you want to adopt?');
      await user.selectOptions(
        screen.getByRole('combobox', { name: 'Application stage' }),
        'enquiry'
      );
      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(vi.mocked(apiService.post)).toHaveBeenCalledWith(
          expect.stringContaining(`/rescues/${RESCUE_ID}/questions`),
          expect.objectContaining({ stage: 'enquiry' })
        );
      });
    });

    it('shows the saved stage when editing and persists a change through the update route', async () => {
      const user = userEvent.setup();
      vi.mocked(apiService.get).mockResolvedValue({ data: [enquiryQuestion] });
      renderWithProviders(<QuestionsBuilder rescueId={RESCUE_ID} />);

      await user.click(await screen.findByTestId('edit-custom-q-enq'));
      const stageSelect = screen.getByRole('combobox', { name: 'Application stage' });
      expect(stageSelect).toHaveValue('enquiry');

      await user.selectOptions(stageSelect, 'full');
      await user.click(screen.getByTestId('save-question-btn'));

      await waitFor(() => {
        expect(vi.mocked(apiService.put)).toHaveBeenCalledWith(
          expect.stringContaining(`/rescues/${RESCUE_ID}/questions/custom-q-enq`),
          expect.objectContaining({ stage: 'full' })
        );
      });
    });
  });
});
