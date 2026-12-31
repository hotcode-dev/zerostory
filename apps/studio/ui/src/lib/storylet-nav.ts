// Back-navigation history rule for the Studio storylets editor, extracted so
// the dirty-switch resolution is unit-testable outside the .svelte component.

export interface PendingSwitchTarget {
  id: string;
  recordHistory: boolean;
  /**
   * True when the pending switch was armed by a Back navigation. Resolving it
   * must consume the stale top history entry (the destination storylet, which
   * is now the current selection) so a later Back doesn't re-select it.
   */
  popHistory: boolean;
}

/**
 * Nav history to use when a pending storylet switch commits.
 *
 * A Back-armed pending (popHistory) leaves its destination as the top of
 * navHistory — the same entry the clean Back path pops before selecting. So on
 * commit we drop that stale top. Any other pending (forward/list select) leaves
 * history untouched. The "Stay" cancel path never calls this, so cancelling
 * preserves history by construction.
 */
export function resolvePendingSwitchHistory(
  navHistory: string[],
  target: PendingSwitchTarget,
): string[] {
  return target.popHistory ? navHistory.slice(0, -1) : navHistory;
}
