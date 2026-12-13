import { MemoryStore, parseMemoryInput } from "./services/memory.ts";

const USAGE = `usage:
  memory-cli.ts list
  memory-cli.ts add <profile|preference|note> <content> [--expires <ISO 8601>]
  memory-cli.ts update <id> <profile|preference|note> <content> [--expires <ISO 8601> | --no-expires]
  memory-cli.ts remove <id>
database: MEMORY_DB
(quote <content> if it has spaces; update keeps the current expiry unless told otherwise)

This is the only writer: there is no HTTP admin API. Each write bumps the
revision, and the running app drops its conversation state on the next
utterance, so a corrected or removed memory does not come back.

In production run it inside the app container (needs kubeconfig access):
  kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts list
  kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts add note "ゴミの日は火曜日"
  kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts update 3 note "ゴミの日は木曜日"
  kubectl -n majel exec deploy/majel -c app -- node src/memory-cli.ts remove 3`;

type Parsed =
  | { ok: true; positional: string[]; expires?: string; noExpires: boolean }
  | { ok: false; error: string };

function parseArgs(args: string[], positionals: number): Parsed {
  const positional: string[] = [];
  let expires: string | undefined;
  let noExpires = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--expires") {
      const v = args[++i];
      if (v === undefined || v.startsWith("--"))
        return { ok: false, error: "--expires needs a date" };
      expires = v;
    } else if (a === "--no-expires") noExpires = true;
    else if (a.startsWith("--"))
      return { ok: false, error: `unknown option ${a}` };
    else positional.push(a);
  }
  if (positional.length !== positionals)
    return {
      ok: false,
      error: `expected ${positionals} arguments, got ${positional.length}`,
    };
  if (expires !== undefined && noExpires)
    return { ok: false, error: "--expires and --no-expires together" };
  return {
    ok: true,
    positional,
    ...(expires !== undefined && { expires }),
    noExpires,
  };
}

const parseId = (s: string) => (/^[1-9][0-9]*$/.test(s) ? Number(s) : null);

export function runMemoryCli(
  args: string[],
  store: MemoryStore,
  out: (line: string) => void,
  now: () => Date = () => new Date(),
): number {
  const fail = (msg: string) => {
    out(msg);
    return 2;
  };
  const input = (
    kind: string,
    content: string,
    expiry:
      | { kind: "none" }
      | { kind: "typed"; at: string }
      | { kind: "kept"; at: string },
  ) => {
    const r = parseMemoryInput({
      kind,
      content,
      ...(expiry.kind !== "none" && { expiresAt: expiry.at }),
    });
    if (
      r.ok &&
      expiry.kind === "typed" &&
      Date.parse(r.value.expiresAt!) <= now().getTime()
    )
      return { ok: false as const, error: "expiresAt is in the past" };
    return r;
  };
  const [cmd, ...rest] = args;
  switch (cmd) {
    case "list": {
      const p = parseArgs(rest, 0);
      if (!p.ok) return fail(p.error);
      for (const m of store.list()) out(JSON.stringify(m));
      return 0;
    }
    case "add": {
      const p = parseArgs(rest, 2);
      if (!p.ok) return fail(`${p.error}\n${USAGE}`);
      if (p.noExpires) return fail("--no-expires is for update");
      const r = input(
        p.positional[0]!,
        p.positional[1]!,
        p.expires === undefined
          ? { kind: "none" }
          : { kind: "typed", at: p.expires },
      );
      if (!r.ok) return fail(r.error);
      out(JSON.stringify(store.add(r.value)));
      return 0;
    }
    case "update": {
      const p = parseArgs(rest, 3);
      if (!p.ok) return fail(`${p.error}\n${USAGE}`);
      const id = parseId(p.positional[0]!);
      if (id === null) return fail("bad id");
      const current = store.list().find((m) => m.id === id);
      if (!current) return fail("not found");
      const expiry = p.noExpires
        ? ({ kind: "none" } as const)
        : p.expires !== undefined
          ? ({ kind: "typed", at: p.expires } as const)
          : current.expiresAt !== undefined
            ? ({ kind: "kept", at: current.expiresAt } as const)
            : ({ kind: "none" } as const);
      const r = input(p.positional[1]!, p.positional[2]!, expiry);
      if (!r.ok) return fail(r.error);
      out(JSON.stringify(store.update(id, r.value)));
      return 0;
    }
    case "remove": {
      const p = parseArgs(rest, 1);
      if (!p.ok) return fail(p.error);
      const id = parseId(p.positional[0]!);
      if (id === null) return fail("bad id");
      if (!store.remove(id)) return fail("not found");
      out(`removed ${id}`);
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
