import { afterEach, describe, expect, it } from "vitest";
import {
  emitAck,
  emitOk,
  settle,
  setupRoom,
  startServer,
  type TestServer,
} from "./helpers.js";

let server: TestServer;

afterEach(async () => {
  await server?.close();
});

describe("views e segredos", () => {
  it("token só aparece no ack de quem entrou, nunca em snapshot", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2);

    // Act
    const allSnapshots = JSON.stringify(
      seated.flatMap((p) => p.client.snapshots)
    );

    // Assert
    for (const p of seated) {
      expect(p.session.sessionToken.length).toBeGreaterThanOrEqual(40);
      expect(allSnapshots).not.toContain(p.session.sessionToken);
    }
  });

  it("preset: cada jogador vê o personagem dos outros e nunca o próprio", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2);

    // Act
    await emitOk(seated[0].client, "game:start");
    await settle(server, seated);

    // Assert
    for (const p of seated) {
      const view = p.client.last();
      expect(view.gameState).toBe("playing");
      expect(view.youId).toBe(p.session.playerId);
      for (const other of view.players) {
        if (other.id === p.session.playerId) {
          expect(other.assignedItem).toBeUndefined();
        } else {
          expect(other.assignedItem).toEqual(expect.any(String));
        }
      }
    }
  });

  it("finished: todos veem todos os personagens, inclusive o próprio", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);
    await emitOk(seated[0].client, "game:start");

    // Act
    await emitOk(seated[0].client, "round:end");
    await settle(server, seated);

    // Assert
    const view = seated[1].client.last();
    expect(view.players.every((p) => typeof p.assignedItem === "string")).toBe(
      true
    );
  });

  it("custom: alvo vem do servidor, ninguém vê personagens durante assigning", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2, "custom");
    await emitOk(seated[0].client, "game:start");
    await settle(server, seated);

    // Act
    await emitOk(seated[0].client, "game:assign", { character: "Einstein" });
    await settle(server, seated);

    // Assert
    for (const p of seated) {
      const view = p.client.last();
      expect(view.gameState).toBe("assigning");
      expect(view.yourTargetId).toEqual(expect.any(String));
      expect(view.yourTargetId).not.toBe(p.session.playerId);
      expect(view.assignedCount).toBe(1);
      expect(view.players.every((x) => x.assignedItem === undefined)).toBe(
        true
      );
    }
    const ownerView = seated[0].client.last();
    expect(
      ownerView.players.find((x) => x.id === ownerView.youId)?.hasAssigned
    ).toBe(true);
  });

  it("custom: segunda atribuição do mesmo jogador é recusada", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2, "custom");
    await emitOk(seated[0].client, "game:start");
    await emitOk(seated[0].client, "game:assign", { character: "A" });

    // Act
    const ack = await emitAck(seated[0].client, "game:assign", {
      character: "B",
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "ALREADY_ASSIGNED" });
  });

  it("custom: todos atribuem → playing com o personagem escrito para cada alvo", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2, "custom");
    await emitOk(seated[0].client, "game:start");
    await settle(server, seated);
    const written = new Map<string, string>();

    // Act
    for (const [i, p] of seated.entries()) {
      const target = p.client.last().yourTargetId!;
      written.set(target, `Personagem ${i}`);
      await emitOk(p.client, "game:assign", { character: `Personagem ${i}` });
    }
    await settle(server, seated);

    // Assert
    const view = seated[0].client.last();
    expect(view.gameState).toBe("playing");
    for (const player of view.players) {
      if (player.id !== view.youId) {
        expect(player.assignedItem).toBe(written.get(player.id));
      }
    }
  });

  it("round:new volta ao lobby e limpa personagens", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1);
    await emitOk(seated[0].client, "game:start");
    await emitOk(seated[0].client, "round:end");

    // Act
    await emitOk(seated[0].client, "round:new");
    await settle(server, seated);

    // Assert
    const view = seated[1].client.last();
    expect(view.gameState).toBe("waiting");
    expect(view.currentRound).toBe(2);
    expect(view.players.every((p) => p.assignedItem === undefined)).toBe(true);
  });

  it("stateVersion é sempre crescente na sequência recebida", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2);

    // Act
    await emitOk(seated[0].client, "game:start");
    await emitOk(seated[0].client, "round:end");
    await emitOk(seated[0].client, "round:new");
    await settle(server, seated);

    // Assert
    for (const p of seated) {
      const versions = p.client.snapshots.map((s) => s.stateVersion);
      for (let i = 1; i < versions.length; i++) {
        expect(versions[i]).toBeGreaterThan(versions[i - 1]);
      }
    }
  });
});

describe("saída e remoção", () => {
  it("room:leave invalida o token e avisa os demais", async () => {
    // Arrange
    server = await startServer();
    const [owner, guest] = await setupRoom(server, 1);

    // Act
    await emitOk(guest.client, "room:leave");
    await settle(server, [owner]);

    // Assert
    expect(owner.client.last().players).toHaveLength(1);
    expect(
      server.app.sessions.resolve(guest.session.sessionToken)
    ).toBeUndefined();
  });

  it("dono remove jogador: removido recebe session:ended e o token morre", async () => {
    // Arrange
    server = await startServer();
    const [owner, guest] = await setupRoom(server, 1);
    const ended = new Promise((resolve) =>
      guest.client.socket.once("session:ended", resolve)
    );

    // Act
    const ack = await emitAck(owner.client, "room:kick", {
      playerId: guest.session.playerId,
    });

    // Assert
    expect(ack.ok).toBe(true);
    expect(await ended).toEqual({ reason: "kicked" });
    expect(
      server.app.sessions.resolve(guest.session.sessionToken)
    ).toBeUndefined();
  });

  it("quem não é dono não remove ninguém", async () => {
    // Arrange
    server = await startServer();
    const [owner, guest] = await setupRoom(server, 1);

    // Act
    const ack = await emitAck(guest.client, "room:kick", {
      playerId: owner.session.playerId,
    });

    // Assert
    expect(ack).toEqual({ ok: false, code: "NOT_OWNER" });
  });

  it("saída durante assigning refaz o pareamento e a rodada continua", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 2, "custom");
    await emitOk(seated[0].client, "game:start");

    // Act
    await emitOk(seated[2].client, "room:leave");
    await settle(server, seated.slice(0, 2));

    // Assert
    const [a, b] = seated;
    expect(a.client.last().gameState).toBe("assigning");
    expect(a.client.last().yourTargetId).toBe(b.session.playerId);
    expect(b.client.last().yourTargetId).toBe(a.session.playerId);
  });

  it("saída durante assigning deixando 1 jogador encerra a rodada", async () => {
    // Arrange
    server = await startServer();
    const seated = await setupRoom(server, 1, "custom");
    await emitOk(seated[0].client, "game:start");

    // Act
    await emitOk(seated[1].client, "room:leave");
    await settle(server, [seated[0]]);

    // Assert
    expect(seated[0].client.last().gameState).toBe("finished");
  });
});
