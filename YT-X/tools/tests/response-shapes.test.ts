// The InnerTube shape helpers the response filters share (src/youtube/json.ts,
// src/features/adblock/response-type.ts, rows-ahead.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSrc } from '../lib/load-src.ts';

interface JsonHelpers {
  someNode(
    node: unknown,
    test: (record: Record<string, unknown>) => boolean,
    maxDepth: number,
    depth?: number
  ): boolean;
  hasAnyKey(item: unknown, keys: ReadonlySet<string>): boolean;
  LIST_CONTAINER_KEYS: ReadonlySet<string>;
}

interface ResponseTypes {
  detectResponseType(data: unknown): string | null;
  forEachTabSectionList(
    sections: unknown,
    visit: (sectionList: unknown) => void
  ): void;
  BROWSE_TABS_SECTIONS: readonly string[];
}

interface RowsAhead {
  rowsAheadTypeOf(type: string | null, data: unknown): string | null;
  raiseRowsAhead(data: unknown, type: string): void;
}

const json = await loadSrc<JsonHelpers>('youtube/json.ts');
const types = await loadSrc<ResponseTypes>('features/adblock/response-type.ts');
const rows = await loadSrc<RowsAhead>('features/adblock/rows-ahead.ts');

test('someNode finds a match within the depth cap and skips playerResponse', () => {
  const isMarked = (r: Record<string, unknown>) => r['style'] === 'X';
  const deep = { a: [{ b: { style: 'X' } }] };
  assert.equal(json.someNode(deep, isMarked, 8), true);
  assert.equal(json.someNode(deep, isMarked, 2), false);
  assert.equal(
    json.someNode({ playerResponse: { style: 'X' } }, isMarked, 8),
    false
  );
});

test('hasAnyKey matches own keys only', () => {
  assert.equal(
    json.hasAnyKey({ shelfRenderer: {} }, json.LIST_CONTAINER_KEYS),
    true
  );
  assert.equal(
    json.hasAnyKey({ tileRenderer: {} }, json.LIST_CONTAINER_KEYS),
    false
  );
  assert.equal(json.hasAnyKey([], json.LIST_CONTAINER_KEYS), false);
});

test('rows ahead follows the shared response type, plus continuations on NEXT', () => {
  const home = {
    contents: {
      tvBrowseRenderer: { content: { tvSurfaceContentRenderer: {} } }
    }
  };
  assert.equal(
    rows.rowsAheadTypeOf(types.detectResponseType(home), home),
    'HOME_BROWSE'
  );
  const nextWithContinuation = {
    contents: { singleColumnWatchNextResults: {} },
    continuationContents: { sectionListContinuation: {} }
  };
  assert.equal(types.detectResponseType(nextWithContinuation), 'NEXT');
  assert.equal(
    rows.rowsAheadTypeOf('NEXT', nextWithContinuation),
    'CONTINUATION'
  );
  assert.equal(rows.rowsAheadTypeOf('PLAYER', { streamingData: {} }), null);
});

test('browse tabs: every tab section list is raised, in both shapes', () => {
  const list = () => ({
    continuations: [
      { nextContinuationData: { autoloadThresholdItemsFromEnd: 1 } }
    ]
  });
  const plain = list();
  const surface = list();
  const tabs = {
    contents: {
      tvBrowseRenderer: {
        content: {
          tvSecondaryNavRenderer: {
            sections: [
              {
                tvSecondaryNavSectionRenderer: {
                  tabs: [
                    {
                      tabRenderer: { content: { sectionListRenderer: plain } }
                    },
                    {
                      tabRenderer: {
                        content: {
                          tvSurfaceContentRenderer: {
                            content: { sectionListRenderer: surface }
                          }
                        }
                      }
                    }
                  ]
                }
              }
            ]
          }
        }
      }
    }
  };
  assert.equal(types.detectResponseType(tabs), 'BROWSE_TABS');
  rows.raiseRowsAhead(tabs, 'BROWSE_TABS');
  for (const raised of [plain, surface]) {
    assert.equal(
      raised.continuations[0]?.nextContinuationData
        .autoloadThresholdItemsFromEnd,
      4
    );
  }
});
