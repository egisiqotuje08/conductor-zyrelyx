'use strict';

class EventBus {
  constructor({ store } = {}) {
    if (!store) {
      throw new TypeError('EventBus requires a store');
    }

    this.store = store;
    this.subscribers = new Map();
  }

  emit(runId, type, data = {}) {
    if (typeof this.store.appendEvent !== 'function') {
      throw new TypeError('Store must provide appendEvent()');
    }

    const details =
      data && typeof data === 'object' && !Array.isArray(data) ? data : {};

    const event = {
      ts: new Date().toISOString(),
      runId,
      type,
      ...details,
    };

    // Persist first so reconnecting clients can replay before receiving live events.
    const persisted = this.store.appendEvent(runId, event);
    if (persisted && typeof persisted.then === 'function') {
      return persisted.then(() => {
        this._notify(runId, event);
        return event;
      });
    }

    this._notify(runId, event);
    return event;
  }

  subscribe(runId, fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('Subscriber must be a function');
    }

    let listeners = this.subscribers.get(runId);
    if (!listeners) {
      listeners = new Set();
      this.subscribers.set(runId, listeners);
    }
    listeners.add(fn);

    let active = true;
    return () => {
      if (!active) return;
      active = false;

      const current = this.subscribers.get(runId);
      if (!current) return;

      current.delete(fn);
      if (current.size === 0) {
        this.subscribers.delete(runId);
      }
    };
  }

  history(runId) {
    if (typeof this.store.events !== 'function') {
      throw new TypeError('Store must provide events()');
    }
    return this.store.events(runId);
  }

  _notify(runId, event) {
    const listeners = this.subscribers.get(runId);
    if (!listeners) return;

    for (const fn of Array.from(listeners)) {
      if (!listeners.has(fn)) continue;

      try {
        const result = fn(event);
        if (result && typeof result.then === 'function') {
          Promise.resolve(result).catch(() => {});
        }
      } catch (_) {
        // A subscriber error must not prevent delivery to other subscribers.
      }
    }
  }
}

module.exports = EventBus;
module.exports.EventBus = EventBus;
