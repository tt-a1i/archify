import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  artifactCheckMaxBuffer,
  artifactIdentity,
  checkerDiagnostics,
  checkerOutputLimitDiagnostics,
  cliConsole,
  cliCwd,
  cliStderr,
  cliStdout,
  diagnostic,
  engineeringProfileFromArtifact,
  exitFrom,
  extractExplainerWritingArgs,
  extractQualityArgs,
  extractRepoRootArgs,
  fail,
  formatDiagnostics,
  inputDiagnostic,
  prepareExplainerInput,
  rendererEnv,
  rendererFailure,
  rendererPath,
  rendererWarnings,
  reportArtifactFailure,
  rejectCliArgument,
  runArtifactStage,
  runNode,
  setCliExitCode,
  skillRoot,
  specificationLocaleDiagnostics,
  usage,
} from './runtime.mjs';
import {
  inspectArtifactDeliveryProvenance,
  loadPathIdentityRuntime,
  provenanceFailureReceipt,
  verifyDeliveryUnchanged,
} from './delivery-provenance.mjs';

async function commandRender(args) {
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  // render takes no options of its own once --quality and --repo-root are
  // stripped, so anything left starting with -- is a typo. Without this a
  // mistyped flag was taken as the output path: `render architecture spec.json
  // --json out.html` wrote a file literally named `--json` and never wrote
  // out.html, exiting 0. Every sibling subcommand already guards this.
  const unknown = repoArgs.rest.filter((arg) => arg.startsWith('--'));
  if (unknown.length) fail(`Unknown render option "${unknown[0]}".`);
  const [type, input, output] = repoArgs.rest;
  if (!type || !input || repoArgs.rest.length > 3) fail(usage());
  const result = await runArtifactStage([rendererPath(type), input, ...(output ? [output] : [])], {
    env: rendererEnv(qualityArgs.quality, repoArgs.repoRoot),
  });
  if (result.status !== 0) exitFrom(result);
}

async function commandExport(command, args) {
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const excalidraw = command === 'export-excalidraw';
  const positional = [];
  const options = {};
  let json = false;
  const rest = repoArgs.rest;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    const option = arg.split('=', 1)[0];
    if (arg === '--json') json = true;
    else if (!excalidraw && arg === '--animate-flow') options.animateFlow = true;
    else if (option === '--theme' || option === '--preset' || (excalidraw && option === '--style')) {
      const value = arg === option ? rest[++index] : arg.slice(option.length + 1);
      if (arg === option && (value === undefined || value.startsWith('--'))) {
        rejectCliArgument(`${option} requires a value.`, { code: 'cli/missing-option-value', subject: { command, option } });
      }
      options[option.slice(2)] = value;
    } else if (arg.startsWith('--')) {
      rejectCliArgument(`Unknown ${command} option "${arg}".`, { code: 'cli/unsupported-option', subject: { command, option: arg } });
    } else positional.push(arg);
  }
  const { EXPORT_TYPES, exportSvgArtifacts, SvgExportError } = await import('../../renderers/shared/svg-export.mjs');
  const artifact = excalidraw && positional.length === 2 && !EXPORT_TYPES.includes(positional[0]);
  const [type, source, target] = artifact ? [undefined, ...positional] : positional;
  if ((!artifact && !type) || !source || !target || positional.length > 3) {
    const expected = excalidraw ? '<type> <input.json> <output.excalidraw> or <artifact.html> <output.excalidraw>' : '<type> <input.json> <output.svg|stem>';
    rejectCliArgument(`${command} expects ${expected}.\n\n${usage()}`, { code: 'cli/invalid-arguments', subject: { command } });
  }
  const input = path.resolve(cliCwd(), source);
  const output = path.resolve(cliCwd(), target);
  const exportArtifact = excalidraw
    ? (await import('../../renderers/shared/excalidraw-export.mjs')).exportExcalidrawArtifact
    : exportSvgArtifacts;
  try {
    const receipt = await exportArtifact({
      type, input, output, ...options, env: rendererEnv(qualityArgs.quality, repoArgs.repoRoot),
    });
    if (json) cliConsole().log(JSON.stringify(receipt, null, 2));
    else for (const entry of receipt.outputs) cliConsole().log(entry.path);
  } catch (error) {
    if (!(error instanceof SvgExportError)) throw error;
    const diagnostics = error.diagnostics.length
      ? error.diagnostics
      : [diagnostic({ code: error.code || 'export/failed', message: error.message, subject: { command, type } })];
    reportArtifactFailure({
      command, json, stage: error.stage || 'export', type, input, output,
      error: error.message, diagnostics, status: error.stage === 'arguments' ? 2 : 1,
    });
  }
}

