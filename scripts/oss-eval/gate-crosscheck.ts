// 4C の authorize()（gate.ts）に、PR #186 対応で書いた Gate の反例と lastDuration の書き換えを当てる。
//   node scripts/oss-eval/gate-crosscheck.ts   （GAP = 通してはいけないものを通した）
import { analyze, route } from "../../app/src/services/intent.ts";
import { authorize } from "../../app/src/services/gate.ts";
const cases: [string, string, Record<string, unknown>, boolean][] = [
  ["画面消して", "set_display", { power: true }, false],
  ["画面つけて", "set_display", { power: false }, false],
  ["画面ちょっと暗くして", "set_display", { brightness_change: "up" }, false],
  ["もう少し明るくして", "set_display", { brightness_change: "down" }, false],
  ["明るさを50%にして", "set_display", { brightness: 100 }, false],
  ["1時間半のタイマー", "set_timer", { duration: "450秒" }, false],
  ["タイマーお願い", "set_timer", { duration: "5分" }, false],
  ["画面を消さないで", "set_display", { power: false }, false],
  ["もし雨なら画面消して", "set_display", { power: false }, false],
  ["画面を消すにはどうすればいい？", "set_display", { power: false }, false],
  ["テレビの音量上げて", "set_display", { brightness: 100 }, false],
  ["おやすみ", "stop_audio", {}, false],
];
for (const [t, name, args, wantAllow] of cases) {
  const a = analyze(t); const p = route(a);
  const d = authorize({ name, args }, { analysis: a, allowed: p.allowed, direction: (a as any).direction ?? null });
  const ok = d.allow === wantAllow || (d.allow && (d as any).rewritten);
  console.log(ok ? "OK  " : "GAP ", t, name, JSON.stringify(args), "->", JSON.stringify(d));
}
console.log("── lastDuration ──");
for (const [t, dur] of [["1分30秒のタイマー","1分30秒"],["1時間15分のタイマー","1時間15分"],["2時間30分計って","2時間30分"],["5分、いや3分","3分"],["1時間 30分のタイマー","1時間30分"]]) {
  const a = analyze(t); const p = route(a);
  const d = authorize({ name: "set_timer", args: { duration: dur } }, { analysis: a, allowed: p.allowed, direction: null });
  console.log(t, "lastDuration=", (a as any).lastDuration, "->", JSON.stringify(d));
}
