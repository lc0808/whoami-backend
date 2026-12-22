import { Server, Socket } from "socket.io";
import { RoomManager } from "../models/RoomManager.js";
import { GameLogic } from "../models/GameLogic.js";
import { eventArgs } from "../protocol/schemas.js";
import { registerEvent } from "../transport/registerEvent.js";
import type { AppConfig } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { randomUUID } from "crypto";

/**
 * Stores pending disconnections awaiting reconnection
 */
interface PendingDisconnect {
  roomId: string;
  playerId: string;
  timeout: NodeJS.Timeout;
}

const pendingDisconnects = new Map<string, PendingDisconnect>();
const MAX_PENDING_DISCONNECTS = 1000;

function addPendingDisconnect(
  socketId: string,
  disconnect: PendingDisconnect
): void {
  if (pendingDisconnects.size >= MAX_PENDING_DISCONNECTS) {
    const firstKey = pendingDisconnects.keys().next().value;
    if (firstKey) {
      const oldEntry = pendingDisconnects.get(firstKey);
      if (oldEntry) {
        clearTimeout(oldEntry.timeout);
        pendingDisconnects.delete(firstKey);
      }
    }
  }

  pendingDisconnects.set(socketId, disconnect);
}

/**
 * Registra os eventos de sala (criar, entrar, reentrar, sair) e o tratamento de desconexão.
 */
