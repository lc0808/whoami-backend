import { afterEach, describe, expect, it } from "vitest";
import {
  emitAck,
  emitOk,
  setupRoom,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer;

afterEach(async () => {
  await server?.close();
});

describe("autorização de dono", () => {
  it("recusa round:end de quem não é o dono e mantém a partida", async () => {
    // Arrange
    server = await startServer();
    const [owner, guest] = await setupRoom(server, 1);
    await emitOk(owner.client, "game:start");

    // Act
    const ack = await emitAck(guest.client, "round:end");

    // Assert
    expect(ack).toEqual({ ok: false, code: "NOT_OWNER" });
    expect(
      server.app.roomManager.getRoom(owner.session.roomId)?.gameState
    ).toBe("playing");
  });

  it("aceita round:end do dono", async () => {
    // Arrange
    server = await startServer();
    const [owner] = await setupRoom(server, 1);
    await emitOk(owner.client, "game:start");

    // Act
    const ack = await emitAck(owner.client, "round:end");

    // Assert
    expect(ack).toEqual({ ok: true, data: {} });
    expect(
      server.app.roomManager.getRoom(owner.session.roomId)?.gameState
    ).toBe("finished");
  });

  it("recusa round:new com a partida em andamento", async () => {
    // Arrange
    server = await startServer();
    const [owner] = await setupRoom(server, 1);
    await emitOk(owner.client, "game:start");

    // Act
    const ack = await emitAck(owner.client, "round:new");

    // Assert
    expect(ack).toEqual({ ok: false, code: "WRONG_PHASE" });
  });

  it("recusa game:start com menos de 2 jogadores", async () => {
    // Arrange
    server = await startServer();
    const [owner] = await setupRoom(server, 0);

    // Act
    const ack = await emitAck(owner.client, "game:start");

    // Assert
    expect(ack).toEqual({ ok: false, code: "NOT_ENOUGH_PLAYERS" });
  });
});

describe("payload malformado não derruba o servidor", () => {
  it("evento sem ack não lança e o servidor segue respondendo", async () => {
    // Arrange
    server = await startServer();
    const [owner] = await setupRoom(server, 1);

    // Act
    owner.client.socket.emit("round:end");
    owner.client.socket.emit("room:kick", { playerId: 123 });
    owner.client.socket.emit("game:assign", null);
    const ack = await emitAck(owner.client, "game:start");

    // Assert
    expect(ack.ok).toBe(true);
  });

  it("room:create com tipos errados responde INVALID_PAYLOAD", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();

    // Act
    const ack = await emitAck(client, "room:create", { name: 42 });

    // Assert
    expect(ack).toEqual({ ok: false, code: "INVALID_PAYLOAD" });
    expect(server.app.roomManager.getRoomCount()).toBe(0);
  });

  it("preset sem categoria é recusado", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();

    // Act
    const ack = await emitAck(client, "room:create", {
      name: "A",
      gameMode: "preset",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "INVALID_PAYLOAD" });
  });

  it("nome só com caracteres de controle é recusado", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();

    // Act
    const ack = await emitAck(client, "room:create", {
      name: "\u0007\u0008",
      gameMode: "custom",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "INVALID_PAYLOAD" });
  });
});

describe("limites", () => {
  it("rate limit por socket responde RATE_LIMITED sem desconectar", async () => {
    // Arrange
    server = await startServer({
      rateLimit: { maxEvents: 3, windowMs: 60_000 },
    });
    const client = await server.connect();

    // Act
    const acks = await Promise.all(
      Array.from({ length: 5 }, () => emitAck(client, "round:end"))
    );

    // Assert
    expect(acks.filter((a) => !a.ok && a.code === "RATE_LIMITED")).toHaveLength(
      2
    );
    expect(client.socket.connected).toBe(true);
  });

  it("recusa criar sala acima do máximo configurado", async () => {
    // Arrange
    server = await startServer({ maxRooms: 1 });
    await setupRoom(server, 0);
    const second = await server.connect();

    // Act
    const ack = await emitAck(second, "room:create", {
      name: "B",
      gameMode: "custom",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "SERVER_FULL" });
  });

  it("recusa entrar em sala cheia", async () => {
    // Arrange
    server = await startServer({ maxPlayers: 2 });
    const [owner] = await setupRoom(server, 1);
    const third = await server.connect();

    // Act
    const ack = await emitAck(third, "room:join", {
      roomId: owner.session.roomId,
      name: "Terceiro",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "ROOM_FULL" });
  });

  it("recusa nome repetido na sala (sem diferenciar caixa)", async () => {
    // Arrange
    server = await startServer();
    const [owner] = await setupRoom(server, 0);
    const guest = await server.connect();

    // Act
    const ack = await emitAck(guest, "room:join", {
      roomId: owner.session.roomId,
      name: "  dono ",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "NAME_TAKEN" });
  });

  it("socket já ligado a uma sala não cria outra", async () => {
    // Arrange
    server = await startServer();
    const [owner] = await setupRoom(server, 0);

    // Act
    const ack = await emitAck(owner.client, "room:create", {
      name: "Outro",
      gameMode: "custom",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "ALREADY_IN_ROOM" });
  });
});
