import type { Socket } from "socket.io";
import type { z } from "zod";
import { ErrorCode, type Ack } from "../protocol/contract.js";
import { GameError } from "../application/GameError.js";
import { logger } from "../utils/logger.js";

/**
 * Registra um evento no socket: aplica rate limit, valida o payload com Zod, chama o
 * caso de uso e responde no envelope `Ack`. Nenhuma exceção escapa para o Socket.IO.
 */
export function registerEvent<S extends z.ZodTypeAny, T>(
  socket: Socket,
  allow: () => boolean,
  event: string,
  schema: S,
  handler: (payload: z.infer<S>) => T
): void {
  socket.on(event, (...raw: unknown[]) => {
    const last = raw[raw.length - 1];
    const ack =
      typeof last === "function" ? (last as (r: Ack<T>) => void) : undefined;
    const payload = typeof raw[0] === "function" ? undefined : raw[0];

    const reply = (response: Ack<T>) => {
      if (!ack) return;
      try {
        ack(response);
      } catch (error) {
        logger.error(`Ack callback failed: ${error}`);
      }
    };

    if (!allow()) {
      logger.info(`Rate limit exceeded on ${event} by ${socket.id}`);
      return reply({ ok: false, code: ErrorCode.RATE_LIMITED });
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      logger.info(`Invalid payload on ${event} from ${socket.id}`);
      return reply({ ok: false, code: ErrorCode.INVALID_PAYLOAD });
    }

    try {
      reply({ ok: true, data: handler(parsed.data) });
    } catch (error) {
      if (error instanceof GameError) {
        logger.info(`Refused ${event}: ${error.code}`);
        return reply({ ok: false, code: error.code });
      }
      logger.error(`Unhandled error on ${event}: ${error}`);
      reply({ ok: false, code: ErrorCode.INTERNAL });
    }
  });
}
