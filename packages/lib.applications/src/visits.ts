import { z } from 'zod';

export const VISIT_REASON_MAX_CHARS = 1000;

const VisitTypeSchema = z.enum(['home_check', 'meet_and_greet']);
const VisitModeSchema = z.enum(['in_person', 'video']);

/** A visit on the adopter's own application. The service leaves out what is for staff only. */
export const ApplicationVisitSchema = z.object({
  id: z.string(),
  status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']),
  visitType: VisitTypeSchema.default('home_check'),
  mode: VisitModeSchema.default('in_person'),
  videoLink: z.string().optional(),
  scheduledAt: z.string().optional(),
  // Set when the adopter booked it online. Only those can be changed online.
  slotId: z.string().optional(),
  rescheduleCount: z.number().default(0),
});

/** A time the rescue has free. */
export const BookableSlotSchema = z.object({
  slotId: z.string(),
  startsAt: z.string(),
  durationMinutes: z.number(),
  visitType: VisitTypeSchema,
  mode: VisitModeSchema,
});

/** A status change or a visit on an application's timeline. */
export const ApplicationTimelineEntrySchema = z.object({
  id: z.string(),
  event_type: z.string(),
  title: z.string(),
  created_at: z.string(),
  // Empty when someone at the rescue did it.
  created_by: z.string(),
  previous_status: z.string().optional(),
  new_status: z.string().optional(),
  visit_type: VisitTypeSchema.optional(),
  visit_scheduled_at: z.string().optional(),
});

export type VisitType = z.infer<typeof VisitTypeSchema>;
export type VisitMode = z.infer<typeof VisitModeSchema>;
export type ApplicationVisit = z.infer<typeof ApplicationVisitSchema>;
export type BookableSlot = z.infer<typeof BookableSlotSchema>;
export type ApplicationTimelineEntry = z.infer<typeof ApplicationTimelineEntrySchema>;
