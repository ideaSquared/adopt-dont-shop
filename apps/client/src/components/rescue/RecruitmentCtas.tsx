import React from 'react';
import { Link } from 'react-router';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import { useMyRecruitmentApplications } from '@/hooks/useRecruitmentApplications';
import type { RecruitmentApplication, RecruitmentKind } from '@/services/recruitmentService';
import {
  RECRUITMENT_FORMS_GATE,
  findLiveApplication,
  fosterAvailabilityPath,
  loginPathFor,
  recruitmentApplyPath,
} from './recruitment';
import * as styles from './RecruitmentCtas.css';

type RecruitmentCtasProps = {
  rescueId: string;
  rescueName: string;
  acceptsFosterApplications?: boolean;
  acceptsVolunteerApplications?: boolean;
};

const CTA_LABEL: Record<RecruitmentKind, string> = {
  foster: 'Apply to foster',
  volunteer: 'Apply to volunteer',
};

const statusText = (application: RecruitmentApplication): string =>
  application.status === 'approved'
    ? `Your ${application.kind} application has been approved.`
    : `You have applied to ${application.kind}. The rescue will be in touch.`;

type RecruitmentCtaListProps = {
  rescueId: string;
  rescueName: string;
  kinds: ReadonlyArray<RecruitmentKind>;
  isAuthenticated: boolean;
  applications: ReadonlyArray<RecruitmentApplication> | undefined;
};

const RecruitmentCtaList: React.FC<RecruitmentCtaListProps> = ({
  rescueId,
  rescueName,
  kinds,
  isAuthenticated,
  applications,
}) => {
  return (
    <section className={styles.section} aria-labelledby='recruitment-heading'>
      <h2 id='recruitment-heading' className={styles.heading}>
        Help {rescueName}
      </h2>
      <p className={styles.intro}>
        Can&apos;t adopt right now? You can still help by fostering or volunteering.
        {!isAuthenticated && ' You need an account to apply.'}
      </p>
      <ul className={styles.list}>
        {kinds.map(kind => {
          const live = isAuthenticated ? findLiveApplication(applications, kind) : undefined;
          if (live) {
            return (
              <li key={kind}>
                <p className={styles.status}>{statusText(live)}</p>
                {live.kind === 'foster' && live.status === 'approved' && (
                  <Link className={styles.ctaLink} to={fosterAvailabilityPath(rescueId)}>
                    Set your foster availability
                  </Link>
                )}
              </li>
            );
          }
          const applyPath = recruitmentApplyPath(rescueId, kind);
          return (
            <li key={kind}>
              <Link
                className={styles.ctaLink}
                to={isAuthenticated ? applyPath : loginPathFor(applyPath)}
              >
                {CTA_LABEL[kind]}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/**
 * "Apply to foster" / "Apply to volunteer" on a rescue's page, for each kind
 * the rescue is taking applications for. A signed-in person who already has a
 * live application of that kind sees its status instead. Signed-out visitors
 * go to sign in and come back to the form. An approved foster keeps the link to
 * their availability even after the rescue stops taking foster applications.
 */
export const RecruitmentCtas: React.FC<RecruitmentCtasProps> = ({
  rescueId,
  rescueName,
  acceptsFosterApplications = false,
  acceptsVolunteerApplications = false,
}) => {
  const { value: enabled } = useFeatureGate(RECRUITMENT_FORMS_GATE);
  const { isAuthenticated } = useAuth();
  const mine = useMyRecruitmentApplications(rescueId, enabled && isAuthenticated);
  const isApprovedFoster =
    isAuthenticated && findLiveApplication(mine.data, 'foster')?.status === 'approved';
  const kinds: RecruitmentKind[] = [
    ...(acceptsFosterApplications || isApprovedFoster ? ['foster' as const] : []),
    ...(acceptsVolunteerApplications ? ['volunteer' as const] : []),
  ];

  if (!enabled || kinds.length === 0) {
    return null;
  }
  return (
    <RecruitmentCtaList
      rescueId={rescueId}
      rescueName={rescueName}
      kinds={kinds}
      isAuthenticated={isAuthenticated}
      applications={mine.data}
    />
  );
};
