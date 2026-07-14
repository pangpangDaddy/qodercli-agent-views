export interface SubmissionConfirmation {
  confirmed: boolean;
  armedPrompt: string | null;
}

export function confirmSubmission(
  prompt: string,
  armedPrompt: string | null,
): SubmissionConfirmation {
  const normalized = prompt.trim();
  if (!normalized) return { confirmed: false, armedPrompt: null };
  if (armedPrompt === normalized) return { confirmed: true, armedPrompt: null };
  return { confirmed: false, armedPrompt: normalized };
}
