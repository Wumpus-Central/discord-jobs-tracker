import { logger } from "#src/logger.js";

export interface PipelineContext {
  state: Record<string, unknown>;
  params: Record<string, unknown>;
}

export type StepHandler = (ctx: PipelineContext) => Promise<PipelineContext>;

export class PipelineStopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PipelineStopError";
  }
}

export interface PipelineStep {
  name: string;
  handler: StepHandler;
}

type PipelineStage =
  | { kind: "single"; step: PipelineStep }
  | { kind: "parallel"; steps: readonly PipelineStep[] };

export class Pipeline {
  private stages: PipelineStage[] = [];

  step(name: string, handler: StepHandler): this {
    this.stages.push({ kind: "single", step: { name, handler } });
    return this;
  }

  parallel(steps: readonly PipelineStep[]): this {
    this.stages.push({ kind: "parallel", steps: [...steps] });
    return this;
  }

  async run(stepNames?: string[]): Promise<PipelineContext> {
    const log = logger.child({ module: "pipeline" });
    const startedAt = Date.now();

    const selectedStages = this.selectStages(stepNames);
    const nameList = selectedStages
      .map((stage) =>
        stage.steps.length === 1
          ? stage.steps[0]!.name
          : `(${stage.steps.map((step) => step.name).join(" + ")})`,
      )
      .join(" → ");
    log.info(`Pipeline started (${nameList})`);

    let ctx: PipelineContext = { state: {}, params: {} };

    for (const stage of selectedStages) {
      if (stage.steps.length === 1) {
        const result = await this.runStep(stage.steps[0]!, ctx);
        if (result.stopped) {
          return result.ctx;
        }
        ctx = result.ctx;
        continue;
      }

      const stageInput = ctx;
      const results = await Promise.all(
        stage.steps.map((step) =>
          this.runStep(step, {
            state: { ...stageInput.state },
            params: { ...stageInput.params },
          }),
        ),
      );

      ctx = mergeParallelContexts(
        stageInput,
        results.map((result) => result.ctx),
      );

      if (results.some((result) => result.stopped)) {
        return ctx;
      }
    }

    const took = Date.now() - startedAt;
    log.info(`Pipeline completed (${took}ms)`);
    return ctx;
  }

  private selectStages(stepNames?: string[]): Array<{ steps: PipelineStep[] }> {
    const selected: Array<{ steps: PipelineStep[] }> = [];

    for (const stage of this.stages) {
      const stageSteps = stage.kind === "single" ? [stage.step] : [...stage.steps];
      const filtered = stepNames
        ? stageSteps.filter((step) => stepNames.includes(step.name))
        : stageSteps;

      if (filtered.length > 0) {
        selected.push({ steps: filtered });
      }
    }

    return selected;
  }

  private async runStep(
    step: PipelineStep,
    ctx: PipelineContext,
  ): Promise<{ ctx: PipelineContext; stopped: boolean }> {
    const stepLog = logger.child({ module: "pipeline", step: step.name });
    const stepStartedAt = Date.now();

    stepLog.info("Step started");

    try {
      const nextCtx = await step.handler(ctx);
      const took = Date.now() - stepStartedAt;
      stepLog.info(`Step completed (${took}ms)`);
      return { ctx: nextCtx, stopped: false };
    } catch (err) {
      if (err instanceof PipelineStopError) {
        const took = Date.now() - stepStartedAt;
        stepLog.info(`Step stopped (${took}ms): ${err.message}`);
        return { ctx, stopped: true };
      }
      const took = Date.now() - stepStartedAt;
      stepLog.error(err as Error, `Step failed (${took}ms)`);
      throw err;
    }
  }
}

function mergeParallelContexts(
  base: PipelineContext,
  results: readonly PipelineContext[],
): PipelineContext {
  const state: Record<string, unknown> = { ...base.state };
  const params: Record<string, unknown> = { ...base.params };

  for (const result of results) {
    for (const [key, value] of Object.entries(result.state)) {
      if (!(key in base.state) || !Object.is(base.state[key], value)) {
        state[key] = value;
      }
    }

    for (const [key, value] of Object.entries(result.params)) {
      if (!(key in base.params) || !Object.is(base.params[key], value)) {
        params[key] = value;
      }
    }
  }

  return { state, params };
}
