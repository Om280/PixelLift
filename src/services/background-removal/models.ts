// Pinned model files. No AI imports: the page can check its cache without loading any AI code.
export type AiModel = 'fast' | 'best'

/** U²-Net-p, trained on DUTS-TR (general salient objects). Weights: Apache-2.0. */
export const FAST_MODEL = {
  id: 'BritishWerewolf/U-2-Netp',
  revision: '7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8',
  file: 'onnx/model.onnx',
  bytes: 4_574_861,
}

// bg0 0.1.1 (index.js MODEL_ID / MODEL_REVISION). Re-check on upgrade.
export const BEST_REVISION = '4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7'
const BEST_ID = 'studioludens/birefnet-lite-512'

/** The URL transformers.js downloads the weights from, which is also its key in the Cache API. */
export function weightsUrl(model: AiModel, bestUsesWasm: boolean): string {
  return model === 'fast'
    ? `https://huggingface.co/${FAST_MODEL.id}/resolve/${FAST_MODEL.revision}/${FAST_MODEL.file}`
    : `https://huggingface.co/${BEST_ID}/resolve/${BEST_REVISION}/onnx/${bestUsesWasm ? 'model' : 'model_fp16'}.onnx`
}
