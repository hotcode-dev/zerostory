import { z } from "zod";
import { AtomicEffectSchema, PredicateSchema } from "./predicate.ts";
import { EntityIdSchema } from "./primitives.ts";

export const SourceFocusModeSchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1),
  condition: PredicateSchema.optional(),
  timeCost: z.number().int().min(1).default(1),
  effects: z.array(AtomicEffectSchema).default([]),
  logTexts: z.array(z.string().min(1)).min(1),
  interruptChance: z.number().min(0).max(1).optional(),
  bgTag: EntityIdSchema.optional(),
  audioTag: EntityIdSchema.optional(),
  sfxTag: EntityIdSchema.optional(),
});
export type SourceFocusMode = z.infer<typeof SourceFocusModeSchema>;

export const FocusModeSchema = z.object({
  id: EntityIdSchema,
  labelKey: z.string().min(1),
  condition: PredicateSchema.optional(),
  timeCost: z.number().int().min(1).default(1),
  effects: z.array(AtomicEffectSchema).default([]),
  logTextKeys: z.array(z.string().min(1)).min(1),
  interruptChance: z.number().min(0).max(1).optional(),
  bgTag: EntityIdSchema.optional(),
  audioTag: EntityIdSchema.optional(),
  sfxTag: EntityIdSchema.optional(),
});
export type FocusMode = z.infer<typeof FocusModeSchema>;

export const SourceFocusLoopSchema = z
  .object({
    defaultFocusId: EntityIdSchema,
    bgTag: EntityIdSchema.optional(),
    audioTag: EntityIdSchema.optional(),
    defaultInterruptChance: z.number().min(0).max(1),
    minTicksBetweenInterrupts: z.number().int().min(0),
    maxTicksWithoutInterrupt: z.number().int().min(1),
    maxJournalEntries: z.number().int().min(1).default(30),
    modes: z.array(SourceFocusModeSchema).min(1),
  })
  .superRefine((val, ctx) => {
    if (val.minTicksBetweenInterrupts > val.maxTicksWithoutInterrupt) {
      ctx.addIssue({
        code: "custom",
        path: ["minTicksBetweenInterrupts"],
        message: `minTicksBetweenInterrupts (${val.minTicksBetweenInterrupts}) must be <= maxTicksWithoutInterrupt (${val.maxTicksWithoutInterrupt}).`,
      });
    }
    if (!val.modes.some((m) => m.id === val.defaultFocusId)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultFocusId"],
        message: `defaultFocusId "${val.defaultFocusId}" does not match any declared focus mode.`,
      });
    }
    const seen = new Set<string>();
    for (let i = 0; i < val.modes.length; i++) {
      const m = val.modes[i];
      if (!m) continue;
      if (seen.has(m.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["modes", i, "id"],
          message: `Duplicate focus mode id "${m.id}".`,
        });
      }
      seen.add(m.id);
    }
  });
export type SourceFocusLoop = z.infer<typeof SourceFocusLoopSchema>;

export const FocusLoopConfigSchema = z
  .object({
    defaultFocusId: EntityIdSchema,
    bgTag: EntityIdSchema.optional(),
    audioTag: EntityIdSchema.optional(),
    defaultInterruptChance: z.number().min(0).max(1),
    minTicksBetweenInterrupts: z.number().int().min(0),
    maxTicksWithoutInterrupt: z.number().int().min(1),
    maxJournalEntries: z.number().int().min(1).default(30),
    modes: z.array(FocusModeSchema).min(1),
  })
  .superRefine((val, ctx) => {
    if (val.minTicksBetweenInterrupts > val.maxTicksWithoutInterrupt) {
      ctx.addIssue({
        code: "custom",
        path: ["minTicksBetweenInterrupts"],
        message: `minTicksBetweenInterrupts (${val.minTicksBetweenInterrupts}) must be <= maxTicksWithoutInterrupt (${val.maxTicksWithoutInterrupt}).`,
      });
    }
    if (!val.modes.some((m) => m.id === val.defaultFocusId)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultFocusId"],
        message: `defaultFocusId "${val.defaultFocusId}" does not match any declared focus mode.`,
      });
    }
  });
export type FocusLoopConfig = z.infer<typeof FocusLoopConfigSchema>;

export const JournalEntrySchema = z.object({
  focusTicks: z.number().int().min(1),
  phase: z.number().int().min(1),
  tick: z.number().int().min(0),
  focusId: EntityIdSchema,
  logKey: z.string().min(1),
  statDeltas: z.record(z.string(), z.number().finite()).optional(),
});
export type JournalEntry = z.infer<typeof JournalEntrySchema>;
