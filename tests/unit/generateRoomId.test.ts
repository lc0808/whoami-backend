import { describe, expect, it } from "vitest";
import { generateRoomId } from "../../src/utils/generateRoomId.js";

describe("generateRoomId", () => {
  it("gera 6 caracteres do alfabeto permitido", () => {
    // Act
    const id = generateRoomId(() => false);

    // Assert
    expect(id).toMatch(/^[A-Z0-9]{6}$/);
  });

  it("tenta de novo enquanto o código já existir", () => {
    // Arrange
    const sequence = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1];
    const random = () => sequence.shift() ?? 2;
    const taken = new Set(["AAAAAA"]);

    // Act
    const id = generateRoomId((candidate) => taken.has(candidate), random);

    // Assert
    expect(id).toBe("BBBBBB");
  });

  it("falha após esgotar as tentativas", () => {
    // Act / Assert
    expect(() => generateRoomId(() => true)).toThrow();
  });
});
