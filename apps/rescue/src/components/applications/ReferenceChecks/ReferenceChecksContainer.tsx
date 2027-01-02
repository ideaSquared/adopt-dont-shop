import React, { useEffect } from 'react';
import { useHasPermission } from '@adopt-dont-shop/lib.auth';
import { APPLICATIONS_PROCESS } from '@adopt-dont-shop/lib.permissions';
import { useReferenceCheckSummaries } from '../../../hooks/useReferenceRequests';
import type { ReferenceCheck } from '../../../types/applications';
import { useReferenceChecks } from './useReferenceChecks';
import { ReferenceChecks } from './ReferenceChecks';
import { mergeReferenceSummaries } from './mergeReferenceSummaries';

type ReferenceChecksContainerProps = {
  references: ReferenceCheck[];
  referencesError?: string | null;
  applicationId: string;
  applicationStatus: string;
  onReferenceUpdate: (referenceId: string, status: string, notes?: string) => void;
};

export const ReferenceChecksContainer: React.FC<ReferenceChecksContainerProps> = ({
  references,
  referencesError,
  applicationId,
  applicationStatus,
  onReferenceUpdate,
}) => {
  const {
    referenceUpdates,
    handleReferenceUpdate,
    toggleReferenceForm,
    updateReferenceField,
    resetReferenceUpdates,
  } = useReferenceChecks({ onReferenceUpdate });

  const { allowed, isLoading } = useHasPermission(APPLICATIONS_PROCESS);
  const canSendRequests = allowed && !isLoading;
  const summaries = useReferenceCheckSummaries(applicationId, canSendRequests);
  const canShowRequests = canSendRequests && !summaries.isError;

  useEffect(() => {
    resetReferenceUpdates();
  }, [applicationId]); // oxlint-disable-line react-hooks/exhaustive-deps

  return (
    <ReferenceChecks
      references={mergeReferenceSummaries(
        applicationId,
        references,
        summaries.data,
        canShowRequests
      )}
      referencesError={referencesError}
      applicationStatus={applicationStatus}
      requestsFailed={canSendRequests && summaries.isError}
      onRetryRequests={() => void summaries.refetch()}
      referenceUpdates={referenceUpdates}
      onToggleForm={toggleReferenceForm}
      onUpdateField={updateReferenceField}
      onUpdateReference={handleReferenceUpdate}
    />
  );
};
