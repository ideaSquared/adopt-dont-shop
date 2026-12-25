import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  CheckboxInput,
  FormField,
  FormRow,
  Input,
  TextArea,
  toast,
} from '@adopt-dont-shop/lib.components';
import {
  DEFAULT_WIDGET_COLOURS,
  findContrastProblems,
  renderWidgetPreview,
} from '@adopt-dont-shop/lib.embed-widget/preview';
import type { EmbedTheme } from '@adopt-dont-shop/lib.rescue';
import { useEmbedSettings, useUpdateEmbedSettings } from '../../hooks/useEmbedSettings';
import * as styles from './WebsiteWidgetForm.css';

type WebsiteWidgetFormProps = {
  rescueId: string;
  verified: boolean;
};

const COLOUR_FIELDS: ReadonlyArray<{ field: keyof EmbedTheme; label: string }> = [
  { field: 'primary', label: 'Main colour' },
  { field: 'background', label: 'Background colour' },
  { field: 'text', label: 'Text colour' },
];

const buildSnippet = (widgetScriptUrl: string, rescueId: string) =>
  [
    `<script src="${widgetScriptUrl}" async></script>`,
    `<ads-pets data-rescue="${rescueId}"></ads-pets>`,
  ].join('\n');

const WidgetToggle = ({
  rescueId,
  enabled,
  verified,
}: {
  rescueId: string;
  enabled: boolean;
  verified: boolean;
}) => {
  const updateSettings = useUpdateEmbedSettings(rescueId);

  const handleChange = (next: boolean) => {
    if (updateSettings.isPending) {
      return;
    }
    updateSettings.mutate(
      { embedEnabled: next },
      {
        onSuccess: () => toast.success(next ? 'Website widget on' : 'Website widget off'),
        onError: () => toast.error('We could not change this setting. Please try again.'),
      }
    );
  };

  return (
    <Card className={styles.card}>
      <h2 className={styles.sectionTitle}>Website widget</h2>
      <CheckboxInput
        id="widget-enabled"
        label="Show our pets on our own website"
        checked={enabled}
        // The server only lets a verified rescue switch this on. Switching off always works.
        disabled={!verified && !enabled}
        onChange={e => handleChange(e.target.checked)}
        aria-describedby="widget-enabled-hint"
      />
      <p id="widget-enabled-hint" className={styles.hint}>
        {verified
          ? 'The widget lists the pets you have available for adoption and links each one to its page here. While this is off, the code below shows nothing on your website.'
          : 'You can switch this on once your rescue has been verified.'}
      </p>
    </Card>
  );
};

const WidgetPreview = ({ primary, background, text }: EmbedTheme) => {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hostRef.current) {
      renderWidgetPreview(hostRef.current, { primary, background, text });
    }
  }, [primary, background, text]);

  return (
    <Card className={styles.card}>
      <h2 className={styles.sectionTitle}>Preview</h2>
      <p className={styles.hint}>
        Shown with example pets. Your website will show your own, with their photos.
      </p>
      {/* A picture of the widget: its example links lead nowhere, so they take no focus. */}
      <div ref={hostRef} inert className={styles.preview} data-testid="widget-preview" />
    </Card>
  );
};

