import type { Question } from '@/components/application/QuestionField';

/**
 * A rescue is two-stage only when at least one of its enabled questions is
 * enquiry-stage. A question with no `stage` counts as `full`, so rescues whose
 * questions predate stages stay single-stage.
 */
export const isTwoStage = (enabledQuestions: readonly Question[]): boolean =>
  enabledQuestions.some(q => q.stage === 'enquiry');

/**
 * The questions the adopter is asked up front: only the enquiry questions for a
 * two-stage rescue, every question otherwise.
 */
export const questionsForInitialForm = (enabledQuestions: readonly Question[]): Question[] =>
  isTwoStage(enabledQuestions)
    ? enabledQuestions.filter(q => q.stage === 'enquiry')
    : [...enabledQuestions];

/**
 * Keeps only the answers to the given questions, so stage-two answers (a stale
 * draft, a defaulted hidden question) never travel with a stage-one submission.
 */
export const pickAnswersFor = (
  questions: readonly Question[],
  answers: Record<string, unknown>
): Record<string, unknown> => {
  const keys = new Set(questions.map(q => q.questionKey));
  return Object.fromEntries(Object.entries(answers).filter(([key]) => keys.has(key)));
};
