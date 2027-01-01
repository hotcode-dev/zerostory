export type LifeChronicleKind = "birth" | "choice" | "milestone" | "era" | "career" | "ending";

export interface LifeChronicleEntry {
  id: string;
  kind: LifeChronicleKind;
  turn: number;
  phase: number;
  age?: number;
  title: string;
  choiceLabel?: string;
  actionId?: string;
  summary: string;
  bgTag?: string;
  bgUrl?: string;
  badge?: string;
  statSnapshot?: Record<string, number>;
}