async function commandPatch(rawArgs, cliPath) {
  const qualityArgs = extractQualityArgs(rawArgs);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const writingArgs = extractExplainerWritingArgs(repoArgs.rest);
  repoArgs.rest = writingArgs.rest;
  const json = repoArgs.rest.includes('--json');
  const positional = repoArgs.rest.filter(arg => arg !== '--json');
  const [type, artifact, panelId, replacement, output] = positional;
  if (type !== 'explainer' || !artifact || !panelId || !replacement || !output || positional.length !== 5 || positional.some(arg => arg.startsWith('--'))) {
    rejectCliArgument('Use: archify patch explainer <artifact.html> <panel-id> <replacement-file> <output.html> [--json]', {
      code:'cli/usage',supportedFixes:['Provide an explainer artifact, stable panel id, replacement file and output HTML path.'],
    });
  }
  let temporary;
  try {
    const checked = await runArtifactStage([path.join(skillRoot,'scripts/check-render-output.mjs'),path.resolve(cliCwd(), artifact)], {stdio:'pipe',maxBuffer:artifactCheckMaxBuffer()});
    let originalCheck; try { originalCheck=JSON.parse(checked.stdout); } catch {}
    const originalErrors = (originalCheck?.diagnostics || []).filter(entry => entry?.severity === 'error');
    const recoverableLegacySourceRevision = checked.status !== 0 && Boolean(originalCheck?.artifact)
      && originalErrors.length > 0 && originalErrors.every(entry => entry.code === 'explainer/source-revision');
    if((checked.status !== 0 && !recoverableLegacySourceRevision) || !originalCheck) {
      throw Object.assign(new Error('The original explainer artifact failed validation.'), {archifyDiagnostics:originalCheck?.diagnostics || [{code:'explainer/patch-artifact',severity:'error',message:'The original explainer artifact failed validation.',subject:{input:path.resolve(cliCwd(), artifact),line:1,component:'document'},evidence:{reason:'invalid-original-artifact',example:'Use an unchanged formal explainer artifact.'},supportedFixes:['Rebuild the original artifact.']}]});
    }
    const { preparePanelPatch } = await import('../../explainer/patch.mjs');
    const prepared = await preparePanelPatch({artifactPath:path.resolve(cliCwd(), artifact),panelId,replacementPath:path.resolve(cliCwd(), replacement),repoRoot:repoArgs.repoRoot,quality:qualityArgs.quality,writingMode:writingArgs.writingMode,expectedArtifact:originalCheck.artifact});
    const { resolveOutputPath } = await import('../../renderers/shared/output-path.mjs');
    resolveOutputPath({cwd:cliCwd(),requestedOutput:output,inputPaths:[path.resolve(cliCwd(), replacement),prepared.sourcePath]});
    const { createOwnedTempDirectory } = await import('../../renderers/shared/owned-temp-directory.mjs');
    const { writePreparedBundle } = await import('../../explainer/prepare.mjs');
    temporary=createOwnedTempDirectory('archify-explainer-patch-');
    const input=path.join(temporary.path,'patched-draft.json');
    fs.writeFileSync(input,prepared.sourceText,{flag:'wx'});
    const { rebindPreparedBundle } = await import('../../explainer/prepare.mjs');
    prepared.bundle=rebindPreparedBundle({...prepared.bundle,inputPath:input},{sourceText:prepared.bundle.sourceText,document:prepared.bundle.document,sourceMap:prepared.bundle.sourceMap,format:prepared.bundle.format,diagnostics:prepared.bundle.diagnostics});
    const preparedFile=writePreparedBundle(temporary.path,prepared.bundle);
    const delivery=runNode([cliPath,'deliver','explainer',input,output,'--quality',qualityArgs.quality || prepared.bundle.quality || 'standard','--writing',prepared.bundle.writingMode || 'warn',...(repoArgs.repoRoot?['--repo-root',repoArgs.repoRoot]:[]),'--json'],{stdio:'pipe',env:{ARCHIFY_EXPLAINER_PREPARED:preparedFile},maxBuffer:artifactCheckMaxBuffer()});
    let receipt;
    try {receipt=JSON.parse(delivery.stdout);} catch {throw new Error('Patch delivery did not return a structured receipt.');}
// The delivered page stamps the trimmed revision onto its manifest. When the
// delivery succeeded, report that revision so the receipt agrees with the page;
// a failed delivery leaves the previous output untouched, so keep the prepared
// bundle revision for the failure receipt.
const { computeExplainerRevision } = await import('../../explainer/revision.mjs');
let deliveredRevision = computeExplainerRevision(prepared.bundle);
if (delivery.status === 0) {
  const { scanHtml } = await import('../../explainer/check.mjs');
  const deliveredManifest = JSON.parse(scanHtml(fs.readFileSync(path.resolve(cliCwd(), output), 'utf8')).scripts.find(script => script.attrs.id === 'explainer-manifest').text);
  deliveredRevision = deliveredManifest.revision;
}
    const result={...receipt,command:'patch',panelId,original:{path:path.resolve(cliCwd(), artifact),revision:prepared.previousRevision,sourceSha256:prepared.previousSourceSha256},replacement:{path:path.resolve(cliCwd(), replacement)},revision:deliveredRevision,sourceSha256:prepared.bundle.source.sha256};
    if(json)cliConsole().log(JSON.stringify(result,null,2));
    else if(result.ok)cliConsole().log(`patched ${panelId} ${result.output}`);
    else cliConsole().error(formatDiagnostics(result.error,result.diagnostics));
    if(delivery.stderr)cliStderr().write(delivery.stderr);
    setCliExitCode(delivery.status ?? 1);
  } catch(error) {
    reportArtifactFailure({command:'patch',json,stage:'prepare',type:'explainer',input:path.resolve(cliCwd(), artifact),output:path.resolve(cliCwd(), output),error:error.message,diagnostics:error.archifyDiagnostics || [diagnostic({code:'explainer/patch-runtime',message:error.message,subject:{input:path.resolve(cliCwd(), artifact),line:1,component:'panel',panelId},evidence:{reason:error.code || 'patch-failure',example:'Use a complete replacement panel with the same stable id.'},supportedFixes:['Repair the replacement panel and retry.']})]});
  } finally {if(temporary)await temporary.cleanup();}
}

