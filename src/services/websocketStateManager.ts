/**
 * Redis-based WebSocket State Manager
 * Enables stateless WebSocket service across multiple pods
 */

import Redis from 'ioredis';
import logger from '../lib/logger';

interface SocketState {
  socketId: string;
  userId: string;
  podId: string;
  connectedAt: number;
  lastActivity: number;
}

interface RoomMembership {
  userId: string;
  socketId: string;
  joinedAt: number;
}

export class WebSocketStateManager {
  private redis: Redis;
  private podId: string;
  
  constructor(redisUrl?: string) {
    this.redis = new Redis(redisUrl || process.env.REDIS_URL || 'redis://localhost:6379');
    this.podId = `pod-${process.env.HOSTNAME || Math.random().toString(36).substring(7)}`;
    
    logger.info(`[WS-STATE] Initialized WebSocket state manager for pod: ${this.podId}`);
  }

  /**
   * Register a socket connection
   */
  async registerSocket(socketId: string, userId: string): Promise<void> {
    const state: SocketState = {
      socketId,
      userId,
      podId: this.podId,
      connectedAt: Date.now(),
      lastActivity: Date.now()
    };

    await Promise.all([
      // Store socket -> user mapping
      this.redis.hset('ws:sockets', socketId, JSON.stringify(state)),
      // Store user -> socket mapping (user can have multiple sockets)
      this.redis.sadd(`ws:user:${userId}`, socketId),
      // Set expiration for cleanup
      this.redis.expire(`ws:user:${userId}`, 86400) // 24 hours
    ]);

    logger.debug(`[WS-STATE] Registered socket: ${socketId} for user: ${userId} on pod: ${this.podId}`);
  }

  /**
   * Unregister a socket connection
   */
  async unregisterSocket(socketId: string): Promise<void> {
    const stateStr = await this.redis.hget('ws:sockets', socketId);
    if (!stateStr) return;

    const state: SocketState = JSON.parse(stateStr);
    
    await Promise.all([
      // Remove socket from mappings
      this.redis.hdel('ws:sockets', socketId),
      this.redis.srem(`ws:user:${state.userId}`, socketId),
      // Remove from all rooms
      this.removeSocketFromAllRooms(socketId)
    ]);

    logger.debug(`[WS-STATE] Unregistered socket: ${socketId} for user: ${state.userId}`);
  }

  /**
   * Add socket to a chat room
   */
  async joinRoom(socketId: string, roomId: string): Promise<void> {
    const stateStr = await this.redis.hget('ws:sockets', socketId);
    if (!stateStr) {
      logger.warn(`[WS-STATE] Cannot join room - socket not found: ${socketId}`);
      return;
    }

    const state: SocketState = JSON.parse(stateStr);
    const membership: RoomMembership = {
      userId: state.userId,
      socketId,
      joinedAt: Date.now()
    };

    await Promise.all([
      // Add socket to room
      this.redis.sadd(`ws:room:${roomId}`, socketId),
      // Store room membership details
      this.redis.hset(`ws:room:${roomId}:members`, socketId, JSON.stringify(membership)),
      // Track user's rooms
      this.redis.sadd(`ws:user:${state.userId}:rooms`, roomId)
    ]);

    logger.debug(`[WS-STATE] Socket ${socketId} (user: ${state.userId}) joined room: ${roomId}`);
  }

  /**
   * Remove socket from a chat room
   */
  async leaveRoom(socketId: string, roomId: string): Promise<void> {
    const stateStr = await this.redis.hget('ws:sockets', socketId);
    if (!stateStr) return;

    const state: SocketState = JSON.parse(stateStr);

    await Promise.all([
      this.redis.srem(`ws:room:${roomId}`, socketId),
      this.redis.hdel(`ws:room:${roomId}:members`, socketId),
      this.redis.srem(`ws:user:${state.userId}:rooms`, roomId)
    ]);

    logger.debug(`[WS-STATE] Socket ${socketId} (user: ${state.userId}) left room: ${roomId}`);
  }

  /**
   * Get all sockets in a room (across all pods)
   */
  async getRoomSockets(roomId: string): Promise<SocketState[]> {
    const socketIds = await this.redis.smembers(`ws:room:${roomId}`);
    if (socketIds.length === 0) return [];

    const socketStates: SocketState[] = [];
    for (const socketId of socketIds) {
      const stateStr = await this.redis.hget('ws:sockets', socketId);
      if (stateStr) {
        socketStates.push(JSON.parse(stateStr));
      }
    }

    return socketStates;
  }

