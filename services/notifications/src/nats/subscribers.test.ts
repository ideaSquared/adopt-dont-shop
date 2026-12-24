import type { NatsConnection } from 'nats';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { UserId } from '@adopt-dont-shop/lib.types';
import { AuthV1, NotificationsV1 } from '@adopt-dont-shop/proto';

import { createNotification } from '../grpc/handlers.js';

import {
  buildApplicationAdoptedCreate,
  buildApplicationApprovedCreate,
  buildApplicationCheckInDueCreate,
  buildApplicationCheckInStrugglingCreate,
  buildApplicationHomeVisitCompletedCreate,
  buildApplicationHomeVisitScheduledCreate,
  buildApplicationRejectedCreate,
  buildApplicationReferenceRequestExpiredCreate,
  buildApplicationStaffNudgeDueCreate,
  buildApplicationSubmittedCreate,
  buildApplicationWaitlistInvitedCreate,
  buildAuthAccountDeletionRequestedCreate,
  buildAuthRescueRegistrationAttemptedCreate,
  buildAuthRoleAssignedCreate,
  buildAuthUserLoggedInCreate,
  buildChatMessageReceivedCreate,
  buildFosterRequestFilledCreate,
  buildFosterRequestSentCreate,
  buildPetStatusChangedCreate,
  buildRecruitmentApplicationDecidedCreate,
  buildRecruitmentApplicationSubmittedCreate,
  buildRescueRejectedCreate,
  buildRescueVerifiedCreate,
  registerSubscribers,
} from './subscribers.js';

// createNotification is mocked so the wiring tests can assert exactly what
// dedup options each subscriber threads through, without standing up a DB.
// The translation + registration tests below never deliver a message, so
// the real handler is never needed there.
vi.mock('../grpc/handlers.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../grpc/handlers.js')>();
  return { ...actual, createNotification: vi.fn(async () => ({ notification: undefined })) };
});

// --- Translation tests (pure functions) ----------------------------