async function commandPreview(args) {
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const noOpen = repoArgs.rest.includes('--no-open');
  const knownOptions = new Set(['--no-open']);
  const unknown = repoArgs.rest.filter((arg) => arg.startsWith('--') && !knownOptions.has(arg));
  if (unknown.length) fail(`Unknown preview option "${unknown[0]}".`);
  const positional = repoArgs.rest.filter((arg) => !knownOptions.has(arg));
  const [type, input, output] = positional;
  if (!type || !input || positional.length > 3) fail(usage());
  rendererPath(type);

  try {
    const source = JSON.parse(fs.readFileSync(path.resolve(cliCwd(), input), 'utf8'));
    const { validateAuthoredOutputPath } = await import('../../renderers/shared/output-path.mjs');
    validateAuthoredOutputPath(source?.meta?.output);
  } catch (error) {
    // Preserve live repair for unreadable or malformed JSON. A parsed document,
    // however, must already carry the durable output contract before preview
    // allocates a server, watcher, or staging directory.
    if (error?.archifyDiagnostics) fail(`Could not start live preview: ${error.message}`, 1);
  }

  let runPreview;
  try {
    ({ runPreview } = await import('../preview.mjs'));
  } catch (error) {
    fail(`Could not load live preview: ${error.message}`, 1);
  }
  try {
    await runPreview({
      type,
      input,
      output,
      quality: qualityArgs.quality,
      repoRoot: repoArgs.repoRoot,
      open: !noOpen,
    });
  } catch (error) {
    fail(`Could not start live preview: ${error.message}`, 1);
  }
}