const WidgetColours = ({ rescueId, saved }: { rescueId: string; saved: EmbedTheme }) => {
  const updateSettings = useUpdateEmbedSettings(rescueId);
  // null until a colour is changed, so a background refetch shows through but never replaces edits.
  const [draft, setDraft] = useState<EmbedTheme | null>(null);

  const colours = draft ?? saved;
  const hasChanges = COLOUR_FIELDS.some(({ field }) => colours[field] !== saved[field]);
  const problems = findContrastProblems(colours);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    updateSettings.mutate(
      { embedTheme: colours },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success('Widget colours saved');
        },
        onError: () => toast.error('We could not save your colours. Please try again.'),
      }
    );
  };

  return (
    <>
      <Card className={styles.card}>
        <h2 className={styles.sectionTitle}>Colours</h2>
        <form onSubmit={handleSubmit} className={styles.form}>
          <FormRow columns="three">
            {COLOUR_FIELDS.map(({ field, label }) => (
              <FormField
                key={field}
                label={label}
                htmlFor={`widget-colour-${field}`}
                description={colours[field]}
              >
                <Input
                  id={`widget-colour-${field}`}
                  type="color"
                  value={colours[field]}
                  onChange={e => setDraft({ ...colours, [field]: e.target.value })}
                  disabled={updateSettings.isPending}
                />
              </FormField>
            ))}
          </FormRow>
          <div role="status">
            {problems.text && (
              <Alert variant="warning">
                This text colour is hard to read on this background. The widget will use the
                standard text and background colours until you pick two with more contrast.
              </Alert>
            )}
            {!problems.text && problems.primary && (
              <Alert variant="warning">
                This main colour is hard to read on this background. The widget will use your text
                colour for links instead.
              </Alert>
            )}
          </div>
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="primary"
              disabled={!hasChanges || updateSettings.isPending}
            >
              {updateSettings.isPending ? 'Saving...' : 'Save colours'}
            </Button>
          </div>
        </form>
      </Card>
      <WidgetPreview {...colours} />
    </>
  );
};

const COPY_MESSAGES = {
  copied: 'Code copied.',
  failed: 'We could not copy the code. It is selected, so you can copy it yourself.',
} as const;

const WidgetSnippet = ({ snippet }: { snippet: string }) => {
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const [copyResult, setCopyResult] = useState<keyof typeof COPY_MESSAGES | null>(null);

  const handleCopy = async () => {
    // Cleared first, so a second copy is announced again.
    setCopyResult(null);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopyResult('copied');
    } catch {
      codeRef.current?.select();
      setCopyResult('failed');
    }
  };

  return (
    <>
      <FormField
        label="Code for your website"
        htmlFor="widget-snippet"
        description="Paste this into the page where you want your pets to appear, or send it to whoever looks after your website."
      >
        <TextArea
          ref={codeRef}
          id="widget-snippet"
          value={snippet}
          readOnly
          rows={4}
          fullWidth
          className={styles.code}
        />
      </FormField>
      <div className={styles.actions}>
        <p role="status" className={styles.hint}>
          {copyResult && COPY_MESSAGES[copyResult]}
        </p>
        <Button type="button" variant="secondary" onClick={handleCopy}>
          Copy code
        </Button>
      </div>
    </>
  );
};

/** Lets a rescue switch on the widget that lists its pets on its own website, and style it. */
const WebsiteWidgetForm = ({ rescueId, verified }: WebsiteWidgetFormProps) => {
  const settingsQuery = useEmbedSettings(rescueId);

  if (settingsQuery.isLoadingError) {
    return (
      <Card className={styles.card}>
        <p role="alert" className={styles.error}>
          We could not load your website widget. Reload the page to try again.
        </p>
      </Card>
    );
  }
  if (settingsQuery.data === undefined) {
    return (
      <Card className={styles.card}>
        <p role="status" className={styles.hint}>
          Loading website widget...
        </p>
      </Card>
    );
  }

  const { embedEnabled, embedTheme, widgetScriptUrl } = settingsQuery.data;

  return (
    <div className={styles.stack}>
      <WidgetToggle rescueId={rescueId} enabled={embedEnabled} verified={verified} />
      <Card className={styles.card}>
        <h2 className={styles.sectionTitle}>Add it to your website</h2>
        {widgetScriptUrl ? (
          <WidgetSnippet snippet={buildSnippet(widgetScriptUrl, rescueId)} />
        ) : (
          <p className={styles.error}>
            The code for your website is not available right now. Please contact support.
          </p>
        )}
      </Card>
      <WidgetColours rescueId={rescueId} saved={embedTheme ?? DEFAULT_WIDGET_COLOURS} />
    </div>
  );
};

export default WebsiteWidgetForm;
