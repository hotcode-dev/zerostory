export interface CompiledSceneAsset {
  buffer: Buffer | string;
  format: "svg" | "webp";
  width: number;
  height: number;
  pixelated?: boolean;
}
