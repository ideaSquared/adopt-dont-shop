import type { AgreementStatus } from '@adopt-dont-shop/lib.applications';
import { Alert, Button } from '@adopt-dont-shop/lib.components';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import * as styles from './AgreementPanel.css';
import { useAgreementStatus, useDownloadAgreement } from './useAgreementStatus';

type AgreementPanelProps = { applicationId: string; applicationStatus: string };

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

const statusText = ({ agreement, awaitingSignature }: AgreementStatus): string => {
  if (agreement) {
    return `Signed on ${formatDate(agreement.signedAt)} (version ${agreement.templateVersionNumber}).`;
  }
  return awaitingSignature
    ? 'Awaiting the adopter’s signature.'
    : 'Not required. Adopters are only asked to sign while their application is approved.';
};

const unprintableNames = (status: AgreementStatus): string =>
  [
    status.petNameUnprintable && 'the pet’s name',
    status.rescueNameUnprintable && 'your rescue’s name',
  ]
    .filter(Boolean)
    .join(' and ');

/** The application's adoption agreement: its status, and the signed copy to download. */
export const AgreementPanel = ({ applicationId, applicationStatus }: AgreementPanelProps) => {
  const statusQuery = useAgreementStatus(applicationId, applicationStatus);
  const download = useDownloadAgreement(applicationId);

  if (statusQuery.isLoadingError) {
    return (
      <section className={styles.panel} aria-label="Adoption agreement">
        <Alert variant="error">We could not load the adoption agreement status.</Alert>
        <Button variant="secondary" onClick={() => void statusQuery.refetch()}>
          Try again
        </Button>
      </section>
    );
  }

  const status = statusQuery.data;
  // A copy that was signed stays available after the rescue switches agreements off.
  if (!status || (!status.enabled && !status.agreement)) {
    return null;
  }

  const namesToChange = unprintableNames(status);

  return (
    <section className={styles.panel} aria-labelledby="agreement-panel-title">
      <div>
        <h3 id="agreement-panel-title" className={styles.title}>
          Adoption agreement
        </h3>
        <p className={styles.text}>{statusText(status)}</p>
      </div>
      {status.agreement && (
        <Button
          variant="secondary"
          onClick={() =>
            download.mutate(undefined, {
              onSuccess: file => saveFile(file, 'adoption-agreement.pdf'),
            })
          }
          disabled={download.isPending}
        >
          {download.isPending ? 'Downloading…' : 'Download signed agreement (PDF)'}
        </Button>
      )}
      {namesToChange && (
        <Alert variant="warning">
          The adopter cannot sign yet. The signed agreement cannot show some of the characters in{' '}
          {namesToChange}, such as an emoji. Remove them, then ask the adopter to try again.
        </Alert>
      )}
      {download.isError && (
        <Alert variant="error">We could not download the agreement. Please try again.</Alert>
      )}
    </section>
  );
};