export function setupRoomHandlers(
  io: Server,
  roomManager: RoomManager,
  config: AppConfig
) {
  io.on("connection", (socket: Socket) => {
    logger.socket(`Client connected: ${socket.id}`);

    const checkAndClearPending = () => {
      const keysToDelete: string[] = [];

      for (const [oldSocketId, pending] of pendingDisconnects) {
        const room = roomManager.getRoom(pending.roomId);
        if (!room) {
          keysToDelete.push(oldSocketId);
          clearTimeout(pending.timeout);
          continue;
        }

        const player = room.players.find((p) => p.id === pending.playerId);
        if (!player) {
          keysToDelete.push(oldSocketId);
          clearTimeout(pending.timeout);
          continue;
        }
      }

      for (const key of keysToDelete) {
        pendingDisconnects.delete(key);
      }
    };

    checkAndClearPending();

    const allow = socket.data.allow as () => boolean;

    registerEvent(
      socket,
      allow,
      "create-room",
      eventArgs.createRoom,
      ([playerName, gameMode, presetCategory], { fail }) => {
        if (gameMode === "preset" && !presetCategory) {
          return fail("Preset category required for preset mode");
        }
        if (roomManager.isFull()) return fail("Server is full");

        const playerId = randomUUID();
        const room = roomManager.createRoom(
          playerId,
          playerName,
          gameMode,
          presetCategory ?? undefined
        );

        room.players[0].socketId = socket.id;
        socket.join(room.id);

        logger.success(`Room created: ${room.id} (${gameMode})`);
        socket.emit("room-created", room);
      }
    );

    registerEvent(
      socket,
      allow,
      "join-room",
      eventArgs.joinRoom,
      ([roomId, playerName], { fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");
        if (room.gameState !== "waiting") return fail("Game already started");
        if (room.players.length >= config.maxPlayers) {
          return fail(`Room is full (max ${config.maxPlayers} players)`);
        }

        const player = {
          id: randomUUID(),
          name: playerName,
          socketId: socket.id,
        };
        roomManager.addPlayer(roomId, player);
        socket.join(roomId);

        logger.success(`Player joined room ${roomId}`);

        socket.emit("room-updated", room);
        io.to(roomId).emit("player-joined", room);
      }
    );

    registerEvent(
      socket,
      allow,
      "rejoin-room",
      eventArgs.rejoinRoom,
      ([{ roomId, playerId }], { fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");

        const player = room.players.find((p) => p.id === playerId);
        if (!player) return fail("Player not found in room");

        const oldSocketId = player.socketId;
        player.socketId = socket.id;
        socket.join(roomId);

        if (oldSocketId && pendingDisconnects.has(oldSocketId)) {
          const pending = pendingDisconnects.get(oldSocketId);
          if (pending) clearTimeout(pending.timeout);
          pendingDisconnects.delete(oldSocketId);
        }

        logger.success(`Player ${player.name} rejoined room ${roomId}`);

        socket.emit("room-updated", room);

        if (room.gameState !== "waiting") {
          socket.emit("game-started", GameLogic.getPlayerView(room, playerId));
        }

        io.to(roomId).emit("room-updated", room);
      }
    );

    registerEvent(
      socket,
      allow,
      "leave-room",
      eventArgs.roomOnly,
      ([roomId], { fail }) => {
        const room = roomManager.getRoom(roomId);
        if (!room) return fail("Room not found");

        const player = room.players.find((p) => p.socketId === socket.id);
        if (!player) {
          socket.leave(roomId);
          return;
        }

        if (room.gameState === "assigning") {
          logger.player(
            `Player ${player.name} left during assignment - ending round`
          );

          roomManager.removePlayer(roomId, player.id);
          socket.leave(roomId);

          const updatedRoom = roomManager.getRoom(roomId);
          if (updatedRoom) {
            updatedRoom.gameState = "finished";
            io.to(roomId).emit("player-left", updatedRoom);
            io.to(roomId).emit("round-ended", updatedRoom);
            io.to(roomId).emit("info", {
              message: `${player.name} saiu durante a atribuição. Round encerrado.`,
              reason: "player-left-during-assignment",
            });
          }
          return;
        }

        roomManager.removePlayer(roomId, player.id);
        socket.leave(roomId);

        const updatedRoom = roomManager.getRoom(roomId);
        if (updatedRoom) io.to(roomId).emit("player-left", updatedRoom);

        logger.success(`Player ${player.name} left room ${roomId}`);
      }
    );

    socket.on("disconnect", () => {
      logger.socket(`Client disconnected: ${socket.id}`);

      const rooms = roomManager.getAllRooms();
      for (const room of rooms) {
        const player = room.players.find((p) => p.socketId === socket.id);
        if (!player) continue;

        const gameState = room.gameState;

        if (gameState === "assigning") {
          logger.player(
            `⚠️ Player ${player.name} disconnected during assignment - removing and ending round`
          );

          roomManager.removePlayer(room.id, player.id);

          const updatedRoom = roomManager.getRoom(room.id);
          if (updatedRoom) {
            updatedRoom.gameState = "finished";
            roomManager.updateRoom(room.id, updatedRoom);

            io.to(room.id).emit("player-left", updatedRoom);
            // Then broadcast round ended
            io.to(room.id).emit("round-ended", updatedRoom);
            io.to(room.id).emit("info", {
              message: `${player.name} desconectou durante a atribuição. Round encerrado.`,
              reason: "player-disconnected-during-assignment",
            });
          }

          continue;
        }

        const shouldWaitForReconnect =
          gameState === "waiting" || gameState === "playing";

        if (!shouldWaitForReconnect) {
          try {
            roomManager.removePlayer(room.id, player.id);
            const updatedRoom = roomManager.getRoom(room.id);
            if (updatedRoom) {
              io.to(room.id).emit("player-left", updatedRoom);
            }
            logger.player(
              `Player ${player.name} removed from finished game in ${room.id}`
            );
          } catch (error) {
            logger.error(`Error removing finished-game player: ${error}`);
          }
          continue;
        }

        const timeoutId = setTimeout(() => {
          logger.player(
            `⏱️ Grace period expired for ${player.name}, removing from ${room.id}`
          );

          const currentRoom = roomManager.getRoom(room.id);
          if (
            currentRoom &&
            currentRoom.players.find((p) => p.id === player.id)
          ) {
            try {
              roomManager.removePlayer(room.id, player.id);
              const updatedRoom = roomManager.getRoom(room.id);
              if (updatedRoom) {
                io.to(room.id).emit("player-left", updatedRoom);
              }
              logger.player(`Player ${player.name} removed due to timeout`);
            } catch (error) {
              logger.error(`Error removing disconnected player: ${error}`);
            }
          }

          pendingDisconnects.delete(socket.id);
        }, config.reconnectGraceMs);

        addPendingDisconnect(socket.id, {
          roomId: room.id,
          playerId: player.id,
          timeout: timeoutId,
        });

        logger.socket(
          `⏳ Grace period started (${config.reconnectGraceMs}ms) for ${player.name} in ${room.id}`
        );
      }
    });
  });
}
