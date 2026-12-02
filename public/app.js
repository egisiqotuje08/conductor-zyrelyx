(() => {
  'use strict';

  const API_ROOT = '/api';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    runId: null,
    run: null,
    history: [],
    events: [],
    seenEvents: new Set(),
    eventSource: null,
    sseConnected: false,
    models: null,
    checkpointDirty: false,
    checkpointWaiting: false,
    checkpointBaseline: '',
    openOutputs: new Set(),
    refreshTimer: null
  };

  function find(...selectors) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element) return element;
    }
    return null;
  }

  const refs = {
    form: find('#runForm', '#run-form', '[data-run-form]'),
    workflow: find('#workflow', '#workflowSelect', '#workflow-select', '[name="workflow"]', '[data-role="workflow"]'),
    goal: find('#goal', '#goalInput', '#goal-input', '#goal-textarea', '[name="goal"]', '[data-role="goal"]'),
    sources: find('#sources', '#sourcesInput', '#sources-input', '#sources-textarea', '[name="sources"]', '[data-role="sources"]'),
    autoApprove: find('#autoApprove', '#auto-approve', '[name="autoApprove"]', '[data-role="auto-approve"]'),
    apiKey: find('#apiKey', '#api-key', '[name="apiKey"]'),
    baseUrl: find('#baseUrl', '#base-url', '[name="baseUrl"]'),
    modelFast: find('#modelFast', '#model-fast', '[name="modelFast"]'),
    modelStrong: find('#modelStrong', '#model-strong', '[name="modelStrong"]'),
    runButton: find('#runButton', '#run-button', '#runBtn', '#run-btn', '#startRun', '#start-run', '[data-action="start-run"]'),
    healthDot: find('#healthDot', '#health-dot', '.health-dot', '[data-health-dot]'),
    healthText: find('#healthText', '#health-text', '[data-health-text]'),
    demoBadge: find('#demoMode', '#demo-mode', '#demoBadge', '#demo-badge', '[data-demo-mode]'),
    status: find('#runStatus', '#run-status', '#statusBadge', '#status-badge', '[data-run-status]'),
    runId: find('#runId', '#run-id', '[data-run-id-display]'),
    connection: find('#connectionStatus', '#connection-status', '[data-connection-status]'),
    notice: find('#appNotice', '#app-notice', '#errorMessage', '#error-message', '[data-app-notice]'),
    history: find('#runHistory', '#run-history', '#historyList', '#history-list', '[data-run-history]'),
    dag: find('#dagSvg', '#dag-svg', '#dag', '#workflowDag', '#workflow-dag', '[data-dag]'),
    checkpointPanel: find('#checkpointPanel', '#checkpoint-panel', '[data-checkpoint-panel]'),
    checkpointEditor: find('#checkpointSteps', '#checkpoint-steps', '#checkpointPlan', '#checkpoint-plan', '[name="steps"]', '[data-checkpoint-steps]'),
    checkpointApprove: find('#checkpointApprove', '#checkpoint-approve', '#approveCheckpoint', '#approve-checkpoint', '#approveButton', '[data-action="checkpoint-approve"]'),
    checkpointEdit: find('#checkpointEdit', '#checkpoint-edit', '#editCheckpoint', '#edit-checkpoint', '#editButton', '[data-action="checkpoint-edit"]'),
    trace: find('#traceTimeline', '#trace-timeline', '#traceList', '#trace-list', '#trace', '[data-trace]'),
    traceFilter: find('#traceFilter', '#trace-filter', '[data-trace-filter]'),
    outputs: find('#agentOutputs', '#agent-outputs', '#outputsContainer', '#outputs-container', '[data-agent-outputs]'),
    briefing: find('#finalBriefing', '#final-briefing', '#briefing', '#finalOutput', '#final-output', '[data-final-briefing]'),
    cost: find('#costMeter', '#cost-meter', '#costSummary', '#cost-summary', '[data-cost-meter]'),
    promptTokens: find('#promptTokens', '#prompt-tokens', '[data-cost-prompt]'),
    completionTokens: find('#completionTokens', '#completion-tokens', '[data-cost-completion]'),
    totalTokens: find('#totalTokens', '#total-tokens', '[data-cost-total]'),
    costUsd: find('#costUsd', '#cost-usd', '[data-cost-usd]')
  };

  function setNotice(message, kind = 'error') {
    if (!refs.notice) {
      if (message && kind === 'error') console.error(message);
      return;
    }
    refs.notice.textContent = message || '';
    refs.notice.hidden = !message;
    refs.notice.dataset.kind = kind;
    refs.notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  }

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${API_ROOT}${path}`, {
      ...options,
      headers,
      credentials: 'same-origin'
    });

    const raw = await response.text();
    let body = null;

    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = { message: raw };
      }
    }

    if (!response.ok) {
      const message = body && (body.error || body.message || body.detail);
      const error = new Error(message || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }

    return body;
  }

  function setHealth(healthy, message) {
    if (refs.healthDot) {
      refs.healthDot.dataset.state = healthy ? 'healthy' : 'unhealthy';
      refs.healthDot.title = message || (healthy ? 'Server is healthy' : 'Server unavailable');
      refs.healthDot.setAttribute('aria-label', refs.healthDot.title);
      refs.healthDot.classList.toggle('is-healthy', healthy);
      refs.healthDot.classList.toggle('is-unhealthy', !healthy);
    }
    if (refs.healthText) {
      refs.healthText.textContent = message || (healthy ? 'Online' : 'Offline');
      refs.healthText.dataset.state = healthy ? 'healthy' : 'unhealthy';
    }
  }

  async function refreshHealth() {
    try {
      const data = await request('/health');
      const status = String(data?.status || '').toLowerCase();
      const healthy = data?.ok === true
        || data?.healthy === true
        || ['ok', 'healthy', 'up'].includes(status);
      setHealth(healthy, data?.message || (healthy ? 'Server is healthy' : 'Server is not healthy'));
    } catch (error) {
      setHealth(false, error.message || 'Server unavailable');
    }
  }

  async function refreshModels() {
    try {
      const data = await request('/models');
      state.models = data || {};
      const demoMode = Boolean(
        data?.demoMode
        ?? data?.demo
        ?? data?.mock
        ?? false
      );

      if (refs.demoBadge) {
        refs.demoBadge.hidden = !demoMode;
        refs.demoBadge.textContent = demoMode ? 'DEMO MODE' : '';
        refs.demoBadge.dataset.mode = demoMode ? 'demo' : 'api';
        refs.demoBadge.title = demoMode
          ? 'Runs use the deterministic local demo engine'
          : 'Runs use the configured language model';
      }

      const tiers = data?.tiers || data?.models;
      if (tiers && refs.demoBadge) {
        refs.demoBadge.title += `; configured tiers: ${Object.keys(tiers).join(', ')}`;
      }
    } catch {
      state.models = null;
    }
  }

  function unwrapRun(data) {
    if (!data || typeof data !== 'object') return null;
    return data.run && typeof data.run === 'object' ? data.run : data;
  }

  function getPlanSteps(plan = state.run?.plan) {
    if (Array.isArray(plan)) return plan;
    if (plan && Array.isArray(plan.steps)) return plan.steps;
    return [];
  }

  function normaliseStatus(status) {
    const value = String(status || 'pending').toLowerCase().replaceAll('-', '_');
    if (['awaiting_checkpoint', 'waiting_checkpoint', 'checkpoint_waiting', 'waiting'].includes(value)) return 'waiting';
    if (['complete', 'completed', 'success', 'succeeded'].includes(value)) return 'completed';
    if (['error', 'failed', 'failure'].includes(value)) return 'failed';
    if (['active', 'in_progress', 'started'].includes(value)) return 'running';
    return value;
  }

  function friendlyStatus(status) {
    const value = normaliseStatus(status);
    const labels = {
      idle: 'Ready',
      loading: 'Loading',
      pending: 'Pending',
      running: 'Running',
      completed: 'Completed',
      failed: 'Failed',
      waiting: 'Awaiting approval',
      cancelled: 'Cancelled'
    };
    return labels[value] || String(status || 'Ready').replaceAll('_', ' ');
  }

  function isTerminal(status) {
    return ['completed', 'failed', 'cancelled'].includes(normaliseStatus(status));
  }

  function renderRunStatus() {
    const status = state.run?.status || (state.runId ? 'loading' : 'idle');
    const normalised = normaliseStatus(status);

    if (refs.status) {
      refs.status.textContent = friendlyStatus(status);
      refs.status.dataset.status = normalised;
      refs.status.classList.toggle('is-running', normalised === 'running');
      refs.status.classList.toggle('is-completed', normalised === 'completed');
      refs.status.classList.toggle('is-failed', normalised === 'failed');
      refs.status.classList.toggle('is-waiting', normalised === 'waiting');
    }

    if (refs.runId) {
      refs.runId.textContent = state.runId ? `Run ${state.runId}` : '';
      refs.runId.hidden = !state.runId;
    }

    if (refs.connection) {
      refs.connection.textContent = state.eventSource
        ? (state.sseConnected ? 'Live' : 'Reconnecting…')
        : '';
      refs.connection.dataset.connected = state.sseConnected ? 'true' : 'false';
    }
  }

  function eventStepId(event) {
    if (event.stepId != null) return String(event.stepId);
    if (typeof event.step === 'string') return event.step;
    if (event.step && event.step.id != null) return String(event.step.id);
    if (event.step_id != null) return String(event.step_id);
    return null;
  }

  function ensureRunSteps() {
    if (!state.run) return {};
    if (Array.isArray(state.run.steps)) {
      const converted = {};
      for (const record of state.run.steps) {
        if (record && record.id != null) converted[String(record.id)] = record;
      }
      state.run.steps = converted;
    }
    if (!state.run.steps || typeof state.run.steps !== 'object') state.run.steps = {};
    return state.run.steps;
  }

  function mergeEventUsage(event) {
    if (!state.run || !event.usage || typeof event.usage !== 'object') return;
    const current = state.run.usage && typeof state.run.usage === 'object'
      ? state.run.usage
      : {};
    const merged = { ...current };

    for (const key of ['promptTokens', 'completionTokens', 'costUsd']) {
      const incoming = Number(event.usage[key]);
      const previous = Number(current[key]);
      if (Number.isFinite(incoming) && (!Number.isFinite(previous) || incoming > previous)) {
        merged[key] = incoming;
      }
    }

    state.run.usage = merged;
  }

  function applyEvent(event) {
    if (!state.run) return;

    const type = String(event.type || '').toLowerCase();
    const stepId = eventStepId(event);
    const status = String(event.status || '').toLowerCase();

    if (type === 'run_started' || type === 'workflow_started') {
      state.run.status = 'running';
    } else if (type === 'checkpoint_waiting') {
      state.run.status = 'awaiting_checkpoint';
      state.checkpointWaiting = true;
    } else if (type === 'checkpoint_resolved') {
      state.checkpointWaiting = false;
      if (status) state.run.status = status;
      else if (normaliseStatus(state.run.status) === 'waiting') state.run.status = 'running';
    } else if (type === 'run_completed' || type === 'run_finished') {
      state.run.status = 'completed';
      state.checkpointWaiting = false;
      if (event.result !== undefined) state.run.result = event.result;
    } else if (type === 'run_failed') {
      state.run.status = 'failed';
      state.checkpointWaiting = false;
      if (event.error !== undefined) state.run.error = event.error;
    } else if (type === 'run_status' || type === 'run_updated') {
      if (status) state.run.status = status;
    }

    if (event.plan && typeof event.plan === 'object') {
      state.run.plan = event.plan;
    }

    if (stepId) {
      const records = ensureRunSteps();
      const record = records[stepId] && typeof records[stepId] === 'object'
        ? records[stepId]
        : { id: stepId };
      records[stepId] = record;

      if (type === 'step_started') {
        record.status = 'running';
        record.startedAt = event.ts || record.startedAt;
        if (event.attempts != null) record.attempts = event.attempts;
        else if (event.attempt != null) record.attempts = event.attempt;
      } else if (type === 'step_retry') {
        record.status = 'running';
        if (event.attempts != null) record.attempts = event.attempts;
        else if (event.attempt != null) record.attempts = event.attempt;
        if (event.error !== undefined) record.error = event.error;
      } else if (type === 'step_completed') {
        record.status = 'completed';
        record.finishedAt = event.ts || record.finishedAt;
        if (event.output !== undefined) record.output = event.output;
        else if (event.result !== undefined) record.output = event.result;
        if (event.error !== undefined) delete record.error;

        const agent = String(event.agent || event.step?.agent || '').toLowerCase();
        const output = record.output;
        if ((agent === 'planner' || stepId === 'plan') && output?.steps) {
          state.run.plan = output;
        }
      } else if (type === 'step_failed') {
        record.status = 'failed';
        record.finishedAt = event.ts || record.finishedAt;
        if (event.error !== undefined) record.error = event.error;
      }
    }

    mergeEventUsage(event);
  }

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const keys = Object.keys(value).filter(key => key !== '_sseId').sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }

  function normaliseEvent(raw, fallbackType, sseId) {
    let event = raw;

    if (typeof raw === 'string') {
      try {
        event = JSON.parse(raw);
      } catch {
        event = { message: raw };
      }
    }

    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      event = { message: String(event ?? '') };
    } else {
      event = { ...event };
    }

    if (event.data && typeof event.data === 'object' && !Array.isArray(event.data)) {
      event = { ...event.data, ...event };
      delete event.data;
    }

    if (!event.type || event.type === 'message') {
      event.type = fallbackType || event.type || 'message';
    }
    if (!event.ts && event.timestamp) event.ts = event.timestamp;
    if (!event.runId && state.runId) event.runId = state.runId;
    if (sseId) event._sseId = sseId;
    return event;
  }

  function eventKey(event) {
    const stepId = eventStepId(event) || '';
    const ts = event.ts || '';
    if (event.id != null) return `id:${event.id}`;
    if (ts) {
      return [
        event.runId || '',
        event.type || '',
        ts,
        stepId,
        event.tool || '',
        event.url || ''
      ].join('|');
    }
    return stableStringify(event);
  }

  function queueRunRefresh(runId) {
    if (state.refreshTimer) clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(() => {
      state.refreshTimer = null;
      if (runId === state.runId) refreshCurrentRun(runId, true);
    }, 250);
  }

  function ingestEvent(raw, fallbackType, options = {}) {
    const event = normaliseEvent(raw, fallbackType, options.sseId);

    if (event.runId && state.runId && String(event.runId) !== String(state.runId)) return;
    if (!event.runId && state.runId) event.runId = state.runId;

    const key = eventKey(event);
    if (state.seenEvents.has(key)) return;
    state.seenEvents.add(key);
    state.events.push(event);

    if (options.apply !== false) applyEvent(event);
    if (options.render !== false) renderCurrent();

    const type = String(event.type || '').toLowerCase();
    if (['step_completed', 'step_failed', 'checkpoint_waiting', 'checkpoint_resolved', 'run_completed', 'run_finished', 'run_failed'].includes(type)) {
      queueRunRefresh(state.runId);
    }
    if (['run_completed', 'run_finished', 'run_failed'].includes(type)) {
      loadHistory(true);
    }
  }

  function closeEventStream() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    state.sseConnected = false;
  }

  const SSE_EVENT_TYPES = [
    'run_started',
    'run_completed',
    'run_finished',
    'run_failed',
    'run_status',
    'run_updated',
    'workflow_started',
    'checkpoint_waiting',
    'checkpoint_resolved',
    'plan_created',
    'step_started',
    'step_completed',
    'step_failed',
    'step_retry',
    'tool_called',
    'tool_result',
    'update'
  ];

  function connectEventStream(runId) {
    closeEventStream();

    if (typeof EventSource === 'undefined') {
      if (refs.connection) refs.connection.textContent = 'Live updates unavailable';
      return;
    }

    const source = new EventSource(`${API_ROOT}/runs/${encodeURIComponent(runId)}/events`);
    state.eventSource = source;

    source.onopen = () => {
      if (state.runId !== runId || state.eventSource !== source) return;
      state.sseConnected = true;
      renderRunStatus();
    };

    source.onerror = () => {
      if (state.runId !== runId || state.eventSource !== source) return;
      state.sseConnected = false;
      renderRunStatus();
    };

    const handleMessage = (message, fallbackType) => {
      if (state.runId !== runId || state.eventSource !== source) return;
      ingestEvent(message.data, fallbackType, {
        sseId: message.lastEventId,
        render: true
      });
    };

    source.onmessage = message => handleMessage(message, null);

    for (const type of SSE_EVENT_TYPES) {
      source.addEventListener(type, message => handleMessage(message, type));
    }

    renderRunStatus();
  }

  function resetForRun(runId) {
    closeEventStream();
    state.runId = String(runId);
    state.run = null;
    state.events = [];
    state.seenEvents.clear();
    state.checkpointDirty = false;
    state.checkpointWaiting = false;
    state.checkpointBaseline = '';
    state.openOutputs.clear();

    if (refs.trace) refs.trace.replaceChildren();
    if (refs.outputs) refs.outputs.replaceChildren();
    if (refs.briefing) refs.briefing.replaceChildren();
  }

  async function loadRun(runId, connect = true) {
    resetForRun(runId);
    renderCurrent();

    try {
      const data = await request(`/runs/${encodeURIComponent(runId)}`);
      if (state.runId !== String(runId)) return;
      const run = unwrapRun(data);

      if (!run || typeof run !== 'object') {
        throw new Error('The server returned an invalid run.');
      }

      state.run = { ...run, id: run.id || String(runId) };
      const persistedEvents = Array.isArray(run.events)
        ? run.events
        : Array.isArray(run.eventHistory)
          ? run.eventHistory
          : [];

      for (const event of persistedEvents) {
        ingestEvent(event, null, { apply: true, render: false });
      }

      if (normaliseStatus(state.run.status) === 'waiting') {
        state.checkpointWaiting = true;
      }

      renderCurrent();
      if (connect) connectEventStream(String(runId));
      loadHistory(true);
    } catch (error) {
      setNotice(`Could not load run: ${error.message}`);
      renderCurrent();
    }
  }

  async function refreshCurrentRun(runId = state.runId, quiet = false) {
    if (!runId) return;

    try {
      const data = await request(`/runs/${encodeURIComponent(runId)}`);
      if (state.runId !== String(runId)) return;
      const fresh = unwrapRun(data);

      if (fresh && typeof fresh === 'object') {
        const oldEvents = state.events;
        state.run = { ...fresh, id: fresh.id || String(runId) };

        const persistedEvents = Array.isArray(fresh.events)
          ? fresh.events
          : Array.isArray(fresh.eventHistory)
            ? fresh.eventHistory
            : [];

        for (const event of persistedEvents) {
          ingestEvent(event, null, { apply: false, render: false });
        }

        state.run.events = oldEvents;
        const status = normaliseStatus(state.run.status);
        if (status === 'waiting') state.checkpointWaiting = true;
        else if (status !== 'waiting') state.checkpointWaiting = false;

        renderCurrent();
        loadHistory(true);
      }
    } catch (error) {
      if (!quiet) setNotice(`Could not refresh run: ${error.message}`);
    }
  }

  function sourceLines() {
    return String(refs.sources?.value || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
  }

  function runPayload() {
    const goal = String(refs.goal?.value || '').trim();
    if (!goal) throw new Error('Enter a goal before starting a run.');

    const workflow = String(refs.workflow?.value || 'briefing').trim() || 'briefing';
    const payload = {
      workflow,
      goal,
      sources: sourceLines(),
      autoApprove: Boolean(refs.autoApprove?.checked)
    };

    const optionalFields = [
      ['apiKey', refs.apiKey],
      ['baseUrl', refs.baseUrl],
      ['modelFast', refs.modelFast],
      ['modelStrong', refs.modelStrong]
    ];

    for (const [key, element] of optionalFields) {
      const value = String(element?.value || '').trim();
      if (value) payload[key] = value;
    }

    return payload;
  }

  async function startRun() {
    if (refs.runButton?.disabled) return;

    let payload;
    try {
      payload = runPayload();
    } catch (error) {
      setNotice(error.message);
      return;
    }

    setNotice('');
    const button = refs.runButton;
    const originalLabel = button?.textContent;
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = 'Starting…';
    }

    try {
      const response = await request('/runs', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const runId = response?.runId || response?.id || response?.run?.id;
      if (!runId) throw new Error('The server did not return a run ID.');

      await loadRun(String(runId), true);
      loadHistory(true);
    } catch (error) {
      setNotice(`Could not start run: ${error.message}`);
    } finally {
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        if (originalLabel != null) button.textContent = originalLabel;
      }
    }
  }

  function traceFilterValue() {
    return String(refs.traceFilter?.value || '').trim();
  }

  function renderTraceFilter() {
    const filter = refs.traceFilter;
    if (!filter || filter.tagName !== 'SELECT') return;

    const current = filter.value || 'all';
    const types = [...new Set(state.events.map(event => String(event.type || 'message')))].sort();
    const options = [
      { value: 'all', label: 'All events' },
      ...types.map(type => ({ value: type, label: type.replaceAll('_', ' ') }))
    ];

    filter.replaceChildren();
    for (const item of options) {
      const option = document.createElement('option');
      option.value = item.value;
      option.textContent = item.label;
      filter.appendChild(option);
    }

    filter.value = options.some(option => option.value === current) ? current : 'all';
  }

  function traceMatches(event, filterValue) {
    if (!filterValue || filterValue === 'all' || filterValue === '*') return true;
    if (refs.traceFilter?.tagName === 'SELECT') return String(event.type || '') === filterValue;

    const searchable = `${event.type || ''} ${event.stepId || ''} ${event.message || ''} ${event.url || ''}`.toLowerCase();
    return searchable.includes(filterValue.toLowerCase());
  }

  function eventSummary(event) {
    const parts = [];
    const stepId = eventStepId(event);
    const title = event.stepTitle || event.title || event.step?.title;

    if (title) parts.push(String(title));
    else if (stepId) parts.push(`Step ${stepId}`);
    if (event.agent) parts.push(String(event.agent));
    if (event.tool) parts.push(String(event.tool));
    if (event.url) parts.push(String(event.url));
    if (event.message) parts.push(String(event.message));
    if (event.error) {
      const error = typeof event.error === 'string' ? event.error : JSON.stringify(event.error);
      parts.push(error);
    }

    if (!parts.length) {
      const excluded = new Set([
        'type', 'ts', 'timestamp', 'runId', 'id', 'stepId', 'step_id',
        'step', 'agent', 'output', 'result', 'usage', '_sseId'
      ]);
      const details = {};
      for (const [key, value] of Object.entries(event)) {
        if (!excluded.has(key) && value !== undefined) details[key] = value;
      }
      if (Object.keys(details).length) parts.push(stableStringify(details));
    }

    const summary = parts.join(' · ') || 'Event received';
    return summary.length > 320 ? `${summary.slice(0, 317)}…` : summary;
  }

  function formatTime(value) {
    if (!value) return '';
    const date = typeof value === 'number'
      ? new Date(value < 1e12 ? value * 1000 : value)
      : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function renderTrace() {
    if (!refs.trace) return;

    renderTraceFilter();
    refs.trace.replaceChildren();

    const filter = traceFilterValue();
    const shown = state.events.filter(event => traceMatches(event, filter));

    if (!shown.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state trace-empty';
      empty.textContent = state.events.length ? 'No events match this filter.' : 'No events yet.';
      refs.trace.appendChild(empty);
      return;
    }

    const isList = ['OL', 'UL'].includes(refs.trace.tagName);
    for (const event of shown) {
      const item = document.createElement(isList ? 'li' : 'article');
      item.className = 'trace-event';
      item.dataset.type = String(event.type || 'message');

      const header = document.createElement('div');
      header.className = 'trace-event-header';

      const time = document.createElement('time');
      time.className = 'trace-event-time';
      time.textContent = formatTime(event.ts || event.timestamp);
      if (event.ts || event.timestamp) time.dateTime = String(event.ts || event.timestamp);

      const type = document.createElement('span');
      type.className = 'trace-event-type';
      type.textContent = String(event.type || 'message').replaceAll('_', ' ');

      header.append(time, type);
      item.appendChild(header);

      const summary = document.createElement('div');
      summary.className = 'trace-event-summary';
      summary.textContent = eventSummary(event);
      item.appendChild(summary);

      refs.trace.appendChild(item);
    }
  }

  function svgNode(tag, attributes = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) {
      node.setAttribute(key, String(value));
    }
    return node;
  }

  function wrapLabel(value, maxLength, maxLines) {
    const words = String(value || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';

    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > maxLength && current) {
        lines.push(current);
        current = word;
        if (lines.length === maxLines - 1) break;
      } else {
        current = next;
      }
    }

    if (current && lines.length < maxLines) lines.push(current);
    const consumed = lines.join(' ').length;
    if (consumed < String(value || '').length && lines.length) {
      const last = lines.length - 1;
      lines[last] = `${lines[last].replace(/[.…]+$/, '')}…`;
    }

    return lines.length ? lines : ['Untitled step'];
  }

  function calculateDagLevels(steps) {
    const ids = steps.map((step, index) => String(step?.id ?? `step-${index + 1}`));
    const known = new Set(ids);
    const levelById = new Map();
    const remaining = new Set(ids);
    const stepById = new Map();

    steps.forEach((step, index) => {
      const id = ids[index];
      if (!stepById.has(id)) stepById.set(id, step || {});
    });

    while (remaining.size) {
      let progressed = false;

      for (const id of ids) {
        if (!remaining.has(id)) continue;
        const step = stepById.get(id) || {};
        const deps = Array.isArray(step.dependsOn) ? step.dependsOn.map(String) : [];
        const unresolved = deps.some(dep => known.has(dep) && remaining.has(dep));
        if (unresolved) continue;

        const parentLevels = deps
          .filter(dep => known.has(dep) && levelById.has(dep))
          .map(dep => levelById.get(dep));
        levelById.set(id, parentLevels.length ? Math.max(...parentLevels) + 1 : 0);
        remaining.delete(id);
        progressed = true;
      }

      if (!progressed) {
        const nextLevel = levelById.size ? Math.max(...levelById.values()) + 1 : 0;
        for (const id of remaining) levelById.set(id, nextLevel);
        remaining.clear();
      }
    }

    return { ids, levelById, stepById };
  }

  function stepRecord(id) {
    const steps = state.run?.steps;
    if (Array.isArray(steps)) return steps.find(step => String(step?.id) === id) || {};
    return steps && typeof steps === 'object' ? (steps[id] || {}) : {};
  }

  function stepStatus(id) {
    const record = stepRecord(id);
    const status = normaliseStatus(record.status);
    if (status === 'pending' && (state.checkpointWaiting || normaliseStatus(state.run?.status) === 'waiting')) {
      return 'waiting';
    }
    return status;
  }

  function renderDag() {
    if (!refs.dag) return;

    let svg = refs.dag;
    if (svg.tagName.toLowerCase() !== 'svg') {
      svg = refs.dag.querySelector('svg');
      if (!svg) {
        svg = document.createElementNS(SVG_NS, 'svg');
        svg.classList.add('dag-svg');
        refs.dag.replaceChildren(svg);
      }
    }

    svg.replaceChildren();
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Workflow dependency graph');
    svg.style.display = 'block';
    svg.style.maxWidth = '100%';

    const steps = getPlanSteps();
    if (!steps.length) {
      svg.setAttribute('viewBox', '0 0 520 100');
      svg.setAttribute('width', '520');
      svg.setAttribute('height', '100');
      const message = svgNode('text', {
        x: 24,
        y: 56,
        fill: '#94a3b8',
        'font-size': 14
      });
      message.textContent = state.runId ? 'The plan will appear when the planner finishes.' : 'Start a run to view its workflow graph.';
      svg.appendChild(message);
      return;
    }

    const { ids, levelById, stepById } = calculateDagLevels(steps);
    const levels = new Map();

    for (const id of ids) {
      const level = levelById.get(id) || 0;
      if (!levels.has(level)) levels.set(level, []);
      levels.get(level).push(id);
    }

    const levelNumbers = [...levels.keys()].sort((a, b) => a - b);
    const maxCount = Math.max(...levelNumbers.map(level => levels.get(level).length));
    const nodeWidth = 190;
    const nodeHeight = 72;
    const gapX = 90;
    const gapY = 36;
    const padding = 28;
    const width = padding * 2 + levelNumbers.length * nodeWidth + Math.max(0, levelNumbers.length - 1) * gapX;
    const height = padding * 2 + maxCount * nodeHeight + Math.max(0, maxCount - 1) * gapY;

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.style.width = `${width}px`;

    const markerId = `dag-arrow-${Math.random().toString(36).slice(2, 9)}`;
    const defs = svgNode('defs');
    const marker = svgNode('marker', {
      id: markerId,
      viewBox: '0 0 10 10',
      refX: 9,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: 'auto-start-reverse'
    });
    marker.appendChild(svgNode('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#64748b' }));
    defs.appendChild(marker);
    svg.appendChild(defs);

    const positions = new Map();
    levelNumbers.forEach((level, columnIndex) => {
      const column = levels.get(level);
      const offset = (maxCount - column.length) * (nodeHeight + gapY) / 2;
      column.forEach((id, rowIndex) => {
        positions.set(id, {
          x: padding + columnIndex * (nodeWidth + gapX),
          y: padding + offset + rowIndex * (nodeHeight + gapY)
        });
      });
    });

    for (const id of ids) {
      const step = stepById.get(id) || {};
      const deps = Array.isArray(step.dependsOn) ? step.dependsOn.map(String) : [];
      const target = positions.get(id);
      if (!target) continue;

      for (const dep of deps) {
        const source = positions.get(dep);
        if (!source) continue;
        const startX = source.x + nodeWidth;
        const startY = source.y + nodeHeight / 2;
        const endX = target.x;
        const endY = target.y + nodeHeight / 2;
        const curve = Math.max(28, (endX - startX) / 2);
        svg.appendChild(svgNode('path', {
          d: `M ${startX} ${startY} C ${startX + curve} ${startY}, ${endX - curve} ${endY}, ${endX} ${endY}`,
          fill: 'none',
          stroke: '#64748b',
          'stroke-width': 2,
          'marker-end': `url(#${markerId})`,
          class: 'dag-edge'
        }));
      }
    }

    const colors = {
      pending: '#64748b',
      running: '#3b82f6',
      completed: '#22c55e',
      failed: '#ef4444',
      waiting: '#f59e0b'
    };

    for (const id of ids) {
      const step = stepById.get(id) || {};
      const position = positions.get(id);
      if (!position) continue;

      const status = stepStatus(id);
      const color = colors[status] || colors.pending;
      const group = svgNode('g', {
        class: `dag-node dag-node-${status}`,
        transform: `translate(${position.x} ${position.y})`,
        'data-step-id': id,
        'aria-label': `${step.title || id}, ${step.agent || 'agent'}, ${status}`
      });

      const title = svgNode('title');
      title.textContent = `${step.title || id} · ${step.agent || 'agent'} · ${friendlyStatus(status)}`;
      group.appendChild(title);

      group.appendChild(svgNode('rect', {
        x: 0,
        y: 0,
        width: nodeWidth,
        height: nodeHeight,
        rx: 10,
        fill: '#111827',
        stroke: color,
        'stroke-width': status === 'running' ? 3 : 2
      }));

      const titleLines = wrapLabel(step.title || id, 24, 2);
      const label = svgNode('text', {
        x: 12,
        y: titleLines.length > 1 ? 23 : 29,
        fill: '#f8fafc',
        'font-size': 13,
        'font-weight': 600
      });
      titleLines.forEach((line, index) => {
        const tspan = svgNode('tspan', {
          x: 12,
          dy: index === 0 ? 0 : 16
        });
        tspan.textContent = line;
        label.appendChild(tspan);
      });
      group.appendChild(label);

      const meta = svgNode('text', {
        x: 12,
        y: 59,
        fill: color,
        'font-size': 11
      });
      meta.textContent = `${step.agent || 'agent'} · ${friendlyStatus(status)}`;
      group.appendChild(meta);
      svg.appendChild(group);
    }
  }

  function getOutputRecords() {
    const runSteps = state.run?.steps;
    if (!runSteps) return [];

    const planById = new Map(
      getPlanSteps().map((step, index) => [
        String(step?.id ?? `step-${index + 1}`),
        step || {}
      ])
    );

    const records = Array.isArray(runSteps)
      ? runSteps.map((record, index) => [String(record?.id ?? `step-${index + 1}`), record || {}])
      : Object.entries(runSteps);

    return records.map(([id, record]) => ({
      id: String(id),
      record: record || {},
      plan: planById.get(String(id)) || {}
    }));
  }

  function prettyOutput(value) {
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  function renderOutputs() {
    if (!refs.outputs) return;

    for (const details of refs.outputs.querySelectorAll('details[data-output-id]')) {
      if (details.open) state.openOutputs.add(details.dataset.outputId);
      else state.openOutputs.delete(details.dataset.outputId);
    }

    refs.outputs.replaceChildren();
    const records = getOutputRecords().filter(({ record }) => (
      record.output !== undefined
      || record.error !== undefined
      || normaliseStatus(record.status) === 'failed'
    ));

    if (!records.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state output-empty';
      empty.textContent = 'Agent outputs will appear here as steps complete.';
      refs.outputs.appendChild(empty);
      return;
    }

    for (const { id, record, plan } of records) {
      const details = document.createElement('details');
      details.className = 'agent-output';
      details.dataset.outputId = id;
      details.open = state.openOutputs.has(id);
      details.addEventListener('toggle', () => {
        if (details.open) state.openOutputs.add(id);
        else state.openOutputs.delete(id);
      });

      const summary = document.createElement('summary');
      const title = plan.title || id;
      const agent = plan.agent || record.agent || 'agent';
      const status = friendlyStatus(record.status || 'pending');
      summary.textContent = `${agent} · ${title} · ${status}`;
      details.appendChild(summary);

      const value = record.output !== undefined
        ? record.output
        : record.error !== undefined
          ? { error: record.error }
          : { error: 'Step failed' };

      const pre = document.createElement('pre');
      pre.className = 'agent-output-json';
      pre.textContent = prettyOutput(value);
      details.appendChild(pre);
      refs.outputs.appendChild(details);
    }
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value).trim());
      return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  function appendInline(parent, value) {
    const text = String(value ?? '');
    const pattern = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*)/g;
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }

      if (match[2] && match[3]) {
        const url = safeHttpUrl(match[3]);
        if (url) {
          const link = document.createElement('a');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = match[2];
          parent.appendChild(link);
        } else {
          parent.appendChild(document.createTextNode(match[0]));
        }
      } else if (match[4]) {
        const strong = document.createElement('strong');
        strong.textContent = match[4];
        parent.appendChild(strong);
      } else if (match[5]) {
        const code = document.createElement('code');
        code.textContent = match[5];
        parent.appendChild(code);
      } else if (match[6]) {
        const emphasis = document.createElement('em');
        emphasis.textContent = match[6];
        parent.appendChild(emphasis);
      }

      lastIndex = pattern.lastIndex;
    }

    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function appendMarkdown(parent, markdown) {
    const lines = String(markdown || '').split(/\r?\n/);
    let paragraph = [];
    let list = null;
    let inCode = false;
    let codeLines = [];

    const flushParagraph = () => {
      if (!paragraph.length) return;
      const p = document.createElement('p');
      appendInline(p, paragraph.join(' '));
      parent.appendChild(p);
      paragraph = [];
    };

    const flushList = () => {
      if (!list) return;
      parent.appendChild(list);
      list = null;
    };

    const flushCode = () => {
      if (!codeLines.length) return;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      parent.appendChild(pre);
      codeLines = [];
    };

    for (const line of lines) {
      if (/^\s*
