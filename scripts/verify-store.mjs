import { spawn, execFile } from 'node:child_process';
import { existsSync, mkdirSync, createWriteStream, readFileSync, writeFileSync, unlinkSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { root } from './store-config.mjs';

const executable = path.join(root, 'release/store-test/win-unpacked/SKPdfEditor.exe');
const runId = String(Date.now());
const outDir = path.join(root, 'release/store-runtime-check', runId);
if (!existsSync(executable)) throw new Error('Build the test package first: npm run dist:store:test');
mkdirSync(outDir, { recursive: true });
const reportPath = path.join(outDir, 'report.json');
if (existsSync(reportPath)) unlinkSync(reportPath);
const log = createWriteStream(path.join(root, 'release/store-runtime.log'));
const env = { ...process.env, PDFEDITOR_SMOKE_CHECK: 'store', PDFEDITOR_SMOKE_DIR: outDir,
  PDFEDITOR_SMOKE_PROFILE: path.join(root, 'release', `store-runtime-profile-${runId}`), PDFEDITOR_DEBUG_ENTITLEMENT: 'pro' };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(executable, ['--smoke'], { cwd: root, env, windowsHide: true });
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
const timer = setTimeout(() => {
  console.error('Store runtime verification timed out.');
  execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
}, 250000);
try {
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  if (code !== 0) throw new Error(`Packaged app exited with code ${code}. See release/store-runtime.log.`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (report.errors?.length || report.steps?.length !== 7 || report.steps.some((step) => !step.ok)) throw new Error('Store runtime checks failed. See release/store-runtime-check/report.json.');
  // Exercise an actual conversion, not merely the engine's --version command.
  const conversionDir = path.join(outDir, 'conversion');
  mkdirSync(conversionDir, { recursive: true });
  const input = path.join(conversionDir, 'store-conversion.rtf');
  const output = path.join(conversionDir, 'store-conversion.pdf');
  if (existsSync(output)) unlinkSync(output);
  writeFileSync(input, '{\\rtf1\\ansi Store package Office conversion check.}');
  const profile = path.join(conversionDir, `lo-profile-${Date.now()}`);
  mkdirSync(profile);
  const resources = path.join(path.dirname(executable), 'resources/helpers');
  const execute = promisify(execFile);
  await execute(path.join(resources, 'LibreOffice/program/soffice.com'), [
    `-env:UserInstallation=${pathToFileURL(profile).href}`, '--headless', '--norestore', '--nologo',
    '--convert-to', 'pdf:writer_pdf_Export', '--outdir', conversionDir, input,
  ], { timeout: 60000, windowsHide: true });
  if (!existsSync(output) || !statSync(output).size) throw new Error('Bundled LibreOffice produced no PDF.');
  const validation = await execute(path.join(resources, 'qpdf/bin/qpdf.exe'), ['--check', output], { timeout: 20000, windowsHide: true });
  writeFileSync(path.join(conversionDir, 'validation.txt'), validation.stdout + validation.stderr);
  console.log(`Store packaged runtime: ${report.steps.length} checks passed.`);
  console.log('Bundled LibreOffice conversion and qpdf PDF validation passed.');
  console.log(`Reports: ${outDir}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { clearTimeout(timer); log.end(); }
