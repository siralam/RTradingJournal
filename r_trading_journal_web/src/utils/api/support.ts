import { apiClient } from './client';

/**
 * Help & Feedback intake (see API_CONTRACTS.md "Support"). One write endpoint and no
 * read path: the user gets a confirmation and nothing else, by design.
 */

export type SupportRequestType = 'HELP' | 'FEEDBACK';

export type SupportRequestCategory =
  | 'BUG'
  | 'DATA'
  | 'ACCOUNT'
  | 'FEATURE_REQUEST'
  | 'OTHER';

/**
 * What happened to the screenshot. `FAILED` means the report WAS saved but
 * the image was not — the form says so rather than claiming success or
 * reporting an error for a request that went through.
 */
export type SupportAttachmentOutcome = 'NONE' | 'STORED' | 'FAILED';

export interface CreateSupportRequestInput {
  type: SupportRequestType;
  category: SupportRequestCategory;
  title: string;
  content: string;
  /** Optional screenshot. Validated server-side by magic bytes. */
  screenshot: File | null;
  /** Build identity, for diagnostics. Stored as opaque text server-side. */
  appVersion: string;
}

export interface SupportRequestCreated {
  id: string;
  attachment: SupportAttachmentOutcome;
}

/** Submits one report as multipart/form-data. */
export function createSupportRequest(
  input: CreateSupportRequestInput,
): Promise<SupportRequestCreated> {
  const body = new FormData();
  body.append('type', input.type);
  body.append('category', input.category);
  body.append('title', input.title);
  body.append('content', input.content);
  body.append('appVersion', input.appVersion);
  if (input.screenshot) body.append('screenshot', input.screenshot);

  return apiClient('/support/requests', { method: 'POST', body });
}
