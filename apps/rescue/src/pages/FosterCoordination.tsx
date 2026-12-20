import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { fosterService, type FosterPlacement } from '../services/fosterService';
import { petService } from '../services/libraryServices';
import { useStaff } from '../hooks/useStaff';
import type { Pet } from '@adopt-dont-shop/lib.pets';
import { useMyRescueId } from '../hooks/useMyRescueId';
import {
  Alert,
  Button,
  FormField,
  Input,
  Modal,
  PageHeader,
  SelectInput,
  TextArea,
  toast,
  useConfirm,
  ConfirmDialog,
  SkeletonCard,
  DataTable,
  Tabs,
  ErrorState,
  type DataTableColumn,
} from '@adopt-dont-shop/lib.components';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PageSection from '../components/shared/PageSection';
import RecruitmentApplicationsPanel from '../components/foster/RecruitmentApplicationsPanel';
import FindFosterModal from '../components/foster/FindFosterModal';
import FosterRequestsPanel from '../components/foster/FosterRequestsPanel';
import type { FosterRequest } from '../services/fosterRequestService';
import * as styles from './FosterCoordination.css';

type StatusFilter = 'all' | 'active' | 'completed';
const DEFAULT_STATUS_FILTER: StatusFilter = 'active';
const END_OUTCOME_OPTIONS = [
  { value: 'return_to_rescue', label: 'Returned to rescue' },
  { value: 'adopted_by_foster', label: 'Adopted by foster' },
  { value: 'cancelled', label: 'Cancelled' },
];

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'all', label: 'All' },
];
const isStatusFilter = (value: string | string[]): value is StatusFilter =>
  STATUS_OPTIONS.some(option => option.value === value);

type FosterTab = 'placements' | 'requests' | 'applications';
const isFosterTab = (value: string): value is FosterTab =>
  value === 'placements' || value === 'requests' || value === 'applications';

const NO_PLACEMENTS: FosterPlacement[] = [];
const NO_PETS: Pet[] = [];
// Fetch every page the API reports, at the gateway's maximum page size, in small batches so a
// large rescue does not fire dozens of parallel requests. The cap is a safety net (10,000 pets).
const PET_PAGE_SIZE = 100;
const MAX_PET_PAGES = 100;
const PET_PAGE_BATCH_SIZE = 5;

// Errors propagate so the query exposes a failed state instead of an empty list.
const loadAllPets = async (rescueId: string): Promise<Pet[]> => {
  const first = await petService.getPetsByRescue(rescueId, 1, PET_PAGE_SIZE);
  const lastPage = Math.min(first.pagination.totalPages, MAX_PET_PAGES);
  const remainingPages = Array.from({ length: Math.max(lastPage - 1, 0) }, (_, i) => i + 2);
  const batches = Array.from(
    { length: Math.ceil(remainingPages.length / PET_PAGE_BATCH_SIZE) },
    (_, i) => remainingPages.slice(i * PET_PAGE_BATCH_SIZE, (i + 1) * PET_PAGE_BATCH_SIZE)
  );
  const loaded = await batches.reduce<Promise<Pet[]>>(async (acc, batch) => {
    const soFar = await acc;
    const pages = await Promise.all(
      batch.map(page => petService.getPetsByRescue(rescueId, page, PET_PAGE_SIZE))
    );
    return [...soFar, ...pages.flatMap(page => page.data)];
  }, Promise.resolve(first.data));
  return loaded;
};

