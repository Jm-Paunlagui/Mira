/**
 * TYPE TESTS for createMira's config (Mira 4.0.1). Checked by `bun run typecheck`, never run.
 */
import { createMira, defineConfig, type ResolvedMiraConfig } from "../../src";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(_ok?: T) => {};
type PoolOf<M extends { db(pool?: never): unknown }> = Parameters<M["db"]>[0];

const p = { user: "u", password: "p", connectString: "h:1521/s" };

function usage() {
  const several = createMira({ defaultPool: "appDb", pools: { appDb: p, reportDb: p } });
  assert<Equal<PoolOf<typeof several>, "appDb" | "reportDb" | undefined>>();
  several.collection("SALES", "reportDb");
  // @ts-expect-error not a configured pool
  several.collection("SALES", "other");

  const keysFirst = createMira({ pools: { appDb: p, reportDb: p }, defaultPool: "reportDb" });
  assert<Equal<PoolOf<typeof keysFirst>, "appDb" | "reportDb" | undefined>>();

  const declared = { pools: { appDb: p, reportDb: p }, defaultPool: "appDb" } as const;
  const fromConst = createMira(declared);
  assert<Equal<PoolOf<typeof fromConst>, "appDb" | "reportDb" | undefined>>();

  // @ts-expect-error defaultPool must name one of the pools
  createMira({ defaultPool: "nope", pools: { appDb: p, reportDb: p } });

  const single = createMira({ pools: { appDb: p } });
  assert<Equal<PoolOf<typeof single>, "appDb" | undefined>>();

  const noDefault = createMira({ pools: { appDb: p, reportDb: p } });
  assert<Equal<PoolOf<typeof noDefault>, "appDb" | "reportDb" | undefined>>();

  const resolved = defineConfig({ defaultPool: "appDb", pools: { appDb: p, reportDb: p } });
  const fromResolved = createMira(resolved);
  assert<Equal<PoolOf<typeof fromResolved>, "appDb" | "reportDb" | undefined>>();
  assert<Equal<typeof fromResolved.config.defaultPool, "appDb" | "reportDb">>();

  const explicit = createMira<"x" | "y">({ defaultPool: "x", pools: { x: p, y: p } });
  assert<Equal<PoolOf<typeof explicit>, "x" | "y" | undefined>>();

  const wide = createMira({} as ResolvedMiraConfig);
  assert<Equal<PoolOf<typeof wide>, string | undefined>>();
}
void usage;