describe('event → CreateNotificationRequest translation', () => {
  describe('buildApplicationSubmittedCreate', () => {
    it('targets the adopter with an in-app application_status notification at NORMAL priority', () => {
      const req = buildApplicationSubmittedCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        petId: 'pet-1',
        rescueId: 'res-1',
        submittedAt: '2026-06-01T10:00:00Z',
      });

      expect(req.userId).toBe('usr-a');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(req.title).toMatch(/received/i);
      expect(req.message).toMatch(/business days/i);
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION
      );
      expect(req.relatedEntityId).toBe('app-1');

      // data_json contains the IDs the SPA needs to deep-link
      const data = JSON.parse(req.dataJson) as Record<string, string>;
      expect(data).toEqual({
        applicationId: 'app-1',
        petId: 'pet-1',
        rescueId: 'res-1',
      });
    });
  });

  describe('buildApplicationApprovedCreate', () => {
    it('bumps priority to HIGH so the SPA pinger surfaces the approval prominently', () => {
      const req = buildApplicationApprovedCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        petId: 'pet-1',
        rescueId: 'res-1',
        approvedAt: '2026-06-02T10:00:00Z',
      });

      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_ADOPTION_APPROVED);
      expect(req.title).toMatch(/approved/i);
    });
  });

  describe('buildApplicationRejectedCreate', () => {
    it('uses the rejected type at NORMAL priority and surfaces the reason when present', () => {
      const req = buildApplicationRejectedCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        petId: 'pet-1',
        rescueId: 'res-1',
        rejectedAt: '2026-06-03T10:00:00Z',
        reason: 'previous owner returned the pet',
      });

      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_ADOPTION_REJECTED);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(req.message).toContain('previous owner returned the pet');
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data.reason).toBe('previous owner returned the pet');
    });

    it('falls back to a generic body when no reason is supplied', () => {
      const req = buildApplicationRejectedCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        petId: 'pet-1',
        rescueId: 'res-1',
        rejectedAt: '2026-06-03T10:00:00Z',
      });

      expect(req.message).not.toContain('Reason:');
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data.reason).toBeNull();
    });
  });

  describe('buildApplicationHomeVisitScheduledCreate', () => {
    it('targets the adopter with a HIGH-priority home-visit notification and carries the date', () => {
      const req = buildApplicationHomeVisitScheduledCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        rescueId: 'res-1',
        scheduledAt: '2026-06-10T14:00:00Z',
      });

      expect(req.userId).toBe('usr-a');
      expect(req.type).toBe(
        NotificationsV1.NotificationType.NOTIFICATION_TYPE_HOME_VISIT_SCHEDULED
      );
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_HOME_VISIT
      );
      const data = JSON.parse(req.dataJson) as Record<string, string>;
      expect(data.scheduledAt).toBe('2026-06-10T14:00:00Z');
    });
  });

  describe('buildApplicationHomeVisitCompletedCreate', () => {
    it('keeps the pass/fail outcome out of the message body but in data_json', () => {
      const req = buildApplicationHomeVisitCompletedCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        rescueId: 'res-1',
        outcome: 'failed',
      });

      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS);
      expect(req.message).not.toContain('failed');
      const data = JSON.parse(req.dataJson) as Record<string, string>;
      expect(data.outcome).toBe('failed');
    });
  });

  describe('buildApplicationAdoptedCreate', () => {
    it('produces a HIGH-priority celebratory notification related to the adoption', () => {
      const req = buildApplicationAdoptedCreate({
        applicationId: 'app-1',
        adopterId: 'usr-a' as UserId,
        petId: 'pet-1',
        rescueId: 'res-1',
      });

      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.title).toMatch(/complete/i);
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_ADOPTION
      );
      const data = JSON.parse(req.dataJson) as Record<string, string>;
      expect(data).toEqual({ applicationId: 'app-1', petId: 'pet-1', rescueId: 'res-1' });
    });
  });

  describe('buildApplicationWaitlistInvitedCreate', () => {
    const event = {
      entryId: 'ent-1',
      petId: 'pet-1',
      rescueId: 'res-1',
      userId: 'usr-a' as UserId,
      inviteExpiresAt: '2026-12-03T14:30:00Z',
    };

    it('tells the invited adopter a spot opened, until when it is held, and links to the pet page', () => {
      const req = buildApplicationWaitlistInvitedCreate(event, 'Rex', 'http://localhost:3000/');

      expect(req.userId).toBe('usr-a');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.title).toBe('A spot opened for Rex');
      expect(req.message).toContain('held for you until 3 December 2026 at 14:30 GMT');
      expect(JSON.parse(req.dataJson)).toMatchObject({
        petId: 'pet-1',
        actionUrl: 'http://localhost:3000/pets/pet-1',
      });
    });

    it('formats the expiry in UK local time across daylight saving', () => {
      const req = buildApplicationWaitlistInvitedCreate(
        { ...event, inviteExpiresAt: '2026-07-03T13:30:00Z' },
        'Rex',
        'http://localhost:3000'
      );

      expect(req.message).toContain('3 July 2026 at 14:30 BST');
    });

    it('falls back to a generic title when the pet name is unknown', () => {
      const req = buildApplicationWaitlistInvitedCreate(event, null, 'http://localhost:3000');

      expect(req.title).toBe('A spot opened for a pet you are waiting for');
    });
  });

  describe('buildApplicationCheckInDueCreate', () => {
    const event = {
      checkInId: 'ci-1',
      applicationId: 'app-1',
      adopterId: 'usr-a' as UserId,
      rescueId: 'res-1',
      petId: 'pet-1',
      offsetDays: 21,
      dueAt: '2026-12-01T09:00:00Z',
    };

    it('targets the adopter with an in-app follow_up notification linking to the check-in page', () => {
      const req = buildApplicationCheckInDueCreate(event, 'Rex', 'http://localhost:3000/');

      expect(req.userId).toBe('usr-a');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOLLOW_UP);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.title).toBe('How is Rex settling in?');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_ADOPTION
      );
      expect(req.relatedEntityId).toBe('app-1');
      expect(JSON.parse(req.dataJson)).toEqual({
        checkInId: 'ci-1',
        applicationId: 'app-1',
        petId: 'pet-1',
        rescueId: 'res-1',
        offsetDays: 21,
        actionUrl: 'http://localhost:3000/check-ins/ci-1',
      });
    });

    it('falls back to a generic pet description when the pet name is unknown', () => {
      const req = buildApplicationCheckInDueCreate(event, null, 'http://localhost:3000');

      expect(req.title).toBe('How is your new pet settling in?');
    });
  });

  describe('buildApplicationCheckInStrugglingCreate', () => {
    it('alerts the given staff recipient with a HIGH-priority reminder and no adopter note', () => {
      const req = buildApplicationCheckInStrugglingCreate(
        {
          checkInId: 'ci-1',
          applicationId: 'app-1',
          adopterId: 'usr-a' as UserId,
          rescueId: 'res-1',
          petId: 'pet-1',
          offsetDays: 21,
          mood: 'struggling',
          hasNote: true,
          respondedAt: '2026-06-05T10:00:00Z',
        },
        'usr-staff-1'
      );

      expect(req.userId).toBe('usr-staff-1');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_REMINDER);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.message).toContain('21-day check-in');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION
      );
      expect(req.relatedEntityId).toBe('app-1');
      expect(JSON.parse(req.dataJson)).toEqual({
        checkInId: 'ci-1',
        applicationId: 'app-1',
        petId: 'pet-1',
        rescueId: 'res-1',
      });
    });
  });

  describe('buildApplicationStaffNudgeDueCreate', () => {
    it('targets the given staff recipient with a HIGH-priority reminder naming the inactivity window', () => {
      const req = buildApplicationStaffNudgeDueCreate(
        {
          applicationId: 'app-1',
          rescueId: 'res-1',
          petId: 'pet-1',
          adopterId: 'usr-a' as UserId,
          lastActivityAt: '2026-06-01T00:00:00Z',
          inactivityDays: 3,
        },
        'usr-staff-1'
      );

      expect(req.userId).toBe('usr-staff-1');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_REMINDER);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.message).toContain('3 days');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION
      );
      expect(req.relatedEntityId).toBe('app-1');
      const data = JSON.parse(req.dataJson) as Record<string, string>;
      expect(data).toEqual({ applicationId: 'app-1', petId: 'pet-1', rescueId: 'res-1' });
    });
  });

  describe('buildApplicationReferenceRequestExpiredCreate', () => {
    it('tells the given staff recipient a referee never answered, without naming the referee', () => {
      const req = buildApplicationReferenceRequestExpiredCreate(
        {
          requestId: 'req-1',
          applicationId: 'app-1',
          rescueId: 'res-1',
          referenceId: 'ref-0',
        },
        'usr-staff-1'
      );

      expect(req.userId).toBe('usr-staff-1');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_REMINDER);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.message).toContain('expired');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION
      );
      expect(req.relatedEntityId).toBe('app-1');
      expect(JSON.parse(req.dataJson)).toEqual({
        applicationId: 'app-1',
        rescueId: 'res-1',
        referenceId: 'ref-0',
      });
    });
  });

  describe('buildAuthUserLoggedInCreate', () => {
    it('produces a LOW-priority ACCOUNT_SECURITY in-app notification with the IP + UA', () => {
      const req = buildAuthUserLoggedInCreate({
        userId: 'usr-a' as UserId,
        ipAddress: '203.0.113.7',
        userAgent: 'Chrome on macOS',
      });
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_ACCOUNT_SECURITY);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_LOW);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.message).toContain('203.0.113.7');
      expect(req.message).toContain('Chrome on macOS');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_SECURITY
      );
    });

    it('falls back gracefully when ipAddress / userAgent are null', () => {
      const req = buildAuthUserLoggedInCreate({
        userId: 'usr-a' as UserId,
        ipAddress: null,
        userAgent: null,
      });
      expect(req.message).toContain('unknown location');
      expect(req.message).not.toContain('null');
    });
  });

  describe('buildAuthRoleAssignedCreate', () => {
    it('announces the new role with NORMAL priority and the canonical role string', () => {
      const req = buildAuthRoleAssignedCreate({
        targetUserId: 'usr-a' as UserId,
        role: 'rescue_staff',
        assignedBy: 'usr-admin' as UserId,
        reason: null,
      });
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_STAFF_ASSIGNMENT);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(req.message).toContain('rescue_staff');
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data.role).toBe('rescue_staff');
      expect(data.assignedBy).toBe('usr-admin');
    });

    it('appends the reason when supplied', () => {
      const req = buildAuthRoleAssignedCreate({
        targetUserId: 'usr-a' as UserId,
        role: 'moderator',
        assignedBy: 'usr-admin' as UserId,
        reason: 'community trust',
      });
      expect(req.message).toContain('Reason: community trust');
    });
  });

  describe('buildAuthAccountDeletionRequestedCreate', () => {
    it('produces a HIGH-priority ACCOUNT_SECURITY in-app row with the reason in the message', () => {
      const req = buildAuthAccountDeletionRequestedCreate({
        userId: 'usr-a' as UserId,
        requestedBy: 'usr-admin' as UserId,
        reason: 'user request',
        scheduledFor: '2026-07-29T00:00:00Z',
      });

      expect(req.userId).toBe('usr-a');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_ACCOUNT_SECURITY);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.message).toContain('Reason: user request');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_SECURITY
      );
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data).toEqual({
        requestedBy: 'usr-admin',
        reason: 'user request',
        scheduledFor: '2026-07-29T00:00:00Z',
      });
    });

    it('falls back to a generic body when no reason is supplied', () => {
      const req = buildAuthAccountDeletionRequestedCreate({
        userId: 'usr-a' as UserId,
        requestedBy: 'usr-admin' as UserId,
        reason: null,
        scheduledFor: '2026-07-29T00:00:00Z',
      });
      expect(req.message).not.toContain('Reason:');
      expect(req.message).toMatch(/scheduled for deletion/i);
    });
  });

  describe('buildAuthRescueRegistrationAttemptedCreate', () => {
    it('tells the existing account holder, via a HIGH-priority ACCOUNT_SECURITY row, to sign in to apply', () => {
      const req = buildAuthRescueRegistrationAttemptedCreate({ userId: 'usr-a' as UserId });

      expect(req.userId).toBe('usr-a');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_ACCOUNT_SECURITY);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.message).toMatch(/someone tried to register a rescue with your email address/i);
      expect(req.message).toMatch(/sign in to apply/i);
    });
  });

  describe('buildChatMessageReceivedCreate', () => {
    const baseEvent = {
      messageId: 'msg-1',
      chatId: 'chat-1',
      senderUserId: 'usr-sender',
      body: 'Hello!',
      participantUserIds: ['usr-sender', 'usr-recipient'],
    };

    it('targets the recipient with an in-app MESSAGE_RECEIVED row at NORMAL priority', () => {
      const req = buildChatMessageReceivedCreate(baseEvent, 'usr-recipient');
      expect(req.userId).toBe('usr-recipient');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_MESSAGE_RECEIVED);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(req.title).toBe('New message');
      expect(req.message).toBe('Hello!');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_MESSAGE
      );
      expect(req.relatedEntityId).toBe('msg-1');
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data.chatId).toBe('chat-1');
      expect(data.messageId).toBe('msg-1');
      expect(data.senderUserId).toBe('usr-sender');
    });

    it('truncates bodies that exceed the preview cap with an ellipsis', () => {
      const longBody = 'a'.repeat(500);
      const req = buildChatMessageReceivedCreate({ ...baseEvent, body: longBody }, 'usr-recipient');
      // 139 chars of body + the ellipsis terminator = 140 total preview.
      expect(req.message.length).toBe(140);
      expect(req.message.endsWith('…')).toBe(true);
    });
  });

  describe('buildPetStatusChangedCreate', () => {
    it('targets the favouriter with an in-app PET_UPDATE row at NORMAL priority', () => {
      const req = buildPetStatusChangedCreate(
        {
          petId: 'pet-1',
          rescueId: 'res-1',
          fromStatus: 'available',
          toStatus: 'adopted',
          reason: null,
        },
        'usr-fav'
      );

      expect(req.userId).toBe('usr-fav');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_PET_UPDATE);
      expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_PET
      );
      expect(req.relatedEntityId).toBe('pet-1');

      // The raw status enum stays out of the body, but rides in data_json.
      expect(req.message).not.toContain('adopted');
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data).toEqual({
        petId: 'pet-1',
        rescueId: 'res-1',
        fromStatus: 'available',
        toStatus: 'adopted',
      });
    });
  });

  describe('buildRescueVerifiedCreate', () => {
    it('produces a HIGH-priority SYSTEM_ANNOUNCEMENT to the staff member with the rescue name', () => {
      const req = buildRescueVerifiedCreate(
        { rescueId: 'res-1', fromStatus: 'pending', toStatus: 'verified', reason: null },
        'Happy Tails',
        'usr-staff'
      );

      expect(req.userId).toBe('usr-staff');
      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
      expect(req.message).toContain('Happy Tails');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE
      );
      expect(req.relatedEntityId).toBe('res-1');
    });

    it('falls back to a generic body when the rescue name is unavailable', () => {
      const req = buildRescueVerifiedCreate(
        { rescueId: 'res-1', fromStatus: 'pending', toStatus: 'verified', reason: null },
        null,
        'usr-staff'
      );
      expect(req.message).not.toContain('null');
      expect(req.message).toMatch(/verified/i);
    });
  });

  describe('buildRescueRejectedCreate', () => {
    it('surfaces the rejection reason when present', () => {
      const req = buildRescueRejectedCreate(
        {
          rescueId: 'res-1',
          fromStatus: 'pending',
          toStatus: 'rejected',
          reason: 'incomplete charity registration',
        },
        'Happy Tails',
        'usr-staff'
      );

      expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(req.message).toContain('incomplete charity registration');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE
      );
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data.reason).toBe('incomplete charity registration');
    });

    it('falls back to a generic body when no reason is supplied', () => {
      const req = buildRescueRejectedCreate(
        { rescueId: 'res-1', fromStatus: 'pending', toStatus: 'rejected', reason: null },
        'Happy Tails',
        'usr-staff'
      );
      expect(req.message).not.toContain('Reason:');
      const data = JSON.parse(req.dataJson) as Record<string, unknown>;
      expect(data.reason).toBeNull();
    });
  });

  describe('buildRecruitmentApplicationSubmittedCreate', () => {
    const event = {
      applicationId: 'rapp-1',
      rescueId: 'res-1',
      userId: 'usr-applicant' as UserId,
      kind: 'foster' as const,
      submittedAt: '2026-06-01T10:00:00Z',
    };

    it('tells a staff member a foster application is waiting, linked to the rescue', () => {
      const req = buildRecruitmentApplicationSubmittedCreate(event, 'Happy Tails', 'usr-staff');

      expect(req.userId).toBe('usr-staff');
      expect(req.title).toBe('New foster application');
      expect(req.message).toContain('Happy Tails');
      expect(req.relatedEntityType).toBe(
        NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE
      );
      expect(req.relatedEntityId).toBe('res-1');
      expect(JSON.parse(req.dataJson)).toMatchObject({ recruitmentApplicationId: 'rapp-1' });
    });

    it('never names the applicant', () => {
      const req = buildRecruitmentApplicationSubmittedCreate(event, null, 'usr-staff');

      expect(req.message).not.toContain('usr-applicant');
      expect(req.message).not.toContain('null');
    });
  });

  describe('buildRecruitmentApplicationDecidedCreate', () => {
    const decided = (status: 'approved' | 'declined') => ({
      applicationId: 'rapp-1',
      rescueId: 'res-1',
      userId: 'usr-applicant' as UserId,
      kind: 'volunteer' as const,
      status,
      decidedAt: '2026-06-02T09:00:00Z',
    });

    it('tells the applicant their application was approved', () => {
      const req = buildRecruitmentApplicationDecidedCreate(decided('approved'), 'Happy Tails');

      expect(req.userId).toBe('usr-applicant');
      expect(req.title).toBe('Your volunteer application was approved');
      expect(req.message).toContain('Happy Tails');
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH);
    });

    it('tells the applicant kindly when it was declined, with a generic body when the rescue name is unknown', () => {
      const req = buildRecruitmentApplicationDecidedCreate(decided('declined'), null);

      expect(req.title).toBe('Your volunteer application was not approved');
      expect(req.message).toMatch(/^The rescue was unable to approve/);
      expect(req.priority).toBe(NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL);
      expect(JSON.parse(req.dataJson)).toMatchObject({ status: 'declined' });
    });
  });
});

