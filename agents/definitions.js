'use strict';

const AGENTS = {
  planner: {
    // Fast tier is sufficient: the DAG shape is templated and the
    // scheduler deterministically normalizes the plan (one researcher
    // per source + canonical chain) before execution.
    tier: 'fast',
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
    // Fast tier: the critic mainly echoes points with their evidence
    // spans; CLBE-SF (deterministic + blind entailment + falsification)
    // re-audits every verdict and makes the final status decision.
    tier: 'fast',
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
    tier: 'fast',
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
