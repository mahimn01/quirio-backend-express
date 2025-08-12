/* Lightweight metrics collector for Real Estate Tools.
 * Enabled when REAL_ESTATE_TOOLS_METRICS=1.
 * Aggregates counters + simple latency histograms (bucketed) and logs every 60s.
 */
interface LatencyBuckets {
  buckets: number[]; // upper bounds
  counts: number[];  // parallel counts
}

class RealEstateMetricsInternal {
  private enabled = process.env.REAL_ESTATE_TOOLS_METRICS === '1';
  private counters: Record<string, number> = {};
  private latencies: Record<string, LatencyBuckets> = {};
  private started = false;

  constructor() {
    if (this.enabled) this.start();
  }

  private start() {
    if (this.started) return;
    this.started = true;
    setInterval(() => this.flush(), 60_000).unref();
  }

  increment(name: string, delta = 1) {
    if (!this.enabled) return;
    this.counters[name] = (this.counters[name] || 0) + delta;
  }

  recordLatency(name: string, ms: number) {
    if (!this.enabled) return;
    let bucket = this.latencies[name];
    if (!bucket) {
      bucket = this.latencies[name] = {
        buckets: [1, 2, 5, 10, 15, 25, 40, 60, 100, 250, 500, 1000, Infinity],
        counts: Array(13).fill(0)
      };
    }
    for (let i = 0; i < bucket.buckets.length; i++) {
      if (ms <= bucket.buckets[i]) {
        bucket.counts[i]++;
        break;
      }
    }
  }

  private flush() {
    if (!this.enabled) return;
    const timestamp = new Date().toISOString();
    // eslint-disable-next-line no-console
    console.log('[RealEstateMetrics]', timestamp, JSON.stringify({ counters: this.counters, latencies: this.formatLatencies() }));
  }

  private formatLatencies() {
    const out: Record<string, Record<string, number>> = {};
    for (const [k, v] of Object.entries(this.latencies)) {
      const b: Record<string, number> = {};
      v.buckets.forEach((ub, idx) => {
        const label = ub === Infinity ? '+Inf' : `<=${ub}`;
        b[label] = v.counts[idx];
      });
      out[k] = b;
    }
    return out;
  }
}

export const RealEstateMetrics = new RealEstateMetricsInternal();
export default RealEstateMetrics;
