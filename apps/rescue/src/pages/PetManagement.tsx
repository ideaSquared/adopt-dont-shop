import React, { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useNavigate, useParams } from 'react-router';
import {
  Alert,
  Container,
  Button,
  DropdownMenu,
  ErrorState,
  MetricCard,
  PageHeader,
  toast,
  useFilterParamSetter,
} from '@adopt-dont-shop/lib.components';
import { PetListSkeleton } from '../components/skeletons';
import UpgradePrompt from '../components/plans/UpgradePrompt';
import { planLimitMessage } from '../components/plans/plan-catalogue';
import { useRescuePlan } from '../hooks/useRescuePlan';
import { getStatusDisplay } from '@adopt-dont-shop/lib.types';
import {
  Pet,
  PetStatus,
  petManagementService,
  type PetCreateData,
  type PetUpdateData,
} from '@adopt-dont-shop/lib.pets';
import PetGrid from '../components/pets/PetGrid';
import PetFilters from '../components/pets/PetFilters.tsx';
import PetFormModal from '../components/pets/PetFormModal.tsx';
import PetStatusFilter from '../components/pets/PetStatusFilter.tsx';
import PetCsvImportModal from '../components/pets/PetCsvImportModal.tsx';
import PetBulkActionBar, { type PetBulkAction } from '../components/pets/PetBulkActionBar.tsx';
import { usePet } from '../hooks/usePet';
import { useMyRescueId } from '../hooks/useMyRescueId';
import { useIsPhone } from '@adopt-dont-shop/lib.components/theme';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import * as styles from './PetManagement.css';

type PetStats = {
  total: number;
  available: number;
  pending: number;
  adopted: number;
  foster: number;
  onHold: number;
  medicalHold: number;
  behavioralHold: number;
  notAvailable: number;
};

const NO_PETS: Pet[] = [];
const NO_RESCUE_MESSAGE = 'not associated with a rescue';

// Per-status pet counts for the rescue, from the same pet statistics the plan page uses.
const fetchPetStats = async (rescueId: string): Promise<PetStats> => {
  const counts = await petManagementService.getPetStatistics(rescueId);
  return {
    total: counts.total,
    available: counts.available,
    pending: counts.pending,
    adopted: counts.adopted,
    foster: counts.foster,
    onHold: counts.medicalHold + counts.behavioralHold,
    medicalHold: counts.medicalHold,
    behavioralHold: counts.behavioralHold,
    notAvailable: counts.notAvailable,
  };
};

