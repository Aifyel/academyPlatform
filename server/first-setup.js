import {mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

export const FIRST_SETUP_FILE = 'academy-setup.json';
export const FIRST_SETUP_VERSION = 1;
export const FIRST_SETUP_STEPS = ['docker', 'go', 'postgres'];

const nullableBool = value => value === true || value === false ? value : value === null ? null : undefined;

export function defaultFirstSetupPath(dbPath) {
  return dbPath === ':memory:' ? null : join(dirname(dbPath), FIRST_SETUP_FILE);
}

export function validFirstSetup(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.version !== FIRST_SETUP_VERSION || value.completed !== true) return false;
  if (typeof value.completedAt !== 'string' || Number.isNaN(Date.parse(value.completedAt))) return false;
  for (const key of ['dockerAvailable', 'goReady', 'postgresReady']) if (nullableBool(value[key]) === undefined) return false;
  return Array.isArray(value.skipped) && value.skipped.length <= FIRST_SETUP_STEPS.length
    && new Set(value.skipped).size === value.skipped.length
    && value.skipped.every(step => FIRST_SETUP_STEPS.includes(step));
}

// The setup file is the persisted answer to "has the first-run wizard run?".
// A missing file means "not completed yet"; a corrupt file is reported as
// invalid so the wizard can overwrite it instead of looping forever.
export function readFirstSetup(path) {
  if (!path) return {completed: true, setup: null, disabled: true};
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {completed: false, setup: null};
    throw error;
  }
  try {
    const setup = JSON.parse(raw);
    if (setup?.version === FIRST_SETUP_VERSION && setup.completed === false) return {completed: false, setup: null, reset: true};
    return validFirstSetup(setup) ? {completed: true, setup} : {completed: false, setup: null, invalid: true};
  } catch {
    return {completed: false, setup: null, invalid: true};
  }
}

export function writeFirstSetup(path, input, completedAt) {
  const dockerAvailable = nullableBool(input?.dockerAvailable);
  const goReady = nullableBool(input?.goReady);
  const postgresReady = nullableBool(input?.postgresReady);
  const skipped = input?.skipped;
  if (dockerAvailable === undefined || goReady === undefined || postgresReady === undefined
    || !Array.isArray(skipped) || skipped.length > FIRST_SETUP_STEPS.length
    || new Set(skipped).size !== skipped.length || skipped.some(step => !FIRST_SETUP_STEPS.includes(step))) return null;
  const setup = {
    version: FIRST_SETUP_VERSION,
    completed: true,
    completedAt: typeof completedAt === 'string' && completedAt ? completedAt : new Date().toISOString(),
    dockerAvailable,
    goReady,
    postgresReady,
    skipped: [...skipped],
  };
  mkdirSync(dirname(path), {recursive: true, mode: 0o700});
  const temporary = join(dirname(path), `.${FIRST_SETUP_FILE}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(setup, null, 2)}\n`, {mode: 0o600});
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, {force: true});
    throw error;
  }
  return setup;
}

// Reset writes an explicit completed:false marker instead of deleting the
// file, so later launches (including legacy databases) reopen the wizard.
export function resetFirstSetup(path, resetAt) {
  if (!path) return false;
  const marker = {version: FIRST_SETUP_VERSION, completed: false, resetAt: typeof resetAt === 'string' && resetAt ? resetAt : new Date().toISOString()};
  mkdirSync(dirname(path), {recursive: true, mode: 0o700});
  const temporary = join(dirname(path), `.${FIRST_SETUP_FILE}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(marker, null, 2)}\n`, {mode: 0o600});
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, {force: true});
    throw error;
  }
  return true;
}
