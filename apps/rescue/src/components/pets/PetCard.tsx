import React, { useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  CheckboxInput,
  FormField,
  Modal,
  ProgressiveImage,
  SelectInput,
  StatusBadge,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { getStatusDisplay } from '@adopt-dont-shop/lib.types';
import { formatAge, Pet, PetStatus } from '@adopt-dont-shop/lib.pets';
import { formatCurrency, formatRelativeDate, resolveFileUrl } from '@adopt-dont-shop/lib.utils';
import * as styles from './PetCard.css';

// Pet schema fields are optional because different API responses return
// different subsets (lib.pets/src/schemas.ts:55-57). Treat absent
// status / age / created_at as "Unknown" rather than crashing the card.
const UNKNOWN_STATUS = 'unknown';

interface PetCardProps {
  pet: Pet;
  onStatusChange: (petId: string, status: PetStatus, notes?: string) => void;
  onEdit: (pet: Pet) => void;
  onDelete: (petId: string, reason?: string) => Promise<void>;
  // ADS-646: bulk selection. Optional so the card stays usable in any
  // context that doesn't need multi-select.
  selected?: boolean;
  onToggleSelect?: (petId: string) => void;
}

// ADS-646: inline status edit. The primary lifecycle statuses are
// surfaced as a quick-edit dropdown directly on the card so staff can
// switch a pet's status without opening a modal. The rarer transitional
// statuses (foster, medical_care, etc.) still live on the full Edit modal.
const INLINE_STATUS_OPTIONS: { value: PetStatus; label: string }[] = [
  { value: 'available' as PetStatus, label: 'Available' },
  { value: 'pending' as PetStatus, label: 'Pending' },
  { value: 'adopted' as PetStatus, label: 'Adopted' },
  { value: 'medical_hold' as PetStatus, label: 'Medical Hold' },
  { value: 'behavioral_hold' as PetStatus, label: 'Behavioural Hold' },
];

const PetCard: React.FC<PetCardProps> = ({
  pet,
  onStatusChange,
  onEdit,
  onDelete,
  selected = false,
  onToggleSelect,
}) => {
  'use memo';
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const [showAdoptedModal, setShowAdoptedModal] = useState(false);

  const handleInlineStatusChange = (next: PetStatus) => {
    if (next === pet.status) {
      return;
    }
    // One mis-tap on a phone must not mark a pet adopted: ask first.
    if (next === 'adopted') {
      setShowAdoptedModal(true);
      return;
    }
    onStatusChange(pet.pet_id, next);
  };

  const confirmAdopted = () => {
    setShowAdoptedModal(false);
    onStatusChange(pet.pet_id, 'adopted' as PetStatus);
  };

  const handleEdit = () => {
    onEdit(pet);
  };

  const handleDelete = () => {
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    setIsDeleting(true);
    try {
      await onDelete(pet.pet_id, deleteReason || undefined);
      setShowDeleteModal(false);
      setDeleteReason('');
    } catch (error) {
      console.error('Delete failed:', error);
    } finally {
      setIsDeleting(false);
    }
  };

  const cancelDelete = () => {
    setShowDeleteModal(false);
    setDeleteReason('');
  };

  const primaryImage = pet.images?.find(img => img.is_primary) || pet.images?.[0];
  // ADS-1343: resolve through the same http(s)-only / same-origin guard the
  // client app uses, rather than passing a stored URL straight to <img src>.
  const primaryImageUrl = resolveFileUrl(primaryImage?.url);

  return (
    <>
      <Card className={styles.styledCard}>
        {onToggleSelect && (
          // ADS-646: bulk-select checkbox overlay. Only renders when the
          // grid is in selection mode (parent passes onToggleSelect).
          <div className={styles.selectCheckboxLabel}>
            <CheckboxInput
              checked={selected}
              onChange={() => onToggleSelect(pet.pet_id)}
              aria-label={`Select ${pet.name} for bulk action`}
            />
          </div>
        )}
        <div className={styles.petImageContainer}>
          {primaryImageUrl ? (
            <ProgressiveImage
              src={primaryImageUrl}
              alt={pet.name}
              errorFallback={<div className={styles.placeholderImage}>🐾</div>}
            />
          ) : (
            <div className={styles.placeholderImage}>🐾</div>
          )}
          <div className={styles.statusBadgeContainer}>
            {pet.status === 'foster' ? (
              // ADS-644: link the foster badge to the foster page filtered to
              // this pet so staff can jump to the placement from the pet card.
              <Link
                to={`/foster?petId=${pet.pet_id}`}
                aria-label={`View foster placement for ${pet.name}`}
                className={styles.statusLink}
              >
                <StatusBadge kind="pet" status="foster" />
              </Link>
            ) : (
              <StatusBadge kind="pet" status={pet.status ?? UNKNOWN_STATUS} />
            )}
          </div>
        </div>

        <div className={styles.petContent}>
          <div className={styles.petHeader}>
            <h3>{pet.name}</h3>
            <p className="pet-info">
              {pet.breed} • {formatAge(pet.age_years, pet.age_months)} • {pet.gender}
            </p>
          </div>

          <div className={styles.petDetails}>
            <div className="detail-item">
              <span className="label">Type:</span>
              <span className="value">{pet.type}</span>
            </div>
            <div className="detail-item">
              <span className="label">Size:</span>
              <span className="value">{pet.size}</span>
            </div>
            <div className="detail-item">
              <span className="label">Fee:</span>
              <span className="value">{formatCurrency(Number(pet.adoption_fee ?? 0))}</span>
            </div>
            <div className="detail-item">
              <span className="label">Added:</span>
              <span className="value">
                {pet.created_at
                  ? `${formatRelativeDate(new Date(pet.created_at)).replace(' ago', '')} ago`
                  : 'Unknown'}
              </span>
            </div>
          </div>

          {pet.short_description && (
            <div className={styles.petDescription}>
              <p>{pet.short_description}</p>
            </div>
          )}

          <div className={styles.petActions}>
            <Button variant="outline" size="sm" onClick={handleEdit}>
              Edit
            </Button>
            <div className={styles.inlineStatusLabel}>
              <label className={styles.inlineStatusSrOnly} htmlFor={`inline-status-${pet.pet_id}`}>
                Change status for {pet.name}
              </label>
              <SelectInput
                size="sm"
                data-testid={`inline-status-${pet.pet_id}`}
                options={[
                  ...(INLINE_STATUS_OPTIONS.some(o => o.value === pet.status)
                    ? []
                    : [
                        {
                          value: '',
                          label: getStatusDisplay('pet', pet.status ?? UNKNOWN_STATUS).label,
                          disabled: true,
                        },
                      ]),
                  ...INLINE_STATUS_OPTIONS.map(opt => ({ value: opt.value, label: opt.label })),
                ]}
                value={
                  INLINE_STATUS_OPTIONS.some(o => o.value === pet.status)
                    ? (pet.status as string)
                    : ''
                }
                onChange={next =>
                  handleInlineStatusChange((typeof next === 'string' ? next : '') as PetStatus)
                }
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDelete}
              disabled={isDeleting}
              className={styles.dangerText}
            >
              {isDeleting ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        </div>
      </Card>

      <Modal
        isOpen={showDeleteModal}
        onClose={cancelDelete}
        title={`Delete Pet: ${pet.name}`}
        size="sm"
        closeOnEscape={!isDeleting}
        closeOnOverlayClick={!isDeleting}
      >
        <p className={styles.deleteWarning}>
          Are you sure you want to delete this pet? This action cannot be undone.
        </p>

        <FormField label="Reason for deletion (optional):" htmlFor="delete-reason">
          <TextArea
            id="delete-reason"
            value={deleteReason}
            onChange={e => setDeleteReason(e.target.value)}
            placeholder="e.g., Pet was adopted, medical issues, etc."
            rows={3}
          />
        </FormField>

        <div className={styles.modalActions}>
          <Button variant="outline" onClick={cancelDelete} disabled={isDeleting}>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirmDelete} disabled={isDeleting}>
            {isDeleting ? 'Deleting...' : 'Delete Pet'}
          </Button>
        </div>
      </Modal>

      <Modal
        isOpen={showAdoptedModal}
        onClose={() => setShowAdoptedModal(false)}
        title={`Mark ${pet.name} as adopted?`}
        size="sm"
      >
        <p className={styles.deleteWarning}>This removes the pet from the available list.</p>
        <div className={styles.modalActions}>
          <Button variant="outline" onClick={() => setShowAdoptedModal(false)}>
            Cancel
          </Button>
          <Button onClick={confirmAdopted}>Mark as adopted</Button>
        </div>
      </Modal>
    </>
  );
};

export default PetCard;
