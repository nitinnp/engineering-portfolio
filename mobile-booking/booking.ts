/** A ticket holds the original selection until the server confirms it. */
export const slots = ['9:00 AM', '11:30 AM', '2:00 PM'] as const;
const requestId = 'VISIT-042';
type Slot = typeof slots[number];
export type Visit = Readonly<{ requestId: string; slot: Slot }>;

export type State = {
  slot: Slot;
  phase: 'select' | 'uncertain' | 'confirmed';
  attempts: number;
  lookups: number;
  confirmedBy: 'booking' | 'retry' | 'lookup' | null;
  visits: readonly Visit[];
};

export type Event =
  | { type: 'choose'; slot: Slot }
  | { type: 'book'; loseResponse: boolean }
  | { type: 'lookup' }
  | { type: 'reset' };

export function initial(): State {
  return { slot: slots[0], phase: 'select', attempts: 0, lookups: 0, confirmedBy: null, visits: [] };
}

/** A tiny in-memory server double. One ID belongs to exactly one payload. */
export function reserve(records: readonly Visit[], request: Visit): readonly Visit[] {
  const previous = records.find(item => item.requestId === request.requestId);
  if (previous && previous.slot !== request.slot) throw new Error('Conflicting replay');
  if (previous) return records;
  if (records.some(item => item.slot === request.slot)) throw new Error('Slot unavailable');
  return [...records, request];
}

// Do not show a receipt if the server cannot substantiate this exact booking.
function matchReservation(state: State): Visit | undefined {
  const matches = state.visits.filter(visit => visit.requestId === requestId);
  const [match] = matches;
  return matches.length === 1 && match?.slot === state.slot ? match : undefined;
}

export function receipt(state: State) {
  const match = state.phase === 'confirmed' && state.confirmedBy && matchReservation(state);
  return match ? { ...match, confirmedBy: state.confirmedBy, attempts: state.attempts } : null;
}

export function reduce(state: State, event: Event): State {
  if (event.type === 'reset') return initial();
  if (event.type === 'choose') {
    return state.phase === 'select' ? { ...state, slot: event.slot } : state;
  }
  if (state.phase === 'confirmed') return state;
  if (event.type === 'lookup') {
    if (state.phase !== 'uncertain') return state;
    const checked = { ...state, lookups: state.lookups + 1 };
    return matchReservation(state)
      ? { ...checked, phase: 'confirmed', confirmedBy: 'lookup' }
      : checked;
  }
  if (state.lookups && !matchReservation(state)) return state;
  // One logical request per demo session. Reset also clears the simulated server.
  const visits = reserve(state.visits, { requestId, slot: state.slot });
  return {
    ...state, visits, attempts: state.attempts + 1,
    confirmedBy: event.loseResponse ? null : state.attempts ? 'retry' : 'booking',
    phase: event.loseResponse ? 'uncertain' : 'confirmed'
  };
}
