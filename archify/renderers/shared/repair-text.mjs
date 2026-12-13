export function jointEditList(changes) {
  const edits = changes.map(({ op, path, value }) => op === 'add'
    ? `add ${JSON.stringify(value)} at ${path}`
    : op === 'remove' ? `remove ${path}` : `set ${path} to ${JSON.stringify(value)}`);
  return `apply these edits together: ${edits.join(', ')}`;
}
