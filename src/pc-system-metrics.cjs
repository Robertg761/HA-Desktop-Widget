'use strict';

/* global process, setTimeout, clearTimeout */

const os = require('node:os');
const { statfs } = require('node:fs/promises');
const { readActiveApp } = require('./pc-platform.cjs');

function usage(total, free) {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free)) return undefined;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - free / total))));
}

function cpuTimes(cpus) {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus) {
    idle += times.idle;
    for (const value of Object.values(times)) total += value;
  }
  return { idle, total, count: cpus.length };
}

// Each loop owns its snapshot. Revoking access drops it immediately, including
// any result still in flight. Schedule after completion so slow probes never overlap.
function createSensor(interval, probe, onChange) {
  let session = null;
  async function sample(current) {
    let next;
    try {
      next = await probe(current);
    } catch {
      next = {};
    }
    if (current !== session) return;
    current.timer = setTimeout(() => sample(current), interval);
    current.timer.unref?.();
    if (JSON.stringify(next) !== JSON.stringify(current.state)) {
      current.state = next;
      onChange();
    }
  }
  return {
    enable(enabled) {
      if (enabled === !!session) return false;
      clearTimeout(session?.timer);
      session = enabled ? { state: {} } : null;
      if (session) void sample(session);
      return true;
    },
    snapshot: () => session?.state,
  };
}

function createPcSensors({
  system = os,
  disk = statfs,
  app = readActiveApp,
  onChange = () => {},
} = {}) {
  const metrics = createSensor(
    60000,
    (session) => {
      const state = {};
      const memory = usage(system.totalmem(), system.freemem());
      if (memory !== undefined) state.memory_usage = memory;
      const previous = session.cpu;
      const current = cpuTimes(system.cpus());
      session.cpu = current;
      if (previous?.count === current.count) {
        const cpu = usage(current.total - previous.total, current.idle - previous.idle);
        if (cpu !== undefined) state.cpu_usage = cpu;
      }
      return state;
    },
    onChange
  );
  // Query filesystem counters for the system volume only. Never enumerate drives or files.
  const volume = createSensor(
    15 * 60000,
    async () => {
      const root = process.platform === 'win32' ? (process.env.SystemDrive || 'C:') + '\\' : '/';
      const { blocks, bfree } = await disk(root);
      const percent = usage(blocks, bfree);
      return percent === undefined ? {} : { disk_usage: percent };
    },
    onChange
  );
  const foreground = createSensor(
    60000,
    async () => {
      const name = await app();
      return name ? { active_app: name } : {};
    },
    onChange
  );
  return {
    configure(ui) {
      const enabled = ui?.reportPcSystemMetrics === true;
      const changed = metrics.enable(enabled);
      volume.enable(enabled);
      return foreground.enable(ui?.reportPcActiveApp === true) || changed;
    },
    snapshot(ui) {
      return {
        ...(ui?.reportPcSystemMetrics === true && { ...metrics.snapshot(), ...volume.snapshot() }),
        ...(ui?.reportPcActiveApp === true && foreground.snapshot()),
      };
    },
  };
}

module.exports = { createPcSensors, usage };
