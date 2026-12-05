import React from 'react';
import {
  Avatar,
  EntityInspector,
  type EntityInspectorTab,
  Spinner,
  StatusBadge,
} from '@adopt-dont-shop/lib.components';
import { formatDateTime, formatDisplayDate } from '@adopt-dont-shop/lib.utils';
import { Archive, Calendar, Clock, House, Package, Star, Tag } from 'lucide-react';
import type { AdminPet } from '@/services/petService';
import { useEntityActivity } from '../../hooks';
import { humanise } from '../../utils/humanise';
import * as styles from './PetDetailPanel.css';

type PetDetailPanelProps = {
  pet: AdminPet;
  onClose: () => void;
};

const formatDate = (value?: string) => {
  if (!value) {
    return '—';
  }
  return formatDisplayDate(value, { includeTime: true });
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
  available: 'Available',
  adopted: 'Adopted',
  foster: 'Foster',
};

const getStatusBadge = (status: string, archived: boolean): React.ReactElement =>
  archived ? (
    <StatusBadge variant='neutral' label='Archived' />
  ) : (
    <StatusBadge kind='pet' status={status} label={STATUS_LABELS[status] ?? 'Unavailable'} />
  );

// ── Overview Tab ──────────────────────────────────────────────────

const DetailField: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: string | null | undefined;
  emptyText?: string;
}> = ({ icon, label, value, emptyText = 'Not provided' }) => (
  <div className={styles.detailItem}>
    <div className={styles.detailLabel}>
      {icon}
      {label}
    </div>
    <div className={styles.detailValue}>
      {value ? value : <span className={styles.emptyValue}>{emptyText}</span>}
    </div>
  </div>
);

const OverviewTab: React.FC<{ pet: AdminPet }> = ({ pet }) => (
  <div className={styles.detailGrid}>
    <DetailField icon={<Tag size='1em' />} label='ID' value={pet.petId} />
    <DetailField icon={<Package size='1em' />} label='Type' value={humanise(pet.type)} />
    <DetailField icon={<Package size='1em' />} label='Breed' value={pet.breed} />
    <DetailField icon={<Tag size='1em' />} label='Status' value={pet.status} />
    <DetailField
      icon={<Archive size='1em' />}
      label='Archived'
      value={pet.archived ? 'Yes' : 'No'}
    />
    <DetailField icon={<Star size='1em' />} label='Featured' value={pet.featured ? 'Yes' : 'No'} />
    <DetailField
      icon={<House size='1em' />}
      label='Rescue'
      value={pet.rescueName ?? pet.rescueId}
    />
    <DetailField icon={<Calendar size='1em' />} label='Created' value={formatDate(pet.createdAt)} />
    <DetailField icon={<Clock size='1em' />} label='Updated' value={formatDate(pet.updatedAt)} />
  </div>
);

// ── Activity Tab ──────────────────────────────────────────────────

const ActivityTab: React.FC<{ petId: string }> = ({ petId }) => {
  const { data, isLoading, error } = useEntityActivity('pet', petId);

  if (isLoading) {
    return (
      <div className={styles.activityEmpty}>
        <Spinner size='sm' label='Loading activity' />
      </div>
    );
  }

  if (error) {
    return <div className={styles.activityEmpty}>Failed to load activity history.</div>;
  }

  const activities = data ?? [];

  if (activities.length === 0) {
    return <div className={styles.activityEmpty}>No activity recorded for this pet.</div>;
  }

  return (
    <div className={styles.activityList}>
      {activities.map(activity => (
        <div key={activity.activityId} className={styles.activityItem}>
          <div className={styles.activityDot} />
          <div className={styles.activityContent}>
            <p className={styles.activityDescription}>{activity.description}</p>
            <p className={styles.activityMeta}>
              {activity.activityType} &middot; {formatDateTime(activity.createdAt)}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
};

// ── Main Panel ────────────────────────────────────────────────────

export const PetDetailPanel: React.FC<PetDetailPanelProps> = ({ pet, onClose }) => {
  const tabs: EntityInspectorTab[] = [
    { id: 'overview', label: 'Overview', content: <OverviewTab pet={pet} /> },
    { id: 'activity', label: 'Activity', content: <ActivityTab petId={pet.petId} /> },
  ];

  return (
    <EntityInspector
      data-testid='pet-detail-panel'
      resetTabsOnKeyChange={pet.petId}
      onClose={onClose}
      closeLabel='Close pet detail'
      tabs={tabs}
      header={
        <>
          <Avatar fallbackIcon={<Package size='1em' />} size='lg' shape='square' />
          <div className={styles.headerInfo}>
            <h3 className={styles.headerName}>{pet.name}</h3>
            <p className={styles.headerSubtitle}>
              {humanise(pet.type)} &middot; {pet.breed}
            </p>
          </div>
          <div className={styles.headerBadges}>{getStatusBadge(pet.status, pet.archived)}</div>
        </>
      }
    />
  );
};
