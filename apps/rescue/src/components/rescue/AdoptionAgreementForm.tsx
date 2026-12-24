import React, { useRef, useState } from 'react';
import {
  Button,
  Card,
  CheckboxInput,
  FormField,
  Input,
  TextArea,
  toast,
} from '@adopt-dont-shop/lib.components';
import {
  AgreementTemplateFormSchema,
  fillAgreementMergeFields,
  renderAgreementText,
  type AgreementMergeField,
  type AgreementMergeValues,
  type AgreementTemplateForm,
  type AgreementTemplateVersion,
} from '@adopt-dont-shop/lib.rescue';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import {
  useAgreementSettings,
  useAgreementTemplate,
  useAgreementVersions,
  useSaveAgreementTemplate,
  useUpdateAgreementSettings,
} from '../../hooks/useAdoptionAgreement';
import * as styles from './AdoptionAgreementForm.css';

type AdoptionAgreementFormProps = {
  rescueId: string;
};

type FieldErrors = Partial<Record<keyof AgreementTemplateForm, string>>;

const MERGE_FIELD_LABELS: ReadonlyArray<{ field: AgreementMergeField; label: string }> = [
  { field: 'adopter_name', label: "the adopter's name" },
  { field: 'pet_name', label: "the pet's name" },
  { field: 'rescue_name', label: "your rescue's name" },
];

const SAMPLE_VALUES: AgreementMergeValues = {
  adopter_name: 'Sam Taylor',
  pet_name: 'Biscuit',
  rescue_name: 'Happy Paws Rescue',
};

const EMPTY_TEMPLATE: AgreementTemplateForm = { title: '', body: '' };

const AgreementToggle = ({
  rescueId,
  enabled,
  hasTemplate,
}: {
  rescueId: string;
  enabled: boolean;
  hasTemplate: boolean;
}) => {
  const updateSettings = useUpdateAgreementSettings(rescueId);
  const [blocked, setBlocked] = useState(false);
  const showBlocked = blocked && !hasTemplate;

  const handleChange = (next: boolean) => {
    if (updateSettings.isPending) {
      return;
    }
    if (next && !hasTemplate) {
      setBlocked(true);
      return;
    }
    updateSettings.mutate(
      { enabled: next },
      {
        onSuccess: () =>
          toast.success(next ? 'Adoption agreements turned on' : 'Adoption agreements turned off'),
        onError: () => toast.error('We could not change this setting. Please try again.'),
      }
    );
  };

  return (
    <Card className={styles.card}>
      <h2 className={styles.sectionTitle}>Adoption agreements</h2>
      <CheckboxInput
        id="agreement-enabled"
        label="Ask adopters to sign an adoption agreement"
        checked={enabled}
        onChange={e => handleChange(e.target.checked)}
        aria-describedby={
          showBlocked ? 'agreement-enabled-hint agreement-enabled-error' : 'agreement-enabled-hint'
        }
      />
      {showBlocked && (
        <p id="agreement-enabled-error" role="alert" className={styles.error}>
          Write and save your agreement below before you turn this on.
        </p>
      )}
      <p id="agreement-enabled-hint" className={styles.hint}>
        When this is on, adopters are asked to read and sign your agreement after you approve their
        application. They sign by typing their name. This is a simple electronic signature, not an
        advanced or qualified one.
      </p>
    </Card>
  );
};

const AgreementPreview = ({ title, body }: AgreementTemplateForm) => {
  const previewTitle = fillAgreementMergeFields(title, SAMPLE_VALUES).trim();
  const blocks = renderAgreementText(body, SAMPLE_VALUES);

  return (
    <Card className={styles.card}>
      <h2 id="agreement-preview-title" className={styles.sectionTitle}>
        Preview
      </h2>
      <p className={styles.hint}>Shown with example names. Each adopter sees their own details.</p>
      {previewTitle === '' && blocks.length === 0 ? (
        <p className={styles.hint}>Your agreement will appear here as you write it.</p>
      ) : (
        <section aria-labelledby="agreement-preview-title" className={styles.preview}>
          {previewTitle !== '' && <h3 className={styles.previewTitle}>{previewTitle}</h3>}
          {blocks.map((block, index) =>
            block.kind === 'heading' ? (
              <h4 key={index} className={styles.previewHeading}>
                {block.text}
              </h4>
            ) : (
              <p key={index} className={styles.previewParagraph}>
                {block.text}
              </p>
            )
          )}
        </section>
      )}
    </Card>
  );
};

