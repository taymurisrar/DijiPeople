import { WorkflowActionType } from '@prisma/client';
import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import {
  TENANT_FEATURE_KEY_LIST,
  TENANT_FEATURE_KEYS,
} from '../../common/constants/tenant-features';
import {
  provisionedUser,
  roleCanReach,
  type SystemRoleKey,
} from '../../common/testing/provisioned-role-user';
import { AppError } from '../../common/errors/app-error';
import {
  decideWorkflowAction,
  entitlementsRequiredByWorkflowActions,
  selectableWorkflowActions,
  type WorkflowActionSelectionContext,
} from './workflow-action-selection';
import {
  WORKFLOW_ACTION_REGISTRY,
  WORKFLOW_ACTION_STAGES,
} from './workflow-registry';
import { WorkflowsController } from './workflows.controller';
import { WorkflowsService } from './workflows.service';

/**
 * DP-MASTER WP-19.S1. The provider contract and the one decision that offers and
 * refuses actions. Privileges are proved against the shipped role definitions
 * through the guard's own decision function (roleCanReach), not a typed list.
 */
const ROLES = Object.values(ROLE_KEYS) as SystemRoleKey[];
const DURABLE = 'AFTER_COMMIT_DURABLE' as const;

const context = (
  role: SystemRoleKey,
  overrides: Partial<WorkflowActionSelectionContext> = {},
): WorkflowActionSelectionContext => ({
  user: provisionedUser(role),
  isEntitled: () => true,
  privileges: 'EVALUATE',
  stage: DURABLE,
  ...overrides,
});

