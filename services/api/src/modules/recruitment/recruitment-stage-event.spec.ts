/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { RecruitmentService } from './recruitment.service';

/*
 * DP-MASTER/WP-04.S1 (A01, A02). Moving an application announces
 * recruitment.application.stage.changed after the move commits, and a delivery
 * failure never undoes or blocks the move.
 */

const TX = { marker: 'tx' };

function harness(emit: jest.Mock, enqueued = false) {
  const repository = {
    findApplicationById: jest.fn().mockResolvedValue({
      id: 'app-1',
      candidateId: 'cand-1',
      jobOpeningId: 'job-1',
      stage: 'APPLIED',
      notes: null,
    }),
    findJobOpeningById: jest.fn().mockResolvedValue({
      pipeline: null,
      pipelineId: null,
    }),
    updateApplication: jest.fn(),
    createApplicationStageHistory: jest
      .fn()
      .mockResolvedValue({ id: 'hist-1' }),
    updateCandidate: jest.fn(),
  };
  const enqueue = jest.fn().mockResolvedValue(enqueued);
  // `commitFails` models a crash/failure AFTER the callback ran but before COMMIT.
  const state = { commitFails: false };
  const prisma = {
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => {
      const result = await fn(TX);
      if (state.commitFails) throw new Error('commit failed');
      return result;
    }),
  };
  const service = Object.assign(Object.create(RecruitmentService.prototype), {
    recruitmentRepository: repository,
    prisma,
    notificationsService: {
      emit,
      enqueueWorkflowEventInTransaction: enqueue,
    },
    logger: { warn: jest.fn() },
    resolvePipelineForJobOpening: jest.fn().mockResolvedValue(null),
    validateApplicationStageMove: jest.fn(),
    createApplicationHistorySnapshot: jest.fn(),
    findApplicationById: jest.fn().mockResolvedValue({ id: 'app-1' }),
  }) as RecruitmentService;
  return { service, repository, prisma, enqueue, state };
}

const USER = { tenantId: 'tenant-1', userId: 'user-1' } as never;

describe('RecruitmentService.moveApplicationStage event', () => {
  it('emits the stage change after the transaction, without candidate contact data', async () => {
    const emit = jest.fn().mockResolvedValue(undefined);
    const { service, prisma } = harness(emit);
    await service.moveApplicationStage(USER, 'app-1', {
      stage: 'SCREENING',
    } as never);

    expect(emit).toHaveBeenCalledTimes(1);
    const call = emit.mock.calls[0][0];
    expect(call).toMatchObject({
      tenantId: 'tenant-1',
      eventKey: 'recruitment.application.stage.changed',
      moduleKey: 'recruitment',
      relatedEntityType: 'application',
      relatedEntityId: 'app-1',
    });
    expect(call.metadata).toMatchObject({
      fromStage: 'APPLIED',
      toStage: 'SCREENING',
    });
    expect(JSON.stringify(call.metadata)).not.toMatch(/@/);
    expect(prisma.$transaction.mock.invocationCallOrder[0]).toBeLessThan(
      emit.mock.invocationCallOrder[0],
    );
  });

  it('still completes the move when the announcement fails', async () => {
    const emit = jest.fn().mockRejectedValue(new Error('queue down'));
    const { service, repository } = harness(emit);
    await expect(
      service.moveApplicationStage(USER, 'app-1', {
        stage: 'SCREENING',
      } as never),
    ).resolves.toEqual({ id: 'app-1' });
    expect(repository.updateApplication).toHaveBeenCalled();
  });
});

describe('RecruitmentService.moveApplicationStage transactional workflow enqueue (WP-03.S6)', () => {
  it('writes the workflow event through the transaction client, then announces without re-dispatching', async () => {
    const emit = jest.fn().mockResolvedValue(undefined);
    const { service, enqueue } = harness(emit, true);
    await service.moveApplicationStage(USER, 'app-1', {
      stage: 'SCREENING',
    } as never);

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0]).toBe(TX);
    expect(enqueue.mock.calls[0][1]).toMatchObject({
      eventKey: 'recruitment.application.stage.changed',
      transitionId: 'stage:hist-1',
    });
    expect(emit.mock.calls[0][0]).toMatchObject({
      workflowEnqueued: true,
      transitionId: 'stage:hist-1',
    });
  });

  it('a failure after the domain write but before commit leaves no announcement', async () => {
    const emit = jest.fn().mockResolvedValue(undefined);
    const { service, state } = harness(emit, true);
    state.commitFails = true;
    await expect(
      service.moveApplicationStage(USER, 'app-1', {
        stage: 'SCREENING',
      } as never),
    ).rejects.toThrow('commit failed');
    expect(emit).not.toHaveBeenCalled();
  });

  it('when the event is not durable the post-commit path dispatches as before', async () => {
    const emit = jest.fn().mockResolvedValue(undefined);
    const { service } = harness(emit, false);
    await service.moveApplicationStage(USER, 'app-1', {
      stage: 'SCREENING',
    } as never);
    expect(emit.mock.calls[0][0].workflowEnqueued).toBe(false);
  });

  it('a failed enqueue rolls the stage move back instead of losing the event', async () => {
    const emit = jest.fn().mockResolvedValue(undefined);
    const { service, enqueue } = harness(emit, true);
    enqueue.mockRejectedValueOnce(new Error('outbox write failed'));
    await expect(
      service.moveApplicationStage(USER, 'app-1', {
        stage: 'SCREENING',
      } as never),
    ).rejects.toThrow('outbox write failed');
    expect(emit).not.toHaveBeenCalled();
  });
});
