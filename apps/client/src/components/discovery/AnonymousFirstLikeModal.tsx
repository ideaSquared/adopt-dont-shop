import React from 'react';
import { Modal } from '@adopt-dont-shop/lib.components';
import { Link } from 'react-router';
import * as styles from './AnonymousFirstLikeModal.css';

export type AnonymousFirstLikeModalProps = {
  petId: string;
  petName: string;
  petImage?: string;
  onDismiss: () => void;
  onCtaClick: () => void;
};

/**
 * ADS-626: shown exactly once per browser session when an anonymous
 * user issues their first "like". The CTA deep-links to /register
 * with a petId query so the registration flow can redirect back to
 * /pets/:id on completion. Dismiss is a no-op against ADS-625's
 * swipe-budget — that counter is decremented in DiscoveryPage's
 * handler, not here.
 */
export const AnonymousFirstLikeModal: React.FC<AnonymousFirstLikeModalProps> = ({
  petId,
  petName,
  petImage,
  onDismiss,
  onCtaClick,
}) => {
  return (
    <Modal isOpen onClose={onDismiss} size='sm' title={`You liked ${petName}`}>
      <div className={styles.body}>
        {petImage && <img src={petImage} alt={petName} className={styles.image} />}
        <p className={styles.subtitle}>Create a free account to save your likes and apply.</p>
        <Link
          to={`/register?petId=${encodeURIComponent(petId)}`}
          className={styles.cta}
          onClick={onCtaClick}
        >
          Sign up to apply
        </Link>
      </div>
    </Modal>
  );
};

export const ANON_FIRST_LIKE_FIRED_KEY = 'anon_first_like.fired';