  /**
   * Get all sockets for a user (across all pods)
   */
  async getUserSockets(userId: string): Promise<SocketState[]> {
    const socketIds = await this.redis.smembers(`ws:user:${userId}`);
    if (socketIds.length === 0) return [];

    const socketStates: SocketState[] = [];
    for (const socketId of socketIds) {
      const stateStr = await this.redis.hget('ws:sockets', socketId);
      if (stateStr) {
        socketStates.push(JSON.parse(stateStr));
      }
    }

    return socketStates;
  }

  /**
   * Get sockets on current pod only (with validation)
   */
  async getLocalSockets(socketIds: string[]): Promise<string[]> {
    const localSockets: string[] = [];
    
    for (const socketId of socketIds) {
      const stateStr = await this.redis.hget('ws:sockets', socketId);
      if (stateStr) {
        const state: SocketState = JSON.parse(stateStr);
        if (state.podId === this.podId) {
          localSockets.push(socketId);
        }
      }
    }

    return localSockets;
  }

  /**
   * Validate and clean up stale Redis entries for a room
   */
  async validateRoomSockets(roomId: string, activeSocketIds: string[]): Promise<void> {
    const redisSocketIds = await this.redis.smembers(`ws:room:${roomId}`);
    const staleSocketIds: string[] = [];
    
    for (const socketId of redisSocketIds) {
      // Check if socket still exists in Redis state
      const stateStr = await this.redis.hget('ws:sockets', socketId);
      if (!stateStr) {
        staleSocketIds.push(socketId);
        continue;
      }
      
      // Check if socket is on current pod but not in active list
      const state: SocketState = JSON.parse(stateStr);
      if (state.podId === this.podId && !activeSocketIds.includes(socketId)) {
        staleSocketIds.push(socketId);
      }
    }
    
    // Clean up stale entries
    if (staleSocketIds.length > 0) {
      await Promise.all(staleSocketIds.map(socketId => this.unregisterSocket(socketId)));
      logger.info(`[WS-STATE] Cleaned up ${staleSocketIds.length} stale sockets from room ${roomId}`);
    }
  }

  /**
   * Update socket activity timestamp
   */
  async updateActivity(socketId: string): Promise<void> {
    const stateStr = await this.redis.hget('ws:sockets', socketId);
    if (!stateStr) return;

    const state: SocketState = JSON.parse(stateStr);
    state.lastActivity = Date.now();
    
    await this.redis.hset('ws:sockets', socketId, JSON.stringify(state));
  }

  /**
   * Clean up stale connections
   */
  async cleanupStaleConnections(maxAgeMs: number = 3600000): Promise<void> {
    const allSockets = await this.redis.hgetall('ws:sockets');
    const staleThreshold = Date.now() - maxAgeMs;
    
    for (const [socketId, stateStr] of Object.entries(allSockets)) {
      const state: SocketState = JSON.parse(stateStr);
      if (state.lastActivity < staleThreshold) {
        await this.unregisterSocket(socketId);
        logger.info(`[WS-STATE] Cleaned up stale socket: ${socketId} (user: ${state.userId})`);
      }
    }
  }

  /**
   * Remove socket from all rooms (cleanup helper)
   */
  private async removeSocketFromAllRooms(socketId: string): Promise<void> {
    // Get all room keys and remove socket from each
    const roomKeys = await this.redis.keys('ws:room:*');
    const pipeline = this.redis.pipeline();
    
    for (const roomKey of roomKeys) {
      if (!roomKey.includes(':members')) {
        pipeline.srem(roomKey, socketId);
        pipeline.hdel(`${roomKey}:members`, socketId);
      }
    }
    
    await pipeline.exec();
  }

  /**
   * Get connection statistics
   */
  async getStats(): Promise<{
    totalSockets: number;
    totalUsers: number;
    totalRooms: number;
    podSockets: number;
  }> {
    const [allSockets, userKeys, roomKeys] = await Promise.all([
      this.redis.hlen('ws:sockets'),
      this.redis.keys('ws:user:*'),
      this.redis.keys('ws:room:*')
    ]);

    // Count sockets on this pod
    const socketStates = await this.redis.hgetall('ws:sockets');
    const podSockets = Object.values(socketStates)
      .map(stateStr => JSON.parse(stateStr) as SocketState)
      .filter(state => state.podId === this.podId)
      .length;

    return {
      totalSockets: allSockets,
      totalUsers: userKeys.filter(key => !key.includes(':rooms')).length,
      totalRooms: roomKeys.filter(key => !key.includes(':members')).length,
      podSockets
    };
  }
}

// Singleton instance
export const wsStateManager = new WebSocketStateManager();