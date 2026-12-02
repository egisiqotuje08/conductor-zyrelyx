'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const structured = require('../llm/structured');
const { evaluate } = require('../tools/calculator');
const { isPrivateIp, assertPublicUrl } = require('../tools/fetch_url');
const RouterModule = require('../llm/router');
const SchedulerModule = require('../engine/scheduler');
const EventBusModule = require('../engine/events');
const RunStoreModule = require('../store/runs');
const { AGENTS } = require('../agents/definitions');
const { buildPrompt } = require('../agents/prompts');

const Router = RouterModule.Router || RouterModule;
const Scheduler = SchedulerModule.Scheduler || SchedulerModule;
const EventBus = EventBusModule.EventBus || EventBusModule;
const RunStore = RunStoreModule.RunStore || RunStoreModule;

test('structured extraction and validation accept valid values and reject invalid ones', () => {
  const schema = {
    type: 'object',
    required: ['name', 'count'],
    properties: {
      name: { type: 'string', minLength: 1 },
      count: { type: 'number' },
    },
  };

  const extracted = structured.extractJson(
    'Result:\n
