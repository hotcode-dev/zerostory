import { afterEach, describe, expect, test } from "bun:test";
import { openInBrowserIfDarwin, waitForServerShutdown } from "../src/envelope.ts";

const realSpawn = Bun.spawn;
const realPlatform = process.platform;

function setPlatform(value: string): void {
  Object.defineProperty(process, "platform", { value, configurable: true });
}

function recordSpawns(): Array<{ args: readonly string[]; opts: unknown }> {
  const calls: Array<{ args: readonly string[]; opts: unknown }> = [];
  Bun.spawn = ((args: readonly string[], opts: unknown) => {
    calls.push({ args, opts });
    return {} as ReturnType<typeof Bun.spawn>;
  }) as unknown as typeof Bun.spawn;
  return calls;
}

afterEach(() => {
  Bun.spawn = realSpawn;
  setPlatform(realPlatform);
});

describe("openInBrowserIfDarwin", () => {
  test("spawns `open` with the URL on darwin", () => {
    const calls = recordSpawns();
    setPlatform("darwin");

    openInBrowserIfDarwin("http://127.0.0.1:4173/", false);

    expect(calls).toEqual([
      {
        args: ["open", "http://127.0.0.1:4173/"],
        opts: { stdout: "ignore", stderr: "ignore" },
      },
    ]);
  });

  test("does not spawn when noOpen is set (even on darwin)", () => {
    const calls = recordSpawns();
    setPlatform("darwin");

    openInBrowserIfDarwin("http://127.0.0.1:4173/", true);

    expect(calls).toEqual([]);
  });

  test("does not spawn when url is undefined (studio authUrl not ready)", () => {
    const calls = recordSpawns();
    setPlatform("darwin");

    openInBrowserIfDarwin(undefined, false);

    expect(calls).toEqual([]);
  });

  test("does not spawn on non-darwin platforms", () => {
    const calls = recordSpawns();

    for (const plat of ["linux", "win32"] as const) {
      setPlatform(plat);
      openInBrowserIfDarwin("http://127.0.0.1:4173/", false);
    }

    expect(calls).toEqual([]);
  });

  test("swallows spawn failures without throwing", () => {
    Bun.spawn = (() => {
      throw new Error("ENOENT: open");
    }) as unknown as typeof Bun.spawn;
    setPlatform("darwin");

    expect(() => openInBrowserIfDarwin("http://127.0.0.1:4173/", false)).not.toThrow();
  });
});

describe("waitForServerShutdown", () => {
  test("resolves and stops the server on SIGINT", async () => {
    let stops = 0;
    const done = waitForServerShutdown(() => {
      stops++;
    });

    process.emit("SIGINT");
    await done;

    expect(stops).toBe(1);
  });

  test("resolves and stops the server on SIGTERM", async () => {
    let stops = 0;
    const done = waitForServerShutdown(() => {
      stops++;
    });

    process.emit("SIGTERM");
    await done;

    expect(stops).toBe(1);
  });

  test("stays pending until a shutdown signal arrives", async () => {
    let stops = 0;
    let settled = false;
    const done = waitForServerShutdown(() => {
      stops++;
    }).then(() => {
      settled = true;
    });

    await Bun.sleep(10);
    expect(settled).toBe(false);
    expect(stops).toBe(0);

    process.emit("SIGINT");
    await done;
    expect(settled).toBe(true);
    expect(stops).toBe(1);
  });
});
