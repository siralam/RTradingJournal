import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, ImageUp, LifeBuoy, X } from 'lucide-react';
import { useCreateSupportRequest, useUserSettings } from '../../hooks';
import { getAppVersion } from '../../utils/appVersion';
import type {
  SupportAttachmentOutcome,
  SupportRequestCategory,
  SupportRequestType,
} from '../../utils/api';
import { Button } from '../ds-primitives/button';
import { Input } from '../ds-primitives/input';
import { Textarea } from '../ds-primitives/textarea';
import { Label } from '../ds-primitives/label';
import { RadioGroup, RadioGroupItem } from '../ds-primitives/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import { Card } from '../ds';
import { Field } from '../settings/Field';
import { supportErrorKey } from './supportErrors';
import {
  ACCEPTED_IMAGE_TYPES,
  CONTENT_MAX,
  SUPPORT_CATEGORIES,
  SUPPORT_TYPES,
  TITLE_MAX,
  countCodePoints,
  rejectScreenshot,
} from './supportForm';

/**
 * Character counter.
 *
 * Deliberately NOT an `aria-live` region: its text changes on every keystroke,
 * so announcing it would queue "1 / 4000", "2 / 4000", … and make the textarea
 * unusable with a screen reader. It is wired to the input with
 * `aria-describedby` instead, so it is read on focus and on demand, and only
 * crossing the cap raises an alert (below).
 */
function CharacterCount({
  id,
  value,
  max,
}: {
  id: string;
  value: string;
  max: number;
}) {
  // Code points, matching the server's own counting exactly — see supportForm.
  const used = countCodePoints(value.trim());
  const over = used > max;
  return (
    <span
      id={id}
      className={`text-xs tabular-nums ${over ? 'text-destructive' : 'text-fg-muted'}`}
    >
      {used} / {max}
    </span>
  );
}

