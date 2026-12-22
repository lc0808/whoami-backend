import express from "express";
import { createServer, type Server as HttpServer } from "http";
import type { AddressInfo } from "net";
import { Server } from "socket.io";
import { loadConfig, type AppConfig } from "./config/env.js";
import { RoomManager } from "./models/RoomManager.js";
import { setupRoomHandlers, setupGameHandlers } from "./handlers/index.js";
import { CleanupService } from "./services/cleanupService.js";
import { createRateLimiter } from "./transport/rateLimit.js";

export type { AppConfig };

export interface App {
  io: Server;
  httpServer: HttpServer;
  roomManager: RoomManager;
  config: AppConfig;
  listen: (port: number) => Promise<number>;
  close: () => Promise<void>;
}

/**
 * Monta Express + Socket.IO + handlers sem abrir porta, para ser usado pelo bootstrap e pelos testes.
 */
export function createApp(overrides: Partial<AppConfig> = {}): App {
  const config: AppConfig = { ...loadConfig(), ...overrides };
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
  const cleanup = new CleanupService();

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      rooms: roomManager.getRoomCount(),
    });
  });

  io.use((socket, next) => {
    socket.data.allow = createRateLimiter(config.rateLimit);
    next();
  });

  setupRoomHandlers(io, roomManager, config);
  setupGameHandlers(io, roomManager, config);

  return {
    io,
    httpServer,
    roomManager,
    config,
    listen: (port) =>
      new Promise((resolve) => {
        cleanup.start(roomManager);
        httpServer.listen(port, () =>
          resolve((httpServer.address() as AddressInfo).port)
        );
      }),
    close: () =>
      new Promise((resolve) => {
        cleanup.stop();
        io.close(() => resolve());
      }),
  };
}
