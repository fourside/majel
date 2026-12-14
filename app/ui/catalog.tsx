import { render } from "preact";
import { useState } from "preact/hooks";
import { Clock } from "./components/Clock.tsx";
import { VoicePanel } from "./components/VoicePanel.tsx";
import type { Exchange, Tail } from "./voice.ts";
import { SensorsView } from "./components/Sensors.tsx";
import { CountdownView } from "./components/Timer.tsx";
import { WeatherView } from "./components/Weather.tsx";
import { DateLabelView } from "./components/DateLabel.tsx";
import { SpriteView } from "./components/Sprite.tsx";
import type { SensorReport } from "../src/messages.ts";
import hourlyStyles from "./components/HourlyAnnounce.module.css";

const mockSensors: SensorReport = {
  temperature: 22.3,
  humidity: 48,
  pressure: 1013.2,
  light: 150,
  lightHistory: [80, 90, 120, 150, 200, 180, 160, 140, 100, 80, 60, 50],
};

const LONG_REPLY =
  "音声アシスタントとして、天気・タイマー・音声操作などのことを行えます。場所や時間の指定があれば正確な情報を取得したり、タイマーを設定して鳴らせたりします。私はMAJELという名前で、音声読み上げを前提にした日本語で応答します。天気の確認、タイマーの設定や停止、室内環境のデータ取得など、いろいろ話しかけてください。";

const talkPanel = (log: Exchange[], tail: Tail) => (
  <div style={{ height: "360px", display: "flex", flexDirection: "column" }}>
    <VoicePanel voice={{ view: "talk", log, tail }} />
  </div>
);

const talkDashboard = (log: Exchange[], tail: Tail) => (
  <div
    class="dashboard voice"
    style={{
      width: "800px",
      height: "480px",
      overflow: "hidden",
      border: "1px solid var(--color-border)",
      borderRadius: "8px",
    }}
  >
    <div class="left">
      <div class="top-line">
        <DateLabelView date="12/14 MON" />
      </div>
      <Clock />
      <SpriteView src={null} />
    </div>
    <div class="right">
      <WeatherView weather={{ weatherCode: 3, temperature: 18 }} />
      <VoicePanel voice={{ view: "talk", log, tail }} />
    </div>
  </div>
);

const entries: { name: string; render: () => preact.ComponentChildren }[] = [
  {
    name: "Dashboard",
    render: () => (
      <div
        class="dashboard"
        style={{
          width: "800px",
          height: "480px",
          overflow: "hidden",
          border: "1px solid var(--color-border)",
          borderRadius: "8px",
        }}
      >
        <div class="left">
          <DateLabelView date="12/5 SAT" />
          <Clock />
          <SpriteView src={null} />
        </div>
        <div class="right">
          <WeatherView weather={{ weatherCode: 3, temperature: 18 }} />
          <SensorsView data={mockSensors} />
        </div>
      </div>
    ),
  },
  {
    name: "Dashboard (long reply)",
    render: () =>
      talkDashboard(
        [{ asked: "あなたの今できることって何ですか？", reply: LONG_REPLY }],
        { kind: "listening" },
      ),
  },
  {
    name: "Dashboard (follow-up thinking)",
    render: () =>
      talkDashboard(
        [
          {
            asked: "きょうのてんきは？",
            reply: "はれです。きおんは十八度です。",
          },
          { asked: "あしたは？", reply: LONG_REPLY },
        ],
        { kind: "thinking", asked: "タイマーを三分セットして" },
      ),
  },
  {
    name: "Clock",
    render: () => <Clock />,
  },
  {
    name: "Weather",
    render: () => (
      <div>
        <WeatherView weather={{ weatherCode: 0, temperature: 22 }} />
      </div>
    ),
  },
  {
    name: "Weather (loading)",
    render: () => (
      <div class="weather">
        <WeatherView weather={null} />
      </div>
    ),
  },
  {
    name: "Sensors",
    render: () => <SensorsView data={mockSensors} />,
  },
  {
    name: "Sensors (no data)",
    render: () => <SensorsView data={null} />,
  },
  {
    name: "Response",
    render: () =>
      talkPanel(
        [
          {
            asked: "きょうのてんきは？",
            reply:
              "きょうのかわさきのてんきは、はれです。きおんは にじゅうにど、しつどは よんじゅうはちパーセントです。",
          },
        ],
        { kind: "quiet" },
      ),
  },
  {
    name: "Response (listening for a follow-up)",
    render: () =>
      talkPanel(
        [
          {
            asked: "きょうのてんきは？",
            reply: "きょうのかわさきのてんきは、はれです。",
          },
        ],
        { kind: "listening" },
      ),
  },
  {
    name: "Timer",
    render: () => (
      <div style={{ display: "grid", gap: "24px" }}>
        <CountdownView face={{ text: "02:22", ringing: false }} />
        <CountdownView face={{ text: "00:00", ringing: true }} />
      </div>
    ),
  },
  {
    name: "HourlyAnnounce",
    render: () => (
      <div
        class={hourlyStyles.overlay}
        style={{
          position: "relative",
          width: "800px",
          height: "480px",
          opacity: 1,
          borderRadius: "8px",
          border: "1px solid var(--color-border)",
        }}
      >
        <div class={hourlyStyles.date}>3/21 FRI</div>
        <div class={hourlyStyles.time}>13:00</div>
        <div class={hourlyStyles.sprite}>
          <SpriteView src={null} />
        </div>
      </div>
    ),
  },
];

function Catalog() {
  const [selected, setSelected] = useState(0);

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "200px 1fr",
        height: "100vh",
      }}
    >
      <nav
        style={{
          borderRight: "1px solid var(--color-border)",
          padding: "12px 0",
          overflowY: "auto",
        }}
      >
        <div
          style={{
            padding: "0 12px 12px",
            fontSize: "0.8rem",
            color: "var(--color-accent)",
            fontWeight: 700,
          }}
        >
          MAJEL Catalog
        </div>
        {entries.map((entry, i) => (
          <button
            type="button"
            key={entry.name}
            onClick={() => setSelected(i)}
            style={{
              display: "block",
              width: "100%",
              padding: "6px 12px",
              border: "none",
              background:
                i === selected ? "var(--color-bg-surface)" : "transparent",
              color:
                i === selected
                  ? "var(--color-accent)"
                  : "var(--color-text-muted)",
              fontSize: "0.75rem",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            {entry.name}
          </button>
        ))}
      </nav>
      <main style={{ padding: "16px", overflowY: "auto" }}>
        <div
          style={{
            fontSize: "0.75rem",
            color: "var(--color-text-muted)",
            marginBottom: "12px",
            borderBottom: "1px solid var(--color-border)",
            paddingBottom: "4px",
          }}
        >
          {entries[selected].name}
        </div>
        {entries[selected].render()}
      </main>
    </div>
  );
}

render(<Catalog />, document.querySelector(".catalog")!);
