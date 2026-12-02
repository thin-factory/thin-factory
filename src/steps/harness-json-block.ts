export type HarnessJson = { readonly found: true; readonly json: unknown } | { readonly found: false; readonly problem: string };

export class HarnessJsonBlock {
  private static readonly JSON_BLOCK_PATTERN = /```json[^\n]*\n([\s\S]*?)```/g;

  static readLast(output: string, resultName: string): HarnessJson {
    const jsonBlock = HarnessJsonBlock.lastJsonBlock(output);
    if (jsonBlock === undefined) return { found: false, problem: `The ${resultName} output has no json block.` };
    try {
      return { found: true, json: JSON.parse(jsonBlock) };
    } catch {
      return { found: false, problem: `The ${resultName} result is not valid JSON:\n\n${jsonBlock}` };
    }
  }

  private static lastJsonBlock(output: string): string | undefined {
    const blocks = [...output.matchAll(HarnessJsonBlock.JSON_BLOCK_PATTERN)];
    return blocks.at(-1)?.[1];
  }
}
