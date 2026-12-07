'use strict';

const AGENTS = {
  planner: {
    // Lane-B: with sources supplied, the runner builds this exact DAG
    // deterministically (buildDeterministicPlan) and skips the planner
    // LLM call; the LLM planner remains for source-less runs or
    // CONDUCTOR_PLANNER_MODE=llm. Fast tier is sufficient there: the
    // DAG shape is templated and the scheduler deterministically
    // normalizes the plan before execution.
    tier: 'fast',
    // Completion cap (override: CONDUCTOR_MAX_TOKENS_<AGENT>). R6.2:
    // caps sized from R6 truncation data — reasoning tokens count
    // against max_tokens, and the R6 caps (researcher 2400) truncated
    // findings JSON into repair/retry storms (73/83 retries).
    maxTokens: 2000,
    critical: true,
    description: 'Creates a dependency-aware plan of research and writing steps.',
    schema: {
      type: 'object',
      required: ['steps'],
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'agent', 'title', 'dependsOn'],
            properties: {
              id: { type: 'string' },
              agent: {
                type: 'string',
                enum: ['researcher', 'analyst', 'critic', 'writer', 'formatter'],
              },
              title: { type: 'string' },
              dependsOn: {
                type: 'array',
                items: { type: 'string' },
              },
              input: { type: 'object' },
            },
          },
        },
      },
    },
  },

  researcher: {
    tier: 'strong',
    // Completion cap (override: CONDUCTOR_MAX_TOKENS_<AGENT>). R6.2:
    // 12000 — 8 findings JSON is ~900 tokens, but MiniMax-M3 reasoning
    // shares the budget; smoke r62c completions reached 9.6k/call, so
    // a 9000 ceiling still truncated into cap escalations that resend
    // the full prompt and double-count tokens. The initial ceiling
    // sits at the escalation ceiling (12000) so the first generation
    // fits; the cap is a ceiling, not a target.
    maxTokens: 12000,
    tools: ['fetch_url'],
    description: 'Extracts relevant findings grounded in fetched source text.',
    schema: {
      type: 'object',
      required: ['findings'],
      properties: {
        findings: {
          type: 'array',
          // minItems 0 (r3.1e): an empty extraction is a valid outcome
          // for a thin page slice; forcing >=1 made the structured
          // router burn repair loops (and tier fallbacks) whenever the
          // model returned no findings, timing out whole sources.
          // Coverage-diff + gap-research handle thin sources instead.
          minItems: 0,
          items: {
            type: 'object',
            required: ['claim', 'sourceUrl', 'evidence'],
            properties: {
              claim: { type: 'string' },
              sourceUrl: { type: 'string' },
              evidence: { type: 'string' },
            },
          },
        },
      },
    },
  },

  analyst: {
    tier: 'fast',
    // Completion cap (override: CONDUCTOR_MAX_TOKENS_<AGENT>). R6.2:
    // 12000 — R6 analyst completions sat exactly at the 2400 cap
    // (median 2398); smoke generations reached 4.2-14.8k with
    // escalation resends below this ceiling.
    maxTokens: 12000,
    description: 'Synthesizes research into key points, tensions, and gaps.',
    schema: {
      type: 'object',
      required: ['keyPoints', 'tensions', 'gaps'],
      properties: {
        keyPoints: {
          type: 'array',
          items: {
            type: 'object',
            required: ['point', 'support'],
            properties: {
              point: { type: 'string' },
              support: {
                type: 'array',
                items: { type: 'string' },
              },
            },
          },
        },
        tensions: {
          type: 'array',
          items: { type: 'string' },
        },
        gaps: {
          type: 'array',
          items: { type: 'string' },
        },
      },
    },
  },

  critic: {
    // Lane-B: the runner builds the verdict skeleton deterministically
    // (one verdict per ledger point, fail-closed placeholder status)
    // and CLBE-SF (deterministic + tiered blind entailment +
    // falsification) assigns every final status — the LLM critic only
    // echoed points whose statuses were overwritten anyway. LLM critic
    // remains opt-in via CONDUCTOR_CRITIC_MODE=llm (fast tier).
    tier: 'fast',
    // Completion cap (override: CONDUCTOR_MAX_TOKENS_<AGENT>).
    maxTokens: 4000,
    description: 'Blind-checks each claim against its cited evidence span only (CLBE-SF) and labels entailment with explicit semantics.',
    schema: {
      type: 'object',
      required: ['verdicts'],
      properties: {
        verdicts: {
          type: 'array',
          items: {
            type: 'object',
            required: ['point', 'status', 'reason'],
            properties: {
              point: { type: 'string' },
              status: {
                type: 'string',
                enum: [
                  'supported_by_cited_evidence',
                  'partially_supported',
                  'unsupported',
                  'contradicted',
                ],
              },
              reason: { type: 'string' },
              entailmentScore: { type: 'number' },
              evidenceSpans: {
                type: 'array',
                items: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },

  writer: {
    tier: 'strong',
    // Completion cap (override: CONDUCTOR_MAX_TOKENS_<AGENT>). R6.2:
    // 10000 — R6 writer median completion was 4000; smoke r62c writer
    // completions reached 8.6k, truncating at 6000 into
    // prompt-resending escalations (tokens counted per generation).
    maxTokens: 10000,
    critical: true,
    description: 'Writes a sourced briefing from the research and analysis.',
    schema: {
      type: 'object',
      required: ['title', 'summary', 'sections', 'openQuestions'],
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        sections: {
          type: 'array',
          items: {
            type: 'object',
            required: ['heading', 'body', 'citations'],
            properties: {
              heading: { type: 'string' },
              body: { type: 'string' },
              citations: {
                type: 'array',
                items: { type: 'string' },
              },
            },
          },
        },
        openQuestions: {
          type: 'array',
          items: { type: 'string' },
        },
      },
    },
  },

  formatter: {
    // Lane-B: deterministic Markdown rendering (writer sections +
    // claim confidence ledger) by default; LLM formatter opt-in via
    // CONDUCTOR_FORMATTER_MODE=llm.
    tier: 'fast',
    // Completion cap (override: CONDUCTOR_MAX_TOKENS_<AGENT>).
    maxTokens: 3000,
    description: 'Formats the completed briefing as Markdown.',
    schema: {
      type: 'object',
      required: ['markdown'],
      properties: {
        markdown: { type: 'string' },
      },
    },
  },
};

module.exports = { AGENTS };