describe('buildFosterRequestSentCreate', () => {
  const sent = {
    requestId: 'req-1',
    rescueId: 'res-1',
    petId: 'pet-1',
    species: 'small_mammal',
    size: 'extra_small',
    neededBy: '2026-07-10',
    recipientUserIds: ['usr-f1', 'usr-f2'],
    sentAt: '2026-07-01T10:00:00Z',
  };

  it('asks one foster, in-app, with a type of its own the foster can mute', () => {
    const req = buildFosterRequestSentCreate(sent, 'Happy Tails', 'usr-f1');

    expect(req.userId).toBe('usr-f1');
    expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOSTER_REQUEST);
    expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
    expect(req.title).toBe('Can you foster?');
    expect(req.message).toBe(
      'Happy Tails is looking for a foster for a extra small small mammal from 10 July 2026. Open the request to say whether you can help.'
    );
    expect(JSON.parse(req.dataJson)).toEqual({
      fosterRequestId: 'req-1',
      rescueId: 'res-1',
      neededBy: '2026-07-10',
    });
    expect(req.relatedEntityId).toBe('res-1');
  });

  it('links to the reply page in the client app when FRONTEND_URL is set, and has no link without it', () => {
    const linked = buildFosterRequestSentCreate(sent, null, 'usr-f1', 'http://localhost:3000/');
    const bare = buildFosterRequestSentCreate(sent, null, 'usr-f1');

    expect(JSON.parse(linked.dataJson).actionUrl).toBe(
      'http://localhost:3000/foster/requests/req-1'
    );
    expect(JSON.parse(bare.dataJson)).not.toHaveProperty('actionUrl');
  });

  it('uses a generic body when the rescue name is unknown, and names no one else', () => {
    const req = buildFosterRequestSentCreate(sent, null, 'usr-f1');

    expect(req.message).toMatch(/^A rescue is looking for a foster/);
    expect(req.message).not.toContain('usr-f2');
    expect(req.message).not.toContain('pet-1');
  });
});

describe('buildFosterRequestFilledCreate', () => {
  const filled = {
    requestId: 'req-1',
    rescueId: 'res-1',
    petId: 'pet-1',
    notifyUserIds: ['usr-f1', 'usr-f2'],
    filledAt: '2026-07-02T10:00:00Z',
  };

  it('tells one foster, in-app, that the request they offered on is no longer needed', () => {
    const req = buildFosterRequestFilledCreate(filled, 'Happy Tails', 'usr-f1');

    expect(req.userId).toBe('usr-f1');
    expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOSTER_REQUEST);
    expect(req.channel).toBe(NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP);
    expect(req.title).toBe('Foster no longer needed');
    expect(req.message).toBe(
      'Happy Tails has found a foster, so your offer is no longer needed. Thank you for offering.'
    );
    expect(JSON.parse(req.dataJson)).toEqual({ fosterRequestId: 'req-1', rescueId: 'res-1' });
    expect(req.relatedEntityId).toBe('res-1');
  });

  it('links to the request in the client app when FRONTEND_URL is set, and names no one', () => {
    const req = buildFosterRequestFilledCreate(filled, null, 'usr-f1', 'http://localhost:3000/');

    expect(JSON.parse(req.dataJson).actionUrl).toBe('http://localhost:3000/foster/requests/req-1');
    expect(req.message).toMatch(/^A rescue has found a foster/);
    expect(req.message).not.toContain('usr-f2');
    expect(req.message).not.toContain('pet-1');
  });
});

// --- Subscriber registration ----------------------------------------

describe('registerSubscribers', () => {
  // Real subscribe() from @adopt-dont-shop/events now binds a durable
  // JetStream consumer: it calls jetstreamManager().consumers.add(...) to
  // create the durable, then jetstream().consumers.get(...).consume() to
  // drive the loop. We stub a JetStream connection whose consume() yields
  // nothing so the loop completes immediately, and capture the durable
  // configs each subscriber requests.
  type AddedConsumer = { durable_name?: string; filter_subject?: string };

  function makeNats(): {
    nats: NatsConnection;
    consumersAdded: AddedConsumer[];
  } {
    const consumersAdded: AddedConsumer[] = [];
    const jsm = {
      consumers: {
        add: vi.fn(async (_stream: string, cfg: AddedConsumer) => {
          consumersAdded.push(cfg);
          return cfg;
        }),
      },
    };
    const js = {
      consumers: {
        get: vi.fn(async () => ({
          consume: vi.fn(async () => ({
            async *[Symbol.asyncIterator]() {
              // no messages
            },
            close: vi.fn(),
          })),
        })),
      },
    };
    const nats = {
      jetstreamManager: vi.fn(async () => jsm),
      jetstream: vi.fn(() => js),
    } as unknown as NatsConnection;
    return { nats, consumersAdded };
  }

  const deps = {
    pool: {},
    nats: {} as NatsConnection,
  } as unknown as Parameters<typeof registerSubscribers>[0]['deps'];

  const logger = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    silly: () => undefined,
  } as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
    }
  };

  it('registers a durable consumer per known cross-service subject', async () => {
    const { nats, consumersAdded } = makeNats();

    const subs = registerSubscribers({ nats, deps, logger });
    await flush();

    expect(subs).toHaveLength(29);
    const subjects = consumersAdded.map(c => c.filter_subject);
    expect(subjects).toEqual([
      'applications.submitted',
      'applications.approved',
      'applications.rejected',
      'applications.homeVisitScheduled',
      'applications.homeVisitCompleted',
      'applications.adopted',
      'auth.userLoggedIn',
      'auth.roleAssigned',
      'auth.accountDeletionRequested',
      'auth.rescueRegistrationAttempted',
      'auth.userInvited',
      'pets.statusChanged',
      'pets.deleted',
      'rescue.verified',
      'rescue.rejected',
      'applications.staffNudgeDue',
      'applications.referenceRequestExpired',
      'applications.waitlistInvited',
      'applications.checkInDue',
      'applications.visitReminderDue',
      'applications.checkInStruggling',
      'applications.agreementReady',
      'applications.agreementSigned',
      'rescue.recruitmentApplicationSubmitted',
      'rescue.recruitmentApplicationDecided',
      'rescue.fosterRequestSent',
      'rescue.fosterRequestFilled',
      'rescue.staffInvitationCancelled',
      'chat.messageCreated',
    ]);
  });

  it('also subscribes to the verification, password-reset, staff invitation and email-change events when authEmail is configured', async () => {
    const { nats, consumersAdded } = makeNats();

    const subs = registerSubscribers({
      nats,
      deps,
      logger,
      authEmail: {
        frontendUrl: 'http://localhost:3000',
        rescueAppUrl: 'http://localhost:3002',
        adminAppUrl: 'http://localhost:3001',
        fromEmail: 'noreply@adoptdontshop.app',
        fromName: "Adopt Don't Shop",
      },
    });
    await flush();

    expect(subs).toHaveLength(34);
    const subjects = consumersAdded.map(c => c.filter_subject);
    expect(subjects).toContain('auth.userRegistered');
    expect(subjects).toContain('auth.passwordResetRequested');
    expect(subjects).toContain('rescue.staffInvited');
    expect(subjects).toContain('auth.emailChangeRequested');
    expect(subjects).toContain('auth.emailChangeConflict');
  });

  it('names each durable consumer with the shared notifications-workers prefix', async () => {
    const { nats, consumersAdded } = makeNats();

    registerSubscribers({ nats, deps, logger });
    await flush();

    for (const cfg of consumersAdded) {
      expect(cfg.durable_name).toMatch(/^notifications-workers-/);
    }
  });
});

