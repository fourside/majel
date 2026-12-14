import {
  forecastSummary,
  getForecast,
  getWeather,
  resolvePlace,
} from "../services/weather.ts";
import { getSensorData } from "../services/sensors.ts";
import * as audioPlayer from "../services/audio-player.ts";
import { cancelTimer, setTimer } from "../services/timer.ts";
import { type Mode, timerMessage } from "./definitions.ts";
import type { EnvironmentReading, Settled } from "./receipt.ts";
import { type Authorized, isAuthorized } from "../services/gate.ts";
import { type Capabilities, capabilities } from "./capabilities.ts";

const done = (changed: boolean, spoken: string): Settled => ({
  kind: "done",
  changed,
  spoken,
});

async function execute(a: Authorized): Promise<Settled> {
  if (!isAuthorized(a)) {
    return { kind: "failed", reason: "認可されていない操作は実行しません。" };
  }
  const c = a.command;
  switch (c.kind) {
    case "get_weather": {
      const resolved = await resolvePlace(c.place ?? undefined);
      if (!resolved.ok) return { kind: "ask", question: resolved.ask };
      const now = await getWeather(resolved.place);
      const days = await getForecast(resolved.place).catch(() => []);
      return {
        kind: "read",
        of: "weather",
        data: {
          ...now,
          ...(days[0] && { today: forecastSummary(days[0]) }),
          ...(days[1] && { tomorrow: forecastSummary(days[1]) }),
        },
      };
    }
    case "get_current_time": {
      const now = new Date();
      const formatted = now.toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "long",
        hour: "2-digit",
        minute: "2-digit",
      });
      return {
        kind: "read",
        of: "time",
        data: { datetime: formatted },
      };
    }
    case "get_environment": {
      const env = getSensorData();
      if (env.temperature === null) {
        return {
          kind: "failed",
          reason: "環境センサーのデータが取得できませんでした。",
        };
      }
      const data: EnvironmentReading = {
        temperature: env.temperature,
        humidity: env.humidity,
        pressure: env.pressure,
        light: env.light,
        timestamp: env.timestamp,
        ...(env.co2 !== null && { co2_ppm: env.co2 }),
      };
      return { kind: "read", of: "environment", data };
    }
    case "stop_audio": {
      if (audioPlayer.getPlaybackState() === "idle") {
        return done(false, "現在、何も再生していません。");
      }
      await audioPlayer.stop();
      return done(true, "再生を停止しました。");
    }
    case "pause_audio": {
      const state = audioPlayer.getPlaybackState();
      if (state === "playing") {
        await audioPlayer.pause();
        return done(true, "一時停止しました。");
      }
      if (state === "paused") {
        return done(false, "すでに一時停止しています。");
      }
      return done(false, "現在、何も再生していません。");
    }
    case "resume_audio": {
      const state = audioPlayer.getPlaybackState();
      if (state === "paused") {
        await audioPlayer.resume();
        return done(true, "再生を再開しました。");
      }
      if (state === "playing") {
        return done(false, "すでに再生しています。");
      }
      return done(false, "再開できる音がありません。");
    }
    case "set_timer": {
      const { replaced } = setTimer(c.seconds, c.label ?? "タイマー");
      return done(true, timerMessage(c.seconds, c.label, replaced));
    }
    case "cancel_timer": {
      const result = cancelTimer();
      if (!result.ok) return done(false, result.reason);
      return done(true, "タイマーをキャンセルしました。");
    }
  }
}

export function capabilitiesFor(mode: Mode): Capabilities {
  return capabilities(mode, execute);
}
