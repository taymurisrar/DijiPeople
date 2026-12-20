import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { SecurityPrivilege, WorkProfileVersionStatus } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-request.interface';
import { ENTITY_KEYS } from '../../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../../common/constants/tenant-features';
import { satisfiesPermissionRequirement } from '../../../common/security/permission-evaluation';
import { AuditService } from '../../audit/audit.service';
import { FeatureAccessService } from '../../tenant-settings/feature-access.service';
import { TenantSettingsService } from '../../tenant-settings/tenant-settings.service';
import { WorkComponentsService } from '../../work-profiles/work-components.service';
import { planWorkProfileImport } from '../../work-profiles/work-profile-portable';
import {
  INDUSTRY_PACKS,
  findIndustryPack,
  type IndustryPack,
} from './industry-packs';
import {
  WIZARD_MANAGEABLE_FEATURE_KEYS,
  planIndustrySetup,
  wizardComponents,
  type IndustrySelection,
  type IndustrySetupDiff,
  type IndustrySetupPlan,
  type IndustrySetupState,
} from './industry-wizard';
import type {
  ApplyIndustrySetupDto,
  IndustrySelectionDto,
} from './industry-wizard.dto';

const WORK_PROFILES_MANAGE = 'work-profiles.manage';

/*
 * DP-MASTER/WP-25.S1. The industry and work-profile setup wizard.
 *
 * It composes three mechanisms that already exist and writes through them, so
 * their own rules (plan ceiling, validation, audit, immutability of published
 * versions) are the rules of the wizard:
 *   - modules  -> TenantSettingsService.updateTenantFeatures (never beyond the plan)
 *   - industry -> the `organization.industry` tenant setting
 *   - profiles -> the work-profile units/profiles services, via WorkComponentsService
 *
 * The wizard never touches a subscription, a plan or a price, and never removes
 * or rewrites tenant configuration: a profile the tenant has already changed is
 * kept, a conflicting unit is reported. Every read and write carries the
 * caller's tenantId; no tenant id is accepted from the request.
 */
