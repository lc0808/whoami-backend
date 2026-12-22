import { randomUUID } from "crypto";
import type { Room, Player } from "../types/index.js";
import type { RoomManager } from "../models/RoomManager.js";
import type { SessionStore, SessionRef } from "../infra/SessionStore.js";
import type { Scheduler } from "../infra/Scheduler.js";
import {
  ErrorCode,
  type GameMode,
  type PresetCategory,
  type RoomNotice,
  type SessionData,
  type SessionEndReason,
} from "../protocol/contract.js";
import {
  allPlayersAssigned,
  assignPresetItems,
  hasAssigned,
  pickNextOwner,
  removePlayer,
  startCustomPairing,
} from "../domain/round.js";
import { GameError } from "./GameError.js";
import { logger } from "../utils/logger.js";

/** Saída do serviço para a camada de transporte. */
export interface Broadcaster {
  snapshot(room: Room): void;
  notice(room: Room, notice: RoomNotice, exceptPlayerId?: string): void;
  replaceSocket(socketId: string): void;
  endSession(socketId: string, reason: SessionEndReason): void;
}

export interface RoomServiceDeps {
  rooms: RoomManager;
  sessions: SessionStore;
  scheduler: Scheduler;
  broadcaster: Broadcaster;
  now: () => number;
  maxPlayers: number;
  hostTransferMs: number;
  emptyRoomTtlMs: number;
}

/** Casos de uso da sala: toda mutação passa por aqui e termina em `commit`. */
export class RoomService {
  constructor(private readonly deps: RoomServiceDeps) {}

  /** Cria a sala com o socket como dono e devolve a sessão dele. */
  create(
    socketId: string,
    name: string,
    gameMode: GameMode,
    presetCategory?: PresetCategory
  ): SessionData {
    if (this.deps.rooms.isFull()) throw new GameError(ErrorCode.SERVER_FULL);

    const player = this.newPlayer(name, socketId);
    const room: Room = {
      id: this.deps.rooms.newRoomId(),
      ownerId: player.id,
      players: [player],
      gameMode,
      presetCategory: gameMode === "preset" ? presetCategory : undefined,
      gameState: "waiting",
      assignments: [],
      roundNumber: 1,
      createdAt: new Date(this.deps.now()),
      stateVersion: 0,
    };
    this.deps.rooms.save(room);
    logger.room(`Room created: ${room.id} (${gameMode})`);
    this.commit(room);
    return this.sessionFor(room, player);
  }

  /** Coloca o socket como novo jogador na sala (só no lobby). */
  join(socketId: string, roomId: string, name: string): SessionData {
    const room = this.deps.rooms.getRoom(roomId);
    if (!room) throw new GameError(ErrorCode.ROOM_NOT_FOUND);
    if (room.gameState !== "waiting") {
      throw new GameError(ErrorCode.GAME_ALREADY_STARTED);
    }
    if (room.players.length >= this.deps.maxPlayers) {
      throw new GameError(ErrorCode.ROOM_FULL);
    }
    const normalized = name.toLocaleLowerCase("pt-BR");
    if (
      room.players.some((p) => p.name.toLocaleLowerCase("pt-BR") === normalized)
    ) {
      throw new GameError(ErrorCode.NAME_TAKEN);
    }

    const player = this.newPlayer(name, socketId);
    room.players.push(player);
    logger.player(`Player joined room ${room.id}`);
    this.deps.broadcaster.notice(
      room,
      { type: "player-joined", name },
      player.id
    );
    this.commit(room);
    return this.sessionFor(room, player);
  }

  /**
   * Liga um socket reconectado ao jogador do token; se já havia outro socket ativo,
   * ele é substituído.
   */
  connect(ref: SessionRef, socketId: string): void {
    const { room, player } = this.locate(ref);
    const previous = player.socketId;

    if (!player.connected) player.connectedSince = this.deps.now();
    player.socketId = socketId;
    player.connected = true;
    player.disconnectedAt = undefined;

    if (previous && previous !== socketId) {
      this.deps.broadcaster.replaceSocket(previous);
    }
    logger.player(`Player ${player.name} connected to room ${room.id}`);
    this.commit(room);
  }

