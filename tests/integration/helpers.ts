import { io as ioc, type Socket as ClientSocket } from "socket.io-client";
import { createApp, type AppConfig, type App } from "../../src/app.js";
import {
  PROTOCOL_VERSION,
  type Ack,
  type RoomView,
  type SessionData,
} from "../../src/protocol/contract.js";
import { FakeScheduler } from "../fakes/FakeScheduler.js";

export interface TestServer {
  app: App;
  url: string;
  scheduler: FakeScheduler;
  connect: (auth?: Record<string, unknown>) => Promise<TestClient>;
  close: () => Promise<void>;
}

/** Cliente de teste que guarda o último snapshot recebido. */
export interface TestClient {
  socket: ClientSocket;
  snapshots: RoomView[];
  last: () => RoomView;
}

/** Sobe o servidor real numa porta efêmera com agendador falso. */
export async function startServer(
  overrides: Partial<AppConfig> = {}
): Promise<TestServer> {
  const scheduler = new FakeScheduler();
  const app = createApp(overrides, { scheduler });
  const port = await app.listen(0);
  const url = `http://localhost:${port}`;
  const sockets: ClientSocket[] = [];

  return {
    app,
    url,
    scheduler,
    connect: async (auth = {}) => {
      const socket = ioc(url, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        auth: { protocolVersion: PROTOCOL_VERSION, ...auth },
      });
      sockets.push(socket);
      const client: TestClient = {
        socket,
        snapshots: [],
        last: () => client.snapshots[client.snapshots.length - 1],
      };
      socket.on("room:snapshot", (view: RoomView) =>
        client.snapshots.push(view)
      );
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
      });
      return client;
    },
    close: async () => {
      for (const socket of sockets) socket.disconnect();
      await app.close();
    },
  };
}

/** Tenta conectar e devolve o `code` do erro de handshake. */
export function connectError(
  url: string,
  auth: Record<string, unknown>
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const socket = ioc(url, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      auth,
    });
    socket.once("connect", () => {
      socket.disconnect();
      reject(new Error("connected unexpectedly"));
    });
    socket.once(
      "connect_error",
      (err: Error & { data?: { code?: string } }) => {
        resolve(err.data?.code);
      }
    );
  });
}

/** Emite com ack e devolve a resposta. */
export function emitAck<T = unknown>(
  client: TestClient,
  event: string,
  payload: unknown = {}
): Promise<Ack<T>> {
  return client.socket.timeout(2000).emitWithAck(event, payload) as Promise<
    Ack<T>
  >;
}

/** Emite e falha o teste se o ack não for sucesso. */
export async function emitOk<T = unknown>(
  client: TestClient,
  event: string,
  payload: unknown = {}
): Promise<T> {
  const ack = await emitAck<T>(client, event, payload);
  if (!ack.ok) throw new Error(`${event} failed: ${ack.code}`);
  return ack.data;
}

/** Aguarda até a condição ser verdadeira (polling curto), para eventos assíncronos. */
export async function waitFor(
  condition: () => boolean,
  timeoutMs = 2000
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Aguarda o próximo evento do socket. */
export function nextEvent<T = unknown>(
  client: TestClient,
  event: string,
  timeoutMs = 2000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timeout waiting for ${event}`)),
      timeoutMs
    );
    client.socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

export interface SeatedPlayer {
  client: TestClient;
  session: SessionData;
}

/** Cria uma sala com o dono e `guests` convidados. */
export async function setupRoom(
  server: TestServer,
  guests: number,
  gameMode: "preset" | "custom" = "preset"
): Promise<SeatedPlayer[]> {
  const owner = await server.connect();
  const ownerSession = await emitOk<SessionData>(owner, "room:create", {
    name: "Dono",
    gameMode,
    presetCategory: gameMode === "preset" ? "animals" : undefined,
  });
  const seated: SeatedPlayer[] = [{ client: owner, session: ownerSession }];

  for (let i = 0; i < guests; i++) {
    const guest = await server.connect();
    const session = await emitOk<SessionData>(guest, "room:join", {
      roomId: ownerSession.roomId,
      name: `Convidado ${i + 1}`,
    });
    seated.push({ client: guest, session });
  }
  await settle(server, seated);
  return seated;
}

/** Espera todos os clientes receberem o snapshot da versão atual da sala. */
export async function settle(
  server: TestServer,
  seated: SeatedPlayer[]
): Promise<void> {
  const roomId = seated[0].session.roomId;
  const version = server.app.roomManager.getRoom(roomId)?.stateVersion ?? 0;
  await waitFor(() =>
    seated
      .filter((p) => p.client.socket.connected)
      .every((p) => p.client.last()?.stateVersion === version)
  );
}

/** Desconecta o cliente e espera o servidor registrar a queda. */
export async function drop(
  server: TestServer,
  player: SeatedPlayer
): Promise<void> {
  player.client.socket.disconnect();
  await waitFor(() => {
    const room = server.app.roomManager.getRoom(player.session.roomId);
    const p = room?.players.find((x) => x.id === player.session.playerId);
    return !room || !p || !p.connected;
  });
}

/** Reconecta com o token da sessão e espera o primeiro snapshot. */
export async function reconnect(
  server: TestServer,
  player: SeatedPlayer
): Promise<SeatedPlayer> {
  const client = await server.connect({
    sessionToken: player.session.sessionToken,
  });
  await waitFor(() => client.snapshots.length > 0);
  return { client, session: player.session };
}
