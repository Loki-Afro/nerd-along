import { readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const compiled = new Map();

// Transpile the production TypeScript while replacing only native/service boundaries.
// Each loader gets its own module state; unexpected native imports fail the test.
export function sourceLoader(dependencies = {}, globals = {}) {
  const modules = new Map();
  function load(path) {
    const filename = resolve(root, path);
    if (modules.has(filename)) return modules.get(filename).exports;
    if (extname(filename) === '.json') return JSON.parse(readFileSync(filename, 'utf8'));
    if (!compiled.has(filename)) {
      compiled.set(filename, ts.transpileModule(readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
        fileName: filename,
      }).outputText);
    }
    const module = { exports: {} };
    modules.set(filename, module);
    const require = name => {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name.startsWith('.')) {
        const path = resolve(dirname(filename), name);
        return load(extname(path) ? path : `${path}.ts`);
      }
      throw new Error(`Provide a test double for ${name} imported by ${path}`);
    };
    const names = Object.keys(globals);
    const factory = new Script(`(function(exports, require, module, ${names.join(',')}) {\n${compiled.get(filename)}\n})`,
      { filename }).runInThisContext();
    factory(module.exports, require, module, ...Object.values(globals));
    return module.exports;
  }
  return load;
}
