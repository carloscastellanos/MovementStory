import OpenAI from 'openai';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const THEME_MAX_LENGTH = 180;
const FRAGMENT_COUNT = 10;

const storySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: {
      type: 'string',
      description: 'A short, evocative title for the story.',
    },
    fragments: {
      type: 'array',
      minItems: FRAGMENT_COUNT,
      maxItems: FRAGMENT_COUNT,
      items: {
        type: 'string',
        description: 'One compact story fragment, ideally one or two sentences.',
      },
    },
  },
  required: ['title', 'fragments'],
} as const;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST to create a story.' });
  }

  if (!process.env.OPENROUTER_API_KEY) {
    return res.status(500).json({ error: 'The story generator is not configured yet.' });
  }

  const rawTheme = req.body?.theme;
  if (typeof rawTheme !== 'string') {
    return res.status(400).json({ error: 'Please provide a story theme.' });
  }

  const theme = rawTheme.trim().slice(0, THEME_MAX_LENGTH);
  if (!theme) {
    return res.status(400).json({ error: 'Please provide a story theme.' });
  }

  try {
    const openai = new OpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      baseURL: 'https://openrouter.ai/api/v1',
      defaultHeaders: {
        ...(process.env.OPENROUTER_SITE_URL
          ? { 'HTTP-Referer': process.env.OPENROUTER_SITE_URL }
          : {}),
        'X-OpenRouter-Title': 'Something Moves',
      },
    });
    const response = await openai.responses.create({
      model: process.env.OPENROUTER_MODEL || 'openai/gpt-5.4-mini',
      max_output_tokens: 900,
      instructions: [
        'You are a poetic storyteller writing for an interactive public art installation.',
        'Create one coherent micro-story inspired by the theme supplied by the visitor.',
        `Return exactly ${FRAGMENT_COUNT} fragments in narrative order.`,
        'Each fragment should contain one or two short sentences and be readable on a large screen.',
        'Build a clear arc: invitation, discovery, complication, transformation, and a resonant ending.',
        'Use vivid, sensory, emotionally suggestive language without becoming obscure or melodramatic.',
        'Avoid numbering the fragments, stage directions, references to cameras, and instructions to the visitor.',
        'Make every fragment satisfying on its own while allowing the fragments to accumulate into a larger story.',
      ].join(' '),
      input: `Write a movement-revealed story based on this theme: ${theme}`,
      text: {
        format: {
          type: 'json_schema',
          name: 'movement_poem',
          strict: true,
          schema: storySchema,
        },
      },
    });

    if (response.status !== 'completed' || !response.output_text) {
      throw new Error('The model response was incomplete or empty.');
    }

    const parsed = JSON.parse(response.output_text) as {
      title?: unknown;
      fragments?: unknown;
    };

    if (
      typeof parsed.title !== 'string' ||
      !Array.isArray(parsed.fragments) ||
      parsed.fragments.length !== FRAGMENT_COUNT ||
      !parsed.fragments.every((fragment) => typeof fragment === 'string' && fragment.trim().length > 0)
    ) {
      throw new Error('The generated story did not match the expected format.');
    }

    return res.status(200).json({
      title: parsed.title.trim(),
      fragments: parsed.fragments.map((fragment) => fragment.trim()),
    });
  } catch (error) {
    console.error('Story generation failed:', error);
    return res.status(502).json({ error: 'The story could not be created. Please try again.' });
  }
}
