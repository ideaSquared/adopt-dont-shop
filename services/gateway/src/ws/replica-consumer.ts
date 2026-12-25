// Per-replica durables are named with a fresh UUID each boot, so nothing ever
// reuses them once the process exits. JetStream must drop them itself: without
// an expiry every restart leaks its consumers until the stream hits the
// server's 1000-consumer limit and the gateway can no longer boot. A live
// replica always has a pull outstanding, so it never counts as inactive.
export const REPLICA_CONSUMER_INACTIVE_THRESHOLD_MS = 60 * 60_000;
