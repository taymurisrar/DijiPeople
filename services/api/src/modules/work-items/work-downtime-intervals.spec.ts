import {
  activeOutageWhere,
  loadOutageIntervals,
} from './work-downtime-intervals';

/*
 * The one shared outage filter. A self-reported outage that is PENDING_REVIEW or
 * REJECTED must never reduce capacity, appear in utilization, the planner, workload or
 * blockedMinutes, so the clause every one of them uses names CONFIRMED explicitly.
 */
describe('activeOutageWhere', () => {
  const from = new Date('2026-03-02T00:00:00.000Z');
  const to = new Date('2026-03-09T00:00:00.000Z');

  it('counts only active, confirmed events of the tenant that touch the period', () => {
    expect(activeOutageWhere('t1', ['e1'], from, to)).toEqual({
      tenantId: 't1',
      status: 'ACTIVE',
      reviewStatus: 'CONFIRMED',
      startsAt: { lt: to },
      OR: [{ endsAt: null }, { endsAt: { gt: from } }],
      affectedEmployeeIds: { hasSome: ['e1'] },
    });
  });

  it('loads intervals through that clause and nothing else', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        startsAt: new Date('2026-03-04T10:00:00.000Z'),
        endsAt: new Date('2026-03-04T12:00:00.000Z'),
        affectedEmployeeIds: ['e1'],
      },
    ]);
    const map = await loadOutageIntervals(
      { workDowntimeEvent: { findMany } } as never,
      't1',
      ['e1', 'e2'],
      from,
      to,
    );
    expect((findMany.mock.calls[0] as [{ where: unknown }])[0].where).toEqual(
      activeOutageWhere('t1', ['e1', 'e2'], from, to),
    );
    expect(map.get('e1')).toHaveLength(1);
    expect(map.get('e2')).toEqual([]);
  });
});
