import { logger } from "#src/logger.js";
import type { StepHandler } from "#src/pipeline.js";
import { executeWebhook } from "#src/modules/discord/index.js";
import type { Embed } from "#src/modules/discord/index.js";
import { isJobDiffs } from "#src/modules/diff-jobs/index.js";
import {
  MAX_EMBED_CHARS_PER_MESSAGE,
  createAddedJobEmbed,
  createEditedJobEmbed,
  createRemovedJobEmbed,
} from "./format.js";

const MAX_EMBEDS_PER_MESSAGE = 10;
const MESSAGE_DELAY_MS = 500;

const log = logger.child({ module: "discord-notifier" });

export const discordNotifier: StepHandler = async (ctx) => {
  const jobDiffs = ctx.state["jobDiffs"];

  if (!isJobDiffs(jobDiffs)) {
    throw new Error("diff-jobs did not produce valid job diffs");
  }

  const embeds = [
    ...jobDiffs.added.map(createAddedJobEmbed),
    ...jobDiffs.removed.map(createRemovedJobEmbed),
    ...jobDiffs.edited.map(createEditedJobEmbed),
  ];

  if (embeds.length === 0) {
    log.info("No job changes, skipping notification");
    return ctx;
  }

  const batches = packEmbeds(embeds, MAX_EMBEDS_PER_MESSAGE, MAX_EMBED_CHARS_PER_MESSAGE);

  for (const [index, messageEmbeds] of batches.entries()) {
    if (index > 0) {
      await Bun.sleep(MESSAGE_DELAY_MS);
    }

    await executeWebhook({ embeds: messageEmbeds });
  }

  log.info(
    {
      added: jobDiffs.added.length,
      removed: jobDiffs.removed.length,
      edited: jobDiffs.edited.length,
      messages: batches.length,
    },
    "Job notifications sent",
  );

  return ctx;
};

export function getEmbedCharCount(embed: Embed): number {
  const fieldsChars =
    embed.fields?.reduce((total, field) => total + field.name.length + field.value.length, 0) ?? 0;

  return (
    (embed.title?.length ?? 0) +
    (embed.description?.length ?? 0) +
    (embed.footer?.text.length ?? 0) +
    fieldsChars
  );
}

export function packEmbeds(
  embeds: readonly Embed[],
  maxEmbedsPerMessage: number,
  maxCharsPerMessage: number,
): Embed[][] {
  const batches: Embed[][] = [];
  let currentBatch: Embed[] = [];
  let currentChars = 0;

  for (const embed of embeds) {
    const embedChars = getEmbedCharCount(embed);
    const exceedsCount = currentBatch.length >= maxEmbedsPerMessage;
    const exceedsChars =
      currentBatch.length > 0 && currentChars + embedChars > maxCharsPerMessage;

    if (exceedsCount || exceedsChars) {
      batches.push(currentBatch);
      currentBatch = [];
      currentChars = 0;
    }

    currentBatch.push(embed);
    currentChars += embedChars;
  }

  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  return batches;
}
