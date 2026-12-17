import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  artifactCheckMaxBuffer,
  artifactIdentity,
  checkerDiagnostics,
  checkerOutputLimitDiagnostics,
  cliConsole,
  cliCwd,
  diagnostic,
  exitFrom,
  extractRepoRootArgs,
  fail,
  formatDiagnostics,
  inputDiagnostic,
  rendererEnv,
  rendererFailure,
  rendererPath,
  runArtifactStage,
  runNode,
  setCliExitCode,
  skillRoot,
  usage,
} from './runtime.mjs';
import {
  captureOwnedStagingFile,
  cleanupOwnedStagingDirectory,
  createOwnedEmptyStagingDirectory,
  releaseOwnedStagingBindings,
} from './staging.mjs';

function commandExamples(args, { prepare = false } = {}) {
  const unknown = args.find((arg) => arg.startsWith('--'));
  if (unknown) fail(`Unknown examples option "${unknown}".`);
  if (args.length) fail(usage());
  if (prepare) return true;
  const result = runNode([path.join(skillRoot, 'scripts/render-examples.mjs')], { cwd: skillRoot });
  if (result.status !== 0) exitFrom(result);
}

async function commandGuide(args, { prepare = false } = {}) {
  const output = cliConsole();
  let lang;
  let draft;
  let json = false;
  const queryParts = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--draft') {
      if (draft !== undefined || !args[index + 1] || args[index + 1].startsWith('--')) {
        fail('Use guide --draft <native-type> [--json].');
      }
      draft = args[++index];
    } else if (arg === '--lang') {
      const value = args[index + 1];
      if (value !== 'en' && value !== 'zh') fail('--lang must be "en" or "zh".');
      lang = value;
      index += 1;
    } else if (arg.startsWith('--lang=')) {
      const value = arg.slice('--lang='.length);
      if (value !== 'en' && value !== 'zh') fail('--lang must be "en" or "zh".');
      lang = value;
    } else if (arg.startsWith('--')) {
      fail(`Unknown guide option "${arg}".`);
    } else {
      queryParts.push(arg);
    }
  }

  if (draft !== undefined) {
    if (queryParts.length || lang) fail('Use guide --draft <native-type> [--json] without a scenario or --lang.');
    const { draftGuide, formatDraftGuide } = await import('./draft-guide.mjs');
    const result = draftGuide(skillRoot, draft);
    if (!result) fail('Expected a native diagram type for guide --draft.');
    output.log(json ? JSON.stringify(result) : formatDraftGuide(result));
    return;
  }

  const guidePath = path.join(skillRoot, 'recipes/scenarios.mjs');
  let guide;
  try {
    guide = await import(pathToFileURL(guidePath).href);
  } catch (error) {
    fail(`Could not load the scenario recipe guide: ${error.message}`, 1);
  }

  const query = queryParts.join(' ').trim();
  if (!query) {
    const selectedLang = lang || 'en';
    if (json) {
      output.log(JSON.stringify({
        ok: true,
        mode: 'list',
        lang: selectedLang,
        recipes: guide.listScenarioRecipes(selectedLang),
      }, null, 2));
    } else {
      output.log(guide.formatScenarioList(selectedLang));
    }
    return;
  }

  const result = guide.recommendScenario(query, lang ? { lang } : {});
  output.log(json ? JSON.stringify(result, null, 2) : guide.formatScenarioRecommendation(result));
}

