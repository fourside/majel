import { useEffect, useState } from "preact/hooks";
import { formatTemperature, wmoCodeToIcon } from "../../static/lib/weather.ts";
import styles from "./Weather.module.css";

export interface WeatherData {
  weatherCode: number;
  temperature: number;
}

export function Weather() {
  const [weather, setWeather] = useState<WeatherData | null>(null);

  useEffect(() => {
    fetchWeather().then(setWeather);
    const timer = setInterval(
      () => fetchWeather().then(setWeather),
      10 * 60_000,
    );
    return () => clearInterval(timer);
  }, []);

  return <WeatherView weather={weather} />;
}

export function WeatherView({ weather }: { weather: WeatherData | null }) {
  const iconSrc = weather ? wmoCodeToIcon(weather.weatherCode) : "";
  const iconAlt = weather ? `weather-${weather.weatherCode}` : "--";
  const temp = weather ? formatTemperature(weather.temperature) : "--°C";

  return (
    <div class={styles.info}>
      <img
        class={styles.icon}
        src={iconSrc}
        alt={iconAlt}
        width="44"
        height="44"
      />
      <span class={styles.temp}>{temp}</span>
    </div>
  );
}

async function fetchWeather(): Promise<WeatherData | null> {
  try {
    const res = await fetch("/api/weather");
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } catch {
    return null;
  }
}