function parseCheckArguments(args) {
  const knownOptions = new Set(['--json', '--require-provenance']);
  const unknown = args.find((arg) => arg.startsWith('--') && !knownOptions.has(arg));
  if (unknown) fail(`Unknown check option "${unknown}".`);
  const requireProvenance = args.includes('--require-provenance');
  const positional = args.filter((arg) => !knownOptions.has(arg));
  const [html] = positional;
  if (!html || positional.length !== 1) fail(usage());
  return { html, requireProvenance };
}

async function commandCheck(args, { prepare = false } = {}) {
  if (prepare) {
    parseCheckArguments(args);
    return true;
  }
  const { html, requireProvenance } = parseCheckArguments(args);
  const artifactPath = path.resolve(cliCwd(), html);
  const pathIdentityRuntime = await loadPathIdentityRuntime();
  const provenance = inspectArtifactDeliveryProvenance(
    artifactPath,
    requireProvenance,
    pathIdentityRuntime,
  );
  if (provenance && !provenance.ok) {
    cliConsole().log(JSON.stringify(provenanceFailureReceipt({ command: 'check', artifactPath, provenance }), null, 2));
    setCliExitCode(1);
    return;
  }
  const checkMaxBuffer = artifactCheckMaxBuffer();
  const result = await runArtifactStage([path.join(skillRoot, 'scripts/check-render-output.mjs'), artifactPath], {
    stdio: 'pipe',
    maxBuffer: checkMaxBuffer,
  });
  if (result.error) {
    if (result.stderr) cliStderr().write(result.stderr);
    const outputLimit = checkerOutputLimitDiagnostics(result, checkMaxBuffer);
    if (outputLimit) {
      const file = path.resolve(cliCwd(), html);
      const message = outputLimit[0].message;
      cliConsole().log(JSON.stringify({
        schemaVersion: 1,
        ok: false,
        command: 'check',
        artifact: { path: file },
        file,
        error: message,
        diagnostic: message,
        diagnostics: outputLimit,
      }, null, 2));
    } else {
      cliConsole().error(result.error.message);
    }
    setCliExitCode(1);
    return;
  }
  if (result.stdout) {
    let receipt;
    try {
      receipt = JSON.parse(result.stdout);
    } catch {
      cliStdout().write(result.stdout);
    }
    if (receipt) {
      if (provenance?.status === 'current' && ((provenance.type === 'explainer') !== (receipt.family === 'explainer'))) {
        receipt.ok = false;
        receipt.diagnostics = [...(receipt.diagnostics || []), diagnostic({code:'delivery/artifact-family-mismatch',message:'The checked artifact family differs from its delivery provenance.',subject:{artifact:artifactPath},evidence:{expectedType:provenance.type,actualFamily:receipt.family},supportedFixes:['Rebuild the artifact from its original specification.']})];
        setCliExitCode(1);
      }
      if (provenance) {
        const verified = verifyDeliveryUnchanged(
          artifactPath,
          provenance,
          receipt.artifact || {},
          pathIdentityRuntime,
        );
        if (!verified.ok) {
          cliConsole().log(JSON.stringify(provenanceFailureReceipt({ command: 'check', artifactPath, provenance: verified }), null, 2));
          setCliExitCode(1);
          return;
        }
        receipt.provenance = provenance.status;
        if (provenance.receiptId) receipt.deliveryReceiptId = provenance.receiptId;
      }
      cliConsole().log(JSON.stringify(receipt, null, 2));
    }
  }
  if (result.stderr) cliStderr().write(result.stderr);
  if (result.status !== 0) setCliExitCode(result.status ?? 1);
}

