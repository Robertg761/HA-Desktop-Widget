function createSerializedTaskRunner() {
  let tail = Promise.resolve();

  return function runSerialized(task) {
    if (typeof task !== 'function') {
      return Promise.reject(new TypeError('Serialized task must be a function'));
    }

    const result = tail.then(task, task);
    // A rejected task must not poison the queue for later mutations.
    tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };
}

/**
 * @template {unknown[]} Args
 * @template Result
 * @param {(...args: Args) => Promise<Result>} execute
 * @param {{getPriority?: (args: Args) => number}} [options]
 */
function createLatestTaskCoalescer(execute, options = {}) {
  if (typeof execute !== 'function') {
    throw new TypeError('Coalesced task executor must be a function');
  }

  /** @type {Promise<Result> | null} */
  let activePromise = null;
  /** @type {Args | null} */
  let pendingArgs = null;
  const getPriority = typeof options.getPriority === 'function' ? options.getPriority : () => 0;

  /** @param {Args} args */
  const run = (...args) => {
    if (getPriority(args) > 0) {
      // Priority calls are explicit requests whose caller needs the result of
      // that exact invocation. The supplied executor is responsible for
      // serializing them with any active background work.
      return execute(...args);
    }

    if (activePromise) {
      // Keep only the latest background state. Intermediate interval/focus
      // triggers do not need their own full sync run.
      pendingArgs = args;
      return activePromise;
    }

    const drain = async () => {
      let nextArgs = args;
      while (true) {
        pendingArgs = null;
        try {
          const result = await execute(...nextArgs);
          if (!pendingArgs) return result;
        } catch (error) {
          // Only a newer request can supersede a rejection, even when its reason is null.
          if (!pendingArgs) throw error;
        }
        nextArgs = pendingArgs;
      }
    };

    const pending = drain();
    const tracked = pending.finally(() => {
      if (activePromise === tracked) {
        activePromise = null;
      }
    });
    activePromise = tracked;
    return tracked;
  };

  run.isActive = () => !!activePromise;
  return run;
}

module.exports = { createSerializedTaskRunner, createLatestTaskCoalescer };