async function commandBrands(args) {
  const json = args.includes('--json');
  const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--json');
  if (unknown.length) fail(`Unknown brands option "${unknown[0]}".`);
  const positional = args.filter((arg) => arg !== '--json');
  if (positional[0] === 'capture') {
    if (positional.length !== 2) fail('Usage: archify brands capture <url> [--json]');
    const { captureBrandReference } = await import('../../renderers/shared/brand-marks.mjs');
    let capture;
    try {
      capture = await captureBrandReference(positional[1]);
    } catch (error) {
      fail(error.message);
    }
    const result = {
      schemaVersion: 1,
      ok: true,
      command: 'brands capture',
      brand: capture.brand,
      evidence: {
        status: capture.resolved.status,
        source: capture.resolved.sourceUrl,
        ...(capture.resolved.sha256 ? { sha256: capture.resolved.sha256 } : {}),
        ...(capture.resolved.contentType ? { contentType: capture.resolved.contentType } : {}),
      },
    };
    cliConsole().log(json ? JSON.stringify(result, null, 2) : JSON.stringify(result.brand));
    return;
  }
  const query = positional.join(' ').trim();
  const { listBrandMarks } = await import('../../renderers/shared/brand-marks.mjs');
  const marks = listBrandMarks(query);
  if (json) {
    cliConsole().log(JSON.stringify({
      schemaVersion: 1,
      ok: true,
      command: 'brands',
      query,
      count: marks.length,
      marks,
      fallback: 'Run "archify brands capture <url> --json", then use the returned digest-pinned brand value.',
    }, null, 2));
    return;
  }
  if (!marks.length) {
    cliConsole().log(`No built-in brand matched "${query}". Run "archify brands capture <url> --json", then use the returned digest-pinned brand value.`);
    return;
  }
  const grouped = new Map();
  for (const mark of marks) {
    const entries = grouped.get(mark.category);
    if (entries) entries.push(mark);
    else grouped.set(mark.category, [mark]);
  }
  for (const [category, entries] of grouped) {
    cliConsole().log(`${category}: ${entries.map((mark) => mark.id).join(', ')}`);
  }
}

async function commandDemo(args) {
  const unknown = args.find((arg) => arg.startsWith('--'));
  if (unknown) fail(`Unknown demo option "${unknown}".`);
  if (args.length > 1) fail(usage());

  const outputDirectory = path.resolve(cliCwd(), args[0] || cliCwd());
  const output = path.join(outputDirectory, 'archify-demo.html');
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');

  try {
    fs.mkdirSync(outputDirectory, { recursive: true });
  } catch (error) {
    fail(`Could not create demo directory "${outputDirectory}": ${error.message}`, 1);
  }

  const result = await runArtifactStage([rendererPath('architecture'), input, output]);
  if (result.status !== 0) exitFrom(result);

  cliConsole().log(`\nDemo ready: ${output}`);
  cliConsole().log('Next: open the HTML in your browser, then render your own diagram:');
  cliConsole().log('  archify render architecture <input.json> <output.html>');
}

function migrationPathDiagnostics(error, sourcePath, destinationPath) {
  if (Array.isArray(error?.archifyDiagnostics) && error.archifyDiagnostics.length) {
    return error.archifyDiagnostics.map((entry) => ({
      ...entry,
      subject: { ...(entry.subject || {}) },
      evidence: { ...(entry.evidence || {}) },
      supportedFixes: [...(entry.supportedFixes || [])],
    }));
  }
  return [diagnostic({
    code: 'migration/path-preflight',
    message: 'Could not verify that the workflow migration paths are distinct.',
    subject: { source: sourcePath, destination: destinationPath },
    evidence: {
      ...(error?.code ? { systemCode: error.code } : {}),
      reason: error?.message || String(error),
    },
    supportedFixes: ['remove unsafe path aliases or choose a different destination path'],
  })];
}

