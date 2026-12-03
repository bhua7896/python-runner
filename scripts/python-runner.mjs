#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const windows = process.platform === "win32";
const pythonNames = windows ? ["python.exe", "python3.exe"] : ["python3", "python"];
const isolated = ["-I", "-X", "utf8"];
const pipInspection = new Set(["--version", "-V", "--help", "-h", "check", "debug", "freeze", "inspect", "list", "show"]);
const usage = [
  "Usage: node python-runner.mjs [--workspace DIR] [--cwd DIR] [--python EXE] COMMAND",
  "",
  "  doctor                      Show the interpreter, version, prefixes, and working dir",
  "  run SCRIPT [ARG ...]        Run a Python script",
  "  code SOURCE [ARG ...]       Run short Python code",
  "  module NAME [ARG ...]       Run a module with python -m",
  "  pip [ARG ...]               Run python -m pip using the selected interpreter",
  "  init [DIR] [--without-pip]  Create or finish a workspace venv offline (default: .venv)",
].join("\n");

const diagnostic = [
  "import json, os, sys",
  "base = getattr(sys, 'real_prefix', getattr(sys, 'base_prefix', sys.prefix))",
  "info = dict(executable=sys.executable, version=sys.version.split()[0],",
  "            prefix=sys.prefix, base_prefix=base, virtual_env=(sys.prefix != base),",
  "            cwd=os.getcwd(), stdout_encoding=sys.stdout.encoding,",
  "            utf8_mode=getattr(sys.flags, 'utf8_mode', None))",
  "sys.stdout.write(json.dumps(info, ensure_ascii=False) + '\\n')",
].join("\n");

// Standard Windows CPython ships a pip wheel with ensurepip. Running pip from
// that wheel avoids copying it into a private TemporaryDirectory first.
const seedFromBundledWheel = [
  "import glob, os, runpy, sys",
  "try:",
  "    import ensurepip",
  "except ImportError:",
  "    sys.exit(78)",
  "bundled = os.path.join(os.path.dirname(ensurepip.__file__), '_bundled')",
  "wheels = glob.glob(os.path.join(bundled, 'pip-*.whl'))",
  "if len(wheels) != 1:",
  "    sys.exit(78)",
  "wheel = wheels[0]",
  "sys.path.insert(0, wheel)",
  "sys.argv = ['pip', '--disable-pip-version-check', 'install', '--no-index',",
  "            '--no-deps', '--no-cache-dir', wheel]",
  "runpy.run_module('pip', run_name='__main__', alter_sys=True)",
].join("\n");

function executable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

function fromPath(names, allowStoreAlias = false) {
  const dirs = (process.env.PATH || "").split(path.delimiter)
    .map((entry) => windows ? entry.replace(/^"(.*)"$/, "$1") : entry)
    .filter((dir) => path.isAbsolute(dir));
  for (const name of names) {
    for (const dir of dirs) {
      if (windows && !allowStoreAlias && path.basename(dir).toLowerCase() === "windowsapps") continue;
      const candidate = path.join(dir, name);
      if (executable(candidate)) return candidate;
    }
  }
}

function venvPython(dir) {
  const bin = path.join(dir, windows ? "Scripts" : "bin");
  return pythonNames.map((name) => path.join(bin, name)).find(executable);
}

function selectPython(explicit, workspace, cwd, initializing) {
  if (explicit) {
    const hasPath = path.isAbsolute(explicit) || /[/\\]/.test(explicit);
    const token = windows && !explicit.toLowerCase().endsWith(".exe") ? explicit + ".exe" : explicit;
    const file = hasPath ? path.resolve(cwd, token) : fromPath([token], true);
    if (file && executable(file)) return { file, source: "explicit" };
    throw new Error("Requested Python is unavailable: " + explicit);
  }
  if (!initializing) {
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      const file = venvPython(path.join(dir, ".venv"));
      if (file) return { file, source: "project .venv" };
      if (path.relative(dir, workspace) === "") break;
    }
    const active = process.env.VIRTUAL_ENV;
    const file = active && path.isAbsolute(active) && venvPython(active);
    if (file) return { file, source: "VIRTUAL_ENV" };
  }
  const file = fromPath(pythonNames);
  if (file) return { file, source: "PATH" };
  throw new Error("Python was not found. Select an existing interpreter with --python EXE.");
}

function execute(file, args, cwd, env, quiet = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      shell: false,
      stdio: quiet ? "ignore" : "inherit",
      windowsHide: true,
    });
    child.once("error", (error) => {
      reject(new Error("Cannot start " + file + ": " + error.message));
    });
    child.once("close", (code, signal) => {
      resolve(code ?? (128 + (os.constants.signals[signal] || 1)));
    });
  });
}