  /** Marca o jogador como offline se este era o socket ativo dele; nunca o remove. */
  disconnect(ref: SessionRef, socketId: string): void {
    const room = this.deps.rooms.getRoom(ref.roomId);
    const player = room?.players.find((p) => p.id === ref.playerId);
    if (!room || !player || player.socketId !== socketId) return;

    player.connected = false;
    player.socketId = null;
    player.disconnectedAt = this.deps.now();
    logger.player(`Player ${player.name} disconnected from room ${room.id}`);
    this.commit(room);
  }

  /** Saída voluntária: remove o jogador e invalida o token. */
  leave(ref: SessionRef): void {
    const { room, player } = this.locate(ref);
    this.removeFromRoom(room, player);
    this.deps.broadcaster.notice(room, {
      type: "player-left",
      name: player.name,
    });
    logger.player(`Player ${player.name} left room ${room.id}`);
    this.commitOrDestroy(room);
  }

  /** Dono remove um jogador; o removido recebe `session:ended`. */
  kick(ref: SessionRef, targetId: string): void {
    const { room } = this.locateOwner(ref);
    if (targetId === ref.playerId)
      throw new GameError(ErrorCode.CANNOT_KICK_SELF);
    const target = room.players.find((p) => p.id === targetId);
    if (!target) throw new GameError(ErrorCode.PLAYER_NOT_FOUND);

    const socketId = target.socketId;
    this.removeFromRoom(room, target);
    if (socketId) this.deps.broadcaster.endSession(socketId, "kicked");
    this.deps.broadcaster.notice(room, {
      type: "player-kicked",
      name: target.name,
    });
    logger.player(`Player ${target.name} kicked from room ${room.id}`);
    this.commitOrDestroy(room);
  }

  /** Dono inicia a rodada: sorteia (preset) ou abre a atribuição (custom). */
  start(ref: SessionRef): void {
    const { room } = this.locateOwner(ref);
    if (room.gameState !== "waiting")
      throw new GameError(ErrorCode.WRONG_PHASE);
    if (room.players.length < 2)
      throw new GameError(ErrorCode.NOT_ENOUGH_PLAYERS);

    if (room.gameMode === "preset") {
      assignPresetItems(room);
      room.gameState = "playing";
    } else {
      startCustomPairing(room);
      room.gameState = "assigning";
    }
    logger.game(`Game started in room ${room.id}`);
    this.commit(room);
  }

  /** Jogador escreve o personagem do seu alvo (definido pelo servidor). */
  assign(ref: SessionRef, character: string): void {
    const { room, player } = this.locate(ref);
    if (room.gameState !== "assigning" || !room.pairings) {
      throw new GameError(ErrorCode.WRONG_PHASE);
    }
    if (hasAssigned(room, player.id)) {
      throw new GameError(ErrorCode.ALREADY_ASSIGNED);
    }
    const targetId = room.pairings[player.id];
    if (!targetId) throw new GameError(ErrorCode.WRONG_PHASE);

    room.assignments.push({
      playerId: targetId,
      assignedItem: character,
      assignedBy: player.id,
    });
    if (allPlayersAssigned(room)) {
      room.gameState = "playing";
      logger.game(`All players assigned in room ${room.id}`);
    }
    this.commit(room);
  }

  /** Dono encerra a rodada (na atribuição ou na partida). */
  endRound(ref: SessionRef): void {
    const { room } = this.locateOwner(ref);
    if (room.gameState !== "playing" && room.gameState !== "assigning") {
      throw new GameError(ErrorCode.WRONG_PHASE);
    }
    room.gameState = "finished";
    logger.game(`Round ${room.roundNumber} ended in room ${room.id}`);
    this.commit(room);
  }

  /** Dono volta a sala para o lobby com uma nova rodada. */
  newRound(ref: SessionRef): void {
    const { room } = this.locateOwner(ref);
    if (room.gameState !== "finished")
      throw new GameError(ErrorCode.WRONG_PHASE);
    room.roundNumber += 1;
    room.assignments = [];
    room.pairings = undefined;
    room.gameState = "waiting";
    this.commit(room);
  }

