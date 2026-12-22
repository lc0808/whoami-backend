/** Versão do protocolo; cliente com versão diferente é recusado no handshake. */
export const PROTOCOL_VERSION = 2;

export const ErrorCode = {
  INVALID_PAYLOAD: "INVALID_PAYLOAD",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL: "INTERNAL",
  PROTOCOL_MISMATCH: "PROTOCOL_MISMATCH",
  INVALID_SESSION: "INVALID_SESSION",
  NOT_IN_ROOM: "NOT_IN_ROOM",
  ALREADY_IN_ROOM: "ALREADY_IN_ROOM",
  ROOM_NOT_FOUND: "ROOM_NOT_FOUND",
  ROOM_FULL: "ROOM_FULL",
  SERVER_FULL: "SERVER_FULL",
  NAME_TAKEN: "NAME_TAKEN",
  GAME_ALREADY_STARTED: "GAME_ALREADY_STARTED",
  NOT_OWNER: "NOT_OWNER",
  WRONG_PHASE: "WRONG_PHASE",
  NOT_ENOUGH_PLAYERS: "NOT_ENOUGH_PLAYERS",
  ALREADY_ASSIGNED: "ALREADY_ASSIGNED",
  PLAYER_NOT_FOUND: "PLAYER_NOT_FOUND",
  CANNOT_KICK_SELF: "CANNOT_KICK_SELF",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export type Ack<T> = { ok: true; data: T } | { ok: false; code: ErrorCode };

export type GameState = "waiting" | "assigning" | "playing" | "finished";
export type GameMode = "preset" | "custom";
export type PresetCategory =
  | "animals"
  | "celebrities"
  | "foods"
  | "movies"
  | "countries";

export interface PlayerView {
  id: string;
  name: string;
  isOwner: boolean;
  isConnected: boolean;
  /** Personagem visível ao espectador; nunca o próprio antes de `finished`. */
  assignedItem?: string;
  /** No modo personalizado: se este jogador já escreveu o personagem do seu alvo. */
  hasAssigned: boolean;
}

export interface RoomView {
  stateVersion: number;
  serverNow: number;
  id: string;
  ownerId: string;
  youId: string;
  gameMode: GameMode;
  presetCategory?: PresetCategory;
  gameState: GameState;
  currentRound: number;
  players: PlayerView[];
  /** No modo personalizado, durante `assigning`: para quem você escreve. */
  yourTargetId?: string;
  assignedCount: number;
}

export interface SessionData {
  roomId: string;
  playerId: string;
  sessionToken: string;
}

export type SessionEndReason = "kicked" | "room-closed" | "left";

export type RoomNotice =
  | { type: "player-joined"; name: string }
  | { type: "player-left"; name: string }
  | { type: "player-kicked"; name: string };

export interface ServerToClientEvents {
  "room:snapshot": (view: RoomView) => void;
  "room:notice": (notice: RoomNotice) => void;
  "session:replaced": () => void;
  "session:ended": (payload: { reason: SessionEndReason }) => void;
}
