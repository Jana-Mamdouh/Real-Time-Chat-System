export type ChatMessage = {
  id: number;          // monotonically increasing sequence number = recovery cursor
  room: string;
  user: string;
  text: string;
  createdAt: string;   // ISO timestamp
};

export type Member = {
  socketId: string;
  name: string;
  isAdmin: boolean;
};

export type RoomState = {
  name: string;
  members: Map<string, Member>;      // socketId -> member
  muted: Set<string>;                // lower-cased user names muted in this room
  bans: Map<string, number>;         // lower-cased user name -> ban expiry (epoch ms)
};

export type UserRecord = {
  name: string;
  status: 'online' | 'offline';
  room: string | null;
  isAdmin: boolean;
  lastSeen: string;                  // ISO timestamp
  socketId: string | null;
  clientId: string | null;
};

export type PresenceUser = Omit<UserRecord, 'socketId' | 'clientId'>;
