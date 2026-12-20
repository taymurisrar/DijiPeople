/*
 * DP-MASTER/WP-25.S1. The industry packs the setup wizard offers.
 *
 * A pack is DATA over mechanisms that already exist: the modules it suggests are
 * `TENANT_FEATURE_KEYS` (switched through the same tenant-feature overrides the
 * Apps & Modules screen uses, never beyond the plan), and the work profiles it
 * suggests are ordinary work-profile definitions (ADR-0030) that go through the
 * same units/profiles services as an import. There is no industry branch in any
 * service and no per-industry fork: one wizard, seven bundles of the same
 * building blocks (MASTER-PLAN section 6, D02 - universal foundation first).
 *
 * The profiles are synthetic and generic. They name kinds of work, never a
 * client, a patient or a customer record.
 */
import {
  TENANT_FEATURE_KEYS,
  type TenantFeatureKey,
} from '../../../common/constants/tenant-features';
import type {
  WorkProfileDefinition,
  WorkUnitKindValue,
} from '../../work-profiles/work-profile-definition';

const F = TENANT_FEATURE_KEYS;

export type PackUnit = { key: string; name: string; kind: WorkUnitKindValue };

/**
 * Units are shared between packs and namespaced `wiz.` so that they cannot
 * collide with a unit the tenant authored itself: a tenant unit with the same
 * key but another kind is reported as a conflict, never overwritten.
 */
export const PACK_UNITS = {
  minutes: { key: 'wiz.minutes', name: 'Minutes', kind: 'DURATION' },
  count: { key: 'wiz.count', name: 'Count', kind: 'COUNT' },
  duty: { key: 'wiz.duty', name: 'Duty completion', kind: 'DUTY_COMPLETION' },
} as const satisfies Record<string, PackUnit>;

export type PackProfile = {
  key: string;
  name: string;
  description: string;
  definition: WorkProfileDefinition;
};

export type IndustryPack = {
  key: string;
  label: string;
  /** Modules this industry usually runs; offered, never forced. */
  featureKeys: readonly TenantFeatureKey[];
  profiles: readonly PackProfile[];
};

const timed = (key: string, name: string, kind: 'TASK' | 'DUTY' = 'TASK') =>
  ({
    key,
    name,
    kind,
    unitKey: PACK_UNITS.minutes.key,
    measurementMode: 'TIMED',
  }) as const;

const counted = (
  key: string,
  name: string,
  kind: 'TRANSACTION' | 'OUTPUT' | 'EVENT' | 'SERVICE',
  standardEffortMinutes?: number,
) => ({
  key,
  name,
  kind,
  unitKey: PACK_UNITS.count.key,
  measurementMode: 'QUANTITY' as const,
  ...(standardEffortMinutes ? { standardEffortMinutes } : {}),
});

const duty = (key: string, name: string) =>
  ({
    key,
    name,
    kind: 'DUTY',
    unitKey: PACK_UNITS.duty.key,
    measurementMode: 'COMPLETION',
  }) as const;

