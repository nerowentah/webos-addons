// The app asks for the next rows once fewer than the threshold remain below the
// focused one: the response's autoloadThresholdItemsFromEnd (raised by adblock.ts), else the flag, else 3.
import { getByPath, isArray, isRecord } from '../../youtube/json';
import {
  BROWSE_TABS_SECTIONS,
  forEachTabSectionList,
  SECTION_LIST_PATHS,
  type ResponseType
} from './response-type';

export type RowsAheadType =
  'HOME_BROWSE' | 'BROWSE_TABS' | 'SEARCH' | 'CONTINUATION';

/** Rows left below the focused one when the app asks for the next ones. */
const ROWS_AHEAD = 4;

// The section lists per response type.
const SECTION_LISTS: Record<
  Exclude<RowsAheadType, 'BROWSE_TABS'>,
  readonly (readonly string[])[]
> = {
  HOME_BROWSE: [SECTION_LIST_PATHS.HOME],
  SEARCH: [SECTION_LIST_PATHS.SEARCH],
  CONTINUATION: [
    SECTION_LIST_PATHS.CONT_SECTION,
    SECTION_LIST_PATHS.CONT_TVSURFACE
  ]
};

/**
 * The rows-ahead type for a response detectResponseType() typed as `type`, or
 * null when this module does not serve it. A response typed by an earlier
 * signature (NEXT, PLAYER) can still carry a continuation.
 */
export function rowsAheadTypeOf(
  type: ResponseType | null,
  data: unknown
): RowsAheadType | null {
  if (
    type === 'HOME_BROWSE' ||
    type === 'BROWSE_TABS' ||
    type === 'SEARCH' ||
    type === 'CONTINUATION'
  ) {
    return type;
  }
  return getByPath(data, ['continuationContents']) !== undefined
    ? 'CONTINUATION'
    : null;
}

function raiseList(list: unknown): void {
  const continuations = getByPath(list, ['continuations']);
  if (!isArray(continuations)) return;
  for (const continuation of continuations) {
    const next = getByPath(continuation, ['nextContinuationData']);
    if (!isRecord(next)) continue;
    const threshold = next['autoloadThresholdItemsFromEnd'];
    // A missing or non-numeric value is raised as well.
    if (typeof threshold !== 'number' || threshold < ROWS_AHEAD)
      next['autoloadThresholdItemsFromEnd'] = ROWS_AHEAD;
  }
}

/** Raises the threshold on every section list of a response of `type`. */
export function raiseRowsAhead(data: unknown, type: RowsAheadType): void {
  if (type === 'BROWSE_TABS') {
    forEachTabSectionList(getByPath(data, BROWSE_TABS_SECTIONS), raiseList);
    return;
  }
  for (const path of SECTION_LISTS[type]) raiseList(getByPath(data, path));
}