function migrationReport({
  ok,
  sourcePath,
  destinationPath,
  sourceBytes,
  destinationBytes,
  fromSchemaVersion,
  preExistingDiagnostics = [],
  migrationDiagnostics = [],
  newSchemaDiagnostics = [],
  changedCoordinates = [],
  oldRequiredViewBox = null,
  newRequiredViewBox = null,
}) {
  const report = {
    ok,
    command: 'migrate',
    type: 'workflow',
    source: {
      path: sourcePath,
      ...(sourceBytes ? {
        sha256: createHash('sha256').update(sourceBytes).digest('hex'),
        bytes: sourceBytes.length,
      } : {}),
    },
    destination: {
      path: destinationPath,
      ...(destinationBytes ? {
        sha256: createHash('sha256').update(destinationBytes).digest('hex'),
        bytes: destinationBytes.length,
      } : {}),
    },
    fromSchemaVersion: fromSchemaVersion ?? null,
    toSchemaVersion: 2,
    preExistingDiagnostics,
    migrationDiagnostics,
    newSchemaDiagnostics,
    changedCoordinates,
    oldRequiredViewBox,
    newRequiredViewBox,
  };
  if (!ok) {
    report.diagnostics = [
      ...migrationDiagnostics,
      ...newSchemaDiagnostics,
      ...preExistingDiagnostics,
    ];
    if (!report.diagnostics.length) {
      report.diagnostics.push(diagnostic({
        code: 'migration/internal',
        message: 'Workflow migration failed without a classified diagnostic.',
      }));
    }
    report.error = report.diagnostics[0].message;
  }
  return report;
}

function extractMigrationOptions(args) {
  const positional = [];
  let json = false;
  let toSchema;
  let output;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--to-schema') {
      toSchema = args[index + 1];
      if (!toSchema || toSchema.startsWith('--')) fail('--to-schema requires a schema version.');
      index += 1;
      continue;
    }
    if (arg.startsWith('--to-schema=')) {
      toSchema = arg.slice('--to-schema='.length);
      if (!toSchema) fail('--to-schema requires a schema version.');
      continue;
    }
    if (arg === '--output') {
      output = args[index + 1];
      if (!output || output.startsWith('--')) fail('--output requires a portable HTML path.');
      index += 1;
      continue;
    }
    if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length);
      if (!output) fail('--output requires a portable HTML path.');
      continue;
    }
    if (arg.startsWith('--')) fail(`Unknown migrate option "${arg}".`);
    positional.push(arg);
  }
  return { positional, json, toSchema, output };
}

