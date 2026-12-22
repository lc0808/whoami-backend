import type { Socket } from "socket.io";
import type { z } from "zod";
import { logger } from "../utils/logger.js";

export type Ack = (response: unknown) => void;

/** Resposta de falha: chama o ack (se houver) ou emite o `error` legado. */
export type FailFn = (message: string) => void;

export interface EventContext {
  ack: Ack | undefined;
  fail: FailFn;
}

export interface RegisterOptions {
  /** Formata a falha quando o evento responde por ack (ex.: `{ error }`). */
  ackError?: (message: string) => unknown;
}

/**
 * Registra um evento no socket validando os argumentos com Zod, aplicando rate limit
 * e isolando exceções, para que payload malformado nunca derrube o processo.
 */
export function registerEvent<S extends z.ZodTypeAny>(
  socket: Socket,
  allow: () => boolean,
  event: string,
  schema: S,
  handler: (args: z.infer<S>, ctx: EventContext) => void,
  options: RegisterOptions = {}
): void {
  socket.on(event, (...raw: unknown[]) => {
    const last = raw[raw.length - 1];
    const ack = typeof last === "function" ? (last as Ack) : undefined;
    const args = ack ? raw.slice(0, -1) : raw;

    const fail: FailFn = (message) => {
      if (ack && options.ackError) {
        safeAck(ack, options.ackError(message));
      } else {
        socket.emit("error", message);
      }
    };

    if (!allow()) {
      logger.info(`Rate limit exceeded on ${event} by ${socket.id}`);
      fail("Too many requests");
      return;
    }

    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      logger.info(`Invalid payload on ${event} from ${socket.id}`);
      fail("Invalid payload");
      return;
    }

    try {
      handler(parsed.data, {
        ack: ack ? (response) => safeAck(ack, response) : undefined,
        fail,
      });
    } catch (error) {
      logger.error(`Unhandled error on ${event}: ${error}`);
      fail("Internal error");
    }
  });
}

/** Chama o ack do cliente sem deixar uma exceção escapar para o Socket.IO. */
function safeAck(ack: Ack, response: unknown): void {
  try {
    ack(response);
  } catch (error) {
    logger.error(`Ack callback failed: ${error}`);
  }
}