@Injectable()
export class IndustryWizardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeatureAccessService,
    private readonly settings: TenantSettingsService,
    private readonly components: WorkComponentsService,
    private readonly audit: AuditService,
  ) {}

  async catalog(user: AuthenticatedUser) {
    const state = await this.loadState(user);
    return {
      industries: INDUSTRY_PACKS.map((pack) => ({
        key: pack.key,
        label: pack.label,
        featureKeys: pack.featureKeys,
        profiles: pack.profiles.map((profile) => ({
          key: profile.key,
          name: profile.name,
          description: profile.description,
          workTypeCount: profile.definition.workTypes.length,
        })),
      })),
      features: state.features.map((feature) => ({
        key: feature.key,
        label: feature.label,
        isEnabled: feature.isEnabled,
        isIncludedInPlan: feature.isIncludedInPlan,
        manageable: WIZARD_MANAGEABLE_FEATURE_KEYS.includes(feature.key),
      })),
      currentIndustry: state.currentIndustry,
      canManageWorkProfiles: state.canManageWorkProfiles,
    };
  }

  async preview(
    user: AuthenticatedUser,
    dto: IndustrySelectionDto,
  ): Promise<IndustrySetupDiff> {
    return (await this.plan(user, dto)).diff;
  }

  async apply(user: AuthenticatedUser, dto: ApplyIndustrySetupDto) {
    const plan = await this.plan(user, dto);
    if (plan.diff.fingerprint !== dto.fingerprint) {
      throw new ConflictException({
        code: 'INDUSTRY_SETUP_STALE',
        message:
          'The workspace changed since the preview. Review the new changes and apply again.',
      });
    }
    if (plan.diff.changeCount === 0) {
      return { applied: false, diff: plan.diff };
    }

    // Profiles first: they are the only step that can be refused after planning,
    // and it is one transaction. Features and the setting are idempotent
    // overrides, so a failure after this point is fixed by running it again.
    if (plan.creatableProfiles.length) {
      await this.prisma.$transaction(async (tx) => {
        const existing = await this.loadWorkState(tx, user.tenantId);
        const workPlan = planWorkProfileImport({
          components: wizardComponents(plan.creatableProfiles),
          existingUnits: existing.units,
          existingProfiles: existing.profiles,
          options: { standalone: true, syncMetadata: false },
        });
        if (workPlan.problems.length) {
          throw new ConflictException({
            code: 'INDUSTRY_SETUP_STALE',
            message: workPlan.problems.join(' '),
          });
        }
        await this.components.apply(tx, user, workPlan);
      });
    }

    const toggles = plan.diff.features
      .filter((row) => row.action === 'enable' || row.action === 'disable')
      .map((row) => ({ key: row.key, isEnabled: row.action === 'enable' }));
    if (toggles.length) {
      await this.settings.updateTenantFeatures(user, { updates: toggles });
    }

    const industry = plan.diff.industry;
    if (industry.action === 'set' || industry.action === 'replace') {
      await this.settings.updateTenantSettings(user, {
        updates: [
          { category: 'organization', key: 'industry', value: industry.key },
        ],
      });
    }

    await this.audit.log({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      action: 'INDUSTRY_SETUP_APPLIED',
      entityType: 'IndustrySetup',
      entityId: user.tenantId,
      sourceModule: 'customization',
      beforeSnapshot: { industry: industry.current },
      afterSnapshot: plan.diff,
    });
    return { applied: true, diff: plan.diff };
  }

  private async plan(
    user: AuthenticatedUser,
    dto: IndustrySelectionDto,
  ): Promise<IndustrySetupPlan> {
    const pack = this.requirePack(dto.industry);
    const selection = this.validateSelection(pack, dto);
    const state = await this.loadState(user);
    return planIndustrySetup({ pack, selection, state });
  }

  private requirePack(key: string): IndustryPack {
    const pack = findIndustryPack(key);
    if (!pack) {
      throw new BadRequestException({
        code: 'INDUSTRY_UNKNOWN',
        message: 'That industry is not offered.',
      });
    }
    return pack;
  }

  private validateSelection(
    pack: IndustryPack,
    dto: IndustrySelectionDto,
  ): IndustrySelection {
    const packProfiles = new Set(pack.profiles.map((profile) => profile.key));
    const unknownProfile = dto.profileKeys.find(
      (key) => !packProfiles.has(key),
    );
    if (unknownProfile) {
      throw new BadRequestException({
        code: 'INDUSTRY_PROFILE_UNKNOWN',
        message: `Profile ${unknownProfile} is not part of ${pack.label}.`,
      });
    }
    const overlap = dto.enableFeatureKeys.find((key) =>
      dto.disableFeatureKeys.includes(key),
    );
    if (overlap) {
      throw new BadRequestException({
        code: 'INDUSTRY_FEATURE_CONTRADICTION',
        message: `Module ${overlap} cannot be both enabled and disabled.`,
      });
    }
    const known = new Set<string>(Object.values(TENANT_FEATURE_KEYS));
    const unknownFeature = [
      ...dto.enableFeatureKeys,
      ...dto.disableFeatureKeys,
    ].find((key) => !known.has(key));
    if (unknownFeature) {
      throw new BadRequestException({
        code: 'INDUSTRY_FEATURE_UNKNOWN',
        message: `Unsupported module ${unknownFeature}.`,
      });
    }
    return {
      enableFeatureKeys: dto.enableFeatureKeys,
      disableFeatureKeys: dto.disableFeatureKeys,
      profileKeys: dto.profileKeys,
      overwriteIndustry: dto.overwriteIndustry === true,
    };
  }

  private async loadWorkState(
    db: Pick<PrismaService, 'workUnit' | 'workProfile'>,
    tenantId: string,
  ) {
    const [units, profiles] = await Promise.all([
      db.workUnit.findMany({
        where: { tenantId },
        select: { key: true, name: true, kind: true, isActive: true },
      }),
      db.workProfile.findMany({
        where: { tenantId },
        select: {
          key: true,
          name: true,
          description: true,
          isActive: true,
          versions: {
            orderBy: { version: 'desc' },
            select: { status: true, definition: true },
          },
        },
      }),
    ]);
    return {
      units,
      profiles: profiles.map((profile) => ({
        key: profile.key,
        name: profile.name,
        description: profile.description,
        isActive: profile.isActive,
        hasDraft: profile.versions.some(
          (version) => version.status === WorkProfileVersionStatus.DRAFT,
        ),
        latestPublishedDefinition:
          profile.versions.find(
            (version) => version.status === WorkProfileVersionStatus.PUBLISHED,
          )?.definition ?? null,
      })),
    };
  }

  private async loadState(
    user: AuthenticatedUser,
  ): Promise<IndustrySetupState> {
    const [resolved, settings, work] = await Promise.all([
      this.features.getResolvedTenantFeatures(user.tenantId),
      this.settings.getTenantSettings(user.tenantId),
      this.loadWorkState(this.prisma, user.tenantId),
    ]);
    const industry = settings.settings.organization?.industry;
    return {
      currentIndustry:
        typeof industry === 'string' && industry.trim() ? industry : null,
      features: resolved.items.map((item) => ({
        key: item.key,
        label: item.label,
        isIncludedInPlan: item.isIncludedInPlan,
        isEnabled: item.isEnabled,
      })),
      existingUnits: work.units,
      existingProfiles: work.profiles,
      /*
       * The decision the work-profiles controller itself makes for a write
       * (`work-profiles.manage` plus one of its matrix privileges, elevated
       * roles included), so the preview never promises what the apply step
       * would have been refused.
       */
      canManageWorkProfiles: satisfiesPermissionRequirement(user, {
        legacyKeys: [WORK_PROFILES_MANAGE],
        rbac: [
          {
            entityKey: ENTITY_KEYS.EMPLOYEES,
            privilege: SecurityPrivilege.MANAGE,
          },
          {
            entityKey: ENTITY_KEYS.CUSTOMIZATION,
            privilege: SecurityPrivilege.CONFIGURE,
          },
        ],
      }),
    };
  }
}
