// Exercise the same argument handling, output formatting and exit codes as
// the binaries without replacing process globals or sharing fixture state.
export async function captureCommand(command, args) {
  let stdout = '', stderr = '';
  const status = await command(args, {
    log: line => { stdout += line + '\n'; },
    error: line => { stderr += line + '\n'; },
  }, { write: text => { stdout += text; } });
  return { status, stdout, stderr };
}
