/**
 * Redis-based WebSocket State Manager
 * Enables stateless WebSocket service across multiple pods.
 * Falls back to no-op when Redis is not configured.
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
  private redis: Redis | null = null;
  private podId: string;

  constructor(redisUrl?: string) {
    const url = redisUrl || process.env.REDIS_URL;
    this.podId = `pod-${process.env.HOSTNAME || Math.random().toString(36).substring(7)}`;

    if (url) {
      try {
        this.redis = new Redis(url, {
          maxRetriesPerRequest: 3,
          retryStrategy: (times: number) => {
            if (times > 5) {
              logger.warn('[WS-STATE] Redis retry limit reached, giving up');
              return null;
            }
            return Math.min(times * 500, 3000);
          }
        });

        this.redis.on('error', (err) => {
          logger.warn(`[WS-STATE] Redis error: ${err.message}`);
        });

        this.redis.on('connect', () => {
          logger.info('[WS-STATE] Redis connected successfully');
        });
      } catch (err: any) {
        logger.warn(`[WS-STATE] Failed to initialize Redis: ${err.message}`);
        this.redis = null;
      }
    } else {
      logger.info('[WS-STATE] No REDIS_URL configured. WebSocket state will be local to this instance only.');
    }

    logger.info(`[WS-STATE] Initialized WebSocket state manager for pod: ${this.podId}`);
  }

  /**
   * Register a socket connection
   */
  async registerSocket(socketId: string, userId: string): Promise<void> {
    if (!this.redis) return;

    const state: SocketState = {
      socketId,
      userId,
      podId: this.podId,
      connectedAt: Date.now(),
      lastActivity: Date.now()
    };

    await Promise.all([
      this.redis.hset('ws:sockets', socketId, JSON.stringify(state)),
      this.redis.sadd(`ws:user:${userId}`, socketId),
      this.redis.expire(`ws:user:${userId}`, 86400)
    ]);

    logger.debug(`[WS-STATE] Registered socket: ${socketId} for user: ${userId} on pod: ${this.podId}`);
  }

  /**
   * Unregister a socket connection
   */
  async unregisterSocket(socketId: string): Promise<void> {
    if (!this.redis) return;

    const stateStr = await this.redis.hget('ws:sockets', socketId);
    if (!stateStr) return;

    const state: SocketState = JSON.parse(stateStr);

    await Promise.all([
      this.redis.hdel('ws:sockets', socketId),
      this.redis.srem(`ws:user:${state.userId}`, socketId),
      this.removeSocketFromAllRooms(socketId)
    ]);

    logger.debug(`[WS-STATE] Unregistered socket: ${socketId} for user: ${state.userId}`);
  }

  /**
   * Add socket to a chat room
   */
  async joinRoom(socketId: string, roomId: string): Promise<void> {
    if (!this.redis) return;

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
      this.redis.sadd(`ws:room:${roomId}`, socketId),
      this.redis.hset(`ws:room:${roomId}:members`, socketId, JSON.stringify(membership)),
      this.redis.sadd(`ws:user:${state.userId}:rooms`, roomId)
    ]);

    logger.debug(`[WS-STATE] Socket ${socketId} (user: ${state.userId}) joined room: ${roomId}`);
  }

  /**
   * Remove socket from a chat room
   */
  async leaveRoom(socketId: string, roomId: string): Promise<void> {
    if (!this.redis) return;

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
    if (!this.redis) return [];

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
    if (!this.redis) return [];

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
    if (!this.redis) return [];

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
    if (!this.redis) return;

    const redisSocketIds = await this.redis.smembers(`ws:room:${roomId}`);
    const staleSocketIds: string[] = [];

    for (const socketId of redisSocketIds) {
      const stateStr = await this.redis.hget('ws:sockets', socketId);
      if (!stateStr) {
        staleSocketIds.push(socketId);
        continue;
      }

      const state: SocketState = JSON.parse(stateStr);
      if (state.podId === this.podId && !activeSocketIds.includes(socketId)) {
        staleSocketIds.push(socketId);
      }
    }

    if (staleSocketIds.length > 0) {
      await Promise.all(staleSocketIds.map(socketId => this.unregisterSocket(socketId)));
      logger.info(`[WS-STATE] Cleaned up ${staleSocketIds.length} stale sockets from room ${roomId}`);
    }
  }

  /**
   * Update socket activity timestamp
   */
  async updateActivity(socketId: string): Promise<void> {
    if (!this.redis) return;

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
    if (!this.redis) return;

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
    if (!this.redis) return;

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
    if (!this.redis) {
      return { totalSockets: 0, totalUsers: 0, totalRooms: 0, podSockets: 0 };
    }

    const [allSockets, userKeys, roomKeys] = await Promise.all([
      this.redis.hlen('ws:sockets'),
      this.redis.keys('ws:user:*'),
      this.redis.keys('ws:room:*')
    ]);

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
