declare module "wavedrom" {
  export function renderAny(index: number, source: unknown, skins: unknown): unknown[];
  export const waveSkin: unknown;
  export const onml: { stringify(tree: unknown): string };
}
