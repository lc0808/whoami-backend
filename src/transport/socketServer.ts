import type { Server, Socket } from "socket.io";
import type { Room } from "../types/index.js";
import type { SessionStore, SessionRef } from "../infra/SessionStore.js";
import type { Broadcaster, RoomService } from "../application/RoomService.js";
import { GameError } from "../application/GameError.js";
import { toRoomView } from "../domain/views.js";
import {
  ErrorCode,
  PROTOCOL_VERSION,
  type RoomNotice,
  type SessionEndReason,
} from "../protocol/contract.js";
import { handshakeSchema, schemas } from "../protocol/schemas.js";
import { createRateLimiter, type RateLimitOptions } from "./rateLimit.js";
import { registerEvent } from "./registerEvent.js";
import { logger } from "../utils/logger.js";

interface SocketData {
  session?: SessionRef;
  allow: () => boolean;
}

/** Erro de handshake com `data.code`, que chega ao cliente em `connect_error`. */
function handshakeError(
  code: ErrorCode
): Error & { data: { code: ErrorCode } } {
  return Object.assign(new Error(code), { data: { code } });
}

/** Broadcaster que entrega a cada jogador conectado a sua própria view. */
export function createBroadcaster(io: Server, now: () => number): Broadcaster {
  const socketOf = (id: string) => io.sockets.sockets.get(id);

  return {
    snapshot(room: Room) {
      for (const p of room.players) {
        if (p.connected && p.socketId) {
          socketOf(p.socketId)?.emit(
            "room:snapshot",
            toRoomView(room, p.id, now())
          );
        }
      }
    },
    notice(room: Room, notice: RoomNotice, exceptPlayerId?: string) {
      for (const p of room.players) {
        if (p.connected && p.socketId && p.id !== exceptPlayerId) {
          socketOf(p.socketId)?.emit("room:notice", notice);
        }
      }
    },
    replaceSocket(socketId: string) {
      const socket = socketOf(socketId);
      if (!socket) return;
      (socket.data as SocketData).session = undefined;
      socket.emit("session:replaced");
      socket.disconnect(true);
    },
    endSession(socketId: string, reason: SessionEndReason) {
      const socket = socketOf(socketId);
      if (!socket) return;
      (socket.data as SocketData).session = undefined;
      socket.emit("session:ended", { reason });
    },
  };
}

/**
 * Liga o Socket.IO ao serviço: autentica no handshake, reconecta o jogador do token e
 * registra os eventos do protocolo v2.
 */
export function attachSocketServer(
  io: Server,
  service: RoomService,
  sessions: SessionStore,
  rateLimit: RateLimitOptions
): void {
  io.use((socket, next) => {
    const auth = handshakeSchema.safeParse(socket.handshake.auth);
    if (!auth.success || auth.data.protocolVersion !== PROTOCOL_VERSION) {
      logger.info(`Protocol mismatch from ${socket.id}`);
      return next(handshakeError(ErrorCode.PROTOCOL_MISMATCH));
    }

    const data = socket.data as SocketData;
    data.allow = createRateLimiter(rateLimit);

    if (auth.data.sessionToken) {
      const ref = sessions.resolve(auth.data.sessionToken);
      if (!ref) {
        logger.info(`Invalid session token from ${socket.id}`);
        return next(handshakeError(ErrorCode.INVALID_SESSION));
      }
      data.session = ref;
    }
    next();
  });

  io.on("connection", (socket: Socket) => {
    const data = socket.data as SocketData;

    if (data.session) {
      try {
        service.connect(data.session, socket.id);
      } catch (error) {
        if (!(error instanceof GameError))
          logger.error(`Connect failed: ${error}`);
        data.session = undefined;
        socket.emit("session:ended", { reason: "room-closed" });
      }
    }

    const requireSession = (): SessionRef => {
      if (!data.session) throw new GameError(ErrorCode.NOT_IN_ROOM);
      return data.session;
    };

    const requireFree = () => {
      if (data.session) throw new GameError(ErrorCode.ALREADY_IN_ROOM);
    };

    registerEvent(
      socket,
      data.allow,
      "room:create",
      schemas.createRoom,
      (p) => {
        requireFree();
        const session = service.create(
          socket.id,
          p.name,
          p.gameMode,
          p.presetCategory
        );
        data.session = { roomId: session.roomId, playerId: session.playerId };
        return session;
      }
    );

    registerEvent(socket, data.allow, "room:join", schemas.joinRoom, (p) => {
      requireFree();
      const session = service.join(socket.id, p.roomId, p.name);
      data.session = { roomId: session.roomId, playerId: session.playerId };
      return session;
    });

    registerEvent(socket, data.allow, "room:leave", schemas.empty, () => {
      service.leave(requireSession());
      data.session = undefined;
      return {};
    });

    registerEvent(socket, data.allow, "room:kick", schemas.kick, (p) => {
      service.kick(requireSession(), p.playerId);
      return {};
    });

    registerEvent(socket, data.allow, "game:start", schemas.empty, () => {
      service.start(requireSession());
      return {};
    });

    registerEvent(socket, data.allow, "game:assign", schemas.assign, (p) => {
      service.assign(requireSession(), p.character);
      return {};
    });

    registerEvent(socket, data.allow, "round:end", schemas.empty, () => {
      service.endRound(requireSession());
      return {};
    });

    registerEvent(socket, data.allow, "round:new", schemas.empty, () => {
      service.newRound(requireSession());
      return {};
    });

    registerEvent(socket, data.allow, "sys:probe", schemas.empty, () => ({
      serverNow: Date.now(),
    }));

    socket.on("disconnect", () => {
      if (data.session) service.disconnect(data.session, socket.id);
    });
  });
}
