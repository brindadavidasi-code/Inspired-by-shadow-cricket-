import type { CommentaryUiSnapshot } from '../game/commentary/commentaryEventManager';

interface CommentaryPanelProps {
  snapshot: CommentaryUiSnapshot;
  fallbackText?: string;
}

/**
 * Audio-only architecture: commentary captions, subtitles, transcripts,
 * and temporary commentary text overlays are permanently disabled.
 */
export function CommentaryPanel(_props: CommentaryPanelProps) {
  return null;
}
