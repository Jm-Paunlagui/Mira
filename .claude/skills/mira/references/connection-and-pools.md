# Connection and pools

`db` = a Mira db handle. An app may hand handles out through its own factory
instead of `mira.db()`; that is a project fact (see the app's profile).

Import everything from `@paunlagui/mira`. `package.json` `exports` exposes only
`.` and `./package.json`, so `@paunlagui/mira/dist/...` does not resolve.

## `createMira(config)`

```ts
declare function createMira<P extends string>(input: MiraConfig<P> | ResolvedMiraConfig<P>): Mira<P>;
```

- Validates the config, registers its pools process-wide and returns `Mira<P>`. **Pools open lazily**, on first use (or `mira.open()`).
- Invalid config: `MiraConfigError` (`issues: readonly string[]`, naming keys, never values). A pool name already held by another live instance: `Error`.
- Mira reads no environment variable for these pools and writes no file. `fromEnv()` is the opt-in env reader.

`MiraConfig<P>` (`src/config/types.ts`):

| Key | Type | Notes |
| --- | --- | --- |
| `pools` | `Record<P, PoolConfig>` | Name: a letter, then up to 63 letters, digits or `_` |
| `defaultPool?` | `P` | Required when there is more than one pool. Typed `NoInfer<P>`: the pool names are inferred from `pools` only, and `defaultPool` is checked against them (4.1.0) |
| `driver?` | `DriverOptions` | Process-wide. Left out: whatever `configureDriver()` set, else `"auto"` |
| `logger?` | `MiraLogger \| false` | Process-wide. Left out: the console, warnings and errors only. `false` silences Mira |

`PoolConfig` (an unknown key is refused, so a typo like `poolmax` throws):

| Option | Default | Unit / meaning |
| --- | --- | --- |
| `user`, `password`, `connectString` | required | Easy Connect `host:port/service`, a TNS descriptor, or a tnsnames alias |
| `poolMin` | 10 | connections kept open |
| `poolMax` | 50 | most connections |
| `poolIncrement` | 5 | connections opened per growth step |
| `queueMax` | 40 | callers waiting; one more fails at once with NJS-076; `0` disables queuing |
| `queueTimeout` | 15000 | **ms** in the queue (NJS-040); `0` waits forever |
| `poolTimeout` | 30 | **s** an idle connection above `poolMin` stays open; `0` keeps it |
| `connectTimeout` | 15000 | **ms** to open one connection |
| `poolPingInterval` | 30 | **s** idle before a ping on checkout; negative never pings |
| `stmtCacheSize` | 50 | statements cached per connection |
| `callTimeout` | 0 | **ms** one round trip may take before it is cancelled (DPI-1067 / NJS-123); `0` = no limit |
| `expireTime` | 0 | **minutes** between keepalive probes; `0` = none |

`DriverOptions`: `{ mode?: "auto" | "thin" | "thick"; libDir?: string; binaryDir?: string }`.
The mode is **process-wide and fixed when the first pool opens**. `"auto"`
tries Thick mode (from `libDir` or the system library path) and falls back to
Thin. `binaryDir` points at node-oracledb's Thick binary when it is not beside
the installed package (for example next to a `bun build --compile` executable).

`MiraLogger`: `{ debug?(msg, ...meta); info(msg, ...meta); warn(msg, ...meta); error(msg, ...meta) }`.
Pool-lifecycle detail goes to `debug`, which may be left out.

## The `Mira<P>` instance

| Member | Behaviour |
| --- | --- |
| `config` | the validated, frozen `ResolvedMiraConfig<P>` (`pools`, `defaultPool`, `poolNames`, `driver?`, `logger?`) |
| `db(pool?)` | `MiraDb` handle. After `close()` it refuses work and `isHealthy()` is `false` |
| `collection(table, pool?)` | `new OracleCollection(table, db(pool))` |
| `schema(pool?)`, `dcl(pool?)`, `transaction(pool?)` | `OracleSchema`, `OracleDCL`, `Transaction` on that pool |
| `open()` | opens every pool now; resolves `[{ name, success, error? }]` (a failing pool is reported, not thrown) |
| `stats()` | `{ timestamp, pools, healthMetrics, abandoned }`. Per open pool: `poolMin`, `poolMax`, `connectionsOpen`, `connectionsInUse`, `connectionsAvailable`, `queueLength`, `utilizationPct`, `capacityPct`, `isHighUtilization`, `isNearCapacity`, the abandoned / zombie counters and `recommendation`; `countsApproximate: true` when the counts are estimates (Thick mode, see Gotchas) |
| `health` | `MiraHealth<P>` (below) |
| `close()` | closes this instance's pools; idempotent |
| `closed` | `true` after `close()` |

`MiraHealth<P>`: `isHealthy(pool?)`, `allHealthy()`, `metrics()`,
`onChange(fn) → unsubscribe`, `onCheck(fn) → unsubscribe`, `watch(on)`,
`recordProbeSuccess(pool?)`, `nudge(pool?)`.

Health monitor and breaker (`PoolHealthMonitor` in `src/driver/oracle.ts`):
checks every 30 s, every 5 s while recovering or watched; 3 failures open the
breaker, after which calls fail fast with `MIRA_CIRCUIT_OPEN` (the message keeps
the `NJS-503` token). Half-open lets up to 3 test calls through; 3 successes
close it.

Pool creation retries: up to 4 attempts (`MAX_RETRIES = 3`) with delay
`min(1000 * 2^attempt, 10000)` ms. A transient failure to *acquire* a
connection is retried up to 3 attempts with a jittered 150 ms base backoff. A
statement is never retried by Mira.

Closing: a pool not closed within 10 s + 2 × `connectTimeout` is abandoned
(counted in `stats().abandoned`).

## The db handle (`MiraDb`)

| Member | Signature / behaviour |
| --- | --- |
| `connectionName` | the pool name |
| `withConnection(cb)` | `<T>(cb: (conn: DbConnection) => T \| Promise<T>) => Promise<T>`: borrow, run, release |
| `withTransaction(cb)` | same; commit when `cb` resolves, rollback when it throws |
| `withBatchConnection(ops)` | several ops on one connection; resolves `[{ success, result?, error?, index }]` |
| `getPoolStats()` | pool statistics |
| `isHealthy()` | this pool's breaker state |
| `oracledb` | the driver module (constants such as `OUT_FORMAT_OBJECT`, `BIND_OUT`) |

`DbConnection` is node-oracledb's `Connection` with `execute<T>()`,
`executeMany<T>()` and `queryStream<T>()` narrowed. Rows are objects
(`OUT_FORMAT_OBJECT`).

## Config helpers

- `defineConfig(config) → ResolvedMiraConfig`: the same checks as `createMira`, returning a frozen copy with `defaultPool` filled in. One `MiraConfigError` lists every problem.
- `fromEnv(options?) → ResolvedMiraConfig`: per pool prefix `<P>`, reads `<P>_USER`, `<P>_PASSWORD`, `<P>_CONNECT_STRING` (or `<P>_HOST` + `<P>_SERVICE` [+ `<P>_PORT`, default 1521]) and the optional whole numbers `<P>_POOL_MIN`, `_POOL_MAX`, `_POOL_INCREMENT`, `_QUEUE_MAX`, `_QUEUE_TIMEOUT` (ms), `_POOL_TIMEOUT` (s), `_CONNECT_TIMEOUT` (ms), `_POOL_PING_INTERVAL` (s), `_STMT_CACHE_SIZE`, `_CALL_TIMEOUT` (ms), `_EXPIRE_TIME` (min). Process-wide: `MIRA_DRIVER_MODE`, `MIRA_DRIVER_LIB_DIR`. Options `{ pools?: Record<P, prefix> (default { appDb: "MIRA_DB" }), defaultPool?, env? (default process.env) }`. A blank variable counts as unset; a number that does not parse is an error.
- `buildSimpleConnectString(host, port, service)` → `host:port/service`. `buildTNSConnectString(host, port, sid)` → a TNS descriptor by SID. Both validate host, port and service/SID (a value that would rewrite the descriptor is refused).
- `configureDriver(options?)` must run before the first pool. `initDriver()` initialises the driver now (fail fast) and returns `{ mode, clientVersion? }`.
- `setLogger(logger | false | null)`: the process-wide sink; `null` restores the console default; a non-logger throws `TypeError`.

## Gotchas

- **Thick mode needs worker threads.** Set `UV_THREADPOOL_SIZE` to at least the sum of every pool's `poolMax`, plus 3 per pool, plus 2, in the environment before the process starts. Too few threads can hang the process with no error (README "Thin or Thick mode").
- **Thick mode: `stats()` counts are estimates (4.1.0).** Mira never reads the driver's pool counts in Thick mode (that read could block the JS thread for good while OCI aged out sessions over a dead link). `connectionsInUse` is counted by Mira; `connectionsOpen` is max(`connectionsInUse`, `poolMin`); every Thick pool's entry has `countsApproximate: true`, and `connectionsAvailable`, `utilizationPct`, `capacityPct`, `isHighUtilization` and `isNearCapacity` are computed from the estimate (`_poolCounts` / `getPoolStats` in `src/driver/oracle.ts`). Base Thick dashboards and alerts on `connectionsInUse` and `queueLength`. Thin mode reports the driver's counts, with no `countsApproximate`. Tested: `test/unit/adapter.test.ts`, "counts connections in JS, never reads the driver's counts, and reports connectionsOpen as an estimate".
- **Session time zone** is the process's zone (region in Thin mode, UTC offset in Thick mode). Thick mode in a daylight-saving zone: run on `TZ=UTC`. Known limitation (README, still open at 4.1.0): a `Date` in the hour repeated when clocks go back can read back one hour off; processes that write such instants should run on UTC.
- Native `JSON` columns (`t.json({ native: true })`) need Thin mode or Oracle Client 21c+.
- A second live `createMira()` that names an already-held pool is refused. Whether an app may have more than one instance is a project rule.

Example (adapted from README "Several pools": two of its three pools;
compiled under `strict` against the 4.1.0 typings, where `P` is inferred from
`pools` as `"appDb" | "appDbBulk"`):

```ts
const mira = createMira({
  pools: {
    appDb:     { user: "APP", password: appSecret, connectString: "db-host:1521/APP", poolMax: 20, queueMax: 40 },
    appDbBulk: { user: "APP", password: appSecret, connectString: "db-host:1521/APP", poolMin: 1, poolMax: 6, queueTimeout: 30000 },
  },
  defaultPool: "appDb",
});
await mira.transaction("appDbBulk").withReadOnlyTransaction(async (s) => s.collection("ORDERS").countDocuments());
```

Since 4.1.0 this shape type-checks with or without `as const`, and
`createMira(defineConfig({ … }))` keeps every pool name; a `defaultPool` that
is not one of the pools is a compile error (`createMira` signature in
`src/driver/createMira.ts`; 4.0.0 inferred `P` from `defaultPool` and failed
with `TS2353`). Type-tested in `test/types/createMira.types.ts`. A config typed
`Record<string, PoolConfig>` (or `ResolvedMiraConfig` with no type argument)
gives `P = string`.