export const INDUSTRY_PACKS: readonly IndustryPack[] = [
  {
    key: 'general-services',
    label: 'General services',
    featureKeys: [
      F.EMPLOYEES,
      F.LEAVE,
      F.ATTENDANCE,
      F.DOCUMENTS,
      F.NOTIFICATIONS,
    ],
    profiles: [
      {
        key: 'general-services.service-staff',
        name: 'Service staff',
        description: 'Service requests handled and daily duty checklists.',
        definition: {
          workTypes: [
            counted('service-request', 'Service request', 'SERVICE', 20),
            duty('daily-checklist', 'Daily checklist'),
          ],
        },
      },
    ],
  },
  {
    key: 'healthcare',
    label: 'Healthcare',
    featureKeys: [
      F.EMPLOYEES,
      F.LEAVE,
      F.ATTENDANCE,
      F.WORK_MANAGEMENT,
      F.RECRUITMENT,
      F.ONBOARDING,
      F.DOCUMENTS,
      F.PAYROLL,
    ],
    profiles: [
      {
        key: 'healthcare.nurse',
        name: 'Nurse',
        description: 'Rounds, handover and timed care activities.',
        definition: {
          workTypes: [
            duty('ward-round', 'Ward round'),
            duty('shift-handover', 'Shift handover'),
            timed('care-activity', 'Care activity'),
          ],
        },
      },
      {
        key: 'healthcare.front-desk',
        name: 'Front desk',
        description: 'Registrations and appointment handling as counts only.',
        definition: {
          workTypes: [
            counted('registration', 'Registration', 'TRANSACTION', 6),
          ],
        },
      },
    ],
  },
  {
    key: 'bpo',
    label: 'BPO and contact centre',
    featureKeys: [
      F.EMPLOYEES,
      F.LEAVE,
      F.ATTENDANCE,
      F.TIMESHEETS,
      F.WORK_MANAGEMENT,
      F.RECRUITMENT,
      F.PAYROLL,
    ],
    profiles: [
      {
        key: 'bpo.agent',
        name: 'Agent',
        description: 'Contacts handled with sampled quality review.',
        definition: {
          workTypes: [
            {
              ...counted(
                'contact-handled',
                'Contact handled',
                'TRANSACTION',
                8,
              ),
              quality: { samplePercent: 10, requiresVerification: true },
            },
            timed('training', 'Training'),
          ],
        },
      },
      {
        key: 'bpo.team-lead',
        name: 'Team lead',
        description: 'Quality review and floor coverage.',
        definition: {
          workTypes: [
            timed('quality-review', 'Quality review'),
            duty('floor-coverage', 'Floor coverage'),
          ],
        },
      },
    ],
  },
  {
    key: 'manufacturing',
    label: 'Manufacturing',
    featureKeys: [
      F.EMPLOYEES,
      F.LEAVE,
      F.ATTENDANCE,
      F.WORK_MANAGEMENT,
      F.DOCUMENTS,
      F.PAYROLL,
    ],
    profiles: [
      {
        key: 'manufacturing.operator',
        name: 'Station operator',
        description: 'Accepted output and rework by station.',
        definition: {
          workTypes: [
            counted('units-produced', 'Units produced', 'OUTPUT', 4),
            counted('rework', 'Rework', 'OUTPUT', 6),
          ],
        },
      },
      {
        key: 'manufacturing.safety-officer',
        name: 'Safety officer',
        description: 'Inspections and incident follow-up.',
        definition: {
          workTypes: [
            duty('safety-inspection', 'Safety inspection'),
            timed('incident-follow-up', 'Incident follow-up'),
          ],
        },
      },
    ],
  },
  {
    key: 'real-estate',
    label: 'Real estate',
    featureKeys: [F.EMPLOYEES, F.ATTENDANCE, F.WORK_MANAGEMENT, F.DOCUMENTS],
    profiles: [
      {
        key: 'real-estate.field-agent',
        name: 'Field agent',
        description: 'Visits and follow-ups, without continuous tracking.',
        definition: {
          workTypes: [
            counted('property-visit', 'Property visit', 'EVENT', 45),
            timed('follow-up', 'Follow-up'),
          ],
        },
      },
    ],
  },
  {
    key: 'retail',
    label: 'Retail and hospitality',
    featureKeys: [
      F.EMPLOYEES,
      F.LEAVE,
      F.ATTENDANCE,
      F.WORK_MANAGEMENT,
      F.PAYROLL,
    ],
    profiles: [
      {
        key: 'retail.store-associate',
        name: 'Store associate',
        description: 'Opening and closing checks and customer assists.',
        definition: {
          workTypes: [
            duty('opening-checklist', 'Opening checklist'),
            duty('closing-checklist', 'Closing checklist'),
            counted('customer-assist', 'Customer assist', 'SERVICE', 5),
          ],
        },
      },
    ],
  },
  {
    key: 'professional-services',
    label: 'Professional services',
    featureKeys: [
      F.EMPLOYEES,
      F.LEAVE,
      F.TIMESHEETS,
      F.PROJECTS,
      F.WORK_MANAGEMENT,
      F.DOCUMENTS,
    ],
    profiles: [
      {
        key: 'professional-services.consultant',
        name: 'Consultant',
        description: 'Timed project work and delivered outputs.',
        definition: {
          workTypes: [
            timed('project-work', 'Project work'),
            counted('deliverable', 'Deliverable', 'OUTPUT', 240),
          ],
        },
      },
    ],
  },
];

export function findIndustryPack(key: string): IndustryPack | undefined {
  return INDUSTRY_PACKS.find((pack) => pack.key === key);
}

/** The units a set of profiles needs, each once, in key order. */
export function unitsForProfiles(profiles: readonly PackProfile[]): PackUnit[] {
  const wanted = new Set<string>();
  for (const profile of profiles) {
    for (const type of profile.definition.workTypes) wanted.add(type.unitKey);
  }
  return Object.values(PACK_UNITS)
    .filter((unit) => wanted.has(unit.key))
    .map((unit) => ({ ...unit }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
