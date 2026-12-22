import type { Room } from "../types/index.js";
import type { RoomView } from "../protocol/contract.js";
import { hasAssigned } from "./round.js";

/**
 * Monta o que um jogador específico pode ver da sala: nunca o próprio personagem antes
 * do fim da rodada e nenhum personagem durante a atribuição.
 */
export function toRoomView(
  room: Room,
  viewerId: string,
  now: number
): RoomView {
  const showItem = (playerId: string): string | undefined => {
    if (room.gameState === "finished") return itemOf(room, playerId);
    if (room.gameState === "playing" && playerId !== viewerId) {
      return itemOf(room, playerId);
    }
    return undefined;
  };

  return {
    stateVersion: room.stateVersion,
    serverNow: now,
    id: room.id,
    ownerId: room.ownerId,
    youId: viewerId,
    gameMode: room.gameMode,
    presetCategory: room.presetCategory,
    gameState: room.gameState,
    currentRound: room.roundNumber,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      isOwner: p.id === room.ownerId,
      isConnected: p.connected,
      assignedItem: showItem(p.id),
      hasAssigned: hasAssigned(room, p.id),
    })),
    yourTargetId:
      room.gameState === "assigning" ? room.pairings?.[viewerId] : undefined,
    assignedCount:
      room.gameState === "assigning"
        ? room.assignments.filter((a) => a.assignedBy).length
        : room.assignments.length,
  };
}

/** Personagem atribuído ao jogador, se houver. */
function itemOf(room: Room, playerId: string): string | undefined {
  return room.assignments.find((a) => a.playerId === playerId)?.assignedItem;
}
