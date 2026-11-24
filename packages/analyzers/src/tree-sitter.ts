import {createRequire} from 'node:module';

import type {SourceLocation} from '@repoatlas/graph';
import {Language, Parser} from 'web-tree-sitter';
import type {Node} from 'web-tree-sitter';

import {diagnostic, emptyResult} from './contracts.ts';
import type {
  AnalyzerResult,
  LanguageAnalyzer,
  SourceFile,
} from './contracts.ts';

const require = createRequire(import.meta.url);
const grammars = new Map<string, Promise<Language>>();
let initialization: Promise<void> | undefined;

function grammar(language: 'python' | 'c'): Promise<Language> {
  const cached = grammars.get(language);
  if (cached) return cached;

  const name = `tree-sitter-${language}`;
  initialization ??= Parser.init();
  const loaded = initialization.then(() =>
    Language.load(require.resolve(`${name}/${name}.wasm`)),
  );
  grammars.set(language, loaded);
  return loaded;
}

export function syntaxLocation(node: Node): SourceLocation {
  return {
    line: node.startPosition.row + 1,
    column: node.startPosition.column + 1,
  };
}

export function treeSitterAnalyzer(
  language: 'python' | 'c',
  inspect: (file: SourceFile, node: Node, result: AnalyzerResult) => void,
): LanguageAnalyzer {
  return {
    language,
    supports: (file) => file.language === language,
    async analyze(file) {
      const syntax = await grammar(language);
      const parser = new Parser();
      const result = emptyResult();
      try {
        parser.setLanguage(syntax);
        const tree = parser.parse(file.content);
        if (!tree) {
          result.diagnostics.push(
            diagnostic(
              file,
              'parser-failed',
              'The syntax parser could not produce a tree.',
              undefined,
              'error',
            ),
          );
          return result;
        }
        try {
          const pending = [tree.rootNode];
          while (pending.length) {
            const node = pending.pop()!;
            if (node.isError || node.isMissing) {
              if (result.diagnostics.length < 20) {
                result.diagnostics.push(
                  diagnostic(
                    file,
                    'syntax-error',
                    'Source contains invalid syntax.',
                    syntaxLocation(node),
                    'error',
                  ),
                );
              }
              continue;
            }
            inspect(file, node, result);
            const children = node.children;
            for (let index = children.length - 1; index >= 0; index--) {
              const child = children[index];
              if (child?.isNamed || child?.isMissing) pending.push(child);
            }
          }
          return result;
        } finally {
          tree.delete();
        }
      } finally {
        parser.delete();
      }
    },
  };
}
