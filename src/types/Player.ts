export interface Player {
  id: string;
  name: string;
  socketId: string | null;
  connected: boolean;
  connectedSince: number;
  disconnectedAt?: number;
}

export interface PlayerAssignment {
  playerId: string;
  assignedItem: string;
  assignedBy?: string;
}