const FosterCoordination: React.FC = () => {
  const rescueId = useMyRescueId();
  const queryClient = useQueryClient();
  const { confirm, confirmProps } = useConfirm();
  // ADS-644: cross-linking. When deep-linked from a pet card we scope the
  // placement list to that pet so the user lands on the relevant placement.
  const [searchParams] = useSearchParams();
  const petIdFilter = searchParams.get('petId');

  const [actionError, setActionError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(DEFAULT_STATUS_FILTER);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ petId: '', fosterUserId: '', startDate: '', notes: '' });
  const [endingId, setEndingId] = useState<string | null>(null);
  const [endForm, setEndForm] = useState<{
    outcome: 'return_to_rescue' | 'adopted_by_foster' | 'cancelled';
    notes: string;
  }>({
    outcome: 'return_to_rescue',
    notes: '',
  });
  const [petSearch, setPetSearch] = useState('');
  const [activeTab, setActiveTab] = useState<FosterTab>('placements');
  const [showFind, setShowFind] = useState(false);

  const placementsQuery = useQuery({
    queryKey: ['foster', 'placements', statusFilter],
    queryFn: () => fosterService.list(statusFilter === 'all' ? {} : { status: statusFilter }),
    staleTime: 0,
  });
  const placements = placementsQuery.data ?? NO_PLACEMENTS;
  const loading = placementsQuery.isLoading;
  const queryError = placementsQuery.error
    ? placementsQuery.error instanceof Error
      ? placementsQuery.error.message
      : 'Failed to load placements'
    : null;
  const error = actionError ?? queryError;

  // Pickers load once we know the rescue.
  const petsQuery = useQuery({
    queryKey: ['foster', 'pets', rescueId],
    queryFn: () => loadAllPets(rescueId ?? ''),
    enabled: rescueId !== null,
  });
  const pets = petsQuery.data ?? NO_PETS;
  const petsLoadError = petsQuery.isError
    ? petsQuery.error instanceof Error
      ? petsQuery.error.message
      : 'Please try again.'
    : null;
  const retryPets = () => {
    petsQuery.refetch();
  };
  const { staff } = useStaff();

  const invalidatePlacements = () =>
    queryClient.invalidateQueries({ queryKey: ['foster', 'placements'] });
  const createMutation = useMutation({
    mutationFn: (payload: Parameters<typeof fosterService.create>[0]) =>
      fosterService.create(payload),
    onSuccess: invalidatePlacements,
    // Failures show in the page's own error banner.
    onError: () => undefined,
  });
  const endMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Parameters<typeof fosterService.end>[1];
    }) => fosterService.end(id, payload),
    onSuccess: invalidatePlacements,
    onError: () => undefined,
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescueId) {
      setActionError('Your account is not associated with a rescue.');
      return;
    }
    try {
      setActionError(null);
      await createMutation.mutateAsync({
        petId: form.petId.trim(),
        fosterUserId: form.fosterUserId.trim(),
        rescueId,
        startDate: new Date(form.startDate).toISOString(),
        notes: form.notes.trim() || undefined,
      });
      toast.success('Foster placement created');
      setShowCreate(false);
      setForm({ petId: '', fosterUserId: '', startDate: '', notes: '' });
      setPetSearch('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create placement');
    }
  };

  const handleEnd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!endingId) {
      return;
    }
    const confirmed = await confirm({
      title: 'End foster placement?',
      message:
        'The placement will be marked as ended and the pet status updated. This cannot be undone from this page.',
      confirmText: 'End placement',
      cancelText: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }
    try {
      setActionError(null);
      await endMutation.mutateAsync({
        id: endingId,
        payload: { outcome: endForm.outcome, notes: endForm.notes.trim() || undefined },
      });
      toast.success('Foster placement ended');
      setEndingId(null);
      setEndForm({ outcome: 'return_to_rescue', notes: '' });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to end placement');
    }
  };

  const petLabel = (id: string): string => {
    const match = pets.find(p => p.pet_id === id);
    return match ? `${match.name} (${match.breed ?? 'unknown breed'})` : id;
  };

  // ADS-644: scope the visible placements to a single pet when the page is
  // opened via /foster?petId=... from a pet card or application detail.
  const visiblePlacements = useMemo(
    () => (petIdFilter ? placements.filter(p => p.petId === petIdFilter) : placements),
    [placements, petIdFilter]
  );

  const filteredPets = useMemo(() => {
    if (!petSearch.trim()) {
      return pets;
    }
    const q = petSearch.toLowerCase();
    return pets.filter(
      p => p.name?.toLowerCase().includes(q) || p.breed?.toLowerCase().includes(q)
    );
  }, [pets, petSearch]);

  const staffLabel = (id: string): string => {
    const match = staff.find(s => s.userId === id);
    return match ? `${match.firstName} ${match.lastName} <${match.email}>` : id;
  };

  const staffName = (id: string): string => {
    const match = staff.find(s => s.userId === id);
    return match ? `${match.firstName} ${match.lastName}` : id;
  };
  const staffEmail = (id: string): string => staff.find(s => s.userId === id)?.email ?? '';
  const knownPersonName = (id: string): string | undefined => {
    const match = staff.find(s => s.userId === id);
    return match ? `${match.firstName} ${match.lastName}` : undefined;
  };
  const requestPetName = (id: string): string => pets.find(p => p.pet_id === id)?.name ?? 'a pet';

  const handleRequestSent = (request: FosterRequest) => {
    toast.success(
      request.recipientCount === 1
        ? 'Request sent to 1 foster'
        : `Request sent to ${request.recipientCount} fosters`
    );
    setShowFind(false);
    setActiveTab('requests');
  };

  const placementColumns: DataTableColumn[] = [
    { key: 'pet', label: 'Pet' },
    {
      key: 'foster',
      label: 'Foster carer',
      // Name, then the email on its own line that may wrap, so a long address
      // does not stretch the column on a phone.
      render: (_value, row) => (
        <div>
          {String(row.fosterName)}
          {row.fosterEmail ? (
            <span className={styles.fosterEmail}>{String(row.fosterEmail)}</span>
          ) : null}
        </div>
      ),
    },
    { key: 'start', label: 'Start' },
    { key: 'end', label: 'End' },
    { key: 'status', label: 'Status' },
    {
      // ADS-644: cross-links so a placement row points at the pet card and
      // the active applications for that pet.
      key: 'links',
      label: 'Links',
      sortable: false,
      render: (_value, row) => (
        <>
          <Link className={styles.rowLink} to={`/pets/${String(row.petId)}`}>
            View pet
          </Link>
          {' · '}
          <Link className={styles.rowLink} to={`/applications?petId=${String(row.petId)}`}>
            Applications
          </Link>
        </>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      sortable: false,
      render: (_value, row) =>
        row.status === 'active' ? (
          <Button variant="outline" size="sm" onClick={() => setEndingId(String(row.placementId))}>
            End placement
          </Button>
        ) : null,
    },
  ];

  const placementRows = visiblePlacements.map(p => ({
    pet: petLabel(p.petId),
    foster: staffLabel(p.fosterUserId),
    fosterName: staffName(p.fosterUserId),
    fosterEmail: staffEmail(p.fosterUserId),
    start: formatDate(p.startDate),
    end: p.endDate ? formatDate(p.endDate) : '—',
    status: p.status,
    petId: p.petId,
    placementId: p.placementId,
  }));

  return (
    <div className={pageStack}>
      <PageHeader
        className={pageHeaderCard}
        title="Foster"
        description="Manage foster placements, find fosters for pets and review foster and volunteer applications for your rescue."
        actions={
          <>
            <Button variant="outline" onClick={() => setShowFind(true)}>
              Find a foster
            </Button>
            <Button onClick={() => setShowCreate(true)}>New foster placement</Button>
          </>
        }
      />

      {error && <Alert variant="error">{error}</Alert>}
      {petsLoadError && !showCreate && (
        <ErrorState
          size="sm"
          title="Unable to load pets"
          message={`Pet names may show as ids until this is resolved. ${petsLoadError}`}
          onRetry={retryPets}
        />
      )}

      <Tabs
        aria-label="Foster sections"
        value={activeTab}
        onChange={id => isFosterTab(id) && setActiveTab(id)}
        tabs={[
          {
            id: 'placements',
            label: 'Placements',
            content: (
              <div className={pageStack}>
                <PageSection
                  title="Filter placements"
                  description="Choose which placements to show."
                >
                  <div className={styles.filtersGrid}>
                    <SelectInput
                      label="Status"
                      value={statusFilter}
                      onChange={value =>
                        setStatusFilter(isStatusFilter(value) ? value : DEFAULT_STATUS_FILTER)
                      }
                      options={STATUS_OPTIONS}
                      fullWidth
                    />
                  </div>
                </PageSection>

                <PageSection
                  title="Foster placements"
                  description="Who is fostering which pet, and for how long."
                >
                  {loading ? (
                    <div className={styles.skeletonStack}>
                      {Array.from({ length: 3 }, (_, i) => (
                        <SkeletonCard key={i} lines={2} />
                      ))}
                    </div>
                  ) : (
                    <DataTable
                      frameless
                      title="Foster placements"
                      responsive="cards"
                      columns={placementColumns}
                      rows={placementRows}
                      emptyMessage="No foster placements found."
                    />
                  )}
                </PageSection>
              </div>
            ),
          },
          {
            id: 'requests',
            label: 'Requests',
            // Mounted only while open so the list loads when staff look at it.
            content:
              activeTab === 'requests' ? (
                <PageSection
                  title="Placement requests"
                  description="Requests sent to your fosters and their replies. Choose who to assign."
                >
                  <FosterRequestsPanel
                    rescueId={rescueId}
                    petName={requestPetName}
                    personName={knownPersonName}
                  />
                </PageSection>
              ) : null,
          },
          {
            id: 'applications',
            label: 'Applications',
            // Mounted only while open so the list loads when staff look at it.
            content:
              activeTab === 'applications' ? (
                <PageSection
                  title="Foster and volunteer applications"
                  description="People who applied to foster or volunteer for your rescue."
                >
                  <RecruitmentApplicationsPanel rescueId={rescueId} />
                </PageSection>
              ) : null,
          },
        ]}
      />

      <FindFosterModal
        isOpen={showFind}
        onClose={() => setShowFind(false)}
        rescueId={rescueId}
        pets={pets}
        initialPetId={petIdFilter ?? undefined}
        onSent={handleRequestSent}
      />

      <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="New Foster Placement">
        <form onSubmit={handleCreate} className={styles.modalForm}>
          <FormField label="Pet" htmlFor="foster-pet">
            <>
              {petsLoadError && (
                <ErrorState
                  size="sm"
                  title="Unable to load pets"
                  message={petsLoadError}
                  onRetry={retryPets}
                />
              )}
              <Input
                type="text"
                aria-label="Search pets by name or breed"
                placeholder="Search pets by name or breed..."
                value={petSearch}
                onChange={e => setPetSearch(e.target.value)}
              />
              <SelectInput
                data-testid="foster-pet"
                options={[
                  {
                    value: '',
                    label: petsQuery.isError
                      ? 'Failed to load pets'
                      : petsQuery.isPending
                        ? 'Loading pets...'
                        : pets.length === 0
                          ? 'No pets in your rescue'
                          : filteredPets.length === 0
                            ? 'No pets match your search'
                            : `Select a pet (${filteredPets.length} of ${pets.length})`,
                  },
                  ...filteredPets.map(pet => ({
                    value: pet.pet_id,
                    label: `${pet.name} ${pet.breed ? `(${pet.breed})` : ''}`,
                  })),
                ]}
                value={form.petId}
                onChange={next => setForm({ ...form, petId: typeof next === 'string' ? next : '' })}
                required
                fullWidth
              />
            </>
          </FormField>
          <FormField label="Foster carer" htmlFor="foster-user">
            <SelectInput
              data-testid="foster-user"
              options={[
                { value: '', label: '— Select a foster user —' },
                ...staff.map(member => ({
                  value: member.userId,
                  label: `${member.firstName} ${member.lastName} (${member.email})`,
                })),
              ]}
              value={form.fosterUserId}
              onChange={next =>
                setForm({ ...form, fosterUserId: typeof next === 'string' ? next : '' })
              }
              required
              fullWidth
            />
          </FormField>
          <FormField label="Start date" htmlFor="foster-start-date">
            <Input
              id="foster-start-date"
              type="date"
              value={form.startDate}
              onChange={e => setForm({ ...form, startDate: e.target.value })}
              required
              aria-required={true}
            />
          </FormField>
          <FormField label="Notes" htmlFor="foster-notes">
            <TextArea
              id="foster-notes"
              value={form.notes}
              onChange={e => setForm({ ...form, notes: e.target.value })}
            />
          </FormField>
          <div className={styles.modalActions}>
            <Button variant="outline" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit">Create</Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={endingId !== null}
        onClose={() => setEndingId(null)}
        title="End Foster Placement"
      >
        <form onSubmit={handleEnd} className={styles.modalForm}>
          <FormField label="Outcome" htmlFor="foster-end-outcome">
            <SelectInput
              data-testid="foster-end-outcome"
              options={END_OUTCOME_OPTIONS}
              value={endForm.outcome}
              onChange={next =>
                setEndForm({
                  ...endForm,
                  outcome: (typeof next === 'string' ? next : '') as typeof endForm.outcome,
                })
              }
              fullWidth
            />
          </FormField>
          <FormField label="Notes" htmlFor="foster-end-notes">
            <TextArea
              id="foster-end-notes"
              value={endForm.notes}
              onChange={e => setEndForm({ ...endForm, notes: e.target.value })}
            />
          </FormField>
          <div className={styles.modalActions}>
            <Button variant="outline" onClick={() => setEndingId(null)}>
              Cancel
            </Button>
            <Button type="submit">Confirm</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog {...confirmProps} />
    </div>
  );
};

export default FosterCoordination;
