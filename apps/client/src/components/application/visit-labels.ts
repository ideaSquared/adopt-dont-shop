import type { VisitMode, VisitType } from '@adopt-dont-shop/lib.applications';

export const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  home_check: 'Home check',
  meet_and_greet: 'Meet and greet',
};

export const VISIT_MODE_LABELS: Record<VisitMode, string> = {
  in_person: 'In person',
  video: 'Video call',
};
