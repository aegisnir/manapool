// Typeahead rows for /manapool: as a word after the command is typed, the
// rows under the prompt box show the words that fit there and what each one
// does, so nobody has to remember the syntax.  Pure: no `$` (register.tsx
// hooks prompt.autocomplete and passes the saved list in).
//
// One tree holds every word the command takes.  The dim hint after the
// command's name (register.tsx ARGS) is read from it too, so the two can't
// drift apart.  Add a word here when the command learns a new one.
//
// Claude Code asks only while a word is being typed (the token at the cursor
// is never empty), so the rows show after the first letter of each word, not
// right after a space.

import type { Extras } from '../types'
import { CMD } from './numbers.js'
import { LOOKS, LOOK_NAMES } from './look.js'
import { listLines } from './extras.js'

// A row: `text` replaces the word being typed when taken.  A hint row (a
// place for free text such as a date) gives back what was typed, so taking
// it changes nothing: it is there to show what goes in that place.
export type Row = { text: string; label?: string; description?: string }

// One place in the command.  `words`: fixed words, offered when they start
// with what's typed.  `hint`: a free-text place, shown as a label and what
// goes there.  `next`: what follows a word (by word), or `then` for any word.
type Word = { word: string; desc: string; next?: Slot[] }
type Slot = { words?: Word[]; hint?: { label: string; desc: string }; lines?: 'reset' | 'credit' }

const TYPES: Word[] = [
  { word: 'full', desc: 'Resets 5H and 7D' },
  { word: 'fable', desc: "Resets 5H and Fable's share of 7D" },
]
const DATE = { hint: { label: 'Date', desc: 'YYYY-MM-DD' } }
const TIME = { hint: { label: 'Time', desc: 'Optional · 5:00pm or 17:00' } }

export const TREE: Word[] = [
  { word: 'history', desc: 'History pane' },
  { word: 'resets', desc: 'Limit resets · add, used, remove', next: [{ words: [
    { word: 'add', desc: 'full|fable YYYY-MM-DD [time] [count]', next: [{ words: TYPES }, DATE, TIME, { hint: { label: 'Count', desc: 'Optional · 1 if left out' } }] },
    { word: 'used', desc: 'Count one down by hand', next: [{ words: TYPES }] },
    { word: 'remove', desc: 'Delete a line by number', next: [{ lines: 'reset' }] },
  ] }] },
  { word: 'credits', desc: 'Credits · add, remove', next: [{ words: [
    { word: 'add', desc: 'amount [weekly|monthly] YYYY-MM-DD [time] name', next: [
      { hint: { label: 'Amount', desc: 'Dollars, e.g. 500' } },
      { words: [{ word: 'weekly', desc: 'Renews each week' }, { word: 'monthly', desc: 'Renews each month' }], ...DATE },
      DATE, TIME, { hint: { label: 'Name', desc: 'e.g. Claude Duet' } },
    ] },
    { word: 'remove', desc: 'Delete a line by number', next: [{ lines: 'credit' }] },
  ] }] },
  { word: 'theme', desc: 'Colour or Sync', next: [{ words: [
    ...LOOK_NAMES.map(n => ({ word: n, desc: LOOKS[n][0] })),
    { word: 'sync', desc: 'Sync with Runenir', next: [{ words: [{ word: 'on', desc: 'Sync on' }, { word: 'off', desc: 'Sync off' }] }] },
  ] }] },
  { word: 'names', desc: 'Project names in History', next: [{ words: [
    { word: 'hide', desc: 'Project 1, 2…' }, { word: 'show', desc: 'Real names' },
  ] }] },
  { word: 'mini', desc: 'Band size: Mini' },
  { word: 'full', desc: 'Band size: Full' },
  { word: 'export', desc: 'Ledger as CSV' },
  { word: 'share', desc: 'Usage file to share' },
  { word: 'close', desc: 'Close panes' },
  { word: 'test-notify', desc: 'Test notification' },
]

// The rows for the word being typed.  `before`: the box's text up to that
// word; `token`: the word so far.  Nothing when the box isn't /manapool or
// the place takes no more words.
export const rowsFor = (before: string, token: string, x: Extras | undefined, now: number): Row[] => {
  const m = new RegExp(`^\\s*/${CMD}\\s+(.*)$`, 's').exec(before)
  if (!m) return []
  const done = m[1]!.split(/\s+/).filter(Boolean)
  // Walk the tree along the words already typed.
  let slots: Slot[] = [{ words: TREE }]
  let i = 0
  for (const w of done) {
    const slot = slots[i]
    if (!slot) return []
    const hit = slot.words?.find(o => o.word === w.toLowerCase())
    if (hit?.next) { slots = hit.next; i = 0 }  // a word with its own places after it
    else if (hit) i++                          // a word in a row of places: on to the next
    // free text filled this place.  A place that takes a word or the next
    // place's text (credits: weekly, or straight to the date) skips both.
    else if (slot.hint || slot.lines) i += slot.words && slots[i + 1]?.hint === slot.hint ? 2 : 1
    else return []                             // a word the command doesn't know
  }
  const slot = slots[i]
  if (!slot) return []
  const t = token.toLowerCase()
  const rows: Row[] = (slot.words ?? []).filter(o => o.word.startsWith(t)).map(o => ({ text: o.word, description: o.desc }))
  if (slot.lines) {
    // `remove N`: the saved lines, numbered as the list shows them
    const L = listLines(x ?? { list: [] }, slot.lines, now)
    rows.push(...L.map((l, n) => ({ text: String(n + 1), description: l })).filter(r => r.text.startsWith(t)))
    if (!L.length) rows.push({ text: token, label: 'Number', description: 'None listed' })
  }
  if (slot.hint && !rows.length) rows.push({ text: token, label: slot.hint.label, description: slot.hint.desc })
  return rows
}
