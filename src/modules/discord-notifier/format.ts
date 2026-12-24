import type { StoredJob } from "#src/modules/build-state/index.js";
import type { AddedJob, EditedJob, FieldChange, RemovedJob } from "#src/modules/diff-jobs/index.js";
import { EmbedBuilder } from "#src/modules/discord/index.js";
import type { Embed } from "#src/modules/discord/index.js";

const COLOR_ADDED = 0x57f287;
const COLOR_REMOVED = 0xed4245;
const COLOR_EDITED = 0xfee75c;

const MAX_CHANGES_PER_JOB = 6;
const MAX_CHANGE_VALUE_CHARS = 160;

export const MAX_EMBED_TITLE_CHARS = 256;
export const MAX_EMBED_DESCRIPTION_CHARS = 4096;
export const MAX_EMBED_FOOTER_CHARS = 2048;
export const MAX_EMBED_CHARS_PER_MESSAGE = 6000;

export function createAddedJobEmbed(entry: AddedJob): Embed {
  return createJobEmbed(entry.job, entry.board.label, COLOR_ADDED);
}

export function createRemovedJobEmbed(entry: RemovedJob): Embed {
  return createJobEmbed(entry.job, entry.board.label, COLOR_REMOVED);
}

export function createEditedJobEmbed(entry: EditedJob): Embed {
  return createJobEmbed(entry.job, entry.board.label, COLOR_EDITED, entry.changes);
}

function createJobEmbed(
  job: StoredJob,
  boardLabel: string,
  color: number,
  changes?: readonly FieldChange[],
): Embed {
  const title = truncate(job.title, MAX_EMBED_TITLE_CHARS);
  const footerText = truncate(`Board: ${boardLabel}`, MAX_EMBED_FOOTER_CHARS);
  const maxDescriptionChars = Math.min(
    MAX_EMBED_DESCRIPTION_CHARS,
    MAX_EMBED_CHARS_PER_MESSAGE - title.length - footerText.length,
  );
  const baseDescription = truncate(getJobDescription(job), maxDescriptionChars);
  const detailsBudget = maxDescriptionChars - baseDescription.length - 2;
  const details =
    changes === undefined ? undefined : formatChanges(changes, detailsBudget);
  const fullDescription =
    details === undefined ? baseDescription : `${baseDescription}\n\n${details}`;

  return new EmbedBuilder()
    .title(title)
    .url(job.absolute_url)
    .color(color)
    .description(fullDescription)
    .footer(footerText)
    .build();
}

function getJobDescription(job: StoredJob): string {
  const department = getDepartment(job);
  const office = getOffice(job);

  return [
    department === null ? null : `**Department:** ${department}`,
    `**Location:** ${job.location.name}`,
    office === null ? null : `**Office:** ${office}`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatChanges(
  changes: readonly FieldChange[],
  maxChars: number,
): string | undefined {
  const visibleChanges = changes.slice(0, MAX_CHANGES_PER_JOB);
  const lines: string[] = [];
  let includedCount = 0;

  for (const change of visibleChanges) {
    const entryLines = [
      change.path,
      `- ${formatValue(change.oldValue)}`,
      `+ ${formatValue(change.newValue)}`,
    ];
    const candidateLines = lines.length > 0 ? [...lines, "", ...entryLines] : entryLines;
    const remainingAfter = changes.length - (includedCount + 1);
    const candidateBlock = buildChangesBlock(candidateLines, remainingAfter);

    if (candidateBlock.length > maxChars) {
      break;
    }

    lines.splice(0, lines.length, ...candidateLines);
    includedCount += 1;
  }

  const hiddenCount = changes.length - includedCount;
  const block = buildChangesBlock(lines, hiddenCount);

  if (block.length <= maxChars) {
    return block;
  }

  return undefined;
}

function buildChangesBlock(lines: readonly string[], hiddenCount: number): string {
  const blockLines = [...lines];

  if (hiddenCount > 0) {
    if (blockLines.length > 0) {
      blockLines.push("");
    }

    blockLines.push(`…and ${hiddenCount} more changes`);
  }

  return ["**Changes**", "```diff", ...blockLines, "```"].join("\n");
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "(none)";
  }

  const normalizedText =
    typeof value === "string"
      ? value.replace(/\s+/g, " ").trim()
      : JSON.stringify(value) ?? String(value);

  return truncate(normalizedText, MAX_CHANGE_VALUE_CHARS);
}

function truncate(value: string, maxChars: number): string {
  if (maxChars <= 0) {
    return "";
  }

  if (value.length <= maxChars) {
    return value;
  }

  if (maxChars === 1) {
    return "…";
  }

  return `${value.slice(0, maxChars - 1)}…`;
}

function getDepartment(job: StoredJob): string | null {
  const department = job.departments?.[0]?.name;

  if (department !== undefined) {
    return department;
  }

  const metadata = job.metadata.find((entry) => entry.name === "Careers Site Department");
  return typeof metadata?.value === "string" ? metadata.value : null;
}

function getOffice(job: StoredJob): string | null {
  const office = job.offices?.[0]?.name;

  if (office === undefined) {
    return null;
  }

  return normalizeLocation(office) === normalizeLocation(job.location.name) ? null : office;
}

function normalizeLocation(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}
