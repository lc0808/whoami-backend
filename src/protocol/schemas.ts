import { z } from "zod";

/** Indica se o texto contém caracteres de controle (U+0000–U+001F, U+007F). */
function hasControlChars(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Código de sala: 6 caracteres maiúsculos/dígitos. */
export const roomIdSchema = z.string().regex(/^[A-Z0-9]{6}$/);

/** Nome de jogador: 1–30 caracteres após trim, sem caracteres de controle. */
export const playerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(30)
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

const playerIdSchema = z.string().min(1).max(64);

/** Argumentos posicionais de cada evento do protocolo legado. */
export const eventArgs = {
  createRoom: z.tuple([
    playerNameSchema,
    gameModeSchema,
    presetCategorySchema.nullish(),
  ]),
  joinRoom: z.tuple([roomIdSchema, playerNameSchema]),
  rejoinRoom: z.tuple([
    z.object({ roomId: roomIdSchema, playerId: playerIdSchema }),
  ]),
  roomOnly: z.tuple([roomIdSchema]),
  assignCharacter: z.tuple([roomIdSchema, playerIdSchema, characterSchema]),
  endRound: z.tuple([z.object({ roomId: roomIdSchema })]),
  none: z.tuple([]),
};
