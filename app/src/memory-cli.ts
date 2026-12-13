/**
 * 永続メモリの管理（登録・一覧・訂正・削除）。HTTP の管理 API は持たず、これだけが書き込める。
 * 本番では app のコンテナの中で実行する（実行できるのは kubeconfig を読める管理者だけ）:
 *
 *   kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts list
 *   kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts add note "ゴミの日は火曜日"
 *   kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts update 3 note "ゴミの日は木曜日"
 *   kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts remove 3
 *
 * 種類は profile / preference / note。期限は --expires <ISO 8601>。DB は MEMORY_DB。
 * 書き込みは revision を増やし、動いている app は次の発話で会話の状態を捨てる（訂正・削除した記憶が戻らない）
 */
import { MemoryStore, parseMemoryInput } from "./services/memory.ts";

const USAGE = `usage:
  memory-cli.ts list
  memory-cli.ts add <profile|preference|note> <content> [--expires <ISO 8601>]
  memory-cli.ts update <id> <profile|preference|note> <content> [--expires <ISO 8601>]
  memory-cli.ts remove <id>`;

/** 引数を解釈して実行する。出力は out に、終了コードを返す */
export function runMemoryCli(
  args: string[],
  store: MemoryStore,
  out: (line: string) => void,
): number {
  const fail = (msg: string) => {
    out(msg);
    return 2;
  };
  const expiresAt = (rest: string[]) => {
    const i = rest.indexOf("--expires");
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const input = (kind: string, content: string, rest: string[]) =>
    parseMemoryInput({
      kind,
      content,
      ...(expiresAt(rest) !== undefined && { expiresAt: expiresAt(rest) }),
    });
  const id = (s: string | undefined) => {
    const n = Number(s);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "list":
      for (const m of store.list()) out(JSON.stringify(m));
      return 0;
    case "add": {
      const [kind, content, ...more] = rest;
      const r = input(kind ?? "", content ?? "", more);
      if (!r.ok) return fail(r.error);
      out(JSON.stringify(store.add(r.value)));
      return 0;
    }
    case "update": {
      const [rawId, kind, content, ...more] = rest;
      const n = id(rawId);
      if (n === null) return fail("bad id");
      const r = input(kind ?? "", content ?? "", more);
      if (!r.ok) return fail(r.error);
      const m = store.update(n, r.value);
      if (!m) return fail("not found");
      out(JSON.stringify(m));
      return 0;
    }
    case "remove": {
      const n = id(rest[0]);
      if (n === null) return fail("bad id");
      if (!store.remove(n)) return fail("not found");
      out(`removed ${n}`);
      return 0;
    }
    default:
      return fail(USAGE);
  }
}

if (import.meta.main) {
  const path = process.env.MEMORY_DB;
  if (!path) {
    console.error("MEMORY_DB is not set (memory is disabled)");
    process.exit(2);
  }
  const store = new MemoryStore(path);
  const code = runMemoryCli(process.argv.slice(2), store, (l) =>
    console.log(l),
  );
  store.close();
  process.exit(code);
}