function parseValidateArguments(args, invocation = {}) {
  const invokingCommand = invocation.command || 'validate';
  const qualityArgs = extractQualityArgs(args);
  const repoArgs = extractRepoRootArgs(qualityArgs.rest);
  const writingArgs = extractExplainerWritingArgs(repoArgs.rest);
  repoArgs.rest = writingArgs.rest;
  args = repoArgs.rest;
  const quality = qualityArgs.quality;
  const repoRoot = repoArgs.repoRoot;
  const writingMode = writingArgs.writingMode;
  const knownOptions = new Set(['--json', '--layout-json']);
  if (invokingCommand === 'validate') knownOptions.add('--with-layout');
  const unknown = args.filter((arg) => arg.startsWith('--') && !knownOptions.has(arg));
  if (unknown.length) rejectCliArgument(`Unknown ${invokingCommand} option "${unknown[0]}".`, {
    code: 'cli/unknown-option',
    subject: { option: unknown[0] },
    supportedFixes: ['remove the unknown option and retry'],
  });
  const json = args.includes('--json');
  const layoutJson = args.includes('--layout-json');
  const withLayout = args.includes('--with-layout');
  const rest = args.filter((arg) => !knownOptions.has(arg));
  const [type, input] = rest;
  if (!type || !input || rest.length !== 2) rejectCliArgument(usage(), {
    code: 'cli/usage',
    supportedFixes: [`use: archify ${invokingCommand} <type> <input.json> [options]`],
  });
  const renderer = rendererPath(type);
  if ((withLayout || layoutJson) && type === 'explainer') {
    const option = withLayout ? '--with-layout' : '--layout-json';
    rejectCliArgument(`${option} is supported for native diagram types; explainer has no layout report.`, {
      code: 'cli/unsupported-option',
      subject: { command: invokingCommand, option, type },
      supportedFixes: withLayout && !layoutJson && json
        ? ['remove --with-layout for explainer documents']
        : ['use validate explainer <input> --json for explainer validation'],
    });
  }
  if (withLayout && (layoutJson || !json)) rejectCliArgument(
    layoutJson
      ? `--with-layout adds the layout to the --json verdict; it cannot be combined with --layout-json.`
      : `--with-layout requires --json.`,
    {
      code: 'cli/unsupported-option',
      subject: { command: invokingCommand, option: '--with-layout' },
      supportedFixes: layoutJson
        ? ['use --json --with-layout for the verdict and layout together', 'use --layout-json alone for the layout only']
        : ['add --json'],
    },
  );
  return { invokingCommand, quality, repoRoot, writingMode, json, layoutJson, withLayout, type, input, renderer };
}

