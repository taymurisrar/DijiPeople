import {
  addBusinessMinutes,
  businessMinutesBetween,
  canTransition,
  dueEscalationLevel,
  pauseClock,
  restartClock,
  resumeClock,
  slaView,
  startClock,
  stopClock,
  type BusinessCalendar,
} from './service-case-rules';

// 09:00-17:00 in Asia/Karachi (UTC+5, no DST), Saturday and Sunday off, 2027-01-06 (a Wednesday) a holiday.
const cal: BusinessCalendar = {
  timeZone: 'Asia/Karachi',
  weekendDays: [0, 6],
  holidays: new Set(['2027-01-06']),
  startMinute: 540,
  endMinute: 1020,
};
// Karachi wall time to a UTC Date.
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:00`);

describe('service case status transitions', () => {
  it('allows the working path and nothing out of a terminal status', () => {
    expect(canTransition('OPEN', 'IN_PROGRESS')).toBe(true);
    expect(canTransition('IN_PROGRESS', 'PENDING_REQUESTER')).toBe(true);
    expect(canTransition('PENDING_REQUESTER', 'IN_PROGRESS')).toBe(true);
    expect(canTransition('RESOLVED', 'CLOSED')).toBe(true);
    expect(canTransition('RESOLVED', 'IN_PROGRESS')).toBe(true);
    expect(canTransition('CLOSED', 'IN_PROGRESS')).toBe(false);
    expect(canTransition('CANCELLED', 'OPEN')).toBe(false);
    expect(canTransition('OPEN', 'CLOSED')).toBe(false);
    expect(canTransition('IN_PROGRESS', 'OPEN')).toBe(false);
  });
});

describe('business calendar arithmetic', () => {
  it('adds minutes inside one working day', () => {
    // Monday 2027-01-04 10:00 + 60 minutes
    expect(addBusinessMinutes(at('2027-01-04', '10:00'), 60, cal)).toEqual(
      at('2027-01-04', '11:00'),
    );
  });
  it('carries the remainder to the next working day', () => {
    // Monday 16:30 + 90 minutes: 30 today, 60 on Tuesday from 09:00
    expect(addBusinessMinutes(at('2027-01-04', '16:30'), 90, cal)).toEqual(
      at('2027-01-05', '10:00'),
    );
  });
  it('starts counting at opening when raised out of hours', () => {
    expect(addBusinessMinutes(at('2027-01-04', '07:00'), 30, cal)).toEqual(
      at('2027-01-04', '09:30'),
    );
    expect(addBusinessMinutes(at('2027-01-04', '19:00'), 30, cal)).toEqual(
      at('2027-01-05', '09:30'),
    );
  });
  it('skips weekends and holidays', () => {
    // Friday 2027-01-08 16:00 + 120: 60 Friday, then Sat/Sun skipped, 60 on Monday 11th
    expect(addBusinessMinutes(at('2027-01-08', '16:00'), 120, cal)).toEqual(
      at('2027-01-11', '10:00'),
    );
    // Tuesday 5th 16:00 + 120: 60 Tuesday, Wednesday 6th is a holiday, 60 Thursday 7th
    expect(addBusinessMinutes(at('2027-01-05', '16:00'), 120, cal)).toEqual(
      at('2027-01-07', '10:00'),
    );
  });
  it('measures the same span back', () => {
    expect(
      businessMinutesBetween(
        at('2027-01-04', '16:30'),
        at('2027-01-05', '10:00'),
        cal,
      ),
    ).toBe(90);
    expect(
      businessMinutesBetween(
        at('2027-01-08', '16:00'),
        at('2027-01-11', '10:00'),
        cal,
      ),
    ).toBe(120);
    expect(
      businessMinutesBetween(
        at('2027-01-09', '10:00'),
        at('2027-01-10', '10:00'),
        cal,
      ),
    ).toBe(0);
    expect(
      businessMinutesBetween(
        at('2027-01-05', '10:00'),
        at('2027-01-04', '10:00'),
        cal,
      ),
    ).toBe(0);
  });
});

describe('the SLA clock', () => {
  const start = at('2027-01-04', '09:00');

  it('pauses by settling the minutes used and resumes with the minutes left', () => {
    const running = startClock(start, 240, cal);
    expect(running.dueAt).toEqual(at('2027-01-04', '13:00'));
    const paused = pauseClock(running, at('2027-01-04', '10:00'), cal);
    expect(paused).toMatchObject({
      state: 'PAUSED',
      consumedMinutes: 60,
      dueAt: null,
      runningSince: null,
    });
    // Waiting a whole weekend costs nothing; resume Monday 11th 09:00 with 180 left.
    const resumed = resumeClock(paused, at('2027-01-11', '09:00'), cal);
    expect(resumed.state).toBe('RUNNING');
    expect(resumed.dueAt).toEqual(at('2027-01-11', '12:00'));
  });

  it('does nothing when the state does not fit', () => {
    const running = startClock(start, 60, cal);
    expect(resumeClock(running, start, cal)).toBe(running);
    const paused = pauseClock(running, at('2027-01-04', '09:30'), cal);
    expect(pauseClock(paused, at('2027-01-04', '09:45'), cal)).toBe(paused);
  });

  it('stops for good and restarts with the used minutes still counted', () => {
    const running = startClock(start, 120, cal);
    const stopped = stopClock(running, at('2027-01-04', '10:30'), cal);
    expect(stopped).toMatchObject({ state: 'STOPPED', consumedMinutes: 90 });
    const again = restartClock(stopped, at('2027-01-05', '09:00'), cal);
    expect(again.dueAt).toEqual(at('2027-01-05', '09:30'));
  });

  it('reports the view a person sees', () => {
    const running = startClock(start, 120, cal);
    const now = at('2027-01-04', '09:30');
    expect(slaView(running, false, now, 30, cal)).toBe('ON_TRACK');
    expect(slaView(running, false, at('2027-01-04', '10:45'), 30, cal)).toBe(
      'DUE_SOON',
    );
    expect(slaView(running, false, at('2027-01-04', '11:00'), 30, cal)).toBe(
      'BREACHED',
    );
    expect(slaView(pauseClock(running, now, cal), false, now, 30, cal)).toBe(
      'PAUSED',
    );
    expect(slaView(stopClock(running, now, cal), false, now, 30, cal)).toBe(
      'MET',
    );
    expect(slaView(stopClock(running, now, cal), true, now, 30, cal)).toBe(
      'BREACHED',
    );
  });

  it('fires escalation levels only while minutes are being spent', () => {
    const running = startClock(start, 60, cal);
    const levels = [
      { level: 1, offsetMinutes: 0 },
      { level: 2, offsetMinutes: 60 },
    ];
    expect(
      dueEscalationLevel(running, at('2027-01-04', '09:59'), cal, levels),
    ).toBe(0);
    expect(
      dueEscalationLevel(running, at('2027-01-04', '10:00'), cal, levels),
    ).toBe(1);
    expect(
      dueEscalationLevel(running, at('2027-01-04', '11:00'), cal, levels),
    ).toBe(2);
    const paused = pauseClock(running, at('2027-01-04', '09:30'), cal);
    expect(
      dueEscalationLevel(paused, at('2027-01-11', '11:00'), cal, levels),
    ).toBe(0);
  });
});
