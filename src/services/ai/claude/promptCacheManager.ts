import crypto from 'crypto';
import logger from '../../../lib/logger';

export interface CacheSegmentSpec {
  id: string; // logical segment id, e.g. 'system', 'tools'
  content: string;
  ttlMs: number; // desired lifetime (soft, for metrics only - Anthropic decides actual persistence)
}

export interface PreparedCacheBlock {
  id: string;
  content: string;
  hash: string;
  cache_control: { type: 'ephemeral' | 'persistent' };
  // metrics
  createdAt: number;
  hit?: boolean;
}

/**
 * Lightweight in-process manager to track stable prompt segments so we can apply Anthropic prompt caching
 * (Anthropic handles actual caching; we just attach cache_control). We hash content to decide when to send as creation vs reuse.
 */
export class PromptCacheManager {
  private segmentHashes = new Map<string, string>();
  private segmentMeta = new Map<string, PreparedCacheBlock>();

  constructor(private persistentIds: Set<string> = new Set(['system'])) {}

  prepareSegments(segments: CacheSegmentSpec[]): PreparedCacheBlock[] {
    const prepared: PreparedCacheBlock[] = [];
    for (const seg of segments) {
      const hash = crypto.createHash('sha256').update(seg.content).digest('hex');
      const existingHash = this.segmentHashes.get(seg.id);
      const isPersistent = this.persistentIds.has(seg.id);
      const controlType: 'ephemeral' | 'persistent' = isPersistent ? 'persistent' : 'ephemeral';
      const unchanged = existingHash === hash;
      if (!unchanged) {
        this.segmentHashes.set(seg.id, hash);
      }
      const block: PreparedCacheBlock = {
        id: seg.id,
        content: seg.content,
        hash,
        cache_control: { type: controlType },
        createdAt: Date.now(),
        hit: unchanged
      };
      this.segmentMeta.set(seg.id, block);
      prepared.push(block);
    }
    return prepared;
  }

  getDebugState() {
    return Array.from(this.segmentMeta.values()).map(v => ({ id: v.id, hash: v.hash, hit: v.hit }));
  }
}

export const promptCacheManager = new PromptCacheManager();