function validateTarget(workspace, cwd, relativeTarget) {
  const target = path.resolve(cwd, relativeTarget);
  if (target === workspace || !isWithin(workspace, target)) {
    throw new Error("The venv directory must be inside the workspace.");
  }
  // Validate existing prefixes before creating directories. Do not redirect
  // environment creation through a symbolic link or a Windows junction.
  let existing = target;
  while (true) {
    try {
      fs.lstatSync(existing);
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      existing = path.dirname(existing);
    }
  }
  const real = fs.realpathSync(existing);
  if (path.relative(existing, real) !== "") {
    throw new Error("Venv creation requires a path without redirected directories: " + existing);
  }
  return target;
}

async function initialize(options, args, env) {
  const dirs = args.filter((arg) => arg !== "--without-pip");
  if (dirs.length > 1 || dirs.some((arg) => arg.startsWith("-"))) throw new Error(usage);
  const { workspace, cwd, python } = options;
  const target = validateTarget(workspace, cwd, dirs[0] ?? ".venv");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const lock = target + ".python-runner.lock";
  let handle;
  try {
    handle = fs.openSync(lock, "wx");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error("Setup lock already exists: " + lock + ". Remove it only after confirming no setup is running.");
  }
  try {
    let selected = venvPython(target);
    if (fs.existsSync(target)) {
      if (!fs.statSync(target).isDirectory()) throw new Error("The venv target is not a directory: " + target);
      const entries = fs.readdirSync(target);
      if (entries.length && !(selected && entries.includes("pyvenv.cfg"))) {
        throw new Error("The target is nonempty and is not a complete venv: " + target);
      }
    }
    if (!selected) {
      const base = selectPython(python, workspace, cwd, true);
      const result = await execute(base.file, [...isolated, "-m", "venv", "--without-pip", target], cwd, env);
      if (result !== 0) return result;
      selected = venvPython(target);
      if (!selected) throw new Error("The new venv has no usable Python executable: " + target);
    } else if (python) {
      console.error("Using the existing venv at " + target + ". --python only selects the base for new environments.");
    }
    if (args.includes("--without-pip")) {
      console.log(selected);
      return 0;
    }
    const bootstrapEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !/^PIP_/i.test(name)));
    bootstrapEnv.PIP_CONFIG_FILE = os.devNull ?? (windows ? "nul" : "/dev/null");
    bootstrapEnv.PIP_REQUIRE_VIRTUALENV = "1";
    const pipVersion = [...isolated, "-m", "pip", "--version"];
    if (await execute(selected, pipVersion, cwd, bootstrapEnv, true) !== 0) {
      let result = windows
        ? await execute(selected, [...isolated, "-c", seedFromBundledWheel], cwd, bootstrapEnv)
        : 78;
      if (result === 78) {
        result = await execute(selected, [...isolated, "-m", "ensurepip", "--default-pip"], cwd, bootstrapEnv);
      }
      if (result !== 0) {
        console.error("The interpreter was created at " + selected + ". pip setup failed; see the errors above.");
        return result;
      }
    }
    return execute(selected, pipVersion, cwd, bootstrapEnv);
  } finally {
    fs.closeSync(handle);
    fs.unlinkSync(lock);
  }
}

async function main(argv) {
  const flags = {};
  const args = [...argv];
  while (["--workspace", "--cwd", "--python"].includes(args[0])) {
    const flag = args.shift().slice(2);
    const value = args.shift();
    if (!value || value.startsWith("--")) throw new Error("Missing path or name for --" + flag);
    flags[flag] = value;
  }
  const command = args.shift();
  if (!command || command === "--help" || command === "-h") {
    console.log(usage);
    return command ? 0 : 2;
  }
  const workspace = fs.realpathSync(flags.workspace ?? process.cwd());
  const cwd = fs.realpathSync(path.resolve(workspace, flags.cwd ?? "."));
  if (!fs.statSync(cwd).isDirectory() || !isWithin(workspace, cwd)) {
    throw new Error("The working directory must be a directory inside --workspace.");
  }
  const env = { ...process.env, PYTHONIOENCODING: "utf-8" };
  if (process.env.PYTHONUTF8 === undefined) env.PYTHONUTF8 = "1";
  if (command === "init") return initialize({ ...flags, workspace, cwd }, args, env);
  const prefixes = { doctor: ["-c", diagnostic], run: [], code: ["-c"], module: ["-m"], pip: ["-m", "pip"] };
  if (!Object.hasOwn(prefixes, command) || (command === "doctor" && args.length) ||
      (["run", "code", "module"].includes(command) && !args.length)) throw new Error(usage);
  const selection = selectPython(flags.python, workspace, cwd, false);
  if (command === "doctor") console.error("Interpreter selection: " + selection.source);
  if (command === "run") args[0] = path.resolve(cwd, args[0]);
  if (command === "pip") {
    if (selection.source === "PATH" && !pipInspection.has(args[0])) prefixes.pip.push("--require-virtualenv");
    env.PIP_DISABLE_PIP_VERSION_CHECK = "1";
  }
  return execute(selection.file, [...prefixes[command], ...args], cwd, env);
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error("python-runner: " + error.message);
  process.exitCode = 2;
});
