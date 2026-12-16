import { Injectable } from '@nestjs/common';
import { Member, PresenceUser, RoomState, UserRecord } from './types';

/**
 * In-memory data structures of the chat server.
 *   rooms : Map<roomName, RoomState>     -> members, muted users, bans (per room)
 *   users : Map<lowerName, UserRecord>   -> global registry with online/offline status
 */
@Injectable()
export class ChatState {
  readonly rooms = new Map<string, RoomState>();
  readonly users = new Map<string, UserRecord>();
  readonly knownRooms = new Set<string>();   // rooms that exist even when empty

  getRoom(name: string): RoomState {
    let room = this.rooms.get(name);
    if (!room) {
      room = { name, members: new Map(), muted: new Set(), bans: new Map() };
      this.rooms.set(name, room);
    }
    this.knownRooms.add(name);
    return room;
  }

  addMember(roomName: string, member: Member) {
    this.getRoom(roomName).members.set(member.socketId, member);
  }

  removeMember(roomName: string, socketId: string) {
    this.rooms.get(roomName)?.members.delete(socketId);
  }

  findMember(roomName: string, key: string): Member | undefined {
    const room = this.rooms.get(roomName);
    if (!room) return undefined;
    return [...room.members.values()].find((m) => m.name.toLowerCase() === key);
  }

  roomList() {
    const names = new Set<string>([...this.knownRooms, ...this.rooms.keys()]);
    return [...names].sort().map((name) => ({ name, users: this.rooms.get(name)?.members.size ?? 0 }));
  }

  roomMembers(roomName: string) {
    const room = this.rooms.get(roomName);
    if (!room) return [];
    return [...room.members.values()].map((m) => ({
      name: m.name,
      isAdmin: m.isAdmin,
      muted: room.muted.has(m.name.toLowerCase()),
    }));
  }

  presence(): PresenceUser[] {
    return [...this.users.values()]
      .map(({ socketId, clientId, ...rest }) => rest)
      .sort((a, b) =>
        a.status === b.status
          ? a.status === 'online'
            ? a.name.localeCompare(b.name)
            : b.lastSeen.localeCompare(a.lastSeen)
          : a.status === 'online' ? -1 : 1,
      );
  }

  onlineCount() {
    return [...this.users.values()].filter((u) => u.status === 'online').length;
  }

  /** keep the offline roster bounded */
  trimOffline(max = 100) {
    const offline = [...this.users.entries()]
      .filter(([, u]) => u.status === 'offline')
      .sort((a, b) => a[1].lastSeen.localeCompare(b[1].lastSeen));
    while (offline.length > max) {
      const [key] = offline.shift()!;
      this.users.delete(key);
    }
  }
}
