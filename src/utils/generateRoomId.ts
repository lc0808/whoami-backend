import { randomInt } from "crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const LENGTH = 6;
const MAX_ATTEMPTS = 50;

/**
 * Gera um código de sala aleatório (crypto) que ainda não está em uso.
 *
 * @throws Error se não encontrar código livre após várias tentativas
 */
export function generateRoomId(
  isTaken: (candidate: string) => boolean,
  random: (max: number) => number = randomInt
): string {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let candidate = "";
    for (let i = 0; i < LENGTH; i++) {
      candidate += ALPHABET[random(ALPHABET.length)];
    }
    if (!isTaken(candidate)) return candidate;
  }
  throw new Error("Could not generate a unique room code");
}
