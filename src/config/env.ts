import type { RateLimitOptions } from "../transport/rateLimit.js";

export interface AppConfig {
  corsOrigins: string[];
  maxRooms: number;
  maxPlayers: number;
  hostTransferMs: number;
  emptyRoomTtlMs: number;
  pingIntervalMs: number;
  pingTimeoutMs: number;
  maxPayloadBytes: number;
  rateLimit: RateLimitOptions;
}

/** Lê um inteiro positivo do ambiente, caindo no padrão se ausente ou inválido. */
function intFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Monta a configuração do servidor a partir das variáveis de ambiente. */
export function loadConfig(): AppConfig {
  return {
    corsOrigins: (process.env.CORS_ORIGIN ?? "http://localhost:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    maxRooms: intFromEnv("MAX_ROOMS", 1000),
    maxPlayers: intFromEnv("MAX_PLAYERS", 20),
    hostTransferMs: intFromEnv("HOST_TRANSFER_MS", 60000),
    emptyRoomTtlMs: intFromEnv("EMPTY_ROOM_TTL_MS", 10 * 60 * 1000),
    pingIntervalMs: intFromEnv("SOCKET_PING_INTERVAL", 25000),
    pingTimeoutMs: intFromEnv("SOCKET_PING_TIMEOUT", 60000),
    maxPayloadBytes: intFromEnv("MAX_PAYLOAD_BYTES", 16 * 1024),
    rateLimit: {
      maxEvents: intFromEnv("RATE_LIMIT_MAX_EVENTS", 40),
      windowMs: intFromEnv("RATE_LIMIT_WINDOW_MS", 10000),
    },
  };
}
