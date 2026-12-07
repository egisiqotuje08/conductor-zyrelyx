(() => {
  'use strict';

  const API_ROOT = '/api';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HEALTH_POLL_MS = 30_000;

  const WORKFLOW_LABELS = Object.freeze({
    briefing: 'Verified Briefing',
    url_digest: 'URL Digest',
    vendor_diligence: 'Vendor Due Diligence',
    fast_audit: 'Fast Audit (2 sources)',
  });

  function freshnessText(meta) {
    if (!meta || typeof meta !== 'object') return '';
    const captured = meta.capturedAt ? `captured ${meta.capturedAt}` : '';
    const hash = meta.sha256Short ? `sha256:${meta.sha256Short}` : '';
    const state = meta.freshness || '';
    return [state, captured, hash].filter(Boolean).join(' · ');
  }

  const DEFAULT_FILTER_OPTIONS = Object.freeze([
    { value: 'all', label: 'All events' },
    { value: 'run_started', label: 'Run started' },
    { value: 'plan_created', label: 'Plan created' },
    { value: 'checkpoint_waiting', label: 'Checkpoint' },
    { value: 'checkpoint_resolved', label: 'Checkpoint resolved' },
    { value: 'step_started', label: 'Step started' },
    { value: 'tool_called', label: 'Tool called' },
    { value: 'tool_result', label: 'Tool result' },
    { value: 'step_retry', label: 'Step retry' },
    { value: 'step_completed', label: 'Step completed' },
    { value: 'step_failed', label: 'Step failed' },
    { value: 'run_completed', label: 'Run completed' },
    { value: 'run_failed', label: 'Run failed' },
  ]);

  const DAG_STATUS_COLORS = Object.freeze({
    pending: { stroke: '#64748b', fill: '#172338', text: '#94a3b8' },
    running: { stroke: '#60a5fa', fill: 'rgba(37, 99, 235, 0.22)', text: '#93c5fd' },
    completed: { stroke: '#34d399', fill: 'rgba(16, 185, 129, 0.16)', text: '#6ee7b7' },
    failed: { stroke: '#fb7185', fill: 'rgba(244, 63, 94, 0.16)', text: '#fda4af' },
    waiting: { stroke: '#fbbf24', fill: 'rgba(245, 158, 11, 0.16)', text: '#fcd34d' },
  });

  const SSE_NAMED_EVENTS = Object.freeze([
    'run_started',
    'plan_created',
    'checkpoint_waiting',
    'checkpoint_resolved',
    'step_started',
    'tool_called',
    'tool_result',
    'step_retry',
    'step_completed',
    'step_failed',
    'run_completed',
    'run_failed',
  ]);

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
    checkpointRunId: null,
    checkpointBaselineSteps: '',
    openOutputs: new Set(),
    refreshTimer: null,
    healthTimer: null,
    statusMessage: null,
    statusKind: 'info',
  };

  const refs = {
    healthDot: document.getElementById('health-dot'),
    healthStatus: document.getElementById('health-status'),
    demoBadge: document.getElementById('demo-mode-badge'),
    form: document.getElementById('run-form'),
    workflow: document.getElementById('workflow'),
    goal: document.getElementById('goal'),
    sources: document.getElementById('sources'),
    autoApprove: document.getElementById('auto-approve'),
    apiKey: document.getElementById('api-key'),
    baseUrl: document.getElementById('base-url'),
    modelFast: document.getElementById('model-fast'),
    modelStrong: document.getElementById('model-strong'),
    runButton: document.getElementById('run-button'),
    runStatus: document.getElementById('run-status'),
    runHistory: document.getElementById('run-history'),
    dagSvg: document.getElementById('dag-svg'),
    dagTitle: document.getElementById('dag-title'),
    dagDescription: document.getElementById('dag-description'),
    dagEdges: document.getElementById('dag-edges'),
    dagNodes: document.getElementById('dag-nodes'),
    dagEmpty: document.getElementById('dag-empty-state'),
    checkpointPanel: document.getElementById('checkpoint-panel'),
    checkpointMessage: document.getElementById('checkpoint-message'),
    planEditor: document.getElementById('plan-editor'),
    approveButton: document.getElementById('approve-button'),
    traceFilter: document.getElementById('trace-filter'),
    traceList: document.getElementById('trace-list'),
    agentOutputs: document.getElementById('agent-outputs'),
    briefingContent: document.getElementById('briefing-content'),
    criticFlags: document.getElementById('critic-flags'),
    costMeter: document.getElementById('cost-meter'),
    promptTokens: document.getElementById('prompt-tokens'),
    completionTokens: document.getElementById('completion-tokens'),
    costUsd: document.getElementById('cost-usd'),
  };

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function safeHttpUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      const parsed = new URL(value.trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    } catch {
      return null;
    }
  }

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    const keys = Object.keys(value)
      .filter((key) => key !== '_sseId')
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }

  function formatTime(value) {
    if (!value) return '';
    const date = typeof value === 'number'
      ? new Date(value < 1e12 ? value * 1000 : value)
      : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function formatShortDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatTokenCount(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return '0';
    return Math.round(num).toLocaleString();
  }

  function formatUsd(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return '$0.0000';
    return `$${num.toFixed(4)}`;
  }

  function normaliseStatus(status) {
    const raw = String(status || 'pending').toLowerCase().replaceAll('-', '_');
    if (['awaiting_checkpoint', 'waiting_checkpoint', 'checkpoint_waiting', 'waiting'].includes(raw)) {
      return 'waiting';
    }
    if (['complete', 'completed', 'success', 'succeeded'].includes(raw)) return 'completed';
    if (['error', 'failed', 'failure'].includes(raw)) return 'failed';
    if (['active', 'in_progress', 'started', 'running'].includes(raw)) return 'running';
    if (['cancelled', 'canceled'].includes(raw)) return 'cancelled';
    if (['idle', 'loading', 'pending'].includes(raw)) return raw;
    return raw;
  }

  function friendlyStatus(status) {
    const normalised = normaliseStatus(status);
    const labels = {
      idle: 'Ready',
      loading: 'Loading…',
      pending: 'Pending',
      running: 'Running',
      completed: 'Completed',
      failed: 'Failed',
      waiting: 'Waiting for approval',
      cancelled: 'Cancelled',
    };
    return labels[normalised] || String(status || 'Ready').replaceAll('_', ' ');
  }

  function isTerminalStatus(status) {
    return ['completed', 'failed', 'cancelled'].includes(normaliseStatus(status));
  }

  function setRunStatusMessage(message, kind = 'info') {
    state.statusMessage = message || null;
    state.statusKind = kind;
    renderRunStatus();
  }

  function renderRunStatus() {
    if (!refs.runStatus) return;

    if (state.statusMessage) {
      refs.runStatus.textContent = state.statusMessage;
      refs.runStatus.classList.toggle('error-message', state.statusKind === 'error');
      refs.runStatus.dataset.status = state.statusKind;
      return;
    }

    refs.runStatus.classList.remove('error-message');

    if (!state.runId) {
      refs.runStatus.textContent = 'Ready to start a run.';
      refs.runStatus.dataset.status = 'idle';
      return;
    }

    const status = state.run ? state.run.status : 'loading';
    const normalised = normaliseStatus(status);
    const shortId = String(state.runId).slice(0, 8);
    const liveSuffix = state.eventSource
      ? (state.sseConnected ? ' · Live' : ' · Connecting…')
      : '';

    let text = `Run ${shortId} · ${friendlyStatus(status)}${liveSuffix}`;
    const startedMs = Date.parse(state.run?.createdAt || '');
    if (Number.isFinite(startedMs)) {
      const finishedMs = Date.parse(state.run?.finishedAt || '');
      const endMs = Number.isFinite(finishedMs) ? finishedMs : Date.now();
      const seconds = Math.max(0, Math.round((endMs - startedMs) / 1000));
      const duration = seconds >= 60
        ? `${Math.floor(seconds / 60)}m ${seconds % 60}s`
        : `${seconds}s`;
      text += Number.isFinite(finishedMs) ? ` · took ${duration}` : ` · ${duration} elapsed`;
    }
    if (normalised === 'failed' && state.run?.error) {
      text = `Run ${shortId} failed: ${state.run.error}`;
      refs.runStatus.classList.add('error-message');
    }

    refs.runStatus.textContent = text;
    refs.runStatus.dataset.status = normalised;
  }

  async function apiRequest(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${API_ROOT}${path}`, {
      ...options,
      headers,
      credentials: 'same-origin',
    });

    const raw = await response.text();
    let payload = null;
    if (raw) {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = { message: raw };
      }
    }

    if (!response.ok) {
      const detail = payload && (payload.message || payload.error || payload.detail);
      const error = new Error(detail || `Request failed (${response.status})`);
      error.status = response.status;
      error.code = payload && payload.error;
      throw error;
    }

    return payload;
  }

  function setHealthUi(healthy, message) {
    if (refs.healthDot) {
      refs.healthDot.classList.toggle('offline', !healthy);
      refs.healthDot.dataset.state = healthy ? 'online' : 'offline';
      refs.healthDot.title = message;
      if (refs.healthDot.parentElement) {
        refs.healthDot.parentElement.dataset.health = healthy ? 'online' : 'offline';
      }
    }
    if (refs.healthStatus) {
      refs.healthStatus.textContent = message;
      refs.healthStatus.dataset.state = healthy ? 'online' : 'offline';
    }
  }

  async function refreshHealth() {
    try {
      const data = await apiRequest('/health');
      const status = String(data?.status || '').toLowerCase();
      const healthy = data?.ok === true || ['ok', 'healthy', 'up'].includes(status);
      setHealthUi(healthy, healthy ? 'Server online' : 'Server unhealthy');
    } catch {
      setHealthUi(false, 'Server offline');
    }
  }

  async function refreshModels() {
    try {
      const data = await apiRequest('/models');
      state.models = isObject(data) ? data : null;
      const demoMode = Boolean(data?.demoMode ?? data?.mock ?? false);

      if (refs.demoBadge) {
        refs.demoBadge.hidden = !demoMode;
        refs.demoBadge.textContent = 'Demo mode';
        const fastModel = data?.tiers?.fast?.model;
        const strongModel = data?.tiers?.strong?.model;
        const tierInfo = [
          fastModel ? `fast: ${fastModel}` : null,
          strongModel ? `strong: ${strongModel}` : null,
        ]
          .filter(Boolean)
          .join(', ');
        refs.demoBadge.title = demoMode
          ? `Deterministic local demo engine active${tierInfo ? ` (defaults: ${tierInfo})` : ''}`
          : `Configured models (${tierInfo})`;
      }

      if (refs.modelFast && data?.tiers?.fast?.model) {
        refs.modelFast.placeholder = data.tiers.fast.model;
      }
      if (refs.modelStrong && data?.tiers?.strong?.model) {
        refs.modelStrong.placeholder = data.tiers.strong.model;
      }
    } catch {
      state.models = null;
    }
  }

  function getPlanSteps(plan = state.run?.plan) {
    if (Array.isArray(plan)) return plan;
    if (isObject(plan) && Array.isArray(plan.steps)) return plan.steps;
    return [];
  }

  function ensureRunSteps() {
    if (!state.run) return {};
    if (Array.isArray(state.run.steps)) {
      const mapped = {};
      for (const item of state.run.steps) {
        if (isObject(item) && item.id != null) mapped[String(item.id)] = item;
      }
      state.run.steps = mapped;
    }
    if (!isObject(state.run.steps)) state.run.steps = {};
    return state.run.steps;
  }

  function getStepRecord(stepId) {
    const steps = state.run?.steps;
    if (Array.isArray(steps)) {
      return steps.find((item) => String(item?.id) === String(stepId)) || {};
    }
    return isObject(steps) && isObject(steps[stepId]) ? steps[stepId] : {};
  }

  function getStepStatus(stepId) {
    const record = getStepRecord(stepId);
    const status = normaliseStatus(record.status || 'pending');
    if (
      status === 'pending' &&
      (state.checkpointWaiting || normaliseStatus(state.run?.status) === 'waiting')
    ) {
      return 'waiting';
    }
    return status;
  }

  function eventStepId(event) {
    if (!isObject(event)) return null;
    if (event.stepId != null) return String(event.stepId);
    if (typeof event.step === 'string') return event.step;
    if (isObject(event.step) && event.step.id != null) return String(event.step.id);
    if (event.step_id != null) return String(event.step_id);
    return null;
  }

  function eventUrl(event) {
    if (!isObject(event)) return '';
    if (typeof event.url === 'string' && event.url) return event.url;
    if (isObject(event.input) && typeof event.input.url === 'string') return event.input.url;
    if (isObject(event.result) && typeof event.result.finalUrl === 'string') {
      return event.result.finalUrl;
    }
    if (isObject(event.result) && typeof event.result.url === 'string') return event.result.url;
    return '';
  }

  function normaliseEvent(raw, fallbackType, sseId) {
    let parsed = raw;
    if (typeof raw === 'string') {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = { message: raw };
      }
    }

    let event = isObject(parsed) ? { ...parsed } : { message: String(parsed ?? '') };
    if (isObject(event.data)) {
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
    if (event.id != null) return `id:${event.id}`;
    const ts = event.ts || '';
    if (ts) {
      return [
        event.runId || '',
        event.type || '',
        ts,
        eventStepId(event) || '',
        event.agent || '',
        event.tool || '',
        eventUrl(event),
        event.attempt ?? event.attempts ?? '',
        event.action || '',
      ].join('|');
    }
    return stableStringify(event);
  }

  function applyEventToState(event) {
    if (!state.run) return;

    const type = String(event.type || '').toLowerCase();
    const stepId = eventStepId(event);

    if (type === 'run_started') {
      state.run.status = 'running';
    } else if (type === 'plan_created') {
      if (isObject(event.plan)) state.run.plan = event.plan;
      else if (Array.isArray(event.steps)) state.run.plan = { steps: event.steps };
    } else if (type === 'checkpoint_waiting') {
      state.run.status = 'awaiting_checkpoint';
      state.run.checkpointResolved = false;
      state.checkpointWaiting = true;
      if (isObject(event.plan)) state.run.plan = event.plan;
    } else if (type === 'checkpoint_resolved') {
      state.run.checkpointResolved = true;
      state.checkpointWaiting = false;
      if (normaliseStatus(state.run.status) === 'waiting') {
        state.run.status = 'running';
      }
    } else if (type === 'run_completed') {
      state.run.status = 'completed';
      state.checkpointWaiting = false;
      if (event.result !== undefined) state.run.result = event.result;
      if (isObject(event.usage)) {
        state.run.usage = {
          promptTokens: Number(event.usage.promptTokens) || 0,
          completionTokens: Number(event.usage.completionTokens) || 0,
          costUsd: Number(event.usage.costUsd) || 0,
        };
      }
    } else if (type === 'run_failed') {
      state.run.status = 'failed';
      state.checkpointWaiting = false;
      if (event.error !== undefined) {
        state.run.error = typeof event.error === 'string'
          ? event.error
          : (event.error?.message || JSON.stringify(event.error));
      }
    }

    if (isObject(event.plan)) {
      state.run.plan = event.plan;
    }

    if (stepId) {
      const steps = ensureRunSteps();
      const record = isObject(steps[stepId]) ? steps[stepId] : { id: stepId };
      steps[stepId] = record;

      if (event.agent) record.agent = event.agent;
      if (event.title) record.title = event.title;

      if (type === 'step_started') {
        record.status = 'running';
        record.startedAt = event.ts || record.startedAt;
        if (event.attempt != null) record.attempts = event.attempt;
      } else if (type === 'step_retry') {
        record.status = 'running';
        if (event.attempt != null) record.attempts = event.attempt;
        if (event.error !== undefined) record.error = event.error;
      } else if (type === 'step_completed') {
        record.status = 'completed';
        record.finishedAt = event.ts || record.finishedAt;
        if (event.output !== undefined) record.output = event.output;
        if (event.attempts != null) record.attempts = event.attempts;
        record.error = null;

        const agent = String(event.agent || record.agent || '').toLowerCase();
        if ((agent === 'planner' || stepId === 'plan') && isObject(record.output) && Array.isArray(record.output.steps)) {
          state.run.plan = record.output;
        }
      } else if (type === 'step_failed') {
        record.status = 'failed';
        record.finishedAt = event.ts || record.finishedAt;
        if (event.attempts != null) record.attempts = event.attempts;
        if (event.error !== undefined) record.error = event.error;
      }
    }
  }

  function queueRunRefresh(runId, delayMs = 200) {
    if (state.refreshTimer) clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(() => {
      state.refreshTimer = null;
      if (runId === state.runId) {
        refreshCurrentRun(runId, true);
      }
    }, delayMs);
  }

  function ingestEvent(raw, fallbackType, options = {}) {
    const event = normaliseEvent(raw, fallbackType, options.sseId);
    if (event.runId && state.runId && String(event.runId) !== String(state.runId)) return;

    const key = eventKey(event);
    if (state.seenEvents.has(key)) return;
    state.seenEvents.add(key);
    state.events.push(event);

    if (options.apply !== false) applyEventToState(event);
    if (options.render !== false) renderAll();

    if (options.live) {
      const type = String(event.type || '').toLowerCase();
      if ([
        'step_completed',
        'step_failed',
        'checkpoint_waiting',
        'checkpoint_resolved',
        'run_completed',
        'run_failed',
      ].includes(type)) {
        queueRunRefresh(state.runId, 180);
      }
      if (type === 'run_completed' || type === 'run_failed') {
        loadHistory();
        closeEventStream();
      }
    }
  }

  function closeEventStream() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    state.sseConnected = false;
  }

  function connectEventStream(runId) {
    closeEventStream();
    if (typeof EventSource === 'undefined') return;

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

    const handleSseMessage = (message, fallbackType) => {
      if (state.runId !== runId || state.eventSource !== source) return;
      ingestEvent(message.data, fallbackType, {
        sseId: message.lastEventId,
        apply: true,
        render: true,
        live: true,
      });
    };

    source.onmessage = (message) => handleSseMessage(message, null);
    for (const type of SSE_NAMED_EVENTS) {
      source.addEventListener(type, (message) => handleSseMessage(message, type));
    }
    source.addEventListener('server_error', (message) => {
      if (state.runId !== runId || state.eventSource !== source) return;
      let errText = 'Event stream closed with a server error.';
      try {
        const parsed = JSON.parse(message.data);
        if (parsed && parsed.message) errText = parsed.message;
      } catch {
        // Keep default message.
      }
      setRunStatusMessage(errText, 'error');
      closeEventStream();
    });

    renderRunStatus();
  }

  function resetCurrentRun(runId) {
    if (state.refreshTimer) {
      clearTimeout(state.refreshTimer);
      state.refreshTimer = null;
    }
    closeEventStream();

    state.runId = runId ? String(runId) : null;
    state.run = null;
    state.events = [];
    state.seenEvents.clear();
    state.checkpointDirty = false;
    state.checkpointWaiting = false;
    state.checkpointRunId = null;
    state.checkpointBaselineSteps = '';
    state.openOutputs.clear();
    state.statusMessage = null;
    state.statusKind = 'info';
  }

  async function loadRun(runId, allowStream = true) {
    const id = String(runId);
    resetCurrentRun(id);
    renderAll();

    try {
      const run = await apiRequest(`/runs/${encodeURIComponent(id)}`);
      if (state.runId !== id) return;
      if (!isObject(run)) throw new Error('Server returned an invalid run record.');

      state.run = { ...run, id: run.id || id };
      const persistedEvents = Array.isArray(run.events) ? run.events : [];
      for (const event of persistedEvents) {
        ingestEvent(event, null, { apply: false, render: false, live: false });
      }

      const waiting =
        normaliseStatus(state.run.status) === 'waiting' && !state.run.checkpointResolved;
      state.checkpointWaiting = waiting;

      renderAll();
      renderHistory();

      if (allowStream && !isTerminalStatus(state.run.status)) {
        connectEventStream(id);
      }
    } catch (error) {
      setRunStatusMessage(`Could not load run: ${error.message}`, 'error');
      renderAll();
    }
  }

  async function refreshCurrentRun(runId = state.runId, quiet = false) {
    if (!runId) return;
    const id = String(runId);

    try {
      const fresh = await apiRequest(`/runs/${encodeURIComponent(id)}`);
      if (state.runId !== id || !isObject(fresh)) return;

      state.run = { ...fresh, id: fresh.id || id };
      const persistedEvents = Array.isArray(fresh.events) ? fresh.events : [];
      for (const event of persistedEvents) {
        ingestEvent(event, null, { apply: false, render: false, live: false });
      }

      state.checkpointWaiting =
        normaliseStatus(state.run.status) === 'waiting' && !state.run.checkpointResolved;

      if (isTerminalStatus(state.run.status)) {
        closeEventStream();
      }

      renderAll();
      loadHistory();
    } catch (error) {
      if (!quiet) {
        setRunStatusMessage(`Could not refresh run: ${error.message}`, 'error');
      }
    }
  }

  function parseSourceLines() {
    return String(refs.sources?.value || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function buildCreateRunPayload() {
    const goal = String(refs.goal?.value || '').trim();
    if (!goal) throw new Error('Enter a goal before starting a run.');

    const workflow = String(refs.workflow?.value || 'briefing').trim() || 'briefing';
    const payload = {
      workflow,
      goal,
      sources: parseSourceLines(),
      autoApprove: Boolean(refs.autoApprove?.checked),
    };

    const optionalFields = [
      ['apiKey', refs.apiKey],
      ['baseUrl', refs.baseUrl],
      ['modelFast', refs.modelFast],
      ['modelStrong', refs.modelStrong],
    ];
    for (const [key, input] of optionalFields) {
      const value = String(input?.value || '').trim();
      if (value) payload[key] = value;
    }

    return payload;
  }

  async function startRun() {
    if (refs.runButton?.disabled) return;

    let payload;
    try {
      payload = buildCreateRunPayload();
    } catch (error) {
      setRunStatusMessage(error.message, 'error');
      return;
    }

    const button = refs.runButton;
    const originalLabel = button ? button.textContent : 'Start run';
    if (button) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = 'Starting…';
    }
    setRunStatusMessage('Starting run…', 'info');

    try {
      const result = await apiRequest('/runs', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const runId = result?.runId || result?.id;
      if (!runId) throw new Error('Server did not return a run ID.');

      await loadRun(String(runId), true);
      await loadHistory();
    } catch (error) {
      setRunStatusMessage(`Could not start run: ${error.message}`, 'error');
    } finally {
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.textContent = originalLabel;
      }
    }
  }

  async function loadHistory() {
    try {
      const runs = await apiRequest('/runs');
      state.history = Array.isArray(runs)
        ? [...runs].sort((a, b) => {
            const timeA = Date.parse(a?.createdAt || '') || 0;
            const timeB = Date.parse(b?.createdAt || '') || 0;
            return timeB - timeA;
          })
        : [];
      renderHistory();
    } catch {
      // Keep existing history visible if a background refresh fails.
    }
  }

  function renderHistory() {
    if (!refs.runHistory) return;
    refs.runHistory.replaceChildren();

    if (!state.history.length) {
      const empty = document.createElement('li');
      empty.className = 'empty-state';
      empty.textContent = 'Your runs will appear here.';
      refs.runHistory.appendChild(empty);
      return;
    }

    for (const run of state.history) {
      if (!isObject(run) || !run.id) continue;

      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'history-item';
      if (String(run.id) === String(state.runId)) {
        button.classList.add('active');
        button.setAttribute('aria-current', 'true');
      }

      const info = document.createElement('span');
      info.className = 'history-item-info';

      const goalText = String(run.goal || 'Untitled run').trim();
      const title = document.createElement('span');
      title.className = 'history-item-goal';
      title.textContent = goalText.length > 56 ? `${goalText.slice(0, 55)}…` : goalText;

      const meta = document.createElement('span');
      meta.className = 'history-item-meta';
      const wfLabel = WORKFLOW_LABELS[run.workflow] || run.workflow || 'briefing';
      const created = formatShortDateTime(run.createdAt);
      meta.textContent = created ? `${wfLabel} · ${created}` : wfLabel;
      meta.style.display = 'block';
      meta.style.fontSize = '11px';
      meta.style.opacity = '0.72';

      info.append(title, meta);

      const status = normaliseStatus(run.status);
      const badge = document.createElement('span');
      badge.className = `status ${status}`;
      badge.textContent = friendlyStatus(status);

      button.append(info, badge);
      button.title = `Replay run ${run.id}`;
      button.addEventListener('click', () => {
        loadRun(String(run.id), true);
      });

      li.appendChild(button);
      refs.runHistory.appendChild(li);
    }
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, String(value));
    }
    return node;
  }

  function ensureSvgArrowMarker(svg) {
    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = svgEl('defs');
      svg.insertBefore(defs, svg.firstChild);
    }
    if (defs.querySelector('#dag-arrow-default')) return;

    const specs = [
      { id: 'dag-arrow-default', color: '#64748b' },
      { id: 'dag-arrow-completed', color: '#34d399' },
      { id: 'dag-arrow-failed', color: '#fb7185' },
    ];
    for (const spec of specs) {
      const marker = svgEl('marker', {
        id: spec.id,
        viewBox: '0 0 10 10',
        refX: 9,
        refY: 5,
        markerWidth: 7,
        markerHeight: 7,
        orient: 'auto-start-reverse',
      });
      marker.appendChild(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: spec.color }));
      defs.appendChild(marker);
    }
  }

  function wrapSvgLabel(text, maxChars = 22, maxLines = 2) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return ['Untitled step'];

    const lines = [];
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length > maxChars && current) {
        lines.push(current);
        current = word;
        if (lines.length === maxLines - 1) break;
      } else {
        current = candidate;
      }
    }

    if (current && lines.length < maxLines) {
      lines.push(current);
    }

    const joined = words.join(' ');
    const used = lines.join(' ');
    if (used.length < joined.length && lines.length > 0) {
      const last = lines.length - 1;
      const clipped = lines[last].slice(0, Math.max(1, maxChars - 1)).replace(/[.…\s]+$/, '');
      lines[last] = `${clipped}…`;
    } else if (lines[0] && lines[0].length > maxChars) {
      lines[0] = `${lines[0].slice(0, maxChars - 1)}…`;
    }

    return lines;
  }

  function computeDagLevels(steps) {
    const ids = [];
    const stepById = new Map();

    steps.forEach((step, index) => {
      const id = String(step?.id ?? `step-${index + 1}`);
      if (!stepById.has(id)) {
        ids.push(id);
        stepById.set(id, step || {});
      }
    });

    const known = new Set(ids);
    const remaining = new Set(ids);
    const levelById = new Map();

    while (remaining.size > 0) {
      let progressed = false;

      for (const id of ids) {
        if (!remaining.has(id)) continue;
        const step = stepById.get(id);
        const deps = Array.isArray(step.dependsOn) ? step.dependsOn.map(String) : [];
        const hasPendingDep = deps.some((dep) => known.has(dep) && remaining.has(dep));
        if (hasPendingDep) continue;

        const depLevels = deps
          .filter((dep) => known.has(dep) && levelById.has(dep))
          .map((dep) => levelById.get(dep));
        levelById.set(id, depLevels.length ? Math.max(...depLevels) + 1 : 0);
        remaining.delete(id);
        progressed = true;
      }

      if (!progressed) {
        const fallbackLevel = levelById.size ? Math.max(...levelById.values()) + 1 : 0;
        for (const id of remaining) levelById.set(id, fallbackLevel);
        remaining.clear();
      }
    }

    return { ids, stepById, levelById };
  }

  function focusAgentOutput(stepId) {
    if (!refs.agentOutputs) return;
    state.openOutputs.add(stepId);
    const card = refs.agentOutputs.querySelector(`details[data-output-id="${CSS.escape(stepId)}"]`);
    if (card) {
      card.open = true;
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function renderDag() {
    if (!refs.dagSvg || !refs.dagEdges || !refs.dagNodes) return;

    const steps = getPlanSteps();
    refs.dagEdges.replaceChildren();
    refs.dagNodes.replaceChildren();

    if (!steps.length) {
      refs.dagSvg.hidden = true;
      if (refs.dagEmpty) {
        refs.dagEmpty.hidden = false;
        refs.dagEmpty.textContent = state.runId
          ? 'Planner is building the workflow graph…'
          : 'Start a run to see its workflow graph.';
      }
      if (refs.dagDescription) {
        refs.dagDescription.textContent = 'The workflow graph will appear when a run starts.';
      }
      return;
    }

    refs.dagSvg.hidden = false;
    if (refs.dagEmpty) refs.dagEmpty.hidden = true;
    ensureSvgArrowMarker(refs.dagSvg);

    const { ids, stepById, levelById } = computeDagLevels(steps);
    const levels = new Map();
    for (const id of ids) {
      const level = levelById.get(id) || 0;
      if (!levels.has(level)) levels.set(level, []);
      levels.get(level).push(id);
    }

    const levelNumbers = [...levels.keys()].sort((a, b) => a - b);
    const maxRows = Math.max(...levelNumbers.map((level) => levels.get(level).length));

    const nodeW = 188;
    const nodeH = 74;
    const gapX = 76;
    const gapY = 30;
    const padX = 28;
    const padY = 34;

    const width = Math.max(
      640,
      padX * 2 + levelNumbers.length * nodeW + Math.max(0, levelNumbers.length - 1) * gapX
    );
    const height = Math.max(
      190,
      padY * 2 + maxRows * nodeH + Math.max(0, maxRows - 1) * gapY
    );

    refs.dagSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    refs.dagSvg.style.minWidth = `${Math.min(width, 960)}px`;

    if (refs.dagDescription) {
      refs.dagDescription.textContent =
        `Workflow graph with ${ids.length} step${ids.length === 1 ? '' : 's'} across ${levelNumbers.length} level${levelNumbers.length === 1 ? '' : 's'}.`;
    }

    const positions = new Map();
    const contentHeight = maxRows * nodeH + Math.max(0, maxRows - 1) * gapY;
    const startTop = (height - contentHeight) / 2;

    levelNumbers.forEach((level, colIndex) => {
      const column = levels.get(level);
      const colHeight = column.length * nodeH + Math.max(0, column.length - 1) * gapY;
      const colOffset = (contentHeight - colHeight) / 2;

      column.forEach((id, rowIndex) => {
        positions.set(id, {
          x: padX + colIndex * (nodeW + gapX),
          y: startTop + colOffset + rowIndex * (nodeH + gapY),
          level,
        });
      });
    });

    // Draw dependency edges first.
    for (const id of ids) {
      const step = stepById.get(id);
      const target = positions.get(id);
      const deps = Array.isArray(step.dependsOn) ? step.dependsOn.map(String) : [];
      if (!target) continue;

      for (const dep of deps) {
        const source = positions.get(dep);
        if (!source) continue;

        const depStatus = getStepStatus(dep);
        const edgeStroke = depStatus === 'completed'
          ? '#34d399'
          : depStatus === 'failed'
            ? '#fb7185'
            : '#64748b';
        const markerId = depStatus === 'completed'
          ? 'dag-arrow-completed'
          : depStatus === 'failed'
            ? 'dag-arrow-failed'
            : 'dag-arrow-default';

        const startX = source.x + nodeW;
        const startY = source.y + nodeH / 2;
        const endX = target.x - 2;
        const endY = target.y + nodeH / 2;

        let pathD;
        const levelSpan = target.level - source.level;
        if (levelSpan > 1 && Math.abs(startY - endY) < nodeH * 0.6) {
          // Arc skip-level edges smoothly above intermediate nodes.
          const arcY = Math.max(12, Math.min(startY, endY) - nodeH * 0.78);
          const ctrlX1 = startX + (endX - startX) * 0.28;
          const ctrlX2 = startX + (endX - startX) * 0.72;
          pathD = `M ${startX} ${startY} C ${ctrlX1} ${arcY}, ${ctrlX2} ${arcY}, ${endX} ${endY}`;
        } else {
          const curve = Math.max(26, (endX - startX) * 0.45);
          pathD = `M ${startX} ${startY} C ${startX + curve} ${startY}, ${endX - curve} ${endY}, ${endX} ${endY}`;
        }

        const path = svgEl('path', {
          d: pathD,
          class: `dag-edge edge-${depStatus}`,
          fill: 'none',
          stroke: edgeStroke,
          'stroke-width': depStatus === 'completed' ? 2 : 1.5,
          'marker-end': `url(#${markerId})`,
        });
        path.style.stroke = edgeStroke;
        refs.dagEdges.appendChild(path);
      }
    }

    // Draw step nodes by level.
    for (const id of ids) {
      const step = stepById.get(id);
      const pos = positions.get(id);
      if (!pos) continue;

      const status = getStepStatus(id);
      const palette = DAG_STATUS_COLORS[status] || DAG_STATUS_COLORS.pending;
      const record = getStepRecord(id);
      const agent = step.agent || record.agent || 'agent';
      const titleText = step.title || id;

      const group = svgEl('g', {
        class: `dag-node ${status} status-${status}`,
        'data-status': status,
        'data-step-id': id,
        transform: `translate(${pos.x} ${pos.y})`,
        tabindex: 0,
        role: 'button',
        'aria-label': `${titleText}, ${agent}, ${friendlyStatus(status)}`,
      });
      group.style.cursor = 'pointer';

      const tooltip = svgEl('title');
      tooltip.textContent = `${titleText} (${id}) · ${agent} · ${friendlyStatus(status)}`;
      group.appendChild(tooltip);

      const rect = svgEl('rect', {
        x: 0,
        y: 0,
        width: nodeW,
        height: nodeH,
        rx: 10,
        fill: palette.fill,
        stroke: palette.stroke,
        'stroke-width': status === 'running' ? 2.5 : 1.75,
      });
      group.appendChild(rect);

      // Status indicator dot
      group.appendChild(svgEl('circle', {
        cx: 15,
        cy: 16,
        r: 4,
        fill: palette.stroke,
      }));

      // Agent + ID top bar
      const metaTop = svgEl('text', {
        x: 26,
        y: 19,
        fill: palette.text,
        'font-size': 10,
        'font-weight': 700,
      });
      metaTop.textContent = `${agent.toUpperCase()} · ${id}`;
      group.appendChild(metaTop);

      // Step title lines
      const lines = wrapSvgLabel(titleText, 23, 2);
      const titleEl = svgEl('text', {
        x: 12,
        y: lines.length > 1 ? 37 : 43,
        fill: '#f1f5f9',
        'font-size': 12,
        'font-weight': 600,
      });
      lines.forEach((line, index) => {
        const tspan = svgEl('tspan', {
          x: 12,
          dy: index === 0 ? 0 : 14,
        });
        tspan.textContent = line;
        titleEl.appendChild(tspan);
      });
      group.appendChild(titleEl);

      // Footer status text
      const attempts = Number(record.attempts);
      const attemptLabel = Number.isFinite(attempts) && attempts > 1 ? ` · try ${attempts}` : '';
      const footer = svgEl('text', {
        x: 12,
        y: 66,
        fill: palette.text,
        'font-size': 10,
      });
      footer.textContent = `${friendlyStatus(status)}${attemptLabel}`;
      group.appendChild(footer);

      group.addEventListener('click', () => focusAgentOutput(id));
      group.addEventListener('keydown', (evt) => {
        if (evt.key === 'Enter' || evt.key === ' ') {
          evt.preventDefault();
          focusAgentOutput(id);
        }
      });

      refs.dagNodes.appendChild(group);
    }
  }

  function renderCheckpoint() {
    if (!refs.checkpointPanel || !refs.planEditor || !refs.approveButton) return;

    const awaiting = Boolean(
      state.run &&
      (state.checkpointWaiting || normaliseStatus(state.run.status) === 'waiting') &&
      !state.run.checkpointResolved
    );

    if (!awaiting) {
      refs.checkpointPanel.hidden = true;
      state.checkpointDirty = false;
      state.checkpointRunId = null;
      return;
    }

    refs.checkpointPanel.hidden = false;

    const steps = getPlanSteps();
    const baseline = JSON.stringify({ steps }, null, 2);
    const canonicalBaseline = stableStringify(steps);

    if (state.checkpointRunId !== state.runId || !state.checkpointDirty) {
      refs.planEditor.value = baseline;
      state.checkpointRunId = state.runId;
      state.checkpointBaselineSteps = canonicalBaseline;
      state.checkpointDirty = false;
      if (refs.checkpointMessage) {
        refs.checkpointMessage.textContent = 'Edit the plan if needed, then approve it to continue.';
        refs.checkpointMessage.classList.remove('error-message');
      }
    }
  }

  async function submitCheckpoint() {
    if (!state.runId || !refs.planEditor || !refs.approveButton || refs.approveButton.disabled) {
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(refs.planEditor.value);
    } catch (error) {
      if (refs.checkpointMessage) {
        refs.checkpointMessage.textContent = `Plan JSON is invalid: ${error.message}`;
        refs.checkpointMessage.classList.add('error-message');
      }
      return;
    }

    const editedSteps = Array.isArray(parsed)
      ? parsed
      : isObject(parsed) && Array.isArray(parsed.steps)
        ? parsed.steps
        : null;

    if (!editedSteps || editedSteps.length === 0) {
      if (refs.checkpointMessage) {
        refs.checkpointMessage.textContent = 'Plan JSON must contain a non-empty "steps" array.';
        refs.checkpointMessage.classList.add('error-message');
      }
      return;
    }

    const modified = stableStringify(editedSteps) !== state.checkpointBaselineSteps;
    const payload = modified
      ? { action: 'edit', steps: editedSteps }
      : { action: 'approve' };

    const button = refs.approveButton;
    const originalLabel = button.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = modified ? 'Saving & approving…' : 'Approving…';

    try {
      const updatedRun = await apiRequest(`/runs/${encodeURIComponent(state.runId)}/checkpoint`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      state.checkpointDirty = false;
      state.checkpointWaiting = false;
      if (isObject(updatedRun)) {
        state.run = { ...state.run, ...updatedRun };
      } else if (state.run) {
        state.run.checkpointResolved = true;
        if (modified) state.run.plan = { ...(state.run.plan || {}), steps: editedSteps };
      }

      if (refs.checkpointMessage) {
        refs.checkpointMessage.textContent = 'Plan approved. Continuing execution…';
        refs.checkpointMessage.classList.remove('error-message');
      }
      setRunStatusMessage(null);
      renderAll();
      queueRunRefresh(state.runId, 250);
    } catch (error) {
      if (refs.checkpointMessage) {
        refs.checkpointMessage.textContent = `Could not approve plan: ${error.message}`;
        refs.checkpointMessage.classList.add('error-message');
      }
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = originalLabel;
    }
  }

  function syncTraceFilterOptions() {
    const select = refs.traceFilter;
    if (!select || select.tagName !== 'SELECT') return;

    const current = select.value || 'all';
    const knownValues = new Set(DEFAULT_FILTER_OPTIONS.map((opt) => opt.value));
    const options = [...DEFAULT_FILTER_OPTIONS];

    for (const event of state.events) {
      const type = String(event.type || '').trim();
      if (type && !knownValues.has(type)) {
        knownValues.add(type);
        options.push({ value: type, label: type.replaceAll('_', ' ') });
      }
    }

    const existingValues = Array.from(select.options, (opt) => opt.value);
    const same =
      existingValues.length === options.length &&
      options.every((opt, index) => existingValues[index] === opt.value);

    if (!same) {
      select.replaceChildren();
      for (const opt of options) {
        const optionEl = document.createElement('option');
        optionEl.value = opt.value;
        optionEl.textContent = opt.label;
        select.appendChild(optionEl);
      }
      select.value = options.some((opt) => opt.value === current) ? current : 'all';
    }
  }

  function traceEventStatusClass(type) {
    const normalized = String(type || '').toLowerCase();
    if (['step_completed', 'run_completed', 'checkpoint_resolved'].includes(normalized)) {
      return 'completed';
    }
    if (['step_failed', 'run_failed'].includes(normalized)) {
      return 'failed';
    }
    if (['step_started', 'run_started', 'tool_called', 'step_retry'].includes(normalized)) {
      return 'running';
    }
    return '';
  }

  function formatEventSummary(event) {
    const parts = [];
    const stepId = eventStepId(event);

    if (event.title) parts.push(String(event.title));
    else if (stepId) parts.push(`Step ${stepId}`);
    if (event.agent) parts.push(String(event.agent));
    if (event.tool) parts.push(`tool: ${event.tool}`);

    const url = eventUrl(event);
    if (url) parts.push(url);

    if (isObject(event.result)) {
      const meta = [];
      if (event.result.status != null) meta.push(`HTTP ${event.result.status}`);
      if (event.result.title) meta.push(String(event.result.title));
      if (event.result.textLength != null) meta.push(`${event.result.textLength} chars`);
      if (meta.length) parts.push(meta.join(', '));
    }

    if (event.type === 'step_retry') {
      if (event.nextAttempt != null) parts.push(`retrying (#${event.nextAttempt})`);
      if (event.delayMs != null) parts.push(`wait ${event.delayMs}ms`);
    }

    if (event.type === 'checkpoint_resolved' && event.action) {
      parts.push(`action: ${event.action}`);
    }

    if (event.modelUsed) parts.push(`model: ${event.modelUsed}`);
    if (event.repaired) parts.push('repaired JSON');

    if (event.message) parts.push(String(event.message));

    if (event.error) {
      const errText = typeof event.error === 'string'
        ? event.error
        : (event.error.message || JSON.stringify(event.error));
      parts.push(`error: ${errText}`);
    }

    const summary = parts.join(' · ') || 'Event recorded';
    return summary.length > 340 ? `${summary.slice(0, 337)}…` : summary;
  }

  function renderTrace() {
    if (!refs.traceList) return;

    syncTraceFilterOptions();
    refs.traceList.replaceChildren();

    const filter = String(refs.traceFilter?.value || 'all').trim();
    const visible = state.events.filter((event) => {
      if (!filter || filter === 'all') return true;
      return String(event.type || '') === filter;
    });

    if (!visible.length) {
      const empty = document.createElement('li');
      empty.className = 'empty-state';
      empty.textContent = state.events.length
        ? 'No events match this filter.'
        : 'Events will appear here when a run starts.';
      refs.traceList.appendChild(empty);
      return;
    }

    for (const event of visible) {
      const type = String(event.type || 'message');
      const statusClass = traceEventStatusClass(type);

      const li = document.createElement('li');
      li.className = statusClass ? `trace-event ${statusClass}` : 'trace-event';
      li.dataset.type = type;

      const marker = document.createElement('span');
      marker.className = 'event-marker';
      marker.setAttribute('aria-hidden', 'true');

      const content = document.createElement('div');
      content.className = 'event-content';

      const meta = document.createElement('div');
      meta.className = 'event-meta';

      const typeBadge = document.createElement('span');
      typeBadge.className = 'event-type';
      typeBadge.textContent = type;

      const timeEl = document.createElement('time');
      timeEl.textContent = formatTime(event.ts || event.timestamp);
      if (event.ts || event.timestamp) {
        timeEl.dateTime = String(event.ts || event.timestamp);
      }

      meta.append(typeBadge, timeEl);

      const message = document.createElement('div');
      message.className = 'event-message';
      message.textContent = formatEventSummary(event);

      content.append(meta, message);
      li.append(marker, content);
      refs.traceList.appendChild(li);
    }
  }

  function collectOrderedOutputRecords() {
    const rawSteps = state.run?.steps;
    if (!rawSteps) return [];

    const stepMap = new Map();
    if (Array.isArray(rawSteps)) {
      rawSteps.forEach((record, index) => {
        if (isObject(record)) stepMap.set(String(record.id ?? `step-${index + 1}`), record);
      });
    } else if (isObject(rawSteps)) {
      for (const [id, record] of Object.entries(rawSteps)) {
        if (isObject(record)) stepMap.set(String(id), record);
      }
    }

    const planSteps = getPlanSteps();
    const planById = new Map();
    const orderedIds = [];

    if (stepMap.has('plan')) orderedIds.push('plan');

    for (const step of planSteps) {
      if (!isObject(step) || step.id == null) continue;
      const id = String(step.id);
      planById.set(id, step);
      if (stepMap.has(id) && !orderedIds.includes(id)) orderedIds.push(id);
    }

    for (const id of stepMap.keys()) {
      if (!orderedIds.includes(id)) orderedIds.push(id);
    }

    return orderedIds
      .map((id) => ({
        id,
        record: stepMap.get(id) || {},
        plan: planById.get(id) || {},
      }))
      .filter(({ record }) => (
        record.output !== undefined && record.output !== null
          || Boolean(record.error)
          || normaliseStatus(record.status) === 'failed'
      ));
  }

  function renderAgentOutputs() {
    if (!refs.agentOutputs) return;

    for (const details of refs.agentOutputs.querySelectorAll('details[data-output-id]')) {
      const id = details.dataset.outputId;
      if (!id) continue;
      if (details.open) state.openOutputs.add(id);
      else state.openOutputs.delete(id);
    }

    refs.agentOutputs.replaceChildren();
    const records = collectOrderedOutputRecords();

    if (!records.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'Agent results will appear here as steps complete.';
      refs.agentOutputs.appendChild(empty);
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

      const agent = plan.agent || record.agent || (id === 'plan' ? 'planner' : 'agent');
      const title = plan.title || record.title || (id === 'plan' ? 'Create execution plan' : id);
      const status = normaliseStatus(record.status || 'completed');
      const attempts = Number(record.attempts);
      const attemptText = Number.isFinite(attempts) && attempts > 1 ? ` · ${attempts} attempts` : '';

      const summary = document.createElement('summary');
      summary.textContent = `${agent} · ${title} (${id}) · ${friendlyStatus(status)}${attemptText}`;
      details.appendChild(summary);

      const findings = record.output && Array.isArray(record.output.findings)
        ? record.output.findings
        : null;
      if (findings) {
        const verified = findings.filter((f) => f && f.evidenceVerified === true).length;
        const note = document.createElement('p');
        note.className = 'muted';
        note.textContent = `${findings.length} findings · ${verified} span-verified (evidence quote machine-checked against fetched page text)`;
        details.appendChild(note);
      }

      const payload = record.output !== undefined && record.output !== null
        ? record.output
        : { error: record.error || 'Step failed' };

      const pre = document.createElement('pre');
      pre.className = 'json-output';
      try {
        pre.textContent = typeof payload === 'string'
          ? payload
          : JSON.stringify(payload, null, 2);
      } catch {
        pre.textContent = String(payload);
      }
      details.appendChild(pre);

      refs.agentOutputs.appendChild(details);
    }
  }

  function appendInlineMarkdown(parent, text) {
    const source = String(text ?? '');
    const pattern = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*)/g;
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(source.slice(lastIndex, match.index)));
      }

      if (match[2] && match[3]) {
        const href = safeHttpUrl(match[3]);
        if (href) {
          const link = document.createElement('a');
          link.href = href;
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
        const em = document.createElement('em');
        em.textContent = match[6];
        parent.appendChild(em);
      }

      lastIndex = pattern.lastIndex;
    }

    if (lastIndex < source.length) {
      parent.appendChild(document.createTextNode(source.slice(lastIndex)));
    }
  }

  function renderSafeMarkdown(parent, markdown) {
    const lines = String(markdown || '').split(/\r?\n/);
    let paragraph = [];
    let list = null;
    let inFence = false;
    let fenceLines = [];

    const flushParagraph = () => {
      if (!paragraph.length) return;
      const p = document.createElement('p');
      appendInlineMarkdown(p, paragraph.join(' '));
      parent.appendChild(p);
      paragraph = [];
    };

    const flushList = () => {
      if (!list) return;
      parent.appendChild(list);
      list = null;
    };

    const flushFence = () => {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = fenceLines.join('\n');
      pre.appendChild(code);
      parent.appendChild(pre);
      fenceLines = [];
    };

    for (const line of lines) {
      if (/^\s*```/.test(line)) {
        flushParagraph();
        flushList();
        if (inFence) {
          flushFence();
          inFence = false;
        } else {
          inFence = true;
        }
        continue;
      }

      if (inFence) {
        fenceLines.push(line);
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        flushParagraph();
        flushList();
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        flushParagraph();
        flushList();
        const level = Math.min(4, headingMatch[1].length + 2);
        const heading = document.createElement(`h${level}`);
        if (headingMatch[1].length === 1) heading.className = 'briefing-title';
        appendInlineMarkdown(heading, headingMatch[2]);
        parent.appendChild(heading);
        continue;
      }

      const listMatch = trimmed.match(/^[-*+]\s+(.+)$/);
      if (listMatch) {
        flushParagraph();
        if (!list) list = document.createElement('ul');
        const li = document.createElement('li');
        appendInlineMarkdown(li, listMatch[1]);
        list.appendChild(li);
        continue;
      }

      flushList();
      paragraph.push(trimmed);
    }

    if (inFence) flushFence();
    flushParagraph();
    flushList();
  }

  function findBriefingData() {
    if (isObject(state.run?.result) && Object.keys(state.run.result).length > 0) {
      return state.run.result;
    }

    const steps = state.run?.steps;
    if (!isObject(steps)) return null;

    const planSteps = getPlanSteps();
    const findAgentOutput = (agentName) => {
      for (let i = planSteps.length - 1; i >= 0; i -= 1) {
        const step = planSteps[i];
        if (step?.agent !== agentName) continue;
        const record = steps[step.id];
        if (isObject(record?.output)) return record.output;
      }
      return null;
    };

    const writer = findAgentOutput('writer');
    const formatter = findAgentOutput('formatter');
    if (writer || formatter) {
      return { ...(writer || {}), ...(formatter || {}) };
    }
    return null;
  }

  function findCriticVerdicts() {
    const verdicts = [];
    const seen = new Set();

    const addVerdicts = (list) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!isObject(item) || typeof item.point !== 'string') continue;
        const legacy = { supported: 'supported_by_cited_evidence', weak: 'partially_supported' };
        const normalized = legacy[item.status] || item.status;
        const status = [
          'supported_by_cited_evidence',
          'partially_supported',
          'unsupported',
          'contradicted',
        ].includes(normalized)
          ? normalized
          : 'unsupported';
        const point = item.point.trim();
        const reason = typeof item.reason === 'string' ? item.reason.trim() : '';
        if (!point) continue;

        const key = `${status}|${point.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        verdicts.push({
          point,
          status,
          reason,
          entailmentScore: typeof item.entailmentScore === 'number' ? item.entailmentScore : null,
          spanMatch: typeof item.spanMatch === 'boolean' ? item.spanMatch : null,
          blindLabel: typeof item.blindLabel === 'string' ? item.blindLabel : null,
          evidenceSpans: Array.isArray(item.evidenceSpans)
            ? item.evidenceSpans.filter((s) => typeof s === 'string' && s.trim())
            : [],
          falsifications: Array.isArray(item.falsifications) ? item.falsifications : [],
        });
      }
    };

    if (isObject(state.run?.result)) {
      addVerdicts(state.run.result.verdicts);
    }

    const steps = state.run?.steps;
    if (isObject(steps)) {
      const planSteps = getPlanSteps();
      for (const step of planSteps) {
        if (step?.agent === 'critic' && isObject(steps[step.id]?.output)) {
          addVerdicts(steps[step.id].output.verdicts);
        }
      }
      for (const record of Object.values(steps)) {
        if (isObject(record?.output) && Array.isArray(record.output.verdicts)) {
          addVerdicts(record.output.verdicts);
        }
      }
    }

    return verdicts;
  }

  function renderCitationsList(citations) {
    const validCitations = Array.isArray(citations)
      ? citations.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
    if (!validCitations.length) return null;

    const wrapper = document.createElement('div');
    wrapper.className = 'citations';

    for (const citation of validCitations) {
      const href = safeHttpUrl(citation);
      if (href) {
        const link = document.createElement('a');
        link.className = 'citation';
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = citation;
        link.title = citation;
        wrapper.appendChild(link);
      } else {
        const chip = document.createElement('span');
        chip.className = 'citation';
        chip.textContent = citation;
        chip.title = citation;
        wrapper.appendChild(chip);
      }
    }

    return wrapper;
  }

  function renderBriefing() {
    if (!refs.briefingContent) return;
    refs.briefingContent.replaceChildren();

    const briefing = findBriefingData();
    if (!briefing) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = state.runId
        ? 'The completed briefing will appear here once the writer finishes.'
        : 'The completed briefing will appear here.';
      refs.briefingContent.appendChild(empty);
      return;
    }

    const hasStructured = Boolean(
      briefing.title || briefing.summary || (Array.isArray(briefing.sections) && briefing.sections.length)
    );

    if (hasStructured) {
      if (briefing.title) {
        const title = document.createElement('h3');
        title.className = 'briefing-title';
        title.textContent = String(briefing.title);
        refs.briefingContent.appendChild(title);
      }

      if (briefing.summary) {
        const summary = document.createElement('p');
        appendInlineMarkdown(summary, String(briefing.summary));
        refs.briefingContent.appendChild(summary);
      }

      if (Array.isArray(briefing.sections)) {
        for (const section of briefing.sections) {
          if (!isObject(section)) continue;
          const block = document.createElement('article');
          block.className = 'briefing-section';

          if (section.heading) {
            const h4 = document.createElement('h4');
            h4.textContent = String(section.heading);
            block.appendChild(h4);
          }

          if (section.body) {
            const paragraphs = String(section.body).split(/\n\s*\n/);
            for (const part of paragraphs) {
              const trimmed = part.trim();
              if (!trimmed) continue;
              const p = document.createElement('p');
              appendInlineMarkdown(p, trimmed);
              block.appendChild(p);
            }
          }

          const citationsEl = renderCitationsList(section.citations);
          if (citationsEl) block.appendChild(citationsEl);

          refs.briefingContent.appendChild(block);
        }
      }

      if (Array.isArray(briefing.sourcesFreshness) && briefing.sourcesFreshness.length > 0) {
        const freshBlock = document.createElement('div');
        freshBlock.className = 'briefing-section';
        const freshHeading = document.createElement('h3');
        freshHeading.textContent = 'Source freshness (capture time + archive hash)';
        freshBlock.appendChild(freshHeading);
        const freshNote = document.createElement('p');
        freshNote.className = 'muted';
        freshNote.textContent = 'Supported means the cited span literally entails the claim in the captured snapshot below — check the capture time before treating it as current truth. Fresh = captured <24h ago.';
        freshBlock.appendChild(freshNote);
        const freshList = document.createElement('ul');
        for (const sf of briefing.sourcesFreshness) {
          const li = document.createElement('li');
          li.textContent = `${sf.url} — ${freshnessText(sf)}`;
          freshList.appendChild(li);
        }
        freshBlock.appendChild(freshList);
        refs.briefingContent.appendChild(freshBlock);
      }

      if (Array.isArray(briefing.openQuestions) && briefing.openQuestions.length > 0) {
        const questionsBlock = document.createElement('div');
        questionsBlock.className = 'briefing-section';

        const h4 = document.createElement('h4');
        h4.textContent = 'Open questions';
        questionsBlock.appendChild(h4);

        const list = document.createElement('ul');
        for (const question of briefing.openQuestions) {
          const text = String(question || '').trim();
          if (!text) continue;
          const li = document.createElement('li');
          appendInlineMarkdown(li, text);
          list.appendChild(li);
        }
        questionsBlock.appendChild(list);
        refs.briefingContent.appendChild(questionsBlock);
      }

      if (typeof briefing.markdown === 'string' && briefing.markdown.trim()) {
        const rawDetails = document.createElement('details');
        rawDetails.className = 'agent-output';
        const rawSummary = document.createElement('summary');
        rawSummary.textContent = 'Formatted Markdown';
        const pre = document.createElement('pre');
        pre.className = 'json-output';
        pre.textContent = briefing.markdown.trim();
        rawDetails.append(rawSummary, pre);
        refs.briefingContent.appendChild(rawDetails);
      }
      return;
    }

    if (typeof briefing.markdown === 'string' && briefing.markdown.trim()) {
      renderSafeMarkdown(refs.briefingContent, briefing.markdown);
      return;
    }

    const fallbackPre = document.createElement('pre');
    fallbackPre.className = 'json-output';
    fallbackPre.textContent = JSON.stringify(briefing, null, 2);
    refs.briefingContent.appendChild(fallbackPre);
  }

  function renderCriticFlags() {
    if (!refs.criticFlags) return;
    refs.criticFlags.replaceChildren();

    const verdicts = findCriticVerdicts();
    if (!verdicts.length) return;

    const section = document.createElement('div');
    section.className = 'briefing-section';

    const counts = {
      supported_by_cited_evidence: 0,
      partially_supported: 0,
      unsupported: 0,
      contradicted: 0,
    };
    for (const verdict of verdicts) {
      if (counts[verdict.status] !== undefined) counts[verdict.status] += 1;
    }

    const heading = document.createElement('h3');
    heading.textContent =
      `Evidence audit (CLBE-SF) — ${counts.supported_by_cited_evidence} supported by cited evidence · ${counts.partially_supported} partially supported · ${counts.unsupported} unsupported · ${counts.contradicted} contradicted`;
    section.appendChild(heading);

    const semantics = document.createElement('p');
    semantics.className = 'muted';
    semantics.textContent =
      'Each claim is blind-checked against its cited evidence span only (the verifier never sees the writer framing), then a falsification hop searches the fetched corpus for contradicting spans. Supported by cited evidence means the cited span literally entails the claim — it is not an independent fact-check of the source itself. Expand a claim to inspect its evidence.';
    section.appendChild(semantics);

    const list = document.createElement('ul');
    list.style.listStyle = 'none';
    list.style.padding = '0';
    list.style.margin = '0';
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '10px';

    for (const verdict of verdicts) {
      const item = document.createElement('li');
      item.style.display = 'flex';
      item.style.flexDirection = 'column';
      item.style.gap = '4px';

      const header = document.createElement('div');
      header.style.display = 'flex';
      header.style.alignItems = 'center';
      header.style.gap = '8px';
      header.style.flexWrap = 'wrap';

      const badge = document.createElement('span');
      badge.className = `critic-flag ${verdict.status}`;
      badge.textContent = verdict.status.replace(/_/g, ' ');

      const pointEl = document.createElement('span');
      pointEl.textContent = verdict.point;

      header.append(badge, pointEl);
      if (typeof verdict.entailmentScore === 'number') {
        const scoreEl = document.createElement('span');
        scoreEl.className = 'muted';
        scoreEl.style.fontSize = '12px';
        scoreEl.textContent = `entailment ${verdict.entailmentScore.toFixed(2)}`;
        header.appendChild(scoreEl);
      }
      item.appendChild(header);

      if (verdict.reason) {
        const reasonEl = document.createElement('p');
        reasonEl.className = 'muted';
        reasonEl.style.margin = '0';
        reasonEl.style.fontSize = '12px';
        reasonEl.textContent = verdict.reason;
        item.appendChild(reasonEl);
      }

      const spans = Array.isArray(verdict.evidenceSpans) ? verdict.evidenceSpans : [];
      const falsifications = Array.isArray(verdict.falsifications) ? verdict.falsifications : [];
      if (spans.length || falsifications.length) {
        const details = document.createElement('details');
        details.className = 'evidence-inspector';
        const summary = document.createElement('summary');
        summary.textContent = 'Inspect evidence (CLBE-SF)';
        details.appendChild(summary);
        const meta = document.createElement('p');
        meta.className = 'muted';
        meta.style.fontSize = '12px';
        const bits = [];
        if (verdict.spanMatch === true) bits.push('span: verbatim match in fetched page');
        if (verdict.spanMatch === false) bits.push('span: NOT found verbatim');
        if (verdict.blindLabel) bits.push(`blind verifier: ${verdict.blindLabel}`);
        // Freshness: entailment is judged against the captured snapshot,
        // so show its age + archive hash next to the verdict.
        if (Array.isArray(verdict.sourceFreshness)) {
          for (const sf of verdict.sourceFreshness) {
            const label = freshnessText(sf);
            if (label) bits.push(`source ${label}`);
          }
        }
        meta.textContent = bits.join(' · ');
        if (bits.length) details.appendChild(meta);
        for (const span of spans) {
          const quote = document.createElement('blockquote');
          quote.className = 'evidence-span';
          quote.textContent = span;
          details.appendChild(quote);
        }
        for (const hit of falsifications) {
          const warn = document.createElement('p');
          warn.className = 'falsification-hit';
          warn.textContent = `Contradicting span (${hit.reason || 'conflict'}): ${hit.sentence || ''}`;
          details.appendChild(warn);
        }
        item.appendChild(details);
      }

      list.appendChild(item);
    }

    section.appendChild(list);
    refs.criticFlags.appendChild(section);
  }

  function renderCostMeter() {
    const usage = isObject(state.run?.usage) ? state.run.usage : {};
    if (refs.promptTokens) {
      refs.promptTokens.textContent = formatTokenCount(usage.promptTokens);
    }
    if (refs.completionTokens) {
      refs.completionTokens.textContent = formatTokenCount(usage.completionTokens);
    }
    if (refs.costUsd) {
      refs.costUsd.textContent = formatUsd(usage.costUsd);
    }
  }

  function renderAll() {
    renderRunStatus();
    renderDag();
    renderCheckpoint();
    renderTrace();
    renderAgentOutputs();
    renderBriefing();
    renderCriticFlags();
    renderCostMeter();
  }

  function bindEvents() {
    const exampleButton = document.getElementById('example-button');
    if (exampleButton) {
      exampleButton.addEventListener('click', () => {
        if (refs.goal) refs.goal.value = 'Audit Cloudflare as a vendor: extract pricing, SLA, security and data-handling claims from its public pages, flag contradictions and unsupported claims, and produce a diligence briefing.';
        if (refs.sources) refs.sources.value = 'https://www.cloudflare.com/plans/\nhttps://www.cloudflare.com/trust-hub/\nhttps://www.cloudflarestatus.com/';
        if (refs.workflow) refs.workflow.value = 'vendor_diligence';
        if (refs.goal) refs.goal.focus();
      });
    }

    if (refs.form) {
      refs.form.addEventListener('submit', (event) => {
        event.preventDefault();
        startRun();
      });
    }

    if (refs.approveButton) {
      refs.approveButton.addEventListener('click', () => {
        submitCheckpoint();
      });
    }

    if (refs.planEditor) {
      refs.planEditor.addEventListener('input', () => {
        state.checkpointDirty = true;
      });
    }

    if (refs.traceFilter) {
      refs.traceFilter.addEventListener('change', () => {
        renderTrace();
      });
    }

    window.addEventListener('beforeunload', () => {
      closeEventStream();
      if (state.healthTimer) clearInterval(state.healthTimer);
    });
  }


  async function loadBenchmark() {
    const host = document.getElementById('benchmark-content');
    if (!host) return;
    try {
      const response = await fetch('/api/benchmark');
      const data = await response.json();
      host.replaceChildren();
      if (!data || data.available === false || !data.summary) {
        const p = document.createElement('p');
        p.className = 'empty-state';
        p.textContent = 'Benchmark results are published with the submission (bench/results.json in the repo).';
        host.appendChild(p);
        return;
      }
      const intro = document.createElement('p');
      intro.className = 'muted';
      intro.textContent = data.method || '';
      host.appendChild(intro);
      const table = document.createElement('table');
      table.className = 'benchmark-table';
      const head = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const label of ['Metric', 'Conductor (CLBE-SF)', 'Single-prompt baseline']) {
        const th = document.createElement('th');
        th.textContent = label;
        headRow.appendChild(th);
      }
      head.appendChild(headRow);
      table.appendChild(head);
      const body = document.createElement('tbody');
      for (const row of data.summary.rows || []) {
        const tr = document.createElement('tr');
        for (const value of [row.metric, row.conductor, row.baseline]) {
          const td = document.createElement('td');
          td.textContent = String(value ?? '');
          tr.appendChild(td);
        }
        body.appendChild(tr);
      }
      table.appendChild(body);
      host.appendChild(table);
      if (data.summary.note) {
        const note = document.createElement('p');
        note.className = 'muted';
        note.textContent = data.summary.note;
        host.appendChild(note);
      }
      // Caveats + run estimate (r4): judges and first-time users see
      // the trade-offs where the numbers are, not only in the repo.
      const caveat = document.createElement('p');
      caveat.className = 'muted';
      const agree = data.labelerAgreement
        ? `Blind labeler agreement ${data.labelerAgreement.agreements}/${data.labelerAgreement.pairs} (${(data.labelerAgreement.rate * 100).toFixed(1)}%). `
        : '';
      caveat.textContent = `${agree}Per-task breakdown, Wilson 95% CIs, significance tests, disagreement inventory and labeler disclosure: bench/BENCHMARK.md in the repo. Conductor trades latency for auditability — it asserts fewer claims and proves each one.`;
      host.appendChild(caveat);
      const estimate = document.getElementById('run-estimate');
      if (estimate && data.conductor) {
        const mins = Math.max(1, Math.round((data.conductor.medianLatencySec || 0) / 60));
        const tokens = data.conductor.medianTokens ? `~${Math.round(data.conductor.medianTokens / 1000)}k tokens` : '';
        const cost = data.conductor.medianCostUsd ? `~$${Number(data.conductor.medianCostUsd).toFixed(2)}` : '';
        estimate.textContent = `Typical flagship audit on the hosted models: ~${mins} min${tokens ? `, ${tokens}` : ''}${cost ? `, ${cost}` : ''} (benchmark medians). To see results instantly, replay a completed run from Run history.`;
      }
    } catch {
      host.replaceChildren();
      const p = document.createElement('p');
      p.className = 'empty-state';
      p.textContent = 'Benchmark results unavailable.';
      host.appendChild(p);
    }
  }

  async function init() {
    bindEvents();
    renderAll();
    loadBenchmark();

    await Promise.all([
      refreshHealth(),
      refreshModels(),
      loadHistory(),
    ]);

    state.healthTimer = setInterval(refreshHealth, HEALTH_POLL_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
