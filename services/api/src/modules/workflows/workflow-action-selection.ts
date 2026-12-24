import type { WorkflowActionType } from '@prisma/client';
import type { TenantFeatureKey } from '../../common/constants/tenant-features';
import { satisfiesPermissionRequirement } from '../../common/security/permission-evaluation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  WORKFLOW_ACTION_REGISTRY,
  type WorkflowActionDefinition,
  type WorkflowActionFieldSchema,
  type WorkflowActionStage,
  type WorkflowExecutionIdentity,
} from './workflow-registry';

/**
 * DP-MASTER WP-19.S1: which registered actions a given author may select.
 *
 * Pure on purpose. The caller resolves the tenant's entitlement (a database
 * read behind a cache) once and passes the answer in, so the decision itself is
 * a function of its inputs and can be proved without a Nest app. The same
 * function backs the builder's option list and the authoring check, so what the
 * builder hides is exactly what the server refuses: a list that merely hid
 * options would be cosmetic, and a refusal the list did not anticipate would be
 * a trap.
 */

export type WorkflowActionRefusal =
  | 'NOT_ENTITLED'
  | 'MISSING_PRIVILEGE'
  | 'STAGE_INCOMPATIBLE';

export interface WorkflowActionSelectionContext {
  readonly user: Pick<
    AuthenticatedUser,
    'permissionKeys' | 'rolePrivileges' | 'roleKeys'
  >;
  /**
   * Whether the tenant holds a feature. Called only for providers that name one.
   * Return true when entitlement is not being enforced (the caller decides that).
   */
  readonly isEntitled: (feature: TenantFeatureKey) => boolean;
  /**
   * EVALUATE: judge the author's privileges here (the builder's option list).
   * ROUTE_GUARD: the caller is a handler whose `PermissionsGuard` already
   * required the same keys, so they are not asked a second time. The spec proves
   * the two requirements are one by reaching both through the shipped roles.
   */
  readonly privileges: 'EVALUATE' | 'ROUTE_GUARD';
  /** The stage the workflow is being authored for. */
  readonly stage: WorkflowActionStage;
}

export interface WorkflowActionDecision {
  readonly type: WorkflowActionType;
  readonly selectable: boolean;
  readonly refusal: WorkflowActionRefusal | null;
}

export function decideWorkflowAction(
  type: WorkflowActionType,
  context: WorkflowActionSelectionContext,
): WorkflowActionDecision {
  const definition = WORKFLOW_ACTION_REGISTRY[type];
  const refuse = (refusal: WorkflowActionRefusal): WorkflowActionDecision => ({
    type,
    selectable: false,
    refusal,
  });

  // Order is deliberate: entitlement is the contract and is checked before the
  // person, so a tenant that did not buy the feature is told so whoever asks.
  if (definition.entitlement && !context.isEntitled(definition.entitlement)) {
    return refuse('NOT_ENTITLED');
  }
  if (
    context.privileges === 'EVALUATE' &&
    !satisfiesPermissionRequirement(context.user, definition.requiredPrivileges)
  ) {
    return refuse('MISSING_PRIVILEGE');
  }
  if (!definition.allowedStages.includes(context.stage)) {
    return refuse('STAGE_INCOMPATIBLE');
  }
  return { type, selectable: true, refusal: null };
}

/** The plan features any provider names, so a caller can resolve each once. */
export function entitlementsRequiredByWorkflowActions(): TenantFeatureKey[] {
  const features = new Set<TenantFeatureKey>();
  for (const definition of Object.values(WORKFLOW_ACTION_REGISTRY)) {
    if (definition.entitlement) features.add(definition.entitlement);
  }
  return [...features];
}

export interface WorkflowActionOption {
  readonly value: WorkflowActionType;
  readonly label: string;
  readonly executionIdentity: WorkflowExecutionIdentity;
  readonly allowedStages: readonly WorkflowActionStage[];
  readonly configSchema: readonly WorkflowActionFieldSchema[];
}

/** The providers this author may select: inaccessible ones are absent, not disabled. */
export function selectableWorkflowActions(
  context: WorkflowActionSelectionContext,
): WorkflowActionOption[] {
  return (Object.keys(WORKFLOW_ACTION_REGISTRY) as WorkflowActionType[])
    .filter((type) => decideWorkflowAction(type, context).selectable)
    .map((type) => {
      const definition: WorkflowActionDefinition =
        WORKFLOW_ACTION_REGISTRY[type];
      return {
        value: type,
        label: definition.label,
        executionIdentity: definition.executionIdentity,
        allowedStages: definition.allowedStages,
        configSchema: definition.configSchema,
      };
    });
}
