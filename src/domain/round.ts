import type { Room, Player } from "../types/index.js";
import { getPresetByCategory } from "../data/presetManager.js";
import { selectRandomItems, shuffleArray } from "../utils/randomizer.js";
import { generatePlayerPairings } from "../utils/playerPairing.js";

/** Sorteia um personagem da categoria para cada jogador da sala. */
export function assignPresetItems(room: Room): void {
  if (!room.presetCategory) throw new Error("Preset category not set");
  const items = selectRandomItems(
    getPresetByCategory(room.presetCategory),
    room.players.length
  );
  room.assignments = shuffleArray(room.players).map((player, index) => ({
    playerId: player.id,
    assignedItem: items[index].name,
  }));
}

/** Gera o pareamento circular do modo personalizado (quem escreve para quem). */
export function startCustomPairing(room: Room): void {
  room.pairings = generatePlayerPairings(room.players.map((p) => p.id));
  room.assignments = [];
}

/** Indica se todos os jogadores já têm personagem. */
export function allPlayersAssigned(room: Room): boolean {
  return room.players.every((p) =>
    room.assignments.some((a) => a.playerId === p.id)
  );
}

/** Indica se o jogador já escreveu o personagem do seu alvo. */
export function hasAssigned(room: Room, playerId: string): boolean {
  return room.assignments.some((a) => a.assignedBy === playerId);
}

/**
 * Tira o jogador da sala mantendo a rodada coerente: no `assigning` refaz o anel de
 * pareamento (quem escrevia para ele passa a escrever para o alvo dele) e encerra a
 * rodada se sobrar menos de 2 jogadores.
 */
export function removePlayer(room: Room, playerId: string): void {
  room.players = room.players.filter((p) => p.id !== playerId);

  if (room.gameState === "assigning" && room.pairings) {
    const target = room.pairings[playerId];
    const writer = Object.keys(room.pairings).find(
      (id) => room.pairings![id] === playerId
    );
    delete room.pairings[playerId];
    room.assignments = room.assignments.filter(
      (a) =>
        a.playerId !== playerId &&
        a.assignedBy !== playerId &&
        a.assignedBy !== writer
    );
    if (writer && target && writer !== playerId) {
      room.pairings[writer] = target;
    }

    if (room.players.length < 2) {
      room.gameState = "finished";
    } else if (allPlayersAssigned(room)) {
      room.gameState = "playing";
    }
  } else {
    room.assignments = room.assignments.filter((a) => a.playerId !== playerId);
  }
}

/** Escolhe o novo dono: o jogador conectado há mais tempo, se houver. */
export function pickNextOwner(room: Room): Player | undefined {
  return room.players
    .filter((p) => p.connected && p.id !== room.ownerId)
    .sort((a, b) => a.connectedSince - b.connectedSince)[0];
}