describe('registerSubscribers idempotency wiring', () => {
  const mockedCreate = vi.mocked(createNotification);

  const deps = {
    pool: {},
    nats: {} as NatsConnection,
  } as unknown as Parameters<typeof registerSubscribers>[0]['deps'];

  const logger = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    silly: () => undefined,
  } as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
    }
  };

  type DeliveredMessage = { id?: string; payload: unknown };

  // A NATS stub whose durable consumers replay the supplied messages for
  // their subject, so a single event can be driven through the real
  // subscribe() loop and we can observe what reaches createNotification.
  function makeYieldingNats(messagesBySubject: Record<string, DeliveredMessage[]>): NatsConnection {
    const durableToSubject = new Map<string, string>();
    const encoder = new TextEncoder();
    const jsm = {
      consumers: {
        add: vi.fn(
          async (_stream: string, cfg: { durable_name?: string; filter_subject?: string }) => {
            if (cfg.durable_name && cfg.filter_subject) {
              durableToSubject.set(cfg.durable_name, cfg.filter_subject);
            }
            return cfg;
          }
        ),
      },
    };
    const js = {
      consumers: {
        get: vi.fn(async (_stream: string, durable: string) => ({
          consume: vi.fn(async () => {
            const subject = durableToSubject.get(durable) ?? '';
            const msgs = (messagesBySubject[subject] ?? []).map(m => ({
              subject,
              data: encoder.encode(
                JSON.stringify({ id: m.id, occurredAt: '2026-06-01T10:00:00Z', payload: m.payload })
              ),
              ack: vi.fn(),
              nak: vi.fn(),
              term: vi.fn(),
            }));
            return {
              async *[Symbol.asyncIterator]() {
                for (const m of msgs) {
                  yield m;
                }
              },
              close: vi.fn(),
            };
          }),
        })),
      },
    };
    return {
      jetstreamManager: vi.fn(async () => jsm),
      jetstream: vi.fn(() => js),
    } as unknown as NatsConnection;
  }

  beforeEach(() => {
    mockedCreate.mockClear();
  });

  it('threads the subject + envelope id into the dedup claim for a single-recipient event', async () => {
    const nats = makeYieldingNats({
      'applications.approved': [
        {
          id: 'app-1',
          payload: {
            applicationId: 'app-1',
            adopterId: 'usr-a',
            petId: 'pet-1',
            rescueId: 'res-1',
            approvedAt: '2026-06-02T10:00:00Z',
          },
        },
      ],
    });

    registerSubscribers({ nats, deps, logger });
    await flush();

    expect(mockedCreate).toHaveBeenCalledTimes(1);
    expect(mockedCreate.mock.calls[0][3]).toEqual({
      dedup: { consumer: 'applications.approved', eventId: 'app-1' },
    });
  });

  it('keys the chat fan-out dedup per recipient so siblings are not suppressed', async () => {
    const nats = makeYieldingNats({
      'chat.messageCreated': [
        {
          id: 'msg-1',
          payload: {
            messageId: 'msg-1',
            chatId: 'chat-1',
            senderUserId: 'usr-sender',
            body: 'hi',
            participantUserIds: ['usr-sender', 'usr-r1', 'usr-r2'],
          },
        },
      ],
    });

    registerSubscribers({ nats, deps, logger });
    await flush();

    expect(mockedCreate.mock.calls.map(c => c[3]?.dedup)).toEqual([
      { consumer: 'chat.messageCreated', eventId: 'msg-1:usr-r1' },
      { consumer: 'chat.messageCreated', eventId: 'msg-1:usr-r2' },
    ]);
  });

  it('falls back to no dedup when the publisher omits the envelope id', async () => {
    const nats = makeYieldingNats({
      'applications.submitted': [
        {
          payload: {
            applicationId: 'app-2',
            adopterId: 'usr-a',
            petId: 'pet-1',
            rescueId: 'res-1',
            submittedAt: '2026-06-01T10:00:00Z',
          },
        },
      ],
    });

    registerSubscribers({ nats, deps, logger });
    await flush();

    expect(mockedCreate).toHaveBeenCalledTimes(1);
    expect(mockedCreate.mock.calls[0][3]).toBeUndefined();
  });

  it('fans pets.statusChanged out to every favouriter with a per-recipient dedup key', async () => {
    const nats = makeYieldingNats({
      'pets.statusChanged': [
        {
          id: 'evt-1',
          payload: {
            petId: 'pet-1',
            rescueId: 'res-1',
            fromStatus: 'available',
            toStatus: 'adopted',
            reason: null,
          },
        },
      ],
    });
    const petsClient = {
      listFavoriters: vi.fn(async () => ['usr-f1', 'usr-f2']),
      listFavoritesForUser: vi.fn(async () => []),
      getPetName: vi.fn(async () => null),
      close: vi.fn(),
    };

    registerSubscribers({ nats, deps, logger, petsClient });
    await flush();

    expect(petsClient.listFavoriters).toHaveBeenCalledWith('pet-1');
    expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
      ['usr-f1', { consumer: 'pets.statusChanged', eventId: 'evt-1:usr-f1' }],
      ['usr-f2', { consumer: 'pets.statusChanged', eventId: 'evt-1:usr-f2' }],
    ]);
  });

  it('no-ops the pets.statusChanged fan-out when no pets client is configured', async () => {
    const nats = makeYieldingNats({
      'pets.statusChanged': [
        {
          id: 'evt-1',
          payload: {
            petId: 'pet-1',
            rescueId: 'res-1',
            fromStatus: 'available',
            toStatus: 'adopted',
            reason: null,
          },
        },
      ],
    });

    registerSubscribers({ nats, deps, logger });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('fans rescue.verified out to every staff member with a per-recipient dedup key', async () => {
    const nats = makeYieldingNats({
      'rescue.verified': [
        {
          id: 'evt-r',
          payload: {
            rescueId: 'res-1',
            fromStatus: 'pending',
            toStatus: 'verified',
            reason: null,
          },
        },
      ],
    });
    const rescueClient = {
      listStaffMembers: vi.fn(async () => ['usr-s1', 'usr-s2']),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    };

    registerSubscribers({ nats, deps, logger, rescueClient });
    await flush();

    expect(rescueClient.listStaffMembers).toHaveBeenCalledWith('res-1');
    expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
      ['usr-s1', { consumer: 'rescue.verified', eventId: 'evt-r:usr-s1' }],
      ['usr-s2', { consumer: 'rescue.verified', eventId: 'evt-r:usr-s2' }],
    ]);
  });

  it('fans applications.staffNudgeDue out to every staff member with a per-recipient dedup key', async () => {
    const nats = makeYieldingNats({
      'applications.staffNudgeDue': [
        {
          id: 'evt-n',
          payload: {
            applicationId: 'app-1',
            rescueId: 'res-1',
            petId: 'pet-1',
            adopterId: 'usr-a',
            lastActivityAt: '2026-06-01T00:00:00Z',
            inactivityDays: 3,
          },
        },
      ],
    });
    const rescueClient = {
      listStaffMembers: vi.fn(async () => ['usr-s1', 'usr-s2']),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    };

    registerSubscribers({ nats, deps, logger, rescueClient });
    await flush();

    expect(rescueClient.listStaffMembers).toHaveBeenCalledWith('res-1');
    expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
      ['usr-s1', { consumer: 'applications.staffNudgeDue', eventId: 'evt-n:usr-s1' }],
      ['usr-s2', { consumer: 'applications.staffNudgeDue', eventId: 'evt-n:usr-s2' }],
    ]);
  });

  it('tries every staff member, then fails the applications.staffNudgeDue event for redelivery when any notification create fails', async () => {
    const nats = makeYieldingNats({
      'applications.staffNudgeDue': [
        {
          id: 'evt-n',
          payload: {
            applicationId: 'app-1',
            rescueId: 'res-1',
            petId: 'pet-1',
            adopterId: 'usr-a',
            lastActivityAt: '2026-06-01T00:00:00Z',
            inactivityDays: 3,
          },
        },
      ],
    });
    const rescueClient = {
      listStaffMembers: vi.fn(async () => ['usr-s1', 'usr-s2']),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    };
    mockedCreate.mockRejectedValueOnce(new Error('db unavailable'));
    const error = vi.fn();
    const failingLogger = { ...logger, error } as typeof logger;

    registerSubscribers({ nats, deps, logger: failingLogger, rescueClient });
    await flush();

    expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-s1', 'usr-s2']);
    expect(error).toHaveBeenCalledWith(
      'subscriber handler failed',
      { subject: 'applications.staffNudgeDue' },
      expect.any(Error)
    );
  });

  it('no-ops the applications.staffNudgeDue fan-out when no rescue client is configured', async () => {
    const nats = makeYieldingNats({
      'applications.staffNudgeDue': [
        {
          id: 'evt-n',
          payload: {
            applicationId: 'app-1',
            rescueId: 'res-1',
            petId: 'pet-1',
            adopterId: 'usr-a',
            lastActivityAt: '2026-06-01T00:00:00Z',
            inactivityDays: 3,
          },
        },
      ],
    });

    registerSubscribers({ nats, deps, logger });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  describe('applications.referenceRequestExpired fan-out', () => {
    const EXPIRED = {
      'applications.referenceRequestExpired': [
        {
          id: 'evt-x',
          payload: {
            requestId: 'req-1',
            applicationId: 'app-1',
            rescueId: 'res-1',
            referenceId: 'ref-0',
          },
        },
      ],
    };
    const staffClient = () => ({
      listStaffMembers: vi.fn(async () => ['usr-s1', 'usr-s2']),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    });

    it('notifies every staff member with a per-recipient dedup key', async () => {
      const rescueClient = staffClient();

      registerSubscribers({ nats: makeYieldingNats(EXPIRED), deps, logger, rescueClient });
      await flush();

      expect(rescueClient.listStaffMembers).toHaveBeenCalledWith('res-1');
      expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
        ['usr-s1', { consumer: 'applications.referenceRequestExpired', eventId: 'evt-x:usr-s1' }],
        ['usr-s2', { consumer: 'applications.referenceRequestExpired', eventId: 'evt-x:usr-s2' }],
      ]);
    });

    it('tries every staff member, then fails the event for redelivery when any create fails', async () => {
      mockedCreate.mockRejectedValueOnce(new Error('db unavailable'));
      const error = vi.fn();
      const failingLogger = { ...logger, error } as typeof logger;

      registerSubscribers({
        nats: makeYieldingNats(EXPIRED),
        deps,
        logger: failingLogger,
        rescueClient: staffClient(),
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-s1', 'usr-s2']);
      expect(error).toHaveBeenCalledWith(
        'subscriber handler failed',
        { subject: 'applications.referenceRequestExpired' },
        expect.any(Error)
      );
    });

    it('no-ops when no rescue client is configured', async () => {
      registerSubscribers({ nats: makeYieldingNats(EXPIRED), deps, logger });
      await flush();

      expect(mockedCreate).not.toHaveBeenCalled();
    });
  });

  describe('applications.checkInStruggling fan-out', () => {
    const STRUGGLING = {
      'applications.checkInStruggling': [
        {
          id: 'evt-c',
          payload: {
            checkInId: 'ci-1',
            applicationId: 'app-1',
            adopterId: 'usr-a',
            rescueId: 'res-1',
            petId: 'pet-1',
            offsetDays: 21,
            mood: 'struggling',
            hasNote: false,
            respondedAt: '2026-06-05T10:00:00Z',
          },
        },
      ],
    };
    const staffOf = () => ({
      listStaffMembers: vi.fn(async () => ['usr-s1', 'usr-s2']),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    });

    it("notifies every staff member of the adopter's rescue with a per-recipient dedup key", async () => {
      const rescueClient = staffOf();

      registerSubscribers({ nats: makeYieldingNats(STRUGGLING), deps, logger, rescueClient });
      await flush();

      expect(rescueClient.listStaffMembers).toHaveBeenCalledWith('res-1');
      expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
        ['usr-s1', { consumer: 'applications.checkInStruggling', eventId: 'evt-c:usr-s1' }],
        ['usr-s2', { consumer: 'applications.checkInStruggling', eventId: 'evt-c:usr-s2' }],
      ]);
    });

    it('tries every staff member, then fails the event for redelivery when any create fails', async () => {
      mockedCreate.mockRejectedValueOnce(new Error('db unavailable'));
      const error = vi.fn();

      registerSubscribers({
        nats: makeYieldingNats(STRUGGLING),
        deps,
        logger: { ...logger, error } as typeof logger,
        rescueClient: staffOf(),
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-s1', 'usr-s2']);
      expect(error).toHaveBeenCalledWith(
        'subscriber handler failed',
        { subject: 'applications.checkInStruggling' },
        expect.any(Error)
      );
    });

    it('no-ops when no rescue client is configured', async () => {
      registerSubscribers({ nats: makeYieldingNats(STRUGGLING), deps, logger });
      await flush();

      expect(mockedCreate).not.toHaveBeenCalled();
    });
  });

  it('fans rescue.recruitmentApplicationSubmitted out to every staff member with a per-recipient dedup key', async () => {
    const nats = makeYieldingNats({
      'rescue.recruitmentApplicationSubmitted': [
        {
          id: 'evt-ra',
          payload: {
            applicationId: 'rapp-1',
            rescueId: 'res-1',
            userId: 'usr-applicant',
            kind: 'foster',
            submittedAt: '2026-06-01T10:00:00Z',
          },
        },
      ],
    });
    const rescueClient = {
      listStaffMembers: vi.fn(async () => ['usr-s1', 'usr-s2']),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    };

    registerSubscribers({ nats, deps, logger, rescueClient });
    await flush();

    expect(rescueClient.listStaffMembers).toHaveBeenCalledWith('res-1');
    expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
      ['usr-s1', { consumer: 'rescue.recruitmentApplicationSubmitted', eventId: 'evt-ra:usr-s1' }],
      ['usr-s2', { consumer: 'rescue.recruitmentApplicationSubmitted', eventId: 'evt-ra:usr-s2' }],
    ]);
  });

  it('notifies the applicant of a rescue.recruitmentApplicationDecided outcome with a subject-scoped dedup key', async () => {
    const nats = makeYieldingNats({
      'rescue.recruitmentApplicationDecided': [
        {
          id: 'evt-rd',
          payload: {
            applicationId: 'rapp-1',
            rescueId: 'res-1',
            userId: 'usr-applicant',
            kind: 'foster',
            status: 'approved',
            decidedAt: '2026-06-02T09:00:00Z',
          },
        },
      ],
    });
    const rescueClient = {
      listStaffMembers: vi.fn(async () => []),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    };

    registerSubscribers({ nats, deps, logger, rescueClient });
    await flush();

    expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
      ['usr-applicant', { consumer: 'rescue.recruitmentApplicationDecided', eventId: 'evt-rd' }],
    ]);
    expect(mockedCreate.mock.calls[0][2].message).toContain('Happy Tails');
  });

  it('still notifies the applicant when the rescue name lookup fails or no rescue client is configured', async () => {
    const message = {
      id: 'evt-rd',
      payload: {
        applicationId: 'rapp-1',
        rescueId: 'res-1',
        userId: 'usr-applicant',
        kind: 'volunteer',
        status: 'declined',
        decidedAt: '2026-06-02T09:00:00Z',
      },
    };
    const failingRescueClient = {
      listStaffMembers: vi.fn(async () => []),
      getRescueName: vi.fn(async () => {
        throw new Error('rescue unavailable');
      }),
      close: vi.fn(),
    };

    registerSubscribers({
      nats: makeYieldingNats({ 'rescue.recruitmentApplicationDecided': [message] }),
      deps,
      logger,
      rescueClient: failingRescueClient,
    });
    registerSubscribers({
      nats: makeYieldingNats({ 'rescue.recruitmentApplicationDecided': [message] }),
      deps,
      logger,
    });
    await flush();

    expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual([
      'usr-applicant',
      'usr-applicant',
    ]);
  });

  describe('rescue.fosterRequestSent', () => {
    const SENT = {
      'rescue.fosterRequestSent': [
        {
          id: 'evt-fr',
          payload: {
            requestId: 'req-1',
            rescueId: 'res-1',
            petId: 'pet-1',
            species: 'cat',
            size: 'small',
            neededBy: '2026-07-10',
            recipientUserIds: ['usr-f1', 'usr-f2'],
            sentAt: '2026-07-01T10:00:00Z',
          },
        },
      ],
    };
    const rescueClient = () => ({
      listStaffMembers: vi.fn(async () => []),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    });

    it('notifies each recipient named in the event, with a per-recipient dedup key', async () => {
      registerSubscribers({
        nats: makeYieldingNats(SENT),
        deps,
        logger,
        rescueClient: rescueClient(),
        frontendUrl: 'http://localhost:3000',
      });
      await flush();

      expect(JSON.parse(mockedCreate.mock.calls[0][2].dataJson).actionUrl).toBe(
        'http://localhost:3000/foster/requests/req-1'
      );
      expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
        ['usr-f1', { consumer: 'rescue.fosterRequestSent', eventId: 'evt-fr:usr-f1' }],
        ['usr-f2', { consumer: 'rescue.fosterRequestSent', eventId: 'evt-fr:usr-f2' }],
      ]);
      expect(mockedCreate.mock.calls[0][2].message).toContain('Happy Tails');
    });

    it('still notifies when the rescue name lookup fails', async () => {
      const failing = {
        ...rescueClient(),
        getRescueName: vi.fn(async () => {
          throw new Error('rescue unavailable');
        }),
      };

      registerSubscribers({ nats: makeYieldingNats(SENT), deps, logger, rescueClient: failing });
      await flush();

      expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-f1', 'usr-f2']);
    });

    it('tries every recipient, then fails the event for redelivery when one create fails', async () => {
      mockedCreate.mockRejectedValueOnce(new Error('db unavailable'));
      const error = vi.fn();

      registerSubscribers({
        nats: makeYieldingNats(SENT),
        deps,
        logger: { ...logger, error } as typeof logger,
        rescueClient: rescueClient(),
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-f1', 'usr-f2']);
      expect(error).toHaveBeenCalledWith(
        'subscriber handler failed',
        { subject: 'rescue.fosterRequestSent' },
        expect.any(Error)
      );
    });
  });

  describe('rescue.fosterRequestFilled', () => {
    const FILLED = {
      'rescue.fosterRequestFilled': [
        {
          id: 'evt-ff',
          payload: {
            requestId: 'req-1',
            rescueId: 'res-1',
            petId: 'pet-1',
            notifyUserIds: ['usr-f1', 'usr-f2'],
            filledAt: '2026-07-02T10:00:00Z',
          },
        },
      ],
    };
    const rescueClient = () => ({
      listStaffMembers: vi.fn(async () => []),
      getRescueName: vi.fn(async () => 'Happy Tails'),
      close: vi.fn(),
    });

    it('tells each foster named in the event, with a per-recipient dedup key', async () => {
      registerSubscribers({
        nats: makeYieldingNats(FILLED),
        deps,
        logger,
        rescueClient: rescueClient(),
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup])).toEqual([
        ['usr-f1', { consumer: 'rescue.fosterRequestFilled', eventId: 'evt-ff:usr-f1' }],
        ['usr-f2', { consumer: 'rescue.fosterRequestFilled', eventId: 'evt-ff:usr-f2' }],
      ]);
      expect(mockedCreate.mock.calls[0][2].message).toContain('Happy Tails');
    });

    it('tries every foster, then fails the event for redelivery when one create fails', async () => {
      mockedCreate.mockRejectedValueOnce(new Error('db unavailable'));
      const error = vi.fn();

      registerSubscribers({
        nats: makeYieldingNats(FILLED),
        deps,
        logger: { ...logger, error } as typeof logger,
        rescueClient: rescueClient(),
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-f1', 'usr-f2']);
      expect(error).toHaveBeenCalledWith(
        'subscriber handler failed',
        { subject: 'rescue.fosterRequestFilled' },
        expect.any(Error)
      );
    });
  });
});

