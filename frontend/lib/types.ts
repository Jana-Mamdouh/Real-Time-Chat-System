export type ChatMessage = { id: number; room: string; user: string; text: string; createdAt: string };
export type PresenceUser = { name: string; status: 'online' | 'offline'; room: string | null; isAdmin: boolean; lastSeen: string };
export type RoomInfo = { name: string; users: number };
export type RoomMember = { name: string; isAdmin: boolean; muted: boolean };

export type Stats = {
  messagesPerMinute: number;
  largestRoom: { name: string; users: number } | null;
  mostActiveUser: { name: string; messages: number } | null;
  connectedUsers: number;
  activeRooms: number;
  totalMessages: number;
  rooms: { name: string; users: number; messages: number }[];
  windowMinutes: number;
  timestamp: string;
};
