import { io as ioc, type Socket as ClientSocket } from "socket.io-client";
import { createApp, type AppConfig, type App } from "../../src/app.js";

export interface TestServer {
  app: App;
  url: string;
  clients: ClientSocket[];
  connect: () => Promise<ClientSocket>;
  close: () => Promise<void>;
}

/** Sobe o servidor real numa porta efêmera e devolve uma fábrica de clientes. */
export async function startServer(
  overrides: Partial<AppConfig> = {}
): Promise<TestServer> {
  const app = createApp(overrides);
  const port = await app.listen(0);
  const url = `http://localhost:${port}`;
  const clients: ClientSocket[] = [];

  return {
    app,
    url,
    clients,
    connect: async () => {
      const client = ioc(url, { transports: ["websocket"], forceNew: true });
      clients.push(client);
      await new Promise<void>((resolve, reject) => {
        client.once("connect", () => resolve());
        client.once("connect_error", reject);
      });
      return client;
    },
    close: async () => {
      for (const client of clients) client.disconnect();
      await app.close();
    },
  };
}

/** Aguarda o próximo evento do cliente, com timeout para o teste não travar. */
export function nextEvent<T = unknown>(
  client: ClientSocket,
  event: string,
  timeoutMs = 2000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timeout waiting for ${event}`)),
      timeoutMs
    );
    client.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Emite com ack e devolve a resposta como Promise. */
export function emitAck<T = unknown>(
  client: ClientSocket,
  event: string,
  ...args: unknown[]
): Promise<T> {
  return client.timeout(2000).emitWithAck(event, ...args) as Promise<T>;
}

interface RoomPayload {
  id: string;
  ownerId: string;
  gameState: string;
  players: { id: string; name: string }[];
}

/** Cria uma sala preset com o dono e mais `guests` jogadores e inicia a partida. */
export async function startPresetGame(server: TestServer, guests = 1) {
  const owner = await server.connect();
  const created = nextEvent<RoomPayload>(owner, "room-created");
  owner.emit("create-room", "Dono", "preset", "animals");
  const room = await created;

  const others: ClientSocket[] = [];
  for (let i = 0; i < guests; i++) {
    const guest = await server.connect();
    const updated = nextEvent<RoomPayload>(guest, "room-updated");
    guest.emit("join-room", room.id, `Convidado ${i + 1}`);
    await updated;
    others.push(guest);
  }

  const started = nextEvent(owner, "game-started");
  owner.emit("start-game", room.id);
  await started;
  return { owner, others, roomId: room.id };
}