describe('applications.waitlistInvited subscriber', () => {
  const mockedCreate = vi.mocked(createNotification);

  const deps = {
    pool: {},
    nats: {} as NatsConnection,
  } as unknown as Parameters<typeof registerSubscribers>[0]['deps'];

  const logger = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    silly: () => undefined,
  } as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
    }
  };

  const encoder = new TextEncoder();

  // Replays the given envelopes on the waitlistInvited durable only.
  const makeNats = (envelopes: unknown[]): NatsConnection => {
    const jsm = { consumers: { add: vi.fn(async (_s: string, cfg: unknown) => cfg) } };
    const js = {
      consumers: {
        get: vi.fn(async (_s: string, durable: string) => ({
          consume: vi.fn(async () => {
            const msgs =
              durable === 'notifications-workers-applications-waitlistInvited' ? envelopes : [];
            return {
              async *[Symbol.asyncIterator]() {
                for (const data of msgs) {
                  yield {
                    subject: 'applications.waitlistInvited',
                    data: encoder.encode(typeof data === 'string' ? data : JSON.stringify(data)),
                    ack: vi.fn(),
                    nak: vi.fn(),
                    term: vi.fn(),
                  };
                }
              },
              close: vi.fn(),
            };
          }),
        })),
      },
    };
    return {
      jetstreamManager: vi.fn(async () => jsm),
      jetstream: vi.fn(() => js),
    } as unknown as NatsConnection;
  };

  const envelope = (id: string, payload: Record<string, unknown> = {}) => ({
    id,
    occurredAt: '2026-12-01T10:00:00Z',
    payload: {
      entryId: 'ent-1',
      petId: 'pet-1',
      rescueId: 'res-1',
      userId: 'usr-a',
      inviteExpiresAt: '2026-12-03T14:30:00Z',
      ...payload,
    },
  });

  const petsClient = {
    listFavoriters: vi.fn(async () => []),
    listFavoritesForUser: vi.fn(async () => []),
    getPetName: vi.fn(async () => 'Rex'),
    close: vi.fn(),
  };

  beforeEach(() => {
    mockedCreate.mockClear();
    petsClient.getPetName.mockClear();
  });

  it('creates one in-app notification for the invited adopter with the pet name, expiry and pet link, deduped on the event id', async () => {
    registerSubscribers({
      nats: makeNats([envelope('evt-w')]),
      deps,
      logger,
      petsClient,
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(petsClient.getPetName).toHaveBeenCalledWith('pet-1');
    expect(mockedCreate).toHaveBeenCalledTimes(1);
    const [, , req, opts] = mockedCreate.mock.calls[0];
    expect(req.userId).toBe('usr-a');
    expect(req.title).toBe('A spot opened for Rex');
    expect(req.message).toContain('3 December 2026 at 14:30 GMT');
    expect(JSON.parse(req.dataJson)).toMatchObject({
      actionUrl: 'http://localhost:3000/pets/pet-1',
    });
    expect(opts?.dedup).toEqual({ consumer: 'applications.waitlistInvited', eventId: 'evt-w' });
  });

  it('uses the same dedup claim for a redelivered event so it cannot notify twice', async () => {
    registerSubscribers({
      nats: makeNats([envelope('evt-w'), envelope('evt-w')]),
      deps,
      logger,
      petsClient,
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate.mock.calls.map(c => c[3]?.dedup)).toEqual([
      { consumer: 'applications.waitlistInvited', eventId: 'evt-w' },
      { consumer: 'applications.waitlistInvited', eventId: 'evt-w' },
    ]);
  });

  it('still notifies with a generic title when the pet lookup fails or no pets client is configured', async () => {
    const failing = {
      ...petsClient,
      getPetName: vi.fn(async () => {
        throw new Error('pets unavailable');
      }),
    };
    registerSubscribers({
      nats: makeNats([envelope('evt-w')]),
      deps,
      logger,
      petsClient: failing,
      frontendUrl: 'http://localhost:3000',
    });
    registerSubscribers({
      nats: makeNats([envelope('evt-w2')]),
      deps,
      logger,
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate.mock.calls.map(c => c[2].title)).toEqual([
      'A spot opened for a pet you are waiting for',
      'A spot opened for a pet you are waiting for',
    ]);
  });

  it('rejects a payload without a user or a valid expiry via onError without notifying', async () => {
    const error = vi.fn();
    const errorLogger = { ...logger, error } as typeof logger;

    registerSubscribers({
      nats: makeNats([
        envelope('evt-1', { userId: '' }),
        envelope('evt-2', { inviteExpiresAt: 'not-a-date' }),
      ]),
      deps,
      logger: errorLogger,
      petsClient,
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(
      'subscriber handler failed',
      { subject: 'applications.waitlistInvited' },
      expect.any(Error)
    );
  });

  it('skips a non-JSON message cleanly', async () => {
    registerSubscribers({
      nats: makeNats(['{not json']),
      deps,
      logger,
      petsClient,
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('does nothing when no FRONTEND_URL is configured', async () => {
    registerSubscribers({ nats: makeNats([envelope('evt-w')]), deps, logger, petsClient });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
  });
});

describe('applications.checkInDue subscriber', () => {
  const mockedCreate = vi.mocked(createNotification);

  const deps = {
    pool: {},
    nats: {} as NatsConnection,
  } as unknown as Parameters<typeof registerSubscribers>[0]['deps'];

  const logger = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    silly: () => undefined,
  } as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
    }
  };

  const encoder = new TextEncoder();

  // Replays the given envelopes on the checkInDue durable only.
  const makeNats = (envelopes: unknown[]): NatsConnection => {
    const jsm = { consumers: { add: vi.fn(async (_s: string, cfg: unknown) => cfg) } };
    const js = {
      consumers: {
        get: vi.fn(async (_s: string, durable: string) => ({
          consume: vi.fn(async () => {
            const msgs =
              durable === 'notifications-workers-applications-checkInDue' ? envelopes : [];
            return {
              async *[Symbol.asyncIterator]() {
                for (const data of msgs) {
                  yield {
                    subject: 'applications.checkInDue',
                    data: encoder.encode(JSON.stringify(data)),
                    ack: vi.fn(),
                    nak: vi.fn(),
                    term: vi.fn(),
                  };
                }
              },
              close: vi.fn(),
            };
          }),
        })),
      },
    };
    return {
      jetstreamManager: vi.fn(async () => jsm),
      jetstream: vi.fn(() => js),
    } as unknown as NatsConnection;
  };

  const envelope = (id: string, payload: Record<string, unknown> = {}) => ({
    id,
    occurredAt: '2026-12-01T10:00:00Z',
    payload: {
      checkInId: 'ci-1',
      applicationId: 'app-1',
      adopterId: 'usr-a',
      rescueId: 'res-1',
      petId: 'pet-1',
      offsetDays: 3,
      dueAt: '2026-12-01T09:00:00Z',
      ...payload,
    },
  });

  const petsClient = {
    listFavoriters: vi.fn(async () => []),
    listFavoritesForUser: vi.fn(async () => []),
    getPetName: vi.fn(async () => 'Rex'),
    close: vi.fn(),
  };

  const authClientWithStatus = (status: AuthV1.UserStatus) => ({
    adminGetUser: vi.fn(async () => ({
      user: { userId: 'usr-a', email: 'adopter@example.com', status } as AuthV1.User,
    })),
  });

  const grpcError = (code: number) => Object.assign(new Error('grpc error'), { code });

  beforeEach(() => {
    mockedCreate.mockClear();
  });

  it('creates one in-app follow_up notification for an active adopter, deduped on the event id', async () => {
    const authClient = authClientWithStatus(AuthV1.UserStatus.USER_STATUS_ACTIVE);
    registerSubscribers({
      nats: makeNats([envelope('applications.checkInDue.ci-1')]),
      deps,
      logger,
      petsClient,
      authClient,
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(authClient.adminGetUser).toHaveBeenCalledWith({ userId: 'usr-a' });
    expect(mockedCreate).toHaveBeenCalledTimes(1);
    const [, , req, opts] = mockedCreate.mock.calls[0];
    expect(req.userId).toBe('usr-a');
    expect(req.type).toBe(NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOLLOW_UP);
    expect(req.title).toBe('How is Rex settling in?');
    expect(JSON.parse(req.dataJson)).toMatchObject({
      actionUrl: 'http://localhost:3000/check-ins/ci-1',
    });
    expect(opts?.dedup).toEqual({
      consumer: 'applications.checkInDue',
      eventId: 'applications.checkInDue.ci-1',
    });
  });

  it('uses the same dedup claim for a redelivered event so the adopter is notified once', async () => {
    registerSubscribers({
      nats: makeNats([envelope('evt-c'), envelope('evt-c')]),
      deps,
      logger,
      petsClient,
      authClient: authClientWithStatus(AuthV1.UserStatus.USER_STATUS_ACTIVE),
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate.mock.calls.map(c => c[3]?.dedup)).toEqual([
      { consumer: 'applications.checkInDue', eventId: 'evt-c' },
      { consumer: 'applications.checkInDue', eventId: 'evt-c' },
    ]);
  });

  it.each([
    ['deactivated (withdrawn)', AuthV1.UserStatus.USER_STATUS_DEACTIVATED],
    ['suspended', AuthV1.UserStatus.USER_STATUS_SUSPENDED],
    ['inactive', AuthV1.UserStatus.USER_STATUS_INACTIVE],
  ])('sends nothing to an adopter whose account is %s', async (_label, status) => {
    registerSubscribers({
      nats: makeNats([envelope('evt-c')]),
      deps,
      logger,
      petsClient,
      authClient: authClientWithStatus(status),
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('sends nothing to an erased adopter (auth reports NOT_FOUND)', async () => {
    const error = vi.fn();
    registerSubscribers({
      nats: makeNats([envelope('evt-c')]),
      deps,
      logger: { ...logger, error } as typeof logger,
      petsClient,
      authClient: {
        adminGetUser: vi.fn(async () => {
          throw grpcError(5); // NOT_FOUND
        }),
      },
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('reports a failed account lookup via onError without notifying, so the event is retried', async () => {
    const error = vi.fn();
    registerSubscribers({
      nats: makeNats([envelope('evt-c')]),
      deps,
      logger: { ...logger, error } as typeof logger,
      petsClient,
      authClient: {
        adminGetUser: vi.fn(async () => {
          throw grpcError(14); // UNAVAILABLE
        }),
      },
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      'subscriber handler failed',
      { subject: 'applications.checkInDue' },
      expect.any(Error)
    );
  });

  it('sends nothing when it cannot check the account (no auth client) or build the link (no FRONTEND_URL)', async () => {
    registerSubscribers({
      nats: makeNats([envelope('evt-1')]),
      deps,
      logger,
      petsClient,
      frontendUrl: 'http://localhost:3000',
    });
    registerSubscribers({
      nats: makeNats([envelope('evt-2')]),
      deps,
      logger,
      petsClient,
      authClient: authClientWithStatus(AuthV1.UserStatus.USER_STATUS_ACTIVE),
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('rejects a payload without a check-in or adopter id via onError without notifying', async () => {
    const error = vi.fn();
    registerSubscribers({
      nats: makeNats([envelope('evt-1', { checkInId: '' }), envelope('evt-2', { adopterId: '' })]),
      deps,
      logger: { ...logger, error } as typeof logger,
      petsClient,
      authClient: authClientWithStatus(AuthV1.UserStatus.USER_STATUS_ACTIVE),
      frontendUrl: 'http://localhost:3000',
    });
    await flush();

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe('adoption agreement subscribers (#1957)', () => {
  const mockedCreate = vi.mocked(createNotification);

  const deps = {
    pool: {},
    nats: {} as NatsConnection,
  } as unknown as Parameters<typeof registerSubscribers>[0]['deps'];

  const logger = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    silly: () => undefined,
  } as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
    }
  };

  const encoder = new TextEncoder();

  // Replays the given envelopes on the one durable for `subject` only.
  const makeNats = (subject: string, envelopes: unknown[]): NatsConnection => {
    const durableName = `notifications-workers-${subject.replace(/\./g, '-')}`;
    const jsm = { consumers: { add: vi.fn(async (_s: string, cfg: unknown) => cfg) } };
    const js = {
      consumers: {
        get: vi.fn(async (_s: string, durable: string) => ({
          consume: vi.fn(async () => {
            const msgs = durable === durableName ? envelopes : [];
            return {
              async *[Symbol.asyncIterator]() {
                for (const data of msgs) {
                  yield {
                    subject,
                    data: encoder.encode(JSON.stringify(data)),
                    ack: vi.fn(),
                    nak: vi.fn(),
                    term: vi.fn(),
                  };
                }
              },
              close: vi.fn(),
            };
          }),
        })),
      },
    };
    return {
      jetstreamManager: vi.fn(async () => jsm),
      jetstream: vi.fn(() => js),
    } as unknown as NatsConnection;
  };

  const staffOf = (ids: string[] = ['usr-s1', 'usr-s2']) => ({
    listStaffMembers: vi.fn(async () => ids),
    getRescueName: vi.fn(async () => 'Happy Tails'),
    close: vi.fn(),
  });

  beforeEach(() => {
    mockedCreate.mockReset();
    mockedCreate.mockResolvedValue(undefined as never);
  });

  describe('applications.agreementReady', () => {
    const ready = (id: string, payload: Record<string, unknown> = {}) => ({
      id,
      occurredAt: '2026-12-01T10:00:00Z',
      payload: {
        applicationId: 'app-1',
        adopterId: 'usr-a',
        petId: 'pet-1',
        rescueId: 'res-1',
        ...payload,
      },
    });

    it('tells the adopter to sign, with fixed text and a link to the application page', async () => {
      registerSubscribers({
        nats: makeNats('applications.agreementReady', [ready('evt-r')]),
        deps,
        logger,
        frontendUrl: 'http://localhost:3000/',
      });
      await flush();

      expect(mockedCreate).toHaveBeenCalledTimes(1);
      const [, , req, opts] = mockedCreate.mock.calls[0];
      expect(req.userId).toBe('usr-a');
      expect(req.title).toBe('Your adoption agreement is ready to sign');
      expect(req.message).toBe(
        'Your application was approved. Open it to review and sign your adoption agreement.'
      );
      expect(JSON.parse(req.dataJson)).toEqual({
        applicationId: 'app-1',
        rescueId: 'res-1',
        actionUrl: 'http://localhost:3000/applications/app-1',
      });
      expect(opts?.dedup).toEqual({ consumer: 'applications.agreementReady', eventId: 'evt-r' });
    });

    it('omits actionUrl, but still notifies, when FRONTEND_URL is unset', async () => {
      registerSubscribers({
        nats: makeNats('applications.agreementReady', [ready('evt-r')]),
        deps,
        logger,
      });
      await flush();

      expect(mockedCreate).toHaveBeenCalledTimes(1);
      expect(JSON.parse(mockedCreate.mock.calls[0][2].dataJson)).not.toHaveProperty('actionUrl');
    });

    it('rejects a payload without an adopter or application via onError', async () => {
      const error = vi.fn();
      registerSubscribers({
        nats: makeNats('applications.agreementReady', [
          ready('evt-1', { adopterId: '' }),
          ready('evt-2', { applicationId: '' }),
        ]),
        deps,
        logger: { ...logger, error } as typeof logger,
      });
      await flush();

      expect(mockedCreate).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(2);
    });
  });

  describe('applications.agreementSigned', () => {
    const signed = (id: string, payload: Record<string, unknown> = {}) => ({
      id,
      occurredAt: '2026-12-01T10:00:00Z',
      payload: {
        applicationId: 'app-1',
        agreementId: 'agr-1',
        adopterId: 'usr-a',
        rescueId: 'res-1',
        templateVersionId: 'ver-1',
        pdfSha256: 'a'.repeat(64),
        ...payload,
      },
    });

    it('confirms to the adopter and notifies every rescue staff member, each with its own dedup key', async () => {
      registerSubscribers({
        nats: makeNats('applications.agreementSigned', [signed('evt-s')]),
        deps,
        logger,
        rescueClient: staffOf(),
        frontendUrl: 'http://localhost:3000',
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => [c[2].userId, c[3]?.dedup?.eventId])).toEqual([
        ['usr-a', 'evt-s:adopter'],
        ['usr-s1', 'evt-s:usr-s1'],
        ['usr-s2', 'evt-s:usr-s2'],
      ]);
      const [adopter, staff] = [mockedCreate.mock.calls[0][2], mockedCreate.mock.calls[1][2]];
      expect(adopter.title).toBe('Adoption agreement signed');
      expect(JSON.parse(adopter.dataJson).actionUrl).toBe(
        'http://localhost:3000/applications/app-1'
      );
      expect(staff.title).toBe('Adoption agreement signed');
      expect(staff.message).toBe('An adopter has signed their adoption agreement.');
      expect(JSON.parse(staff.dataJson)).toEqual({ applicationId: 'app-1', rescueId: 'res-1' });
    });

    it('carries no typed name, agreement text or PDF hash in any notification', async () => {
      registerSubscribers({
        nats: makeNats('applications.agreementSigned', [signed('evt-s')]),
        deps,
        logger,
        rescueClient: staffOf(),
        frontendUrl: 'http://localhost:3000',
      });
      await flush();

      const text = JSON.stringify(mockedCreate.mock.calls.map(c => c[2]));
      expect(text).not.toContain('a'.repeat(64));
      expect(text).not.toContain('agr-1');
    });

    it('still confirms to the adopter when no rescue client is configured', async () => {
      registerSubscribers({
        nats: makeNats('applications.agreementSigned', [signed('evt-s')]),
        deps,
        logger,
      });
      await flush();

      expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-a']);
    });

    it('tries every recipient, then fails the event for redelivery when any create fails', async () => {
      mockedCreate.mockRejectedValueOnce(new Error('db unavailable'));
      const error = vi.fn();
      registerSubscribers({
        nats: makeNats('applications.agreementSigned', [signed('evt-s')]),
        deps,
        logger: { ...logger, error } as typeof logger,
        rescueClient: staffOf(),
      });
      await flush();

      expect(mockedCreate).toHaveBeenCalledTimes(3);
      expect(error).toHaveBeenCalledWith(
        'subscriber handler failed',
        { subject: 'applications.agreementSigned' },
        expect.any(Error)
      );
    });
  });
});

describe('applications.visitReminderDue subscriber', () => {
  const mockedCreate = vi.mocked(createNotification);

  const deps = {
    pool: {},
    nats: {} as NatsConnection,
  } as unknown as Parameters<typeof registerSubscribers>[0]['deps'];

  const logger = {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    silly: () => undefined,
  } as unknown as Parameters<typeof registerSubscribers>[0]['logger'];

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setImmediate(r));
    }
  };

  const encoder = new TextEncoder();

  const makeNats = (envelopes: unknown[]): NatsConnection => {
    const jsm = { consumers: { add: vi.fn(async (_s: string, cfg: unknown) => cfg) } };
    const js = {
      consumers: {
        get: vi.fn(async (_s: string, durable: string) => ({
          consume: vi.fn(async () => {
            const msgs =
              durable === 'notifications-workers-applications-visitReminderDue' ? envelopes : [];
            return {
              async *[Symbol.asyncIterator]() {
                for (const data of msgs) {
                  yield {
                    subject: 'applications.visitReminderDue',
                    data: encoder.encode(JSON.stringify(data)),
                    ack: vi.fn(),
                    nak: vi.fn(),
                    term: vi.fn(),
                  };
                }
              },
              close: vi.fn(),
            };
          }),
        })),
      },
    };
    return {
      jetstreamManager: vi.fn(async () => jsm),
      jetstream: vi.fn(() => js),
    } as unknown as NatsConnection;
  };

  const envelope = (id: string, payload: Record<string, unknown> = {}) => ({
    id,
    occurredAt: '2026-12-10T10:00:00Z',
    payload: {
      visitId: 'visit-1',
      applicationId: 'app-1',
      adopterId: 'usr-a',
      rescueId: 'res-1',
      checkerUserId: 'usr-c',
      visitType: 'meet_and_greet',
      mode: 'video',
      videoLink: 'https://meet.example.com/abc',
      // 14:30 in London in December (GMT).
      scheduledAt: '2026-12-11T14:30:00.000Z',
      ...payload,
    },
  });

  const authClient = (inactive: string[] = []) => ({
    adminGetUser: vi.fn(async ({ userId }: { userId: string }) => ({
      user: {
        userId,
        email: `${userId}@example.com`,
        status: inactive.includes(userId)
          ? AuthV1.UserStatus.USER_STATUS_SUSPENDED
          : AuthV1.UserStatus.USER_STATUS_ACTIVE,
      } as AuthV1.User,
    })),
  });

  const rescueClientWith = (staff: string[]) => ({
    listStaffMembers: vi.fn(async () => staff),
    getRescueName: vi.fn(async () => 'Happy Paws'),
    close: vi.fn(),
  });

  const run = async (
    envelopes: unknown[],
    auth = authClient(),
    rescueClient: ReturnType<typeof rescueClientWith> | null = rescueClientWith(['usr-c'])
  ) => {
    registerSubscribers({
      nats: makeNats(envelopes),
      deps,
      logger,
      authClient: auth,
      rescueClient: rescueClient ?? undefined,
    });
    await flush();
  };

  beforeEach(() => {
    mockedCreate.mockClear();
  });

  it('notifies the adopter and the checker, each once, with the date, time, type and video link', async () => {
    await run([envelope('applications.visitReminderDue.visit-1.1')]);

    expect(mockedCreate).toHaveBeenCalledTimes(2);
    const byUser = new Map(mockedCreate.mock.calls.map(c => [c[2].userId, c]));
    for (const userId of ['usr-a', 'usr-c']) {
      const [, , req, opts] = byUser.get(userId) ?? [];
      expect(req?.type).toBe(
        NotificationsV1.NotificationType.NOTIFICATION_TYPE_HOME_VISIT_SCHEDULED
      );
      expect(req?.message).toContain('Friday 11 December 2026');
      expect(req?.message).toContain('14:30');
      expect(req?.message).toContain('meet and greet');
      expect(req?.message).toContain('https://meet.example.com/abc');
      expect(opts?.dedup).toEqual({
        consumer: 'applications.visitReminderDue',
        eventId: `applications.visitReminderDue.visit-1.1:${userId}`,
      });
    }
    expect(byUser.get('usr-a')?.[2].message).toMatch(/^Your meet and greet/);
    expect(byUser.get('usr-c')?.[2].message).toMatch(/^You are due to carry out a meet and greet/);
  });

  it('never puts the video link or any address in the title, which becomes the email subject', async () => {
    await run([envelope('evt-1')]);

    for (const [, , req] of mockedCreate.mock.calls) {
      expect(req.title).toBe('Reminder: your visit is coming up');
    }
  });

  it('says where an in-person visit is held without inventing a link', async () => {
    await run([envelope('evt-1', { mode: 'in_person', videoLink: null, checkerUserId: null })]);

    expect(mockedCreate).toHaveBeenCalledTimes(1);
    const req = mockedCreate.mock.calls[0][2];
    expect(req.userId).toBe('usr-a');
    expect(req.message).toContain('in person');
    expect(req.message).not.toContain('http');
  });

  it('skips a recipient whose account is no longer active and still notifies the other', async () => {
    await run([envelope('evt-1')], authClient(['usr-c']));

    expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-a']);
  });

  it('does not send the video link to an assigned checker who is no longer on the rescue staff', async () => {
    await run([envelope('evt-1')], authClient(), rescueClientWith(['someone-else']));

    expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-a']);
  });

  it('sends the adopter alone when the rescue staff list is not configured', async () => {
    await run([envelope('evt-1')], authClient(), null);

    expect(mockedCreate.mock.calls.map(c => c[2].userId)).toEqual(['usr-a']);
  });

  it('sends the adopter one reminder when the checker is the adopter', async () => {
    await run([envelope('evt-1', { checkerUserId: 'usr-a' })]);

    expect(mockedCreate).toHaveBeenCalledTimes(1);
  });
});
