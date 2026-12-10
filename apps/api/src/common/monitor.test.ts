import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let webhook = 'http://alerts.test/hook';
vi.mock('../config', () => ({
  config: () => ({ NODE_ENV: 'production', ALERT_WEBHOOK_URL: webhook, HEARTBEAT_URL: '', METRICS_TOKEN: '' }),
}));
const { lateJobs, MonitorService, percentile, summarize } = await import('./monitor');
import type { RedisService } from './services';

const fakeRedis = { client: {} } as unknown as RedisService;

describe('percentile and summarize', () => {
  it('finds the value below which a share of the numbers fall', () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(percentile(sorted, 0.5)).toBe(50);
    expect(percentile(sorted, 0.95)).toBe(95);
    expect(percentile(sorted, 0.99)).toBe(99);
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([7], 0.99)).toBe(7);
  });

  it('counts server errors (5xx) separately from caller errors (4xx) and only looks inside the window', () => {
    const now = 1_000_000_000;
    const minute = 60_000;
    const samples = [
      { t: now - 10 * minute, status: 500, ms: 900 }, // too old for a 5-minute window
      { t: now - 4 * minute, status: 200, ms: 40 },
      { t: now - 3 * minute, status: 200, ms: 60 },
      { t: now - 2 * minute, status: 404, ms: 5 },
      { t: now - 1 * minute, status: 502, ms: 800 },
    ];
    const five = summarize(samples, now, 5 * minute);
    expect(five.requests).toBe(4);
    expect(five.serverErrors).toBe(1);
    expect(five.clientErrors).toBe(1);
    expect(five.errorRate).toBe(0.25);
    expect(five.p95).toBe(800);
    const sixty = summarize(samples, now, 60 * minute);
    expect(sixty.requests).toBe(5);
    expect(sixty.serverErrors).toBe(2);
  });

  it('says zero for an empty window instead of failing', () => {
    expect(summarize([], Date.now(), 60_000)).toEqual({ requests: 0, serverErrors: 0, errorRate: 0, clientErrors: 0, p50: 0, p95: 0, p99: 0 });
  });
});

describe('lateJobs', () => {
  const schedules = { 'task-reminders': { every: 60_000 }, 'appointment-reminders': { every: 5 * 60_000 }, 'morning-summary': { pattern: '0 8 * * *' } };
  const now = 10_000_000;

  it('flags a repeating job that has not finished for three intervals (and at least 5 minutes)', () => {
    const runs = {
      'task-reminders': { at: now - 6 * 60_000, ok: true }, // every minute, silent for 6: late
      'appointment-reminders': { at: now - 12 * 60_000, ok: true }, // every 5 minutes, silent for 12: not yet (limit is 15)
    };
    expect(lateJobs(schedules, runs, now)).toEqual([{ job: 'task-reminders', minutesSinceLastRun: 6 }]);
  });

  it('does not check daily jobs, and treats "never ran" as late unless the system has only just started', () => {
    expect(lateJobs(schedules, {}, now).map((j) => j.job).sort()).toEqual(['appointment-reminders', 'task-reminders']);
    expect(lateJobs(schedules, {}, now, true)).toEqual([]);
  });
});

describe('alerts', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    webhook = 'http://alerts.test/hook';
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends the message, with the environment, to the alert address', async () => {
    const monitor = new MonitorService(fakeRedis);
    expect(await monitor.alert('job-failed:x', 'it broke')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://alerts.test/hook');
    const body = JSON.parse(init.body);
    expect(body.text).toBe('[Arrow Fitness production] job-failed:x: it broke');
    expect(body.content).toBe(body.text);
  });

  it('does not repeat the same kind within 10 minutes, but sends a different kind and the same kind later', async () => {
    const monitor = new MonitorService(fakeRedis);
    const t0 = 5_000_000_000;
    expect(await monitor.alert('a', 'first', t0)).toBe(true);
    expect(await monitor.alert('a', 'again', t0 + 60_000)).toBe(false);
    expect(await monitor.alert('b', 'other', t0 + 60_000)).toBe(true);
    expect(await monitor.alert('a', 'much later', t0 + 11 * 60_000)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('sends at most 30 an hour so a broken system cannot flood the phone', async () => {
    const monitor = new MonitorService(fakeRedis);
    const t0 = 7_000_000_000;
    let sent = 0;
    for (let i = 0; i < 40; i++) if (await monitor.alert(`kind-${i}`, 'x', t0 + i * 1000)) sent++;
    expect(sent).toBe(30);
  });

  it('does nothing (and does not fail) when no alert address is set, or when the address is down', async () => {
    webhook = '';
    const quiet = new MonitorService(fakeRedis);
    expect(await quiet.alert('a', 'x')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    webhook = 'http://alerts.test/hook';
    fetchMock.mockRejectedValueOnce(new Error('connection refused'));
    const noisy = new MonitorService(fakeRedis);
    await expect(noisy.alert('a', 'x')).resolves.toBe(false);
  });
});

describe('request recording', () => {
  it('keeps what it was told and reports it', () => {
    const monitor = new MonitorService(fakeRedis);
    const now = Date.now();
    monitor.recordRequest(200, 30, now);
    monitor.recordRequest(500, 700, now);
    const stats = monitor.requestStats(now + 1000);
    expect(stats.last5min.requests).toBe(2);
    expect(stats.last5min.serverErrors).toBe(1);
    expect(stats.last60min.p99).toBe(700);
  });
});
