import { describe, expect, it } from "vitest";
import config from "../../vitest.config";

describe("limite de concorrência da suíte global", () => {
  it("não inicia mais que dois arquivos de teste ao mesmo tempo no deploy", () => {
    const build = config as (args: { mode: string }) => { test: { maxWorkers?: number } };
    expect(build({ mode: "test" }).test.maxWorkers).toBe(2);
  });
});
