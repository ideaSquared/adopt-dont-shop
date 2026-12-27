import React, { useEffect, useRef, useState } from 'react';
import { ConflictError, ValidationError } from '@adopt-dont-shop/lib.api';
import {
  SignAgreementFormSchema,
  type AgreementToSign,
  type SignedAgreement,
} from '@adopt-dont-shop/lib.applications';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { Alert, Button, CheckboxInput, FormField, Input } from '@adopt-dont-shop/lib.components';
import { fillAgreementMergeFields, renderAgreementText } from '@adopt-dont-shop/lib.rescue';
import { formatDisplayDate } from '@adopt-dont-shop/lib.utils';
import {
  useAgreementToSign,
  useDownloadSignedAgreement,
  useSignAgreement,
  useSignedAgreement,
} from '@/hooks/useAdoptionAgreement';
import * as styles from './AdoptionAgreementStep.css';

const NAME_PLACEHOLDER = '[your full name]';

const saveFile = (file: Blob, name: string) => {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

// The form has already checked everything else the server can reject as invalid.
const UNPRINTABLE_NAME_MESSAGE =
  'Your name has letters the signed agreement cannot show. Type it in Latin letters (A to Z, with accents if you need them).';

const CHECK_FAILED_MESSAGE =
  'We could not check whether your agreement was signed. Please check again.';

// Identifies the exact text shown: the template version and the names filled into it.
const textIdOf = ({ contentSha256, templateVersionId }: AgreementToSign): string =>
  contentSha256 ?? templateVersionId;

type AgreementTextProps = { agreement: AgreementToSign; adopterName: string };

const AgreementText = ({ agreement, adopterName }: AgreementTextProps) => {
  const values = {
    adopter_name: adopterName,
    pet_name: agreement.petName,
    rescue_name: agreement.rescueName,
  };
  return (
    <div
      className={styles.agreement}
      role='region'
      aria-label='Agreement text'
      // Scrollable, so keyboard users must be able to focus it.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
    >
      <h3 className={styles.agreementTitle}>{fillAgreementMergeFields(agreement.title, values)}</h3>
      {renderAgreementText(agreement.body, values).map((block, index) =>
        block.kind === 'heading' ? (
          <h4 key={index} className={styles.agreementHeading}>
            {block.text}
          </h4>
        ) : (
          <p key={index} className={styles.agreementParagraph}>
            {block.text}
          </p>
        )
      )}
    </div>
  );
};

/** Where the check for a saved signature has got to, after signing failed without an answer. */
type SignatureCheck = 'checking' | 'failed' | 'done';

type SignFormProps = {
  applicationId: string;
  agreement: AgreementToSign;
  signatureCheck: SignatureCheck;
  onSigned: () => void;
  onOutdated: () => void;
  onUnconfirmed: () => void;
  onCheckAgain: () => void;
};

const SignForm = ({
  applicationId,
  agreement,
  signatureCheck,
  onSigned,
  onOutdated,
  onUnconfirmed,
  onCheckAgain,
}: SignFormProps) => {
  const { user } = useAuth();
  const [typedName, setTypedName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  // Consent is to the exact text shown, so a new version or a changed name clears it.
  const [consentedTextId, setConsentedTextId] = useState<string | null>(null);
  const signAgreement = useSignAgreement(applicationId, onSigned);

  const { templateVersionId, contentSha256 } = agreement;
  const textId = textIdOf(agreement);
  const consent = consentedTextId === textId;
  const form = SignAgreementFormSchema.safeParse({ typedName, consent });
  const nameError =
    SignAgreementFormSchema.shape.typedName.safeParse(typedName).error?.issues[0].message;
  const isBusy = signAgreement.isPending || signatureCheck !== 'done';
  const profileName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.success || isBusy) {
      return;
    }
    signAgreement.mutate(
      { ...form.data, templateVersionId, contentSha256 },
      {
        onError: error => {
          if (error instanceof ConflictError) {
            onOutdated();
          } else if (!(error instanceof ValidationError)) {
            // A timeout or a server error can arrive after the signature was saved.
            onUnconfirmed();
          }
        },
      }
    );
  };

  const isInvalidName = signAgreement.error instanceof ValidationError;
  const isUnconfirmed =
    signAgreement.isError && !isInvalidName && !(signAgreement.error instanceof ConflictError);

  return (
    <>
      <AgreementText agreement={agreement} adopterName={typedName.trim() || NAME_PLACEHOLDER} />
      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <CheckboxInput
          id='agreement-consent'
          label='I have read and agree to this adoption agreement'
          checked={consent}
          onChange={event => setConsentedTextId(event.target.checked ? textId : null)}
          required
        />
        <FormField
          label='Type your full name'
          htmlFor='agreement-typed-name'
          required
          description={profileName ? `Your profile name is ${profileName}` : undefined}
          error={nameTouched ? nameError : undefined}
        >
          <Input
            id='agreement-typed-name'
            autoComplete='name'
            value={typedName}
            onChange={event => setTypedName(event.target.value)}
            onBlur={() => setNameTouched(typedName !== '')}
            required
          />
        </FormField>
        <p className={styles.hint}>Typing your name is a simple electronic signature.</p>
        {isInvalidName && <Alert variant='error'>{UNPRINTABLE_NAME_MESSAGE}</Alert>}
        {isUnconfirmed && signatureCheck === 'checking' && (
          <Alert variant='info'>
            Something went wrong. We are checking whether your agreement was signed.
          </Alert>
        )}
        {signatureCheck === 'failed' && <Alert variant='error'>{CHECK_FAILED_MESSAGE}</Alert>}
        {isUnconfirmed && signatureCheck === 'done' && (
          <Alert variant='error'>
            We could not sign your agreement. We checked, and it is not signed yet. Please try
            again.
          </Alert>
        )}
        <div className={styles.actions}>
          {signatureCheck === 'failed' && (
            <Button type='button' variant='secondary' onClick={onCheckAgain}>
              Check again
            </Button>
          )}
          <Button type='submit' disabled={!form.success || isBusy}>
            {signAgreement.isPending ? 'Signing…' : 'Sign agreement'}
          </Button>
        </div>
      </form>
    </>
  );
};