async function commandMigrate(args) {
  const repoArgs = extractRepoRootArgs(args);
  const options = extractMigrationOptions(repoArgs.rest);
  const [type, sourceArgument, destinationArgument] = options.positional;
  if (
    type !== 'workflow'
    || !sourceArgument
    || !destinationArgument
    || options.positional.length !== 3
    || options.toSchema !== '2'
  ) {
    fail('Usage: archify migrate workflow <old.json> <new.json> --to-schema 2 [--output portable.html] [--json] [--repo-root path]');
  }

  const sourcePath = path.resolve(cliCwd(), sourceArgument);
  const destinationPath = path.resolve(cliCwd(), destinationArgument);
  let sourceBytes;
  let sourceDocument;
  const reportMigrationFailure = ({ status = 1, ...details }) => {
    const report = migrationReport({
      ...details,
      ok: false,
      sourcePath,
      destinationPath,
      sourceBytes,
      fromSchemaVersion: sourceDocument?.schema_version,
    });
    if (options.json) cliConsole().log(JSON.stringify(report, null, 2));
    else cliConsole().error(formatDiagnostics(report.error, report.diagnostics));
    setCliExitCode(status);
  };
  try {
    sourceBytes = fs.readFileSync(sourcePath);
    sourceDocument = JSON.parse(sourceBytes.toString('utf8'));
  } catch (error) {
    reportMigrationFailure({
      preExistingDiagnostics: [inputDiagnostic(error, sourcePath)],
    });
    return;
  }
  const { pathsAlias, validateAuthoredOutputPath } = await import('../../renderers/shared/output-path.mjs');
  const {
    backupPublicRegularFileBinding,
    captureAtomicOutput,
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    releaseRegularFileBinding,
    verifyAtomicOutput,
    verifyRegularFileBinding,
  } = await import('../../renderers/shared/atomic-output.mjs');
  // `--output` repairs only the durable output field in the migration
  // candidate. It never writes the source and deliberately leaves every
  // other schema and compiler failure visible to the normal migration path.
  let migrationSourceDocument = sourceDocument;
  if (options.output !== undefined) {
    try {
      validateAuthoredOutputPath(options.output, { cwd: cliCwd() });
    } catch (error) {
      reportMigrationFailure({
        preExistingDiagnostics: migrationPathDiagnostics(error, sourcePath, destinationPath),
      });
      return;
    }
    if (sourceDocument?.meta && typeof sourceDocument.meta === 'object' && !Array.isArray(sourceDocument.meta)) {
      migrationSourceDocument = {
        ...sourceDocument,
        meta: { ...sourceDocument.meta, output: options.output },
      };
    }
  }
  if (migrationSourceDocument?.meta?.output !== undefined) {
    try {
      validateAuthoredOutputPath(migrationSourceDocument.meta.output, { cwd: cliCwd() });
    } catch (error) {
      reportMigrationFailure({
        preExistingDiagnostics: migrationPathDiagnostics(error, sourcePath, destinationPath),
      });
      return;
    }
  }
  // Unlike render/validate, migrate has no --quality override. Pin every stage
  // to the document's durable policy and scrub any ambient profile from the
  // staged renderer by passing this value explicitly.
  const activeQualityProfile = migrationSourceDocument?.meta?.quality_profile || 'standard';

  let sourceDestinationAlias;
  try {
    sourceDestinationAlias = pathsAlias(sourcePath, destinationPath);
  } catch (error) {
    reportMigrationFailure({
      migrationDiagnostics: migrationPathDiagnostics(error, sourcePath, destinationPath),
    });
    return;
  }
  if (sourceDestinationAlias) {
    reportMigrationFailure({
      migrationDiagnostics: [diagnostic({
        code: 'migration/source-destination',
        message: 'Workflow migration source and destination must be different files.',
        subject: { source: sourcePath, destination: destinationPath },
        supportedFixes: ['choose a different destination path and keep the source unchanged'],
      })],
    });
    return;
  }

  const { migrateWorkflowDocument, serializeMigratedWorkflow } = await import('../../migrations/workflow-v2.mjs');
  let migration;
  try {
    migration = migrateWorkflowDocument(migrationSourceDocument);
  } catch (error) {
    migration = {
      ok: false,
      migrationDiagnostics: [diagnostic({
        code: 'migration/internal',
        message: 'Workflow migration failed unexpectedly.',
        evidence: { reason: error.message },
        supportedFixes: ['report the source workflow and this diagnostic to the Archify maintainers'],
      })],
    };
  }

  if (!migration.ok) {
    reportMigrationFailure(migration);
    return;
  }

  const destinationDirectory = path.dirname(destinationPath);
  let stagingDirectory;
  let stagingIdentity;
  let destinationCapture;
  try {
    fs.mkdirSync(destinationDirectory, { recursive: true });
    destinationCapture = captureAtomicOutput(destinationPath, {
      requestedEntryPolicy: 'regular-or-absent',
    });
    if (destinationCapture.status !== 'captured') {
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/destination-type',
          message: 'Workflow migration destination must be an absent or stable regular file path.',
          subject: { destination: destinationPath },
          evidence: { targetState: destinationCapture.reason },
          supportedFixes: ['choose a destination path that is absent or names one non-hardlinked regular file'],
        })],
      });
      return;
    }
    const staging = createOwnedEmptyStagingDirectory(
      path.join(destinationDirectory, '.archify-migration-'),
    );
    stagingDirectory = staging.directory;
    stagingIdentity = staging.identity;
  } catch (error) {
    reportMigrationFailure({
      ...migration,
      migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
        code: 'migration/prepare-destination',
        message: 'Could not prepare the workflow migration destination.',
        subject: { destination: destinationPath },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}), reason: error.message },
        supportedFixes: ['choose a writable destination directory'],
      })],
    });
    return;
  }

  const candidatePath = path.join(stagingDirectory, 'candidate.workflow.json');
  const artifactPath = path.join(stagingDirectory, 'migration-check.html');
  const destinationBytes = Buffer.from(serializeMigratedWorkflow(migration.document));
  let candidateBinding = null;
  let previousDestinationBinding = null;
  let preserveRecoveryDirectory = false;
  const fileBindingRuntime = {
    captureRegularFileBinding,
    quarantineRemoveRegularFileBinding,
    releaseRegularFileBinding,
  };
  const stagingOwnership = [];
  try {
    fs.writeFileSync(candidatePath, destinationBytes, { flag: 'wx' });
    if (destinationCapture.mode !== null) fs.chmodSync(candidatePath, destinationCapture.mode);
    const candidateCapture = captureOwnedStagingFile(
      stagingOwnership,
      candidatePath,
      fileBindingRuntime,
      {
        subject: 'migration-candidate',
        content: artifactIdentity(destinationBytes),
      },
    );
    candidateBinding = candidateCapture.binding;
    const render = await runArtifactStage([rendererPath('workflow'), candidatePath, artifactPath], {
      stdio: 'pipe',
      env: rendererEnv(activeQualityProfile, repoArgs.repoRoot, true),
    });
    if (render.status !== 0) {
      const failure = rendererFailure(render);
      reportMigrationFailure({
        ...migration,
        newSchemaDiagnostics: [...migration.newSchemaDiagnostics, ...failure.diagnostics],
        status: render.status ?? 1,
      });
      return;
    }
    const migrationArtifact = fs.readFileSync(artifactPath);
    captureOwnedStagingFile(stagingOwnership, artifactPath, fileBindingRuntime, {
      subject: 'migration-check-artifact',
      content: artifactIdentity(migrationArtifact),
    });

    const checkMaxBuffer = artifactCheckMaxBuffer();
    const check = await runArtifactStage([path.join(skillRoot, 'scripts/check-render-output.mjs'), artifactPath], {
      stdio: 'pipe',
      maxBuffer: checkMaxBuffer,
    });
    if (check.status !== 0) {
      const outputLimit = checkerOutputLimitDiagnostics(check, checkMaxBuffer);
      if (outputLimit) {
        reportMigrationFailure({
          ...migration,
          newSchemaDiagnostics: [
            ...migration.newSchemaDiagnostics,
            ...outputLimit,
          ],
          status: check.status ?? 1,
        });
        return;
      }
      let checker;
      try {
        checker = JSON.parse(check.stdout);
      } catch {
        checker = null;
      }
      reportMigrationFailure({
        ...migration,
        newSchemaDiagnostics: [
          ...migration.newSchemaDiagnostics,
          ...checkerDiagnostics(checker),
        ],
        status: check.status ?? 1,
      });
      return;
    }

    if (pathsAlias(sourcePath, destinationPath)) {
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/source-destination',
          message: 'Workflow migration source and destination resolved to the same file before commit.',
          subject: { source: sourcePath, destination: destinationPath },
          supportedFixes: ['choose a different destination path and retry'],
        })],
      });
      return;
    }
    const currentSourceBytes = fs.readFileSync(sourcePath);
    if (!currentSourceBytes.equals(sourceBytes)) {
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/source-changed',
          message: 'Workflow migration source changed while the destination was being verified.',
          subject: { source: sourcePath },
          supportedFixes: ['retry the migration from a stable workflow source file'],
        })],
      });
      return;
    }

    const candidateVerification = verifyRegularFileBinding(candidateBinding, { expectedLinks: 1 });
    if (candidateVerification.status !== 'match') {
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/candidate-changed',
          message: 'Workflow migration candidate changed before the destination commit.',
          subject: { destination: destinationPath },
          evidence: { candidateState: candidateVerification.reason },
          supportedFixes: ['retry the migration from a stable workflow source and destination'],
        })],
      });
      return;
    }

    const destinationVerification = verifyAtomicOutput(destinationCapture.snapshot);
    if (destinationVerification.status !== 'match') {
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/destination-changed',
          message: 'Workflow migration destination changed while the candidate was being verified.',
          subject: { destination: destinationPath },
          evidence: { targetState: destinationVerification.reason },
          supportedFixes: ['retry only after other processes stop creating, replacing, or redirecting the destination'],
        })],
      });
      return;
    }
    const backupPath = path.join(stagingDirectory, '.previous-destination');
    let backupPresent = false;
    if (destinationCapture.snapshot.target.kind === 'file') {
      const expected = destinationCapture.snapshot.target;
      const previousCapture = captureRegularFileBinding(destinationCapture.commitPath, {
        subject: 'previous-migration-destination',
        expectedIdentity: { device: expected.device, inode: expected.inode },
        expectedMode: expected.mode,
        expectedLinks: 1,
      });
      if (previousCapture.status !== 'captured') {
        reportMigrationFailure({
          ...migration,
          migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
            code: 'migration/destination-changed',
            message: 'Workflow migration destination changed before publication.',
            subject: { destination: destinationPath },
            evidence: { targetState: previousCapture.reason },
            supportedFixes: ['retry only after other processes stop changing the destination'],
          })],
        });
        return;
      }
      previousDestinationBinding = previousCapture.binding;
      const backedUp = backupPublicRegularFileBinding(
        previousDestinationBinding,
        destinationCapture.commitPath,
        backupPath,
        { subject: 'previous-migration-destination' },
      );
      backupPresent = backedUp.backupCreated === true;
      if (backedUp.status !== 'backed-up') {
        preserveRecoveryDirectory = backupPresent || backedUp.status === 'recovery-required';
        reportMigrationFailure({
          ...migration,
          migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
            code: 'migration/destination-changed',
            message: 'Workflow migration destination changed while its previous value was being preserved.',
            subject: { destination: destinationPath },
            evidence: {
              targetState: backedUp.reason,
              ...(backedUp.recoveryFile ? { recoveryFile: backedUp.recoveryFile } : {}),
            },
            supportedFixes: ['inspect the retained recovery entry before retrying'],
          })],
        });
        return;
      }
    }

    const candidateBeforePublish = verifyRegularFileBinding(candidateBinding, {
      filePath: candidatePath,
      expectedLinks: 1,
    });
    if (candidateBeforePublish.status !== 'match') {
      preserveRecoveryDirectory = backupPresent;
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/candidate-changed',
          message: 'Workflow migration candidate changed before publication.',
          subject: { destination: destinationPath },
          evidence: { candidateState: candidateBeforePublish.reason },
          supportedFixes: ['inspect any retained previous destination, then retry'],
        })],
      });
      return;
    }
    try {
      fs.linkSync(candidatePath, destinationCapture.commitPath);
    } catch (error) {
      preserveRecoveryDirectory = backupPresent;
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/destination-changed',
          message: 'Workflow migration destination was claimed during publication.',
          subject: { destination: destinationPath },
          evidence: {
            ...(error?.code ? { systemCode: error.code } : {}),
            ...(backupPresent ? { recoveryFile: backupPath } : {}),
          },
          supportedFixes: backupPresent
            ? ['preserve the claimant and inspect the retained previous destination before retrying']
            : ['preserve the claimant and retry with a different destination'],
        })],
      });
      return;
    }
    const published = verifyRegularFileBinding(candidateBinding, {
      filePath: destinationCapture.commitPath,
      expectedLinks: 2,
    });
    if (published.status !== 'match') {
      preserveRecoveryDirectory = backupPresent;
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/destination-changed',
          message: 'Workflow migration destination changed during publication.',
          subject: { destination: destinationPath },
          evidence: { targetState: published.reason },
          supportedFixes: ['preserve the current claimant and inspect any retained recovery entry'],
        })],
      });
      return;
    }
    const removedCandidate = quarantineRemoveRegularFileBinding(candidateBinding, candidatePath, {
      subject: 'migration-candidate',
      expectedLinks: 2,
    });
    if (removedCandidate.status !== 'removed') {
      preserveRecoveryDirectory = backupPresent || removedCandidate.status === 'recovery-required';
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/candidate-changed',
          message: 'Workflow migration candidate changed while publication was finalized.',
          subject: { destination: destinationPath },
          evidence: { candidateState: removedCandidate.reason },
          supportedFixes: ['preserve the candidate claimant and inspect the published destination'],
        })],
      });
      return;
    }
    const finalized = verifyRegularFileBinding(candidateBinding, {
      filePath: destinationCapture.commitPath,
      expectedLinks: 1,
    });
    if (finalized.status !== 'match') {
      preserveRecoveryDirectory = backupPresent;
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/destination-changed',
          message: 'Published workflow migration changed before final verification.',
          subject: { destination: destinationPath },
          evidence: { targetState: finalized.reason },
          supportedFixes: ['preserve the current claimant and inspect any retained recovery entry'],
        })],
      });
      return;
    }
    if (backupPresent) {
      const removedBackup = quarantineRemoveRegularFileBinding(
        previousDestinationBinding,
        backupPath,
        { subject: 'previous-migration-destination', expectedLinks: 1 },
      );
      if (removedBackup.status === 'removed') backupPresent = false;
    }
    const finalPublishedState = verifyRegularFileBinding(candidateBinding, {
      filePath: destinationCapture.commitPath,
      expectedLinks: 1,
    });
    if (finalPublishedState.status !== 'match') {
      preserveRecoveryDirectory = backupPresent;
      reportMigrationFailure({
        ...migration,
        migrationDiagnostics: [...migration.migrationDiagnostics, diagnostic({
          code: 'migration/destination-changed',
          message: 'Published workflow migration did not remain stable through finalization.',
          subject: { destination: destinationPath },
          evidence: { targetState: finalPublishedState.reason },
          supportedFixes: ['preserve the current destination and inspect any retained recovery entry'],
        })],
      });
      return;
    }
    const report = migrationReport({
      ...migration,
      sourcePath,
      destinationPath,
      sourceBytes,
      destinationBytes,
      fromSchemaVersion: sourceDocument.schema_version,
    });
    if (options.json) cliConsole().log(JSON.stringify(report, null, 2));
    else if (sourceDocument.schema_version === 1) {
      cliConsole().log(`migrated workflow schema v1→v2: ${sourcePath} → ${destinationPath}`);
    } else {
      cliConsole().log(`verified workflow schema v2 migration: ${sourcePath} → ${destinationPath}`);
    }
  } catch (error) {
    const migrationDiagnostics = Array.isArray(error?.archifyDiagnostics)
      ? migrationPathDiagnostics(error, sourcePath, destinationPath)
      : [diagnostic({
        code: 'migration/commit',
        message: 'Could not commit the verified workflow migration.',
        subject: { destination: destinationPath },
        evidence: { ...(error?.code ? { systemCode: error.code } : {}), reason: error.message },
        supportedFixes: ['choose a writable regular-file destination and retry'],
      })];
    reportMigrationFailure({
      ...migration,
      migrationDiagnostics: [...migration.migrationDiagnostics, ...migrationDiagnostics],
    });
  } finally {
    if (previousDestinationBinding) releaseRegularFileBinding(previousDestinationBinding);
    try {
      if (preserveRecoveryDirectory) {
        releaseOwnedStagingBindings(stagingOwnership, fileBindingRuntime);
      } else {
        cleanupOwnedStagingDirectory(
          stagingDirectory,
          stagingIdentity,
          stagingOwnership,
          fileBindingRuntime,
        );
      }
    } catch (error) {
      cliConsole().error(`Warning: could not remove workflow migration staging directory "${stagingDirectory}": ${error.message}`);
    }
  }
}

export { commandExamples, commandGuide, commandBrands, commandDemo, commandMigrate };
