import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config";
import type { BriefingInput } from "../enrichment/types";
import { perMeetingCardPrompt, dailyNarrativePrompt } from "./prompt-templates";

const MODEL = "claude-sonnet-4-6";

export interface BriefingOutput {
  date: string;
  eventCount: number;
  cards: string[];       // One per event, same order as input.events
  narrative: string;     // Full daily briefing text
  hasFlags: boolean;
}

/**
 * Generate the full daily briefing using Claude.
 *
 * Step 1: Generate a prep card for each event (parallel — independent).
 * Step 2: Feed all cards + metadata into the daily narrative prompt.
 *
 * Both steps use claude-sonnet-4-6. Cards are short (~150 tokens each);
 * the narrative is one pass over all cards.
 */
export async function generateBriefing(
  input: BriefingInput
): Promise<BriefingOutput> {
  const client = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });

  let cards: string[];

  if (input.events.length === 0) {
    cards = [];
  } else {
    // Generate all prep cards in parallel
    cards = await Promise.all(
      input.events.map((event) => generateCard(client, event, input))
    );
  }

  const narrative = await generateNarrative(client, input, cards);

  const hasFlags =
    input.backToBackPairs.length > 0 ||
    input.events.some((e) => e.staleness.isStale);

  return {
    date: input.date,
    eventCount: input.events.length,
    cards,
    narrative,
    hasFlags,
  };
}

async function generateCard(
  client: Anthropic,
  event: import("../enrichment/types").EnrichedEvent,
  input: BriefingInput
): Promise<string> {
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 400,
    messages: [
      {
        role: "user",
        content: perMeetingCardPrompt(event),
      },
    ],
  });

  return extractText(response);
}

async function generateNarrative(
  client: Anthropic,
  input: BriefingInput,
  cards: string[]
): Promise<string> {
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 1200,
    messages: [
      {
        role: "user",
        content: dailyNarrativePrompt(input, cards),
      },
    ],
  });

  return extractText(response);
}

function extractText(response: Anthropic.Message): string {
  const block = response.content[0];
  if (!block || block.type !== "text") {
    throw new Error("Claude returned an unexpected response format");
  }
  return block.text.trim();
}
