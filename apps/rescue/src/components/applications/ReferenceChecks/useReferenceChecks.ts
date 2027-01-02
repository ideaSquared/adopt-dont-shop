import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from '@adopt-dont-shop/lib.components';

type ReferenceUpdateState = {
  status: string;
  notes: string;
  showForm: boolean;
};

type UseReferenceChecksProps = {
  onReferenceUpdate: (referenceId: string, status: string, notes?: string) => void;
};

export const useReferenceChecks = ({ onReferenceUpdate }: UseReferenceChecksProps) => {
  const [referenceUpdates, setReferenceUpdates] = useState<Record<string, ReferenceUpdateState>>(
    {}
  );

  const updateReference = useMutation({
    mutationFn: async (vars: { referenceId: string; status: string; notes: string }) => {
      await onReferenceUpdate(vars.referenceId, vars.status, vars.notes);
    },
    onSuccess: (_data, { referenceId, notes }) => {
      toast.success('Reference updated');
      setReferenceUpdates(prev => ({
        ...prev,
        [referenceId]: {
          ...prev[referenceId],
          showForm: false,
          // The saved status is read back from the server.
          status: '',
          notes,
        },
      }));
    },
    onError: (error, vars) => {
      console.error('Failed to update reference:', error);
      toast.error("We couldn't update this reference. Check your connection and try again.", {
        action: { label: 'Retry', onClick: () => updateReference.mutate(vars) },
      });
    },
  });

  const handleReferenceUpdate = (referenceId: string, status: string, notes: string) =>
    updateReference.mutate({ referenceId, status, notes });

  const toggleReferenceForm = (referenceId: string) => {
    setReferenceUpdates(prev => ({
      ...prev,
      [referenceId]: {
        // No choice yet: the form starts from the saved status.
        status: '',
        notes: prev[referenceId]?.notes || '',
        showForm: !prev[referenceId]?.showForm,
      },
    }));
  };

  const updateReferenceField = (referenceId: string, field: 'status' | 'notes', value: string) => {
    setReferenceUpdates(prev => ({
      ...prev,
      [referenceId]: {
        ...prev[referenceId],
        [field]: value,
      },
    }));
  };

  const resetReferenceUpdates = () => {
    setReferenceUpdates({});
  };

  return {
    referenceUpdates,
    handleReferenceUpdate,
    toggleReferenceForm,
    updateReferenceField,
    resetReferenceUpdates,
  };
};
