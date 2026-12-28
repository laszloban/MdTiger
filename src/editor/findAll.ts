// Search across all open tabs (FR-SEARCH-02): the source text of every tab,
// with the find bar's options, through CodeMirror's SearchQuery, so it finds
// exactly what Source-mode find finds. Pure: the UI is src/ui/findAll.ts.

import { SearchQuery } from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import type { FindOptions } from "./find";

export const MAX_PER_DOC = 200;
export const MAX_TOTAL = 1000;
/** Characters of context kept before a match in a result row. */
const CONTEXT = 40;
const ROW_MAX = 160;

export interface FindAllMatch {
  from: number;
  to: number;
  /** 1-based line number. */
  line: number;
  /** The line around the match: text before, the match (on one line), text after. */
  before: string;
  match: string;
  after: string;
}

export interface FindAllGroup {
  docId: string;
  title: string;
  matches: FindAllMatch[];
  /** The tab has more matches than are listed. */
  capped: boolean;
}

export interface FindAllResult {
  groups: FindAllGroup[];
  total: number;
  /** Some tab, or the whole search, hit a cap. */
  capped: boolean;
  invalid: boolean;
}

export interface FindAllSource {
  id: string;
  title: string;
  state: EditorState;
}

function queryOf(o: FindOptions): SearchQuery {
  return new SearchQuery({ search: o.search, caseSensitive: o.caseSensitive, wholeWord: o.wholeWord, regexp: o.regexp, literal: !o.regexp });
}

/** One result row: the line of the match, cut to about ROW_MAX characters around it. */
function rowOf(state: EditorState, from: number, to: number): FindAllMatch {
  const line = state.doc.lineAt(from);
  const end = Math.min(to, line.to);
  const start = Math.max(line.from, from - CONTEXT);
  const before = (start > line.from ? "..." : "") + state.sliceDoc(start, from).replace(/^\s+/, "");
  let match = state.sliceDoc(from, end);
  if (match.length > ROW_MAX) match = match.slice(0, ROW_MAX) + "...";
  const room = Math.max(0, ROW_MAX - before.length - match.length);
  const tail = state.sliceDoc(end, Math.min(line.to, end + room));
  const after = tail + (end + room < line.to ? "..." : "");
  return { from, to, line: line.number, before, match, after };
}

/** Every match of `options` in the given documents, in tab order. An empty search gives no groups. */
export function findInDocs(docs: readonly FindAllSource[], options: FindOptions): FindAllResult {
  const out: FindAllResult = { groups: [], total: 0, capped: false, invalid: false };
  if (!options.search) return out;
  const query = queryOf(options);
  if (!query.valid) {
    out.invalid = true;
    return out;
  }
  for (const d of docs) {
    if (out.total >= MAX_TOTAL) {
      out.capped = true;
      break;
    }
    const group: FindAllGroup = { docId: d.id, title: d.title, matches: [], capped: false };
    const cur = query.getCursor(d.state);
    for (let r = cur.next(); !r.done; r = cur.next()) {
      const { from, to } = r.value;
      if (from === to) continue; // an empty regex match is not a match
      if (group.matches.length >= MAX_PER_DOC || out.total >= MAX_TOTAL) {
        group.capped = true;
        out.capped = true;
        break;
      }
      group.matches.push(rowOf(d.state, from, to));
      out.total++;
    }
    if (group.matches.length) out.groups.push(group);
  }
  return out;
}
