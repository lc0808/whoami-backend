import { randomBytes } from "crypto";

export interface SessionRef {
  roomId: string;
  playerId: string;
}

/** Guarda os tokens secretos de sessão e a qual jogador cada um pertence. */
export class SessionStore {
  private byToken = new Map<string, SessionRef>();

  /** Emite um token novo (32 bytes aleatórios, base64url) para o jogador. */
  issue(roomId: string, playerId: string): string {
    const token = randomBytes(32).toString("base64url");
    this.byToken.set(token, { roomId, playerId });
    return token;
  }

  /** Resolve o token para o jogador, ou `undefined` se não existir. */
  resolve(token: string): SessionRef | undefined {
    return this.byToken.get(token);
  }

  /** Invalida os tokens de um jogador. */
  revokePlayer(roomId: string, playerId: string): void {
    for (const [token, ref] of this.byToken) {
      if (ref.roomId === roomId && ref.playerId === playerId) {
        this.byToken.delete(token);
      }
    }
  }

  /** Invalida todos os tokens de uma sala. */
  revokeRoom(roomId: string): void {
    for (const [token, ref] of this.byToken) {
      if (ref.roomId === roomId) this.byToken.delete(token);
    }
  }
}