describe('workflow action provider contract', () => {
  const entries = Object.entries(WORKFLOW_ACTION_REGISTRY);

  it('gives every provider a schema, identity, privileges and a stage', () => {
    for (const [type, definition] of entries) {
      expect([type, definition.allowedStages.length > 0]).toEqual([type, true]);
      expect([type, definition.configSchema.length > 0]).toEqual([type, true]);
      expect([type, definition.label.trim().length > 0]).toEqual([type, true]);
      expect([
        type,
        ['TENANT_SYSTEM', 'TRIGGERING_ACTOR'].includes(
          definition.executionIdentity,
        ),
      ]).toEqual([type, true]);
      // Selecting an action is an authoring act: it must demand something.
      expect([
        type,
        definition.requiredPrivileges.legacyKeys.length > 0 &&
          definition.requiredPrivileges.rbac.length > 0,
      ]).toEqual([type, true]);
    }
  });

  it('only names stages and features that exist', () => {
    for (const [, definition] of entries) {
      for (const stage of definition.allowedStages) {
        expect(WORKFLOW_ACTION_STAGES).toContain(stage);
      }
      if (definition.entitlement) {
        expect(TENANT_FEATURE_KEY_LIST).toContain(definition.entitlement);
      }
    }
  });

  it('keeps transactionSafe and the allowed stages as one fact', () => {
    for (const [type, definition] of entries) {
      expect([type, definition.transactionSafe]).toEqual([
        type,
        definition.allowedStages.includes('IN_TRANSACTION'),
      ]);
    }
  });

  it('never lets a message-sending provider run in the originating transaction', () => {
    for (const [type, definition] of entries) {
      if (definition.sendsMessages) {
        expect([type, definition.allowedStages]).toEqual([
          type,
          ['AFTER_COMMIT_DURABLE'],
        ]);
      }
    }
  });

  it('has unique field keys per provider', () => {
    for (const [, definition] of entries) {
      const keys = definition.configSchema.map((field) => field.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('describes SEND_EMAIL as a tenant-system, notifications-entitled provider', () => {
    const email = WORKFLOW_ACTION_REGISTRY[WorkflowActionType.SEND_EMAIL];
    expect(email.executionIdentity).toBe('TENANT_SYSTEM');
    expect(email.entitlement).toBe(TENANT_FEATURE_KEYS.NOTIFICATIONS);
    expect(entitlementsRequiredByWorkflowActions()).toEqual([
      TENANT_FEATURE_KEYS.NOTIFICATIONS,
    ]);
  });
});

describe('action selection', () => {
  it('refuses a stage the provider does not allow', () => {
    expect(
      decideWorkflowAction(
        WorkflowActionType.SEND_EMAIL,
        context(ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey, {
          stage: 'IN_TRANSACTION',
        }),
      ),
    ).toEqual({
      type: 'SEND_EMAIL',
      selectable: false,
      refusal: 'STAGE_INCOMPATIBLE',
    });
  });

  it('refuses a tenant that does not hold the feature, even for an administrator', () => {
    const decision = decideWorkflowAction(
      WorkflowActionType.SEND_EMAIL,
      context(ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey, {
        isEntitled: () => false,
      }),
    );
    expect(decision.refusal).toBe('NOT_ENTITLED');
  });

  it('asks the entitlement question about the feature the provider names', () => {
    const asked: string[] = [];
    decideWorkflowAction(
      WorkflowActionType.SEND_EMAIL,
      context(ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey, {
        isEntitled: (feature) => {
          asked.push(feature);
          return true;
        },
      }),
    );
    expect(asked).toEqual([TENANT_FEATURE_KEYS.NOTIFICATIONS]);
  });

  it('reports entitlement before privilege, whoever asks', () => {
    const decision = decideWorkflowAction(
      WorkflowActionType.SEND_EMAIL,
      context(ROLE_KEYS.EMPLOYEE as SystemRoleKey, { isEntitled: () => false }),
    );
    expect(decision.refusal).toBe('NOT_ENTITLED');
  });

  it.each(ROLES)(
    'offers SEND_EMAIL to %s exactly when that role can author a workflow',
    (role) => {
      const decision = decideWorkflowAction(
        WorkflowActionType.SEND_EMAIL,
        context(role),
      );
      expect([
        role,
        decision.selectable,
        decision.selectable ? null : decision.refusal,
      ]).toEqual([
        role,
        roleCanReach(role, WorkflowsController, 'create'),
        roleCanReach(role, WorkflowsController, 'create')
          ? null
          : 'MISSING_PRIVILEGE',
      ]);
    },
  );

  it('does not list an action the author may not select', () => {
    const none = selectableWorkflowActions(
      context(ROLE_KEYS.EMPLOYEE as SystemRoleKey),
    );
    expect(none).toEqual([]);
    const all = selectableWorkflowActions(
      context(ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey),
    );
    expect(all.map((option) => option.value)).toEqual(['SEND_EMAIL']);
    expect(all[0]).toMatchObject({
      label: 'Send email',
      executionIdentity: 'TENANT_SYSTEM',
      allowedStages: ['AFTER_COMMIT_DURABLE'],
    });
  });

  it('holds the privilege check in the guard decision, not a second list', () => {
    // A user holding only the legacy key is refused: both systems are required.
    const legacyOnly = {
      user: {
        roleKeys: ['custom'],
        permissionKeys: ['workflows.manage'],
        rolePrivileges: [],
      },
      isEntitled: () => true,
      privileges: 'EVALUATE',
      stage: DURABLE,
    } as WorkflowActionSelectionContext;
    expect(
      decideWorkflowAction(WorkflowActionType.SEND_EMAIL, legacyOnly).refusal,
    ).toBe('MISSING_PRIVILEGE');
  });
});

describe('workflow authoring enforces the same selection', () => {
  function build(options: { entitled: boolean; role: SystemRoleKey }) {
    const entitlements = {
      isOffered: jest.fn().mockResolvedValue(options.entitled),
    };
    const service = Object.assign(Object.create(WorkflowsService.prototype), {
      entitlements,
    }) as WorkflowsService;
    const user = {
      tenantId: 't1',
      userId: 'u1',
      ...provisionedUser(options.role),
    } as never;
    const assert = (actions: Array<{ type?: string }>) =>
      (
        service as unknown as {
          assertActionsSelectable: (u: never, a: unknown) => Promise<void>;
        }
      ).assertActionsSelectable(user, actions);
    return { assert, entitlements };
  }

  it('accepts an entitled, privileged author', async () => {
    const { assert, entitlements } = build({
      entitled: true,
      role: ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey,
    });
    await expect(assert([{}])).resolves.toBeUndefined();
    expect(entitlements.isOffered).toHaveBeenCalledWith('t1', [
      TENANT_FEATURE_KEYS.NOTIFICATIONS,
    ]);
  });

  it('refuses a tenant without the feature with the plan error', async () => {
    const { assert } = build({
      entitled: false,
      role: ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey,
    });
    await expect(assert([{ type: 'SEND_EMAIL' }])).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it('leaves privileges to the route guard, which requires the same keys', async () => {
    const { assert } = build({
      entitled: true,
      role: ROLE_KEYS.EMPLOYEE as SystemRoleKey,
    });
    await expect(assert([{}])).resolves.toBeUndefined();
    for (const role of ROLES) {
      const required = roleCanReach(role, WorkflowsController, 'create');
      expect(roleCanReach(role, WorkflowsController, 'update')).toBe(required);
      expect(
        decideWorkflowAction(WorkflowActionType.SEND_EMAIL, context(role))
          .selectable,
      ).toBe(required);
    }
  });

  it('leaves an unregistered type to the action builder to name', async () => {
    const { assert } = build({
      entitled: true,
      role: ROLE_KEYS.EMPLOYEE as SystemRoleKey,
    });
    await expect(assert([{ type: 'RUN_SCRIPT' }])).resolves.toBeUndefined();
  });
});

describe('builder options list only selectable actions', () => {
  function build(entitled: boolean) {
    const service = Object.assign(Object.create(WorkflowsService.prototype), {
      entitlements: { isOffered: jest.fn().mockResolvedValue(entitled) },
      notificationsRepository: {
        listScopeTargets: jest.fn().mockResolvedValue({}),
        listEvents: jest.fn().mockResolvedValue([]),
        listTemplates: jest.fn().mockResolvedValue([]),
      },
    }) as WorkflowsService;
    return (role: SystemRoleKey) =>
      service.builderOptions({
        tenantId: 't1',
        userId: 'u1',
        ...provisionedUser(role),
      } as never);
  }

  it('offers the action to an entitled author who may use it', async () => {
    const options = await build(true)(ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey);
    expect(options.actions.map((a) => a.value)).toEqual(['SEND_EMAIL']);
  });

  it('omits it when the tenant did not buy the feature', async () => {
    const options = await build(false)(ROLE_KEYS.GLOBAL_ADMIN as SystemRoleKey);
    expect(options.actions).toEqual([]);
  });

  it('omits it for a role without workflow authoring rights', async () => {
    const options = await build(true)(ROLE_KEYS.EMPLOYEE as SystemRoleKey);
    expect(options.actions).toEqual([]);
  });
});
