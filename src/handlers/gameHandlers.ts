import { Server, Socket } from "socket.io";
import { RoomManager } from "../models/RoomManager.js";
import { GameLogic } from "../models/GameLogic.js";
import { findPlayerBySocketId } from "../utils/playerValidation.js";
import { logger } from "../utils/logger.js";
import { eventArgs } from "../protocol/schemas.js";
import { registerEvent } from "../transport/registerEvent.js";
import type { AppConfig } from "../config/env.js";

/**
 * Registra os eventos de partida (início, atribuição, fim e nova rodada, sync e ping).
 */
export function setupGameHandlers(
  io: Server,
  roomManager: RoomManager,
  _config: AppConfig
) {
  io.on("connection", (socket: Socket) => {
    const allow = socket.data.allow as () => boolean;

    registerEvent(
      socket,
      allow,
      "ping",
      eventArgs.none,
      (_args, { ack }) => {
        ack?.({ ok: true, timestamp: Date.now() });
      },
      { ackError: (error) => ({ ok: false, error }) }
    );

    registerEvent(
      socket,
      allow,
      "start-game",
      eventArgs.roomOnly,
      ([roomId], { fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");

        const player = findPlayerBySocketId(room, socket.id);
        if (!player) return fail("Player not in room");
        if (room.ownerId !== player.id)
          return fail("Only room owner can start game");
        if (room.gameState !== "waiting") return fail("Game already started");
        if (!GameLogic.canStartGame(room))
          return fail("Need at least 2 players to start game");

        if (room.gameMode === "preset") {
          GameLogic.assignPresetItems(room);
          room.gameState = "playing";
        } else {
          GameLogic.initializeCustomModePairings(room);
          room.gameState = "assigning";
        }

        logger.game(`Game started in room ${roomId}`);

        for (const p of room.players) {
          io.to(p.socketId).emit(
            "game-started",
            GameLogic.getPlayerView(room, p.id)
          );
        }
      }
    );

    registerEvent(
      socket,
      allow,
      "assign-character",
      eventArgs.assignCharacter,
      ([roomId, targetPlayerId, character], { fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");
        if (room.gameMode !== "custom") {
          return fail("Character assignment only allowed in custom mode");
        }
        if (room.gameState !== "assigning")
          return fail("Game is not in assignment phase");

        const assigningPlayer = findPlayerBySocketId(room, socket.id);
        if (!assigningPlayer) return fail("Player not in room");
        if (!room.players.find((p) => p.id === targetPlayerId)) {
          return fail("Target player not in room");
        }
        if (
          !GameLogic.canAssignItem(room, assigningPlayer.id, targetPlayerId)
        ) {
          return fail("Invalid target player or already assigned");
        }

        room.assignments.push({
          playerId: targetPlayerId,
          assignedItem: character,
          assignedBy: assigningPlayer.id,
        });

        logger.game(
          `Character assigned in room ${roomId} by ${assigningPlayer.name}`
        );

        io.to(roomId).emit("room-updated", room);

        if (GameLogic.allPlayersAssigned(room)) {
          room.gameState = "playing";
          logger.game(`All players assigned, starting game in room ${roomId}`);

          for (const p of room.players) {
            io.to(p.socketId).emit(
              "game-started",
              GameLogic.getPlayerView(room, p.id)
            );
          }
        }
      }
    );

    registerEvent(
      socket,
      allow,
      "end-round",
      eventArgs.endRound,
      ([{ roomId }], { ack, fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");

        const player = findPlayerBySocketId(room, socket.id);
        if (!player) return fail("Player not in room");
        if (room.ownerId !== player.id)
          return fail("Only room owner can end round");
        if (room.gameState !== "playing") return fail("Game not in progress");

        room.gameState = "finished";
        logger.game(`Round ${room.roundNumber} ended in room ${roomId}`);

        io.to(roomId).emit("round-ended", room);
        ack?.({ success: true });
      },
      { ackError: (error) => ({ error }) }
    );

    registerEvent(
      socket,
      allow,
      "start-new-round",
      eventArgs.roomOnly,
      ([roomId], { fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");

        const player = findPlayerBySocketId(room, socket.id);
        if (!player) return fail("Player not in room");
        if (room.ownerId !== player.id)
          return fail("Only room owner can start new round");
        if (room.gameState !== "finished")
          return fail("Round still in progress");

        room.roundNumber += 1;
        room.assignments = [];
        room.pairings = undefined;
        room.gameState = "waiting";

        logger.game(`New round ${room.roundNumber} started in room ${roomId}`);

        io.to(roomId).emit("room-updated", room);
        io.to(roomId).emit("round-started", { roundNumber: room.roundNumber });
      }
    );

    registerEvent(
      socket,
      allow,
      "sync-room",
      eventArgs.roomOnly,
      ([roomId], { ack }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return ack?.({ isSynced: false, error: "Room not found" });

        const player = findPlayerBySocketId(room, socket.id);
        if (!player)
          return ack?.({ isSynced: false, error: "Player not in room" });

        ack?.({ isSynced: true, room, playerId: player.id });
      },
      { ackError: (error) => ({ isSynced: false, error }) }
    );
  });
}
