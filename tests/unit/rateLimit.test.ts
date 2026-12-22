import { describe, expect, it } from "vitest";
import { createRateLimiter } from "../../src/transport/rateLimit.js";

describe("createRateLimiter", () => {
  it("permite até o máximo na janela e reabre na janela seguinte", () => {
    // Arrange
    let now = 0;
    const allow = createRateLimiter(
      { maxEvents: 2, windowMs: 1000 },
      () => now
    );

    // Act / Assert
    expect([allow(), allow(), allow()]).toEqual([true, true, false]);
    now = 1000;
    expect(allow()).toBe(true);
  });
});