const AgreementEditor = ({
  rescueId,
  current,
}: {
  rescueId: string;
  current: AgreementTemplateVersion | null;
}) => {
  const saveTemplate = useSaveAgreementTemplate(rescueId);
  const saved: AgreementTemplateForm = current ?? EMPTY_TEMPLATE;
  // null until something is typed, so a background refetch shows through but never replaces edits.
  const [draft, setDraft] = useState<AgreementTemplateForm | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const values = draft ?? { title: saved.title, body: saved.body };
  const hasChanges = values.title !== saved.title || values.body !== saved.body;

  const handleChange = (field: keyof AgreementTemplateForm, value: string) => {
    setDraft({ ...values, [field]: value });
    setErrors(prev => ({ ...prev, [field]: undefined }));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = AgreementTemplateFormSchema.safeParse(values);
    if (!parsed.success) {
      const messageFor = (field: keyof AgreementTemplateForm) =>
        parsed.error.issues.find(issue => issue.path[0] === field)?.message;
      const nextErrors = { title: messageFor('title'), body: messageFor('body') };
      setErrors(nextErrors);
      (nextErrors.title ? titleRef : bodyRef).current?.focus();
      return;
    }
    setErrors({});
    saveTemplate.mutate(parsed.data, {
      onSuccess: version => {
        setDraft(null);
        toast.success(`Agreement saved as version ${version.versionNumber}`);
      },
      onError: () => toast.error('We could not save your agreement. Please try again.'),
    });
  };

  return (
    <>
      <Card className={styles.card}>
        <h2 className={styles.sectionTitle}>Agreement text</h2>
        <p className={styles.hint}>
          A saved version cannot be edited, only replaced. Saving changes creates a new version, and
          anyone who has not signed yet will sign the new one.
        </p>
        <form onSubmit={handleSubmit} noValidate className={styles.form}>
          <FormField label="Title" htmlFor="agreement-title" required error={errors.title}>
            <Input
              ref={titleRef}
              id="agreement-title"
              value={values.title}
              onChange={e => handleChange('title', e.target.value)}
              readOnly={saveTemplate.isPending}
              aria-required
            />
          </FormField>
          <FormField
            label="Agreement"
            htmlFor="agreement-body"
            required
            error={errors.body}
            description="Leave a blank line between paragraphs. Start a paragraph with # to make it a heading."
          >
            <TextArea
              ref={bodyRef}
              id="agreement-body"
              value={values.body}
              onChange={e => handleChange('body', e.target.value)}
              readOnly={saveTemplate.isPending}
              required
              rows={14}
              fullWidth
            />
          </FormField>
          <p id="agreement-merge-fields" className={styles.hint}>
            Type these where you want the real details to appear:
          </p>
          <ul aria-labelledby="agreement-merge-fields" className={styles.mergeFields}>
            {MERGE_FIELD_LABELS.map(({ field, label }) => (
              <li key={field}>
                <code className={styles.mergeFieldCode}>{`{{${field}}}`}</code> {label}
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="primary"
              disabled={!hasChanges || saveTemplate.isPending}
            >
              {saveTemplate.isPending ? 'Saving...' : 'Save as new version'}
            </Button>
          </div>
        </form>
      </Card>
      <AgreementPreview title={values.title} body={values.body} />
    </>
  );
};

const AgreementHistory = ({
  rescueId,
  currentVersionId,
}: {
  rescueId: string;
  currentVersionId: string | undefined;
}) => {
  const versionsQuery = useAgreementVersions(rescueId);

  const renderVersions = () => {
    if (versionsQuery.isError) {
      return (
        <p role="alert" className={styles.error}>
          We could not load earlier versions. Reload the page to try again.
        </p>
      );
    }
    if (versionsQuery.data === undefined) {
      return <p className={styles.hint}>Loading versions...</p>;
    }
    if (versionsQuery.data.length === 0) {
      return <p className={styles.hint}>No versions saved yet.</p>;
    }
    return (
      <ol aria-labelledby="agreement-history-title" className={styles.versions}>
        {versionsQuery.data.map(version => (
          <li key={version.versionId} className={styles.version}>
            <span className={styles.versionNumber}>
              Version {version.versionNumber}
              {version.versionId === currentVersionId && ' (current)'}
            </span>
            <span>{version.title}</span>
            <span className={styles.versionDate}>Saved {formatDate(version.createdAt)}</span>
          </li>
        ))}
      </ol>
    );
  };

  return (
    <Card className={styles.card}>
      <h2 id="agreement-history-title" className={styles.sectionTitle}>
        Version history
      </h2>
      {renderVersions()}
    </Card>
  );
};

/** Lets a rescue write its adoption agreement and choose whether adopters are asked to sign it. */
const AdoptionAgreementForm = ({ rescueId }: AdoptionAgreementFormProps) => {
  const templateQuery = useAgreementTemplate(rescueId);
  const settingsQuery = useAgreementSettings(rescueId);

  if (templateQuery.isLoadingError || settingsQuery.isLoadingError) {
    return (
      <Card className={styles.card}>
        <p role="alert" className={styles.error}>
          We could not load your adoption agreement. Reload the page to try again.
        </p>
      </Card>
    );
  }
  if (templateQuery.data === undefined || settingsQuery.data === undefined) {
    return (
      <Card className={styles.card}>
        <p role="status" className={styles.hint}>
          Loading adoption agreement...
        </p>
      </Card>
    );
  }

  return (
    <div className={styles.stack}>
      <AgreementToggle
        rescueId={rescueId}
        enabled={settingsQuery.data.enabled}
        hasTemplate={templateQuery.data !== null}
      />
      <AgreementEditor rescueId={rescueId} current={templateQuery.data} />
      <AgreementHistory rescueId={rescueId} currentVersionId={templateQuery.data?.versionId} />
    </div>
  );
};

export default AdoptionAgreementForm;
