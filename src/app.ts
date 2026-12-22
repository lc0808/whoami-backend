import express from "express";
import { createServer, type Server as HttpServer } from "http";
import type { AddressInfo } from "net";
import { Server } from "socket.io";
import { loadConfig, type AppConfig } from "./config/env.js";
import { RoomManager } from "./models/RoomManager.js";
import { SessionStore } from "./infra/SessionStore.js";
import { TimeoutScheduler, type Scheduler } from "./infra/Scheduler.js";
import { RoomService } from "./application/RoomService.js";
import {
  attachSocketServer,
  createBroadcaster,
} from "./transport/socketServer.js";

export type { AppConfig };

export interface AppDeps {
  scheduler?: Scheduler;
  now?: () => number;
}

export interface App {
  io: Server;
  httpServer: HttpServer;
  roomManager: RoomManager;
  sessions: SessionStore;
  config: AppConfig;
  listen: (port: number) => Promise<number>;
  close: () => Promise<void>;
}

/**
 * Monta Express + Socket.IO + serviço sem abrir porta, para o bootstrap e os testes.
 */
export function createApp(
  overrides: Partial<AppConfig> = {},
  deps: AppDeps = {}
): App {
  const config: AppConfig = { ...loadConfig(), ...overrides };
  const now = deps.now ?? Date.now;
  const scheduler = deps.scheduler ?? new TimeoutScheduler();
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: config.corsOrigins,
      methods: ["GET", "POST"],
      credentials: true,
    },
    transports: ["websocket", "polling"],
    pingInterval: config.pingIntervalMs,
    pingTimeout: config.pingTimeoutMs,
    maxHttpBufferSize: config.maxPayloadBytes,
  });
  const roomManager = new RoomManager(config.maxRooms);
  const sessions = new SessionStore();
  const service = new RoomService({
    rooms: roomManager,
    sessions,
    scheduler,
    broadcaster: createBroadcaster(io, now),
    now,
    maxPlayers: config.maxPlayers,
    hostTransferMs: config.hostTransferMs,
    emptyRoomTtlMs: config.emptyRoomTtlMs,
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      rooms: roomManager.getRoomCount(),
    });
  });

  attachSocketServer(io, service, sessions, config.rateLimit);

  return {
    io,
    httpServer,
    roomManager,
    sessions,
    config,
    listen: (port) =>
      new Promise((resolve) => {
        httpServer.listen(port, () =>
          resolve((httpServer.address() as AddressInfo).port)
        );
      }),
    close: () =>
      new Promise((resolve) => {
        scheduler.cancelAll();
        io.close(() => resolve());
      }),
  };
}