const PetManagement: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const rescueId = useMyRescueId();
  const { petLimitReached } = useRescuePlan();
  const [searchParams, setSearchParams] = useSearchParams();
  const isPhone = useIsPhone();

  // Filter state is driven by URL search params so refresh/back preserves it.
  const statusFilter = (searchParams.get('status') ?? 'all') as PetStatus | 'all';
  const searchFilter = searchParams.get('search') ?? '';
  const typeFilter = searchParams.get('type') ?? '';
  const sizeFilter = searchParams.get('size') ?? '';
  const breedFilter = searchParams.get('breed') ?? '';
  const ageGroupFilter = searchParams.get('ageGroup') ?? '';
  const genderFilter = searchParams.get('gender') ?? '';

  const setFilterParam = useFilterParamSetter(setSearchParams, { resetPage: true });

  const [actionError, setActionError] = useState<string | null>(null);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [editingPet, setEditingPet] = useState<Pet | null>(null);
  // A pet deep-linked via /pets/:petId opens in the same form as "Edit".
  const { petId: routePetId } = useParams<{ petId?: string }>();
  const { data: routePet, isError: routePetMissing } = usePet(routePetId);
  const petInForm = editingPet ?? (routePetId ? routePet : undefined) ?? null;

  // A deep link to a pet that no longer exists (or can't be loaded) returns to
  // the list with an explanation rather than silently showing the list.
  useEffect(() => {
    if (!routePetId || !routePetMissing) {
      return;
    }
    toast.error('That pet could not be found');
    navigate('/pets', { replace: true });
  }, [routePetId, routePetMissing, navigate]);

  const closePetForm = () => {
    setShowAddModal(false);
    setEditingPet(null);
    if (routePetId) {
      navigate('/pets');
    }
  };

  // Pagination
  const currentPage = Number(searchParams.get('page') ?? '1');

  // ADS-646: bulk selection state. We hold the set of selected pet IDs at
  // the page level so the toolbar and grid share one source of truth. The
  // result summary is shown inline after a bulk write finishes (success +
  // failure counts) and cleared once the user clears the selection.
  const [selectedPetIds, setSelectedPetIds] = useState<Set<string>>(new Set());
  const [bulkResult, setBulkResult] = useState<{
    successCount: number;
    failedCount: number;
  } | null>(null);
  // On a phone the per-card checkboxes stay out of the way until the person turns selecting on
  // from the More actions menu. Wide screens show them all the time, as before.
  const [selecting, setSelecting] = useState(false);
  const showSelection = !isPhone || selecting;

  const listFilters: Parameters<typeof petManagementService.getMyRescuePets>[0] = {
    page: currentPage,
    limit: 12,
    search: searchFilter || undefined,
    sortBy: 'created_at',
    sortOrder: 'DESC' as const,
    ...(statusFilter !== 'all' && { status: statusFilter }),
    ...(typeFilter && { type: typeFilter }),
    ...(sizeFilter && { size: sizeFilter }),
    ...(breedFilter && { breed: breedFilter }),
    ...(ageGroupFilter && { ageGroup: ageGroupFilter }),
    ...(genderFilter && { gender: genderFilter }),
  };

  // Use getMyRescuePets which automatically determines the rescue ID from authentication
  const petsQuery = useQuery({
    queryKey: ['pets', 'rescue-list', listFilters],
    queryFn: () => petManagementService.getMyRescuePets(listFilters),
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  });
  const statsQuery = useQuery({
    queryKey: ['pets', 'rescue-stats', rescueId],
    queryFn: () => fetchPetStats(rescueId as string),
    enabled: !!rescueId,
    retry: false,
  });
  const stats = statsQuery.data ?? null;

  const pets = petsQuery.data?.pets ?? NO_PETS;
  const totalPets = petsQuery.data?.pagination.total ?? 0;
  const totalPages = petsQuery.data?.pagination.totalPages ?? 1;
  const hasNext = petsQuery.data?.pagination.hasNext ?? false;
  const hasPrev = petsQuery.data?.pagination.hasPrev ?? false;

  const queryErrorMessage = (() => {
    const err = petsQuery.error;
    if (!err) {
      return null;
    }
    if (err instanceof Error && err.message.includes(NO_RESCUE_MESSAGE)) {
      return 'You need to be associated with a rescue organisation to manage pets.';
    }
    return err instanceof Error ? err.message : 'Failed to fetch pets';
  })();
  const error = actionError ?? queryErrorMessage;
  const refreshPets = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['pets'] }),
      queryClient.invalidateQueries({ queryKey: ['rescue', 'plan'] }),
    ]);

  const statusMutation = useMutation({
    mutationFn: ({ petId, status, notes }: { petId: string; status: PetStatus; notes?: string }) =>
      petManagementService.updatePetStatus(petId, status, notes),
    onSuccess: refreshPets,
    // Failures show in the page's own error banner.
    onError: () => undefined,
  });

  const deleteMutation = useMutation({
    mutationFn: ({ petId, reason }: { petId: string; reason?: string }) =>
      petManagementService.deletePet(petId, reason),
    onSettled: refreshPets,
    onError: () => undefined,
  });

  const bulkMutation = useMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: PetBulkAction }) =>
      action.type === 'status'
        ? petManagementService.bulkUpdatePetStatus(ids, action.status)
        : petManagementService.bulkArchivePets(ids),
    onSettled: refreshPets,
  });

  const saveMutation = useMutation({
    mutationFn: (data: PetCreateData | PetUpdateData) =>
      petInForm
        ? petManagementService.updatePet(petInForm.pet_id, data as PetUpdateData)
        : petManagementService.createPet(data as PetCreateData),
    onSuccess: refreshPets,
  });

  const loading = petsQuery.isFetching || deleteMutation.isPending || statusMutation.isPending;

  const changeStatus = async (
    petId: string,
    newStatus: PetStatus,
    notes?: string,
    undoTo?: PetStatus
  ) => {
    try {
      await statusMutation.mutateAsync({ petId, status: newStatus, notes });
      toast.success(`Status changed to ${getStatusDisplay('pet', newStatus).label}`, {
        action: undoTo
          ? { label: 'Undo', onClick: () => void changeStatus(petId, undoTo) }
          : undefined,
      });
    } catch (err) {
      console.error('Failed to update pet status:', err);
      setActionError(
        planLimitMessage(err) ??
          (err instanceof Error ? err.message : 'Failed to update pet status')
      );
    }
  };

  const handleStatusChange = (petId: string, newStatus: PetStatus, notes?: string) => {
    const previous = pets.find(pet => pet.pet_id === petId)?.status;
    return changeStatus(petId, newStatus, notes, previous);
  };

  const handlePetSaved = () => {
    closePetForm();
  };

  const handleEditPet = (pet: Pet) => {
    setEditingPet(pet);
  };

  const handleDeletePet = async (petId: string, reason?: string) => {
    try {
      const name = pets.find(pet => pet.pet_id === petId)?.name;
      await deleteMutation.mutateAsync({ petId, reason });
      // Clear any previous errors
      setActionError(null);
      toast.success(name ? `${name} deleted` : 'Pet deleted');
    } catch (err) {
      console.error('Failed to delete pet:', err);
      setActionError(err instanceof Error ? err.message : 'Failed to delete pet');
    }
  };

  const handleToggleSelectPet = (petId: string) => {
    setSelectedPetIds(prev => {
      const next = new Set(prev);
      if (next.has(petId)) {
        next.delete(petId);
      } else {
        next.add(petId);
      }
      return next;
    });
    // A fresh selection invalidates any previous bulk-result banner.
    setBulkResult(null);
  };

  const handleClearSelection = () => {
    setSelectedPetIds(new Set());
    setBulkResult(null);
  };

  const handleToggleSelecting = () => {
    if (selecting) {
      handleClearSelection();
    }
    setSelecting(!selecting);
  };

  const handleBulkAction = async (action: PetBulkAction) => {
    const ids = Array.from(selectedPetIds);
    if (ids.length === 0) {
      return;
    }
    try {
      const result = await bulkMutation.mutateAsync({ ids, action });
      setBulkResult({ successCount: result.successCount, failedCount: result.failedCount });
      setSelectedPetIds(new Set());
      if (result.failedCount === 0) {
        toast.success(`Bulk action applied to ${result.successCount} pets`);
      } else {
        toast.info(`Bulk action: ${result.successCount} succeeded, ${result.failedCount} failed`);
      }
    } catch (err) {
      console.error('Bulk action failed:', err);
      const message = err instanceof Error ? err.message : 'Bulk action failed';
      toast.error(message);
    }
  };

  const handlePageChange = (page: number) => {
    setSearchParams(
      prev => {
        const next = new URLSearchParams(prev);
        if (page > 1) {
          next.set('page', String(page));
        } else {
          next.delete('page');
        }
        return next;
      },
      { replace: true }
    );
  };

  if (petsQuery.isLoading) {
    return (
      <Container className={pageStack}>
        <PageHeader className={pageHeaderCard} title="Pets" />
        <PetListSkeleton />
      </Container>
    );
  }

  if (error && pets.length === 0) {
    return (
      <Container className={pageStack}>
        <ErrorState
          title="Error Loading Pets"
          message={error}
          onRetry={() => {
            setActionError(null);
            petsQuery.refetch();
          }}
        />
      </Container>
    );
  }

  const visibleError = error !== dismissedError ? error : null;

  const resultCountBlock = petsQuery.data ? (
    <p className={styles.resultCount} role="status">
      {totalPets === 1 ? '1 pet found' : `${totalPets} pets found`}
    </p>
  ) : null;

  const statsBlock = stats ? (
    <div className={styles.statsContainer}>
      <MetricCard label="Total Pets" value={stats.total} />
      <MetricCard label="Available" value={stats.available} />
      <MetricCard label="Pending" value={stats.pending} />
      <MetricCard label="Adopted" value={stats.adopted} />
      <MetricCard label="On Hold" value={stats.onHold} />
    </div>
  ) : null;

  const statusFilterBlock = (
    <div className={styles.statusFilterSection}>
      <PetStatusFilter
        activeStatus={statusFilter === 'all' ? '' : statusFilter}
        statusCounts={
          stats
            ? {
                available: stats.available,
                pending: stats.pending,
                adopted: stats.adopted,
                foster: stats.foster,
                medical_hold: stats.medicalHold,
                behavioral_hold: stats.behavioralHold,
                not_available: stats.notAvailable,
              }
            : {}
        }
        onStatusChange={status => {
          setFilterParam('status', status);
        }}
      />
    </div>
  );

  const advancedFiltersBlock = (
    <div className={styles.advancedFiltersSection}>
      <PetFilters
        filters={{
          search: searchFilter,
          type: typeFilter,
          status: statusFilter === 'all' ? '' : statusFilter,
          size: sizeFilter,
          breed: breedFilter,
          ageGroup: ageGroupFilter,
          gender: genderFilter,
        }}
        onFilterChange={(key, value) => {
          setFilterParam(key, value);
        }}
        onClearFilters={() => {
          setSearchParams(
            prev => {
              const next = new URLSearchParams(prev);
              // Keep petId if it was the original deep-link param
              const keepKeys = new Set(['petId']);
              for (const key of [...next.keys()]) {
                if (!keepKeys.has(key)) {
                  next.delete(key);
                }
              }
              return next;
            },
            { replace: true }
          );
        }}
      />
    </div>
  );

  return (
    <Container className={pageStack}>
      <div className={pageStack}>
        <PageHeader
          className={pageHeaderCard}
          title="Pets"
          description="Add and update your pets, their health records and adoption status."
          actions={
            isPhone ? (
              // Adding a pet is the one thing a volunteer does on a phone; CSV import is a
              // desktop-sized job, so it sits in a menu instead of competing with it.
              <div className={styles.headerActions}>
                <Button variant="primary" onClick={() => setShowAddModal(true)}>
                  Add New Pet
                </Button>
                <DropdownMenu
                  triggerLabel="More actions"
                  trigger={<Button variant="outline">More actions</Button>}
                  align="end"
                  items={[
                    {
                      label: selecting ? 'Done selecting' : 'Select pets',
                      onClick: handleToggleSelecting,
                      disabled: !selecting && pets.length === 0,
                    },
                    {
                      label: 'Import CSV',
                      onClick: () => setShowCsvImport(true),
                      disabled: !rescueId,
                    },
                  ]}
                />
              </div>
            ) : (
              <div className={styles.headerActions}>
                <Button
                  variant="outline"
                  onClick={() => setShowCsvImport(true)}
                  disabled={!rescueId}
                >
                  Import CSV
                </Button>
                <Button variant="primary" onClick={() => setShowAddModal(true)}>
                  Add New Pet
                </Button>
              </div>
            )
          }
        />

        {petLimitReached && (
          <UpgradePrompt title="You have reached your plan's pet limit">
            You cannot add or re-list pets until you upgrade your plan, or mark a pet as adopted or
            not available.
          </UpgradePrompt>
        )}

        {/* On a phone the search comes first and the counts go below it: the counts alone are
            ~1000px of scrolling before the search box otherwise. */}
        {!isPhone && statsBlock}

        {/* Filters */}
        <div className={styles.filtersContainer}>
          {isPhone ? (
            <>
              {advancedFiltersBlock}
              {statusFilterBlock}
            </>
          ) : (
            <>
              {statusFilterBlock}
              {advancedFiltersBlock}
            </>
          )}
        </div>

        {isPhone && resultCountBlock}

        {isPhone && statsBlock}

        {/* Error Message */}
        {visibleError && (
          <Alert
            variant="error"
            closable
            onClose={() => {
              setActionError(null);
              setDismissedError(visibleError);
            }}
          >
            {visibleError}
          </Alert>
        )}

        {/* Bulk action bar (ADS-646) — only renders while a selection is active. */}
        <PetBulkActionBar
          selectedCount={selectedPetIds.size}
          onClearSelection={handleClearSelection}
          onBulkAction={handleBulkAction}
          busy={bulkMutation.isPending}
          resultSummary={bulkResult}
        />

        {!isPhone && resultCountBlock}

        {/* Pet Grid */}
        <div className={styles.mainContent}>
          <PetGrid
            pets={pets}
            loading={loading}
            onStatusChange={handleStatusChange}
            onEditPet={handleEditPet}
            onDeletePet={handleDeletePet}
            selectedPetIds={selectedPetIds}
            onToggleSelectPet={showSelection ? handleToggleSelectPet : undefined}
            onOpenCsvImport={rescueId ? () => setShowCsvImport(true) : undefined}
            onAddPet={() => setShowAddModal(true)}
            filtersActive={Boolean(
              searchFilter ||
              typeFilter ||
              sizeFilter ||
              breedFilter ||
              ageGroupFilter ||
              genderFilter ||
              statusFilter !== 'all'
            )}
            pagination={{
              currentPage,
              totalPages,
              hasNext,
              hasPrev,
              onPageChange: handlePageChange,
            }}
          />
        </div>
      </div>

      {/* CSV Import Modal (ADS-133) */}
      {showCsvImport && rescueId && (
        <PetCsvImportModal
          isOpen={showCsvImport}
          rescueId={rescueId}
          onClose={() => setShowCsvImport(false)}
          onImported={refreshPets}
        />
      )}

      {/* Add/Edit Pet Modal */}
      {(showAddModal || petInForm) && (
        <PetFormModal
          isOpen={showAddModal || !!petInForm}
          pet={petInForm || undefined}
          onClose={closePetForm}
          onSubmit={async data => {
            try {
              await saveMutation.mutateAsync(data);
              handlePetSaved();
              // ADS-125
              toast.success('Pet saved');
            } catch (saveError) {
              console.error('Error saving pet:', saveError);
              throw saveError;
            }
          }}
        />
      )}
    </Container>
  );
};

export default PetManagement;
