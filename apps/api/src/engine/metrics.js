// Cost per event is what this project is about, so it is a metric and not a log line.
//
// The headline number is RULES EVALUATED PER EVENT rather than milliseconds. Wall-clock time
// varies with the machine and does not expose the failure mode that matters: a list being walked
// once per event. A counter exposes it directly. The second number, PARTITIONS VALUED PER
// CORRECTION, bounds the cost of a correction the same way.

export class Metrics {
  constructor() {
    this.reset();
  }

  reset() {
    this.events = 0;
    this.rules = 0;
    this.partitions = 0;
    this.valuations = 0;
    this.startedAt = process.hrtime.bigint();
  }

  event() { this.events += 1; }
  rulesEvaluated(n) { this.rules += n; }
  partitionValued() { this.valuations += 1; }
  partitionSeen() { this.partitions += 1; }

  snapshot() {
    const ns = Number(process.hrtime.bigint() - this.startedAt);
    const seconds = ns / 1e9;
    return {
      events: this.events,
      partitions: this.partitions,
      valuations: this.valuations,
      rulesEvaluated: this.rules,
      // The two hardware-independent numbers.
      rulesPerEvent: this.events === 0 ? 0 : +(this.rules / this.events).toFixed(3),
      valuationsPerPartition: this.partitions === 0 ? 0 : +(this.valuations / this.partitions).toFixed(3),
      // Reported, but always alongside the machine it was measured on.
      seconds: +seconds.toFixed(6),
      eventsPerSecond: seconds === 0 ? 0 : Math.round(this.events / seconds),
    };
  }
}