async function commandValidate(args, invocation = {}) {
  if (invocation.prepare) {
    parseValidateArguments(args, invocation);
    return true;
  }
  const { invokingCommand, quality, repoRoot, writingMode, json, layoutJson, withLayout, type, input, renderer } = parseValidateArguments(args, invocation);

  const budgets = invokingCommand === 'inspect'
    ? (await import('../../renderers/shared/text-budgets.mjs')).textBudgets(type) : undefined;
  const reportFailure = (options) => reportArtifactFailure({ ...options, command: invokingCommand });
  const inputPath = path.resolve(cliCwd(), input);
  let specification;
  let explainerBundle;
  try {
    specification = fs.readFileSync(inputPath);
    if (type === 'explainer') explainerBundle = await prepareExplainerInput(specification, inputPath, { repoRoot, quality, writingMode: writingMode });
    const document = explainerBundle?.document || JSON.parse(specification.toString('utf8'));
    const [{ validateAuthoredOutputPath }, { validateSchema }] = await Promise.all([
      import('../../renderers/shared/output-path.mjs'),
      import('../../renderers/shared/validator.mjs'),
    ]);
    if (document?.meta?.output !== undefined) validateAuthoredOutputPath(document.meta.output, { cwd: cliCwd() });
    else if (type !== 'explainer') validateSchema(type, document);
  } catch (error) {
    const diagnostics = error.archifyDiagnostics || [inputDiagnostic(error, inputPath)];
    reportFailure({
      json,
      stage: diagnostics.some((entry) => entry.code.startsWith('input/')) ? 'input' : 'render',
      type,
      input: inputPath,
      error: error.message,
      diagnostics,
      status: 1,
    });
    return;
  }

  if (layoutJson) {
    // Layout mode emits JSON without writing HTML; keep its unused target typed.
    const layoutOutput = path.join(os.tmpdir(), `archify-layout-${process.pid}-${type}.html`);
    const result = await runArtifactStage([renderer, input, layoutOutput, '--layout-json'], {
      stdio: 'pipe',
      env: rendererEnv(quality, repoRoot, true),
    });
    if (result.status !== 0) {
      if (!result.error) {
        try {
          const receipt = JSON.parse(result.stdout);
          if (receipt?.contract && Array.isArray(receipt.diagnostics)) {
            if (invokingCommand === 'inspect') receipt.textBudgets = budgets;
            cliStdout().write(`${JSON.stringify(receipt, null, 2)}\n`);
            setCliExitCode(result.status ?? 1);
            return;
          }
        } catch {
          // Fall through to the renderer failure contract when no compiler
          // receipt was produced (for example, input JSON could not be read).
        }
      }
      const failure = rendererFailure(result);
      reportFailure({
        json,
        stage: failure.diagnostics.some((entry) => entry.code.startsWith('input/')) ? 'input' : 'render',
        type,
        input: path.resolve(cliCwd(), input),
        error: failure.error,
        diagnostics: failure.diagnostics,
        status: result.status ?? 1,
      });
      return;
    }
    cliStdout().write(invokingCommand === 'inspect'
      ? JSON.stringify({ ...JSON.parse(result.stdout), textBudgets: budgets }, null, 2) + '\n'
      : result.stdout);
    return;
  }

  const { createOwnedTempDirectory } = await import('../../renderers/shared/owned-temp-directory.mjs');
  const temporary = createOwnedTempDirectory('archify-validate-');
  const tmp = temporary.path;
  const out = path.join(tmp, `${type}.html`);
  const layoutReportPath = withLayout ? path.join(tmp, 'layout.json') : null;
  let exitCode = 0;
  let report = () => {};

  try {
    const snapshot = path.join(tmp, 'specification.snapshot.json');
    fs.writeFileSync(snapshot, specification, { flag: 'wx' });
    let preparedBundlePath;
    if (explainerBundle) {
      const { writePreparedBundle } = await import('../../explainer/prepare.mjs');
      preparedBundlePath = writePreparedBundle(tmp, explainerBundle);
    }
    const render = await runArtifactStage([renderer, snapshot, out], {
      stdio: 'pipe',
      env: {
        ...rendererEnv(quality, repoRoot, true),
        ...(preparedBundlePath ? { ARCHIFY_EXPLAINER_PREPARED: preparedBundlePath, ARCHIFY_EXPLAINER_SNAPSHOT_INPUT: inputPath } : {}),
        ...(layoutReportPath ? { ARCHIFY_LAYOUT_REPORT_PATH: layoutReportPath } : {}),
      },
    });
    if (render.status !== 0) {
      const failure = rendererFailure(render);
      report = () => reportFailure({
        json,
        stage: failure.diagnostics.some((entry) => entry.code.startsWith('input/')) ? 'input' : 'render',
        type,
        input: path.resolve(cliCwd(), input),
        error: failure.error,
        diagnostics: failure.diagnostics,
        status: render.status ?? 1,
      });
      exitCode = render.status ?? 1;
    } else {
      const warnings = [
        ...rendererWarnings(render.stderr),
        ...await specificationLocaleDiagnostics(type, specification),
        ...(explainerBundle?.diagnostics.filter(entry => entry.severity === 'warning') || []),
      ];
      for (const warning of warnings) cliStderr().write(`archify: ${warning.message}\n`);
      const checkMaxBuffer = artifactCheckMaxBuffer();
      const check = await runArtifactStage([path.join(skillRoot, 'scripts/check-render-output.mjs'), out], {
        stdio: 'pipe',
        maxBuffer: checkMaxBuffer,
      });
      if (check.status !== 0) {
        exitCode = check.status ?? 1;
        const outputLimit = checkerOutputLimitDiagnostics(check, checkMaxBuffer);
        if (outputLimit) {
          report = () => reportFailure({
            json,
            stage: 'check',
            type,
            input: path.resolve(cliCwd(), input),
            error: `The artifact checker exceeded its ${checkMaxBuffer} byte output buffer and was terminated before reporting a verdict.`,
            diagnostics: outputLimit,
            status: check.status ?? 1,
          });
        } else {
          let checker;
          try {
            checker = JSON.parse(check.stdout);
            checker.file = path.resolve(cliCwd(), input);
          } catch {
            checker = { ok: false, diagnostic: 'Artifact checker failed without a parseable receipt.' };
          }
          report = () => reportFailure({
            json,
            stage: 'check',
            type,
            input: path.resolve(cliCwd(), input),
            error: 'Final artifact check failed.',
            diagnostics: checkerDiagnostics(checker),
            checker,
            status: check.status ?? 1,
          });
        }
      } else {
        const result = JSON.parse(check.stdout);
        const engineeringProfile = engineeringProfileFromArtifact(fs.readFileSync(out));
        let layout;
        if (layoutReportPath) {
          try {
            const recorded = JSON.parse(fs.readFileSync(layoutReportPath, 'utf8'));
            if (recorded?.ok !== true || recorded.diagram_type !== type
              || !Array.isArray(recorded.viewBox) || recorded.viewBox.length !== 2) {
              throw new Error(`Expected a successful ${type} layout report with a viewBox.`);
            }
            layout = recorded;
          } catch (error) {
            exitCode = 1;
            const message = `The renderer did not record a readable layout report: ${error.message}`;
            report = () => reportFailure({
              json,
              stage: 'render',
              type,
              input: path.resolve(cliCwd(), input),
              error: message,
              diagnostics: [{
                code: 'validate/layout-report-unavailable',
                severity: 'error',
                message,
                subject: { type },
                evidence: { reason: error.code || error.name },
                supportedFixes: ['run validate <type> <input.json> --layout-json for the layout alone', 'report the renderer failure'],
              }],
              status: 1,
            });
          }
        }
        if (exitCode === 0 && json) {
          const candidate = {
            path: path.resolve(cliCwd(), input),
            ...artifactIdentity(specification),
          };
          const resolvedQuality = quality || result.composition.profile || 'standard';
          const receipt = {
            schemaVersion: 1,
            ok: true,
            command: 'validate',
            type,
            input: candidate.path,
            candidate,
            candidateFrozen: true,
            nextAction: {
              command: 'finalize',
              arguments: [
                type,
                candidate.path,
                '<output.html>',
                '--quality',
                resolvedQuality,
                ...(repoRoot ? ['--repo-root', repoRoot] : []),
                ...(writingMode ? ['--writing', writingMode] : []),
                '--candidate-sha256',
                candidate.sha256,
                '--json',
              ],
            },
            checks: result.checks,
            composition: result.composition,
            ...(engineeringProfile ? { engineeringProfile } : {}),
            ...(warnings.length ? { diagnostics: warnings } : {}),
            ...(withLayout ? { layout } : {}),
          };
          report = () => cliConsole().log(JSON.stringify(receipt, null, 2));
        } else if (exitCode === 0) {
          const engineering = engineeringProfile
            ? `; engineering ${engineeringProfile}: pass`
            : '';
          report = () => cliConsole().log(`ok ${type} ${path.resolve(cliCwd(), input)} (${result.checks.length} artifact checks; composition ${result.composition.profile}: ${result.composition.summary.errors} errors, ${result.composition.summary.warnings} warnings${engineering})`);
        }
      }
    }
  } finally {
    try {
      await temporary.cleanup();
    } catch (error) {
      exitCode = 1;
      report = () => reportFailure({
        json,
        stage: 'cleanup',
        type,
        input: path.resolve(cliCwd(), input),
        error: error.message,
        diagnostics: [{
          code: 'validate/temp-cleanup-incomplete',
          severity: 'error',
          message: error.message,
          subject: { directory: tmp },
          evidence: { reason: error.cause?.code || error.code },
          supportedFixes: ['resolve the reported filesystem error and inspect the retained temporary directory before retrying'],
        }],
        status: 1,
      });
    }
  }

  report();
  if (exitCode !== 0) setCliExitCode(exitCode);
}

export { commandRender, commandExport, commandPatch, commandPreview, commandCheck, commandValidate };
