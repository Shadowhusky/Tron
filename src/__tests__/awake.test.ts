import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mac = vi.hoisted(() => ({
  held: new Set<number>(),
  last: 0,
  onBattery: false,
  hears: new Map<string, () => void>(),
  setTo: null as unknown as (settings: object) => void,
  page: { backgroundThrottling: true },
}));
vi.mock("electron", () => ({
  powerSaveBlocker: { start: () => (mac.held.add(++mac.last), mac.last), stop: (id: number) => mac.held.delete(id) },
  powerMonitor: { on: (event: string, hear: () => void) => mac.hears.set(event, hear), isOnBatteryPower: () => mac.onBattery },
}));
vi.mock("../../electron/ipc/config", () => ({ onSettings: (hear: (settings: object) => void) => (mac.setTo = hear) }));

const MINUTE = 60_000;
let awake: typeof import("../../electron/awake");
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(mac, { held: new Set(), onBattery: false, page: { backgroundThrottling: true } });
  awake = await import("../../electron/awake");
  awake.stayAwake(() => ({ isDestroyed: () => false, webContents: mac.page }) as never);
});
afterEach(() => vi.useRealTimers());

const isAwake = () => mac.held.size === 1;
const isSlowed = () => mac.page.backgroundThrottling;

it("stays awake and at its pace until the agent is done", () => {
  expect([isAwake(), isSlowed()]).toEqual([false, true]);
  awake.goesOn({ works: true });
  vi.advanceTimersByTime(600 * MINUTE);
  expect([isAwake(), isSlowed()]).toEqual([true, false]);
  awake.goesOn({ works: false });
  expect([isAwake(), isSlowed()]).toEqual([false, true]);
});

it("where devices can come, leaves the time to pick up the phone", () => {
  awake.goesOn({ served: true });
  expect(isAwake()).toBe(false);
  awake.goesOn({ works: true });
  vi.advanceTimersByTime(90 * MINUTE);
  awake.goesOn({ works: false, asks: true });
  expect([isAwake(), isSlowed()]).toEqual([true, false]);
  vi.advanceTimersByTime(29 * MINUTE);
  expect(isAwake()).toBe(true);
  vi.advanceTimersByTime(2 * MINUTE);
  // The question still stands there, and what comes of it is seen at once.
  expect([isAwake(), isSlowed()]).toEqual([false, false]);
});

it("stays awake while a device uses it, and a while longer", () => {
  awake.goesOn({ served: true });
  for (let n = 0; n < 5; n++) {
    awake.deviceLooks();
    vi.advanceTimersByTime(20 * MINUTE);
    expect([isAwake(), isSlowed()]).toEqual([true, false]);
  }
  vi.advanceTimersByTime(11 * MINUTE);
  expect([isAwake(), isSlowed()]).toEqual([false, true]);
});

it("falls asleep beside an agent when somebody wants that, and only the pace stays", () => {
  mac.setTo({ aiBehavior: { staysAwake: false } });
  awake.goesOn({ served: true, works: true });
  expect([isAwake(), isSlowed()]).toEqual([false, false]);
  awake.goesOn({ works: false });
  expect(isAwake()).toBe(false);
  mac.setTo({ aiBehavior: { staysAwake: true } });
  awake.goesOn({ works: true });
  expect(isAwake()).toBe(true);
});

it("stays awake for devices when somebody wants that, but not on battery", () => {
  mac.setTo({ webServer: { staysAwake: true } });
  expect(isAwake()).toBe(false);
  awake.goesOn({ served: true });
  vi.advanceTimersByTime(600 * MINUTE);
  expect([isAwake(), isSlowed()]).toEqual([true, true]);
  mac.onBattery = true;
  mac.hears.get("on-battery")!();
  expect(isAwake()).toBe(false);
  mac.onBattery = false;
  mac.hears.get("on-ac")!();
  expect(isAwake()).toBe(true);
  awake.goesOn({ served: false });
  expect(isAwake()).toBe(false);
});
