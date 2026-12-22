import { Room } from "../types/index.js";
import { generateRoomId } from "../utils/generateRoomId.js";

/** Armazenamento em memória das salas vivas. */
export class RoomManager {
  private rooms: Map<string, Room> = new Map();

  constructor(private readonly maxRooms: number = Infinity) {}

  /** Indica se o servidor atingiu o limite de salas simultâneas. */
  isFull(): boolean {
    return this.rooms.size >= this.maxRooms;
  }

  /** Gera um código de sala ainda não usado. */
  newRoomId(): string {
    return generateRoomId((candidate) => this.rooms.has(candidate));
  }

  /** Guarda a sala. */
  save(room: Room): void {
    this.rooms.set(room.id, room);
  }

  /** Busca a sala pelo código. */
  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  /** Apaga a sala. */
  deleteRoom(roomId: string): void {
    this.rooms.delete(roomId);
  }

  /** Quantidade de salas vivas. */
  getRoomCount(): number {
    return this.rooms.size;
  }
}