  /** Destrói a sala, invalida tokens e avisa quem ainda estiver conectado. */
  destroy(roomId: string): void {
    const room = this.deps.rooms.getRoom(roomId);
    if (!room) return;
    for (const p of room.players) {
      if (p.socketId)
        this.deps.broadcaster.endSession(p.socketId, "room-closed");
    }
    this.deps.sessions.revokeRoom(roomId);
    this.deps.scheduler.cancel(hostTransferKey(roomId));
    this.deps.scheduler.cancel(roomExpiryKey(roomId));
    this.deps.rooms.deleteRoom(roomId);
    logger.room(`Room ${roomId} destroyed`);
  }

  /** Cria um jogador conectado ao socket. */
  private newPlayer(name: string, socketId: string): Player {
    return {
      id: randomUUID(),
      name,
      socketId,
      connected: true,
      connectedSince: this.deps.now(),
    };
  }

  /** Emite o token do jogador e monta a resposta de sessão. */
  private sessionFor(room: Room, player: Player): SessionData {
    return {
      roomId: room.id,
      playerId: player.id,
      sessionToken: this.deps.sessions.issue(room.id, player.id),
    };
  }

  /** Remove o jogador, invalida o token e passa o dono adiante se preciso. */
  private removeFromRoom(room: Room, player: Player): void {
    removePlayer(room, player.id);
    this.deps.sessions.revokePlayer(room.id, player.id);
    if (room.ownerId === player.id && room.players.length > 0) {
      const next = pickNextOwner(room) ?? room.players[0];
      room.ownerId = next.id;
    }
  }

  /** Publica a sala, ou a destrói se ficou sem jogadores. */
  private commitOrDestroy(room: Room): void {
    if (room.players.length === 0) {
      this.destroy(room.id);
    } else {
      this.commit(room);
    }
  }

  /** Único caminho de publicação: sobe a versão, ajusta timers e envia snapshots. */
  private commit(room: Room): void {
    room.stateVersion += 1;
    this.syncTimers(room);
    this.deps.broadcaster.snapshot(room);
  }

  /** Agenda/cancela a transferência de dono e a expiração de sala vazia. */
  private syncTimers(room: Room): void {
    const { scheduler } = this.deps;
    const anyConnected = room.players.some((p) => p.connected);
    const owner = room.players.find((p) => p.id === room.ownerId);

    const transferKey = hostTransferKey(room.id);
    if (anyConnected && owner && !owner.connected) {
      if (!scheduler.has(transferKey)) {
        scheduler.schedule(transferKey, this.deps.hostTransferMs, () =>
          this.transferHost(room.id)
        );
      }
    } else {
      scheduler.cancel(transferKey);
    }

    const expiryKey = roomExpiryKey(room.id);
    if (!anyConnected) {
      if (!scheduler.has(expiryKey)) {
        scheduler.schedule(expiryKey, this.deps.emptyRoomTtlMs, () =>
          this.destroy(room.id)
        );
      }
    } else {
      scheduler.cancel(expiryKey);
    }
  }

  /** Passa o dono ao conectado mais antigo, se o dono continua offline. */
  private transferHost(roomId: string): void {
    const room = this.deps.rooms.getRoom(roomId);
    if (!room) return;
    const owner = room.players.find((p) => p.id === room.ownerId);
    if (owner?.connected) return;
    const next = pickNextOwner(room);
    if (!next) return;
    room.ownerId = next.id;
    logger.room(`Ownership of ${room.id} transferred to ${next.name}`);
    this.commit(room);
  }

  /** Encontra sala e jogador da sessão. */
  private locate(ref: SessionRef): { room: Room; player: Player } {
    const room = this.deps.rooms.getRoom(ref.roomId);
    const player = room?.players.find((p) => p.id === ref.playerId);
    if (!room || !player) throw new GameError(ErrorCode.NOT_IN_ROOM);
    return { room, player };
  }

  /** Como `locate`, exigindo que o jogador seja o dono. */
  private locateOwner(ref: SessionRef): { room: Room; player: Player } {
    const found = this.locate(ref);
    if (found.room.ownerId !== found.player.id) {
      throw new GameError(ErrorCode.NOT_OWNER);
    }
    return found;
  }
}

/** Chave do timer de transferência de dono. */
export function hostTransferKey(roomId: string): string {
  return `host-transfer:${roomId}`;
}

/** Chave do timer de expiração de sala vazia. */
export function roomExpiryKey(roomId: string): string {
  return `room-expiry:${roomId}`;
}
