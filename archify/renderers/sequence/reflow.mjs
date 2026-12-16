// A monotone time map shared by the messages, phase borders and activation
// endpoints. Tied messages keep input order. An interval ending at a tied
// time includes the entire batch; an interval starting there sees the first.
export function reflowTimeline(sequence, top, measure) {
  const events = new Map();
  function at(time) {
    if (!events.has(time)) events.set(time, { messages: [] });
    return events.get(time);
  }
  for (const message of sequence.messages) at(message.y).messages.push(message);
  for (const interval of [...sequence.segments ?? [], ...sequence.activations ?? []]) {
    at(interval.from);
    at(interval.to);
  }
  for (const segment of sequence.segments ?? []) {
    at(segment.from).opens = true;
    at(segment.to).closes = true;
  }
  const shifted = new Map();
  let offset = top - 142, free = top;
  for (const [time, event] of [...events].sort(([a], [b]) => a - b)) {
    let y = Math.max(time + offset, free);
    event.start = y;
    if (event.opens) free = y + 34;
    for (const message of event.messages) {
      const { above, below } = measure(message);
      y = Math.max(y, free + above + 10);
      shifted.set(message, { ...message, y });
      free = y + below + 10;
    }
    if (event.closes) y = Math.max(y, free + 12);
    event.end = y;
    offset = y - time;
    if (!event.opens && event.messages.length) event.start = shifted.get(event.messages[0]).y;
  }
  const interval = item => ({ ...item, from: at(item.from).start, to: at(item.to).end });
  return {
    ...sequence, messages: sequence.messages.map(message => shifted.get(message)),
    segments: sequence.segments?.map(interval), activations: sequence.activations?.map(interval),
  };
}
