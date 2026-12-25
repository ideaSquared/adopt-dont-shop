import React, { useState } from 'react';
import {
  isPasskeyAlreadyAdded,
  isPasskeyPromptDismissed,
  passkeysSupported,
  useAuth,
  type Passkey,
} from '@adopt-dont-shop/lib.auth';
import {
  Alert,
  Button,
  ConfirmDialog,
  FormField,
  Input,
  useConfirm,
} from '@adopt-dont-shop/lib.components';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import { useAddPasskey, usePasskeys, useRemovePasskey } from '../hooks/use-passkeys';
import * as formStyles from './account-forms.css';
import * as styles from './PasskeySettings.css';

const MAX_NAME_LENGTH = 64;

const REFUSAL_MESSAGES: Record<string, string> = {
  credential_verification_failed: 'That password was incorrect. Please try again.',
  two_factor_required: 'Enter the 6-digit code from your authenticator app to continue.',
};

const addFailureMessage = (error: unknown): string => {
  if (isPasskeyPromptDismissed(error)) {
    return 'Adding the passkey was cancelled. Please try again.';
  }
  if (isPasskeyAlreadyAdded(error)) {
    return 'This device already has a passkey for your account.';
  }
  return (
    (error instanceof Error && REFUSAL_MESSAGES[error.message]) ||
    'We could not add the passkey. Please try again.'
  );
};

const usageText = ({ createdAt, lastUsedAt }: Passkey): string =>
  `Added ${formatDate(createdAt)}. ${lastUsedAt ? `Last used ${formatDate(lastUsedAt)}.` : 'Not used yet.'}`;

type Values = { name: string; password: string; twoFactorToken: string };

const EMPTY: Values = { name: '', password: '', twoFactorToken: '' };

const AddPasskeyForm = ({ onDone }: { onDone: () => void }) => {
  const twoFactorEnabled = useAuth().user?.twoFactorEnabled === true;
  const [values, setValues] = useState<Values>(EMPTY);
  const [validationError, setValidationError] = useState<string | undefined>();
  const add = useAddPasskey();

  const update = (field: keyof Values) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setValues(prev => ({ ...prev, [field]: event.target.value }));
    setValidationError(undefined);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!values.password) {
      setValidationError('Enter your current password.');
      return;
    }
    if (twoFactorEnabled && !values.twoFactorToken) {
      setValidationError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    add.mutate(
      {
        name: values.name.trim(),
        password: values.password,
        ...(twoFactorEnabled ? { twoFactorToken: values.twoFactorToken } : {}),
      },
      { onSuccess: onDone }
    );
  };

  const errorMessage = validationError ?? (add.isError ? addFailureMessage(add.error) : undefined);

  return (
    <form className={formStyles.form} onSubmit={handleSubmit} noValidate>
      <FormField
        label='Passkey name'
        htmlFor='add-passkey-name'
        description='Optional. Helps you tell your passkeys apart, for example "My phone".'
      >
        <Input
          id='add-passkey-name'
          autoComplete='off'
          maxLength={MAX_NAME_LENGTH}
          value={values.name}
          onChange={update('name')}
          disabled={add.isPending}
        />
      </FormField>
      <FormField label='Current password' htmlFor='add-passkey-password' required>
        <Input
          id='add-passkey-password'
          type='password'
          autoComplete='current-password'
          value={values.password}
          onChange={update('password')}
          disabled={add.isPending}
        />
      </FormField>
      {twoFactorEnabled && (
        <FormField label='Two-factor code' htmlFor='add-passkey-totp' required>
          <Input
            id='add-passkey-totp'
            inputMode='numeric'
            autoComplete='one-time-code'
            value={values.twoFactorToken}
            onChange={update('twoFactorToken')}
            disabled={add.isPending}
          />
        </FormField>
      )}
      {errorMessage && <Alert variant='error'>{errorMessage}</Alert>}
      <div className={formStyles.actions}>
        <Button type='submit' isLoading={add.isPending} disabled={add.isPending}>
          Continue
        </Button>
        <Button type='button' variant='secondary' onClick={onDone} disabled={add.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

/** List, add and remove the signed-in user's passkeys. */
export const PasskeySettings = () => {
  const [isAdding, setIsAdding] = useState(false);
  const { data: passkeys = [], isError } = usePasskeys();
  const remove = useRemovePasskey();
  const { confirm, confirmProps } = useConfirm();
  const isSupported = passkeysSupported();

  const handleRemove = async ({ passkeyId, name }: Passkey) => {
    const confirmed = await confirm({
      title: 'Remove passkey?',
      message: `You will no longer be able to sign in with "${name}". You can still use your password.`,
      confirmText: 'Remove',
      variant: 'danger',
    });
    if (confirmed) {
      remove.mutate(passkeyId);
    }
  };

  return (
    <div className={formStyles.form}>
      <p className={formStyles.hint}>
        Sign in with your fingerprint, face or screen lock instead of your password. If you reset a
        forgotten password, your passkeys are removed and you will need to add them again.
      </p>
      {isError && <Alert variant='error'>We could not load your passkeys. Please try again.</Alert>}
      {passkeys.length > 0 && (
        <ul className={styles.list} aria-label='Your passkeys'>
          {passkeys.map(passkey => (
            <li key={passkey.passkeyId} className={styles.item}>
              <div className={styles.itemText}>
                <p className={styles.itemName}>{passkey.name}</p>
                <p className={formStyles.hint}>{usageText(passkey)}</p>
              </div>
              <Button
                variant='secondary'
                size='sm'
                className={styles.removeButton}
                aria-label={`Remove ${passkey.name}`}
                onClick={() => handleRemove(passkey)}
                disabled={remove.isPending}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {remove.isError && (
        <Alert variant='error'>We could not remove the passkey. Please try again.</Alert>
      )}
      {!isSupported && <p className={formStyles.hint}>This browser does not support passkeys.</p>}
      {isSupported && isAdding && <AddPasskeyForm onDone={() => setIsAdding(false)} />}
      {isSupported && !isAdding && (
        <div className={formStyles.actions}>
          <Button onClick={() => setIsAdding(true)}>Add a passkey</Button>
        </div>
      )}
      <ConfirmDialog {...confirmProps} />
    </div>
  );
};
