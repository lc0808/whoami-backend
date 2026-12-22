import { z } from "zod";

/** Indica se o texto contém caracteres de controle (U+0000–U+001F, U+007F). */
function hasControlChars(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Código de sala: 6 caracteres maiúsculos/dígitos (aceita minúsculas e normaliza). */
export const roomIdSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/);

/** Nome de jogador: 1–20 caracteres após trim, sem caracteres de controle. */
export const playerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((value) => !hasControlChars(value));

/** Personagem escrito no modo personalizado: 1–50 caracteres após trim. */
export const characterSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .refine((value) => !hasControlChars(value));

export const gameModeSchema = z.enum(["preset", "custom"]);

export const presetCategorySchema = z.enum([
  "animals",
  "celebrities",
  "foods",
  "movies",
  "countries",
]);

/** Payloads de entrada de cada evento do protocolo v2. */
export const schemas = {
  createRoom: z
    .object({
      name: playerNameSchema,
      gameMode: gameModeSchema,
      presetCategory: presetCategorySchema.optional(),
    })
    .refine((v) => v.gameMode !== "preset" || v.presetCategory !== undefined),
  joinRoom: z.object({ roomId: roomIdSchema, name: playerNameSchema }),
  kick: z.object({ playerId: z.string().min(1).max(64) }),
  assign: z.object({ character: characterSchema }),
  empty: z.object({}).optional(),
};

/** `auth` enviado pelo cliente no handshake. */
export const handshakeSchema = z.object({
  protocolVersion: z.number().int(),
  sessionToken: z.string().min(1).max(128).optional(),
});
