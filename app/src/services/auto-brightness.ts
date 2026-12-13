import { isDisplayOn, setBrightness } from "./display.ts";
import { getSensorData } from "./sensors.ts";

export function luxToPercent(lux: number): number {
  if (lux < 10) return 25;
  if (lux > 500) return 100;
  const ratio = (Math.log(lux) - Math.log(10)) / (Math.log(500) - Math.log(10));
  return Math.round(25 + ratio * 75);
}

let timerId: ReturnType<typeof setInterval> | undefined;
let manualOverrideUntil: number = 0;

export function suppressAutoBrightness(): void {
  manualOverrideUntil = Date.now() + 5 * 60 * 1000;
}

export function startAutoBrightness(intervalMs = 30_000): void {
  if (timerId !== undefined) return;
  console.log("[auto-brightness] Started");

  timerId = setInterval(async () => {
    if (!isDisplayOn()) return;
    if (Date.now() < manualOverrideUntil) return;

    const sensor = getSensorData();
    if (sensor.light !== null) {
      const percent = luxToPercent(sensor.light);
      await setBrightness(percent);
    }
  }, intervalMs);
}
