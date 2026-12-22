import { afterEach, describe, expect, it } from "vitest";
import {
  emitAck,
  nextEvent,
  startPresetGame,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer;

afterEach(async () => {
  await server?.close();
});

describe("autorização de dono", () => {
  it("recusa end-round de quem não é o dono e mantém a partida", async () => {
    // Arrange
    server = await startServer();
    const { others, roomId } = await startPresetGame(server);

    // Act
    const response = await emitAck<{ error?: string; success?: boolean }>(
      others[0],
      "end-round",
      { roomId }
    );

    // Assert
    expect(response).toEqual({ error: "Only room owner can end round" });
    expect(server.app.roomManager.getRoom(roomId)?.gameState).toBe("playing");
  });

  it("aceita end-round do dono", async () => {
    // Arrange
    server = await startServer();
    const { owner, roomId } = await startPresetGame(server);

    // Act
    const response = await emitAck(owner, "end-round", { roomId });

    // Assert
    expect(response).toEqual({ success: true });
    expect(server.app.roomManager.getRoom(roomId)?.gameState).toBe("finished");
  });

  it("recusa start-new-round com a partida em andamento", async () => {
    // Arrange
    server = await startServer();
    const { owner, roomId } = await startPresetGame(server);
    const error = nextEvent<string>(owner, "error");

    // Act
    owner.emit("start-new-round", roomId);

    // Assert
    expect(await error).toBe("Round still in progress");
    expect(server.app.roomManager.getRoom(roomId)?.gameState).toBe("playing");
  });
});

describe("payload malformado não derruba o servidor", () => {
  it("end-round sem callback não lança e o servidor segue respondendo", async () => {
    // Arrange
    server = await startServer();
    const { owner, roomId } = await startPresetGame(server);

    // Act
    owner.emit("end-round", { roomId });
    owner.emit("sync-room", roomId);
    owner.emit("ping");
    const pong = await emitAck<{ ok: boolean }>(owner, "ping");

    // Assert
    expect(pong.ok).toBe(true);
  });

  it("create-room com tipos errados responde Invalid payload", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();
    const error = nextEvent<string>(client, "error");

    // Act
    client.emit("create-room", { name: "x" }, 42);

    // Assert
    expect(await error).toBe("Invalid payload");
    expect(server.app.roomManager.getRoomCount()).toBe(0);
  });

  it("end-round com payload nulo responde pelo ack", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();

    // Act
    const response = await emitAck(client, "end-round", null);

    // Assert
    expect(response).toEqual({ error: "Invalid payload" });
  });

  it("nome só com caracteres de controle é recusado", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();
    const error = nextEvent<string>(client, "error");

    // Act
    client.emit("create-room", "\u0007\u0008", "preset", "animals");

    // Assert
    expect(await error).toBe("Invalid payload");
  });
});

describe("limites", () => {
  it("rate limit por socket responde Too many requests sem desconectar", async () => {
    // Arrange
    server = await startServer({
      rateLimit: { maxEvents: 3, windowMs: 60_000 },
    });
    const client = await server.connect();

    // Act
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => emitAck<{ ok?: boolean }>(client, "ping"))
    );

    // Assert
    expect(responses.filter((r) => r.ok === true)).toHaveLength(3);
    expect(responses.filter((r) => r.ok === false)).toHaveLength(2);
    expect(client.connected).toBe(true);
  });

  it("recusa criar sala acima do máximo configurado", async () => {
    // Arrange
    server = await startServer({ maxRooms: 1 });
    const first = await server.connect();
    const created = nextEvent(first, "room-created");
    first.emit("create-room", "A", "preset", "animals");
    await created;
    const second = await server.connect();
    const error = nextEvent<string>(second, "error");

    // Act
    second.emit("create-room", "B", "preset", "animals");

    // Assert
    expect(await error).toBe("Server is full");
    expect(server.app.roomManager.getRoomCount()).toBe(1);
  });
});
