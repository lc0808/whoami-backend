import { afterEach, describe, expect, it } from "vitest";
import {
  connectError,
  drop,
  emitAck,
  emitOk,
  reconnect,
  settle,
  setupRoom,
  startServer,
  waitFor,
  type TestServer,
} from "./helpers.js";

let server: TestServer;

afterEach(async () => {
  await server?.close();
});

describe("handshake", () => {
  it("token inválido é recusado com INVALID_SESSION", async () => {
    // Arrange
    server = await startServer();

    // Act
    const code = await connectError(server.url, {
      protocolVersion: 2,
      sessionToken: "nao-existe",
    });

    // Assert
    expect(code).toBe("INVALID_SESSION");
  });

  it("versão de protocolo diferente é recusada", async () => {
    // Arrange
    server = await startServer();

    // Act
    const code = await connectError(server.url, { protocolVersion: 1 });

    // Assert
    expect(code).toBe("PROTOCOL_MISMATCH");
  });

  it("cliente legado sem auth é recusado", async () => {
    // Arrange
    server = await startServer();

    // Act
    const code = await connectError(server.url, {});

    // Assert
    expect(code).toBe("PROTOCOL_MISMATCH");
  });
});

describe("sonda de conexão", () => {
  it("sys:probe responde com ack mesmo sem sessão", async () => {
    // Arrange
    server = await startServer();
    const client = await server.connect();

    // Act
    const ack = await emitAck<{ serverNow: number }>(client, "sys:probe");

    // Assert
    expect(ack.ok && typeof ack.data.serverNow).toBe("number");
  });
});

describe("queda não é saída", () => {
  it("jogador cai no meio da rodada e volta com a mesma visão", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2);
    await emitOk(seated[0].client, "game:start");
    await settle(server, seated);
    const before = seated[1].client.last();

    // Act
    await drop(server, seated[1]);
    await settle(server, [seated[0], seated[2]]);
    const offlineSeenByOwner = seated[0].client
      .last()
      .players.find((p) => p.id === seated[1].session.playerId);
    const back = await reconnect(server, seated[1]);

    // Assert
    expect(offlineSeenByOwner?.isConnected).toBe(false);
    const after = back.client.last();
    expect(after.gameState).toBe("playing");
    expect(after.players.map((p) => [p.id, p.assignedItem])).toEqual(
      before.players.map((p) => [p.id, p.assignedItem])
    );
    await settle(server, [seated[0], back, seated[2]]);
    expect(
      seated[0].client
        .last()
        .players.find((p) => p.id === back.session.playerId)?.isConnected
    ).toBe(true);
  });

  it("queda não agenda remoção: só host-transfer e expiração de sala vazia existem", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);

    // Act
    await drop(server, seated[1]);

    // Assert
    expect(server.scheduler.keys()).toEqual([]);
    expect(
      server.app.roomManager.getRoom(seated[0].session.roomId)?.players
    ).toHaveLength(2);
  });

  it("queda durante assigning não encerra a rodada e o jogador ainda pode atribuir", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2, "custom");
    await emitOk(seated[0].client, "game:start");

    // Act
    await drop(server, seated[1]);
    const back = await reconnect(server, seated[1]);
    const ack = await emitAck(back.client, "game:assign", {
      character: "Pelé",
    });

    // Assert
    expect(
      server.app.roomManager.getRoom(seated[0].session.roomId)?.gameState
    ).toBe("assigning");
    expect(ack.ok).toBe(true);
  });

  it("quedas seguidas não removem o jogador já reconectado", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);

    // Act
    await drop(server, seated[1]);
    const second = await reconnect(server, seated[1]);
    await drop(server, second);
    const third = await reconnect(server, seated[1]);

    // Assert
    const room = server.app.roomManager.getRoom(seated[0].session.roomId);
    expect(room?.players).toHaveLength(2);
    expect(third.client.last().youId).toBe(seated[1].session.playerId);
  });
});

describe("sessão única", () => {
  it("segunda aba com o mesmo token: a primeira recebe session:replaced", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);
    const replaced = new Promise((resolve) =>
      seated[1].client.socket.once("session:replaced", () => resolve(true))
    );

    // Act
    const second = await reconnect(server, seated[1]);

    // Assert
    expect(await replaced).toBe(true);
    await waitFor(() => !seated[1].client.socket.connected);
    const room = server.app.roomManager.getRoom(seated[0].session.roomId);
    const player = room?.players.find(
      (p) => p.id === seated[1].session.playerId
    );
    expect(player?.connected).toBe(true);
    expect(player?.socketId).toBe(second.client.socket.id);
  });
});

describe("dono offline", () => {
  it("após HOST_TRANSFER_MS o dono passa ao conectado mais antigo", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2);
    const roomId = seated[0].session.roomId;

    // Act
    await drop(server, seated[0]);
    server.scheduler.fire(`host-transfer:${roomId}`);
    await settle(server, seated.slice(1));

    // Assert
    expect(seated[1].client.last().ownerId).toBe(seated[1].session.playerId);
    const back = await reconnect(server, seated[0]);
    expect(back.client.last().ownerId).toBe(seated[1].session.playerId);
  });

  it("dono que volta antes do prazo cancela a transferência", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);
    const roomId = seated[0].session.roomId;

    // Act
    await drop(server, seated[0]);
    await reconnect(server, seated[0]);

    // Assert
    expect(server.scheduler.has(`host-transfer:${roomId}`)).toBe(false);
    expect(server.app.roomManager.getRoom(roomId)?.ownerId).toBe(
      seated[0].session.playerId
    );
  });
});

describe("sala vazia", () => {
  it("sem ninguém conectado até EMPTY_ROOM_TTL_MS a sala é destruída e os tokens morrem", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);
    const roomId = seated[0].session.roomId;

    // Act
    await drop(server, seated[0]);
    await drop(server, seated[1]);
    server.scheduler.fire(`room-expiry:${roomId}`);

    // Assert
    expect(server.app.roomManager.getRoom(roomId)).toBeUndefined();
    const code = await connectError(server.url, {
      protocolVersion: 2,
      sessionToken: seated[1].session.sessionToken,
    });
    expect(code).toBe("INVALID_SESSION");
  });

  it("alguém que volta cancela a expiração", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 0);
    const roomId = seated[0].session.roomId;

    // Act
    await drop(server, seated[0]);
    await reconnect(server, seated[0]);

    // Assert
    expect(server.scheduler.has(`room-expiry:${roomId}`)).toBe(false);
  });
});
