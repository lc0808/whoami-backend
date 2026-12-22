import type { ErrorCode } from "../protocol/contract.js";

/** Recusa esperada por regra do jogo; vira `{ ok: false, code }` no ack. */
export class GameError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
    this.name = "GameError";
  }
}