type SignedConfirmationProps = {
  applicationId: string;
  signed: SignedAgreement;
  focusOnMount: boolean;
};

const SignedConfirmation = ({ applicationId, signed, focusOnMount }: SignedConfirmationProps) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const download = useDownloadSignedAgreement(applicationId);

  useEffect(() => {
    if (focusOnMount) {
      headingRef.current?.focus();
    }
  }, [focusOnMount]);

  return (
    <section className={styles.step} aria-labelledby='signed-agreement-title'>
      <h2 id='signed-agreement-title' ref={headingRef} tabIndex={-1} className={styles.title}>
        Your adoption agreement is signed
      </h2>
      <p className={styles.text}>
        Signed on {formatDisplayDate(signed.signedAt, { includeTime: true })}.
      </p>
      {download.isError && (
        <Alert variant='error'>We could not download your agreement. Please try again.</Alert>
      )}
      <div className={styles.actions}>
        <Button
          onClick={() =>
            download.mutate(undefined, {
              onSuccess: file => saveFile(file, 'adoption-agreement.pdf'),
            })
          }
          disabled={download.isPending}
        >
          {download.isPending ? 'Downloading…' : 'Download signed agreement (PDF)'}
        </Button>
      </div>
    </section>
  );
};

type AdoptionAgreementStepProps = { applicationId: string };

/** Shown for an approved application: sign the rescue's agreement, or download the signed copy. */
export const AdoptionAgreementStep = ({ applicationId }: AdoptionAgreementStepProps) => {
  const [justSigned, setJustSigned] = useState(false);
  const [refusedTextId, setRefusedTextId] = useState<string | null>(null);
  // Signing failed without saying whether the signature was saved, so the server was asked again.
  const [wasUnconfirmed, setWasUnconfirmed] = useState(false);
  const toSignQuery = useAgreementToSign(applicationId);
  const signedQuery = useSignedAgreement(applicationId, toSignQuery.data === null);

  // The agreement on screen is still loaded, so the form stays, with the name typed into it.
  const isCheckFailed = wasUnconfirmed && toSignQuery.isError && Boolean(toSignQuery.data);

  if ((toSignQuery.isError && !isCheckFailed) || signedQuery.isError) {
    return (
      <section className={styles.step} aria-label='Adoption agreement'>
        <Alert variant='error'>
          {wasUnconfirmed ? CHECK_FAILED_MESSAGE : 'We could not load your adoption agreement.'}
        </Alert>
        <div className={styles.actions}>
          <Button
            variant='secondary'
            onClick={() => void (toSignQuery.isError ? toSignQuery : signedQuery).refetch()}
          >
            {wasUnconfirmed ? 'Check again' : 'Try again'}
          </Button>
        </div>
      </section>
    );
  }

  if (signedQuery.data) {
    return (
      <SignedConfirmation
        applicationId={applicationId}
        signed={signedQuery.data}
        focusOnMount={justSigned || wasUnconfirmed || refusedTextId !== null}
      />
    );
  }

  const agreement = toSignQuery.data;
  if (!agreement) {
    return (wasUnconfirmed || refusedTextId !== null) && signedQuery.isSuccess ? (
      <Alert variant='info'>
        The rescue is no longer asking you to sign an agreement. Nothing has been signed.
      </Alert>
    ) : null;
  }

  const signatureCheck = (): SignatureCheck => {
    if (isCheckFailed) {
      return 'failed';
    }
    return wasUnconfirmed && toSignQuery.isFetching ? 'checking' : 'done';
  };

  // Both of these say nothing has been signed, which is only known once the check has answered.
  const isRefused = refusedTextId !== null && signatureCheck() === 'done';
  const isNewVersion = isRefused && refusedTextId !== textIdOf(agreement);
  const isStillRefused =
    isRefused && refusedTextId === textIdOf(agreement) && !toSignQuery.isFetching;

  return (
    <section className={styles.step} aria-labelledby='sign-agreement-title'>
      <h2 id='sign-agreement-title' className={styles.title}>
        Review and sign your adoption agreement
      </h2>
      {isNewVersion && (
        <Alert variant='warning'>
          The rescue has changed this agreement, so nothing has been signed. Please read the new
          version below before you sign.
        </Alert>
      )}
      {isStillRefused && (
        <Alert variant='error'>
          This agreement cannot be signed at the moment. Nothing has been signed. Please message the
          rescue.
        </Alert>
      )}
      <SignForm
        applicationId={applicationId}
        agreement={agreement}
        signatureCheck={signatureCheck()}
        onSigned={() => setJustSigned(true)}
        onOutdated={() => {
          setRefusedTextId(textIdOf(agreement));
          void toSignQuery.refetch();
        }}
        onUnconfirmed={() => {
          setWasUnconfirmed(true);
          void toSignQuery.refetch();
        }}
        onCheckAgain={() => void toSignQuery.refetch()}
      />
    </section>
  );
};
