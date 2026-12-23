import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from "../../../../src/media-format";
export { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS };

export function fileExtension(path: string | undefined): string {
  const name = path?.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function isVideoPath(path: string | undefined): boolean {
  return VIDEO_EXTENSIONS.has(fileExtension(path));
}