/** Announced once, when the value crosses the cap. */
function OverLimitAlert({ over, message }: { over: boolean; message: string }) {
  if (!over) return null;
  return (
    <p role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}

export function SupportPage() {
  const { t } = useTranslation();
  const settingsQuery = useUserSettings();
  const createRequest = useCreateSupportRequest();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const contentInputRef = useRef<HTMLTextAreaElement>(null);
  const categoryTriggerRef = useRef<HTMLButtonElement>(null);
  const confirmationRef = useRef<HTMLHeadingElement>(null);
  const typeLegendId = useId();
  const titleCountId = useId();
  const contentCountId = useId();
  const screenshotHintId = useId();

  const [type, setType] = useState<SupportRequestType>('HELP');
  const [category, setCategory] = useState<SupportRequestCategory | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [screenshotError, setScreenshotError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<SupportAttachmentOutcome | null>(
    null,
  );
  /** Set by a submit attempt that could not go through. */
  const [showIncomplete, setShowIncomplete] = useState(false);

  // THREE states, not two. `undefined` means "settings have not loaded yet",
  // which is not the same fact as "this deployment cannot store attachments"
  // — collapsing them with `?? false` would silently deny the feature on a
  // slow or failed settings fetch, and pop the control in mid-typing when it
  // finally arrived. Known-false hides the control (ADR-74: never offer one
  // that always fails); unknown shows it disabled, so the layout is stable.
  // A permanently failed settings fetch must not leave the control disabled
  // forever with no explanation, so an ERROR resolves to "offer it": the
  // worst case is the server reporting FAILED, and the report is saved either
  // way. Only a successful `false` hides it.
  const attachmentsEnabled: boolean | undefined = settingsQuery.isError
    ? true
    : settingsQuery.data?.attachmentsEnabled;

  // Measured on the TRIMMED value, because that is what gets sent and what
  // the server measures after its own trim.
  const titleOver = countCodePoints(title.trim()) > TITLE_MAX;
  const contentOver = countCodePoints(content.trim()) > CONTENT_MAX;
  // Read during render, not inside the submit handler: getAppVersion throws
  // on a malformed build stamp (ADR-72 deliberately has no fallback), and a
  // throw in the handler would make the submit button do nothing at all.
  const appVersion = getAppVersion().label;

  /**
   * What is stopping the submission, or null when nothing is.
   *
   * The button is NOT disabled on this. A disabled button is removed from the
   * tab order, so a keyboard or screen-reader user cannot reach it to hear
   * why nothing happens — they fill in two fields, get no announcement, and
   * have no way to discover that the category is what is blocking them.
   * Submitting instead surfaces an alert and moves focus to the field at
   * fault.
   */
  const blockingField: 'category' | 'title' | 'content' | null =
    category === null
      ? 'category'
      : title.trim() === '' || titleOver
        ? 'title'
        : content.trim() === '' || contentOver
          ? 'content'
          : null;

  const pickScreenshot = (file: File | null) => {
    setScreenshotError(null);
    if (file === null) {
      setScreenshot(null);
      return;
    }
    const rejection = rejectScreenshot(file);
    if (rejection !== null) {
      // Told before a 5 MiB round-trip. The server still re-checks both, and
      // identifies the type from magic bytes rather than this `file.type`.
      setScreenshotError(
        rejection === 'TOO_LARGE'
          ? t('support.error.tooLarge')
          : t('support.error.unsupportedImage'),
      );
      setScreenshot(null);
      // Same reason as clearScreenshot: without resetting the input, picking
      // the SAME file again fires no change event and the error looks stuck.
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setScreenshot(file);
  };

  /** Resets the picker. `focusInput` is false when the whole form is going
   *  away and focus belongs somewhere else. */
  const clearScreenshot = (focusInput = true) => {
    // Removing a chosen file unmounts its remove-button and mounts the input
    // again, so focus has to be placed deliberately.
    if (focusInput) pendingFocus.current = 'screenshot';
    setScreenshot(null);
    setScreenshotError(null);
    // Without this the same file cannot be re-picked: the input keeps its
    // value, so choosing it again fires no change event. (The input is
    // unmounted while a file is selected, so this only runs against a live
    // node when clearing an error.)
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (createRequest.isPending) return;

    if (blockingField !== null || category === null) {
      setShowIncomplete(true);
      // Focus what is actually blocking, so the alert is not a dead end.
      const target = {
        category: categoryTriggerRef.current,
        title: titleInputRef.current,
        content: contentInputRef.current,
      }[blockingField ?? 'category'];
      target?.focus();
      return;
    }
    setShowIncomplete(false);

    createRequest.mutate(
      {
        type,
        category,
        title: title.trim(),
        content: content.trim(),
        screenshot,
        appVersion,
      },
      {
        onSuccess: (result) => {
          pendingFocus.current = 'confirmation';
          setSubmitted(result.attachment);
        },
        // Deliberately NO onError reset: the form keeps everything the user
        // typed. Clearing it on a rate limit or a network blip would cost
        // them the whole report.
      },
    );
  };

  /**
   * Every branch here can unmount the element that currently has focus —
   * submitting, starting another, and removing a chosen screenshot all swap a
   * subtree. Focus would then fall to <body>: silent for a screen reader,
   * disorienting for a keyboard user.
   *
   * The move has to happen in an EFFECT, not in the handler: state updates are
   * batched, so at the end of a click the replacement element does not exist
   * yet and `focus()` would be a silent no-op. The handler records WHERE focus
   * should go; this runs once the new subtree is mounted.
   *
   * The effect is declared BELOW the handlers that write the ref, which the
   * react-hooks immutability rule requires.
   */
  const pendingFocus = useRef<'confirmation' | 'title' | 'screenshot' | null>(
    null,
  );

  const startAnother = () => {
    setSubmitted(null);
    setShowIncomplete(false);
    setType('HELP');
    setCategory(null);
    setTitle('');
    setContent('');
    clearScreenshot(false);
    createRequest.reset();
    pendingFocus.current = 'title';
  };

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    if (target === 'confirmation') confirmationRef.current?.focus();
    if (target === 'title') titleInputRef.current?.focus();
    if (target === 'screenshot') fileInputRef.current?.focus();
  }, [submitted, screenshot]);

  if (submitted !== null) {
    return (
      <div className="mx-auto max-w-[720px] pb-20">
        <Card className="flex flex-col items-center gap-4 px-6 py-10 text-center">
          <CheckCircle2 className="h-10 w-10 text-success" />
          <div className="space-y-1.5">
            {/* Deliberately no `role="status"`: an explicit ARIA role would
                REPLACE the implicit heading role, leaving the success view
                with no h1 in the accessibility tree and breaking heading
                navigation. Moving focus here (below) is what announces it. */}
            <h1
              ref={confirmationRef}
              tabIndex={-1}
              className="text-lg font-semibold text-fg outline-none"
            >
              {t('support.sentTitle')}
            </h1>
            <p className="text-sm text-fg-muted">{t('support.sentBody')}</p>
          </div>
          {submitted === 'FAILED' && (
            // The report IS saved; only the screenshot is missing. Saying so
            // matters because the message may refer to it.
            <p
              role="alert"
              className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-fg"
            >
              {t('support.sentWithoutScreenshot')}
            </p>
          )}
          <Button variant="neutral" onClick={startAnother}>
            {t('support.submitAnother')}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[720px] pb-20">
      <header className="mb-6 flex items-center gap-2.5">
        <LifeBuoy className="h-5 w-5 text-primary" />
        <h1 className="m-0 text-[22px] font-bold leading-tight tracking-tight text-fg">
          {t('support.title')}
        </h1>
      </header>

      <form onSubmit={handleSubmit} noValidate>
        <Card className="space-y-5 p-5">
          <fieldset className="flex flex-col gap-1.5">
            <legend
              id={typeLegendId}
              className="mb-1.5 text-[13px] font-medium text-fg"
            >
              {t('support.typeLabel')}
            </legend>
            {/* Radix renders its own role="radiogroup" element inside the
                fieldset, and an ARIA role does not inherit the legend as its
                name — without this the group is announced unnamed. */}
            <RadioGroup
              aria-labelledby={typeLegendId}
              value={type}
              onValueChange={(v) => setType(v as SupportRequestType)}
              className="grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {SUPPORT_TYPES.map((value) => (
                <Label
                  key={value}
                  htmlFor={`support-type-${value}`}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 has-[:checked]:border-primary"
                >
                  <RadioGroupItem
                    id={`support-type-${value}`}
                    value={value}
                    className="mt-0.5"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-fg">
                      {t(`support.type.${value}`)}
                    </span>
                    <span className="text-xs font-normal text-fg-muted">
                      {t(`support.typeHint.${value}`)}
                    </span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
          </fieldset>

          <Field label={t('support.categoryLabel')} htmlFor="support-category">
            <Select
              value={category ?? ''}
              onValueChange={(v) => setCategory(v as SupportRequestCategory)}
            >
              {/* The Field renders a <label for>, but the Radix trigger is a
                  <button>, whose accessible name never comes from a label
                  element — without this the control announces only its
                  placeholder or current value. */}
              <SelectTrigger
                ref={categoryTriggerRef}
                id="support-category"
                aria-label={t('support.categoryLabel')}
                className="w-full"
              >
                <SelectValue placeholder={t('support.categoryPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {SUPPORT_CATEGORIES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`support.category.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field
            label={t('support.titleLabel')}
            htmlFor="support-title"
            action={
              <CharacterCount id={titleCountId} value={title} max={TITLE_MAX} />
            }
          >
            <Input
              ref={titleInputRef}
              id="support-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('support.titlePlaceholder')}
              aria-invalid={titleOver}
              aria-describedby={titleCountId}
            />
            <OverLimitAlert
              over={titleOver}
              message={t('support.error.titleTooLong')}
            />
          </Field>

          <Field
            label={t('support.contentLabel')}
            htmlFor="support-content"
            action={
              <CharacterCount
                id={contentCountId}
                value={content}
                max={CONTENT_MAX}
              />
            }
            hint={t('support.contentHint')}
          >
            <Textarea
              ref={contentInputRef}
              id="support-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t('support.contentPlaceholder')}
              rows={8}
              aria-invalid={contentOver}
              aria-describedby={contentCountId}
            />
            <OverLimitAlert
              over={contentOver}
              message={t('support.error.contentTooLong')}
            />
          </Field>

          {/* Hidden only when we KNOW storage is unconfigured. While the
              setting is still loading the control is shown but disabled, so
              the layout does not shift and the feature is never silently
              denied on a slow fetch. */}
          {/* The hint is rendered inside the Field rather than via its `hint`
              prop so it can carry an id: "PNG, JPEG or WebP, up to 5 MB" is a
              hard constraint, and exactly what a non-sighted user needs
              BEFORE opening a file picker — Field's hint is visual-only. */}
          {attachmentsEnabled !== false && (
            <Field
              label={t('support.screenshotLabel')}
              htmlFor="support-screenshot"
            >
              {screenshot === null ? (
                // The input itself is the control and the only tab stop: a
                // separate trigger button beside an sr-only input gives
                // keyboard users two stops, the first with no visible focus.
                // `peer-focus-visible` puts the ring on the visible label.
                <>
                  <input
                    ref={fileInputRef}
                    id="support-screenshot"
                    type="file"
                    accept={ACCEPTED_IMAGE_TYPES.join(',')}
                    aria-describedby={screenshotHintId}
                    disabled={attachmentsEnabled === undefined}
                    className="peer sr-only"
                    onChange={(e) =>
                      pickScreenshot(e.target.files?.[0] ?? null)
                    }
                  />
                  {/* A second <label for> for the same input: it exists to
                      give the sr-only input a visible, clickable surface and
                      to carry its focus ring. `aria-hidden` keeps it OUT of
                      the accessible name, which the Field's own label already
                      provides — two labels would otherwise be concatenated
                      into "Screenshot (optional) Choose an image". */}
                  <label
                    aria-hidden="true"
                    htmlFor="support-screenshot"
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-fg transition-colors hover:bg-surface-sunken peer-focus-visible:border-primary peer-focus-visible:ring-[3px] peer-focus-visible:ring-primary/30 peer-disabled:cursor-not-allowed peer-disabled:opacity-50 sm:w-auto"
                  >
                    <ImageUp className="h-4 w-4" />
                    {t('support.screenshotChoose')}
                  </label>
                </>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-2.5">
                  <span className="min-w-0 truncate text-sm text-fg">
                    {screenshot.name}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => clearScreenshot()}
                    aria-label={t('support.screenshotRemove')}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
              <p id={screenshotHintId} className="text-xs text-fg-muted">
                {t('support.screenshotHint')}
              </p>
              {screenshotError && (
                <p role="alert" className="text-xs text-destructive">
                  {screenshotError}
                </p>
              )}
            </Field>
          )}

          {createRequest.isError && (
            <p
              role="alert"
              className="rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive"
            >
              {t(supportErrorKey(createRequest.error))}
            </p>
          )}

          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-end">
            {/* Announced, because it appears in response to an action the
                user just took. */}
            {showIncomplete && blockingField !== null && (
              <span role="alert" className="text-xs text-destructive sm:mr-1">
                {t('support.completeRequired')}
              </span>
            )}
            <Button
              type="submit"
              disabled={createRequest.isPending}
              className="w-full sm:w-auto"
            >
              {createRequest.isPending
                ? t('support.submitting')
                : t('support.submit')}
            </Button>
          </div>
        </Card>
      </form>
    </div>
  );
}
