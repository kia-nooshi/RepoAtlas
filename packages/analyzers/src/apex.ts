import {
  ApexErrorListener,
  ApexParserFactory,
  CatchClauseContext,
  ClassDeclarationContext,
  CreatedNameContext,
  DotExpressionContext,
  EnhancedForControlContext,
  EnumDeclarationContext,
  FormalParameterContext,
  IdPrimaryContext,
  InterfaceDeclarationContext,
  PrimaryExpressionContext,
  TypeListContext,
  TypeRefContext,
  VariableDeclaratorContext,
} from '@apexdevtools/apex-parser';
import type {
  ApexParseTree,
  ApexParserRuleContext,
} from '@apexdevtools/apex-parser';
import type {GraphEntity, SourceLocation} from '@repoatlas/graph';

import {declaration, diagnostic, emptyResult} from './contracts.ts';
import type {AnalyzerReference, LanguageAnalyzer} from './contracts.ts';
import {safeReference} from './project-paths.ts';

function locationOf(ctx: ApexParserRuleContext): SourceLocation {
  return {line: ctx.start?.line ?? 1, column: (ctx.start?.column ?? 0) + 1};
}

function ruleContext(node: ApexParseTree): node is ApexParserRuleContext {
  return 'children' in node;
}

export const apexAnalyzer: LanguageAnalyzer = {
  language: 'apex',
  supports: (file) => file.language === 'apex',
  analyze(file) {
    const result = emptyResult();
    class Listener extends ApexErrorListener {
      apexSyntaxError(line: number, column: number): void {
        if (result.diagnostics.length < 20) {
          result.diagnostics.push(
            diagnostic(
              file,
              'syntax-error',
              'Source contains invalid Apex syntax.',
              {line, column: column + 1},
              'error',
            ),
          );
        }
      }
    }

    const {parser} = ApexParserFactory.createLexerAndParser(
      file.content,
      new Listener(),
    );
    const isTrigger = file.salesforce?.type === 'apex-trigger';
    const root = isTrigger ? parser.triggerUnit() : parser.compilationUnit();
    if (result.diagnostics.length) return result;

    const namespace = file.salesforce?.namespace;
    const attributes = namespace ? {namespace} : undefined;
    let owner: GraphEntity | undefined;

    function reference(
      name: string,
      kind: string,
      location: SourceLocation,
      domain: AnalyzerReference['domain'] = 'apex-type',
    ) {
      if (safeReference(name)) {
        result.references.push({
          name,
          kind,
          location,
          domain,
          ...(owner && {sourceEntityId: owner.id}),
        });
      }
    }

    if (isTrigger && 'id_list' in root) {
      const name = root.id(0);
      const object = root.id(1);
      if (name && safeReference(name.getText())) {
        owner = declaration(
          file,
          'symbol',
          'apex-trigger',
          name.getText(),
          locationOf(name),
          attributes,
        );
        result.entities.push(owner);
      }
      if (object)
        reference(
          object.getText(),
          'trigger-object',
          locationOf(object),
          'object',
        );
    } else if ('typeDeclaration' in root) {
      const type = root.typeDeclaration();
      const declarations = [
        [type.classDeclaration(), 'apex-class'],
        [type.interfaceDeclaration(), 'apex-interface'],
        [type.enumDeclaration(), 'apex-enum'],
      ] as const;
      for (const [context, kind] of declarations) {
        const name = context?.id();
        if (name && safeReference(name.getText())) {
          owner = declaration(
            file,
            'symbol',
            kind,
            name.getText(),
            locationOf(name),
            attributes,
          );
          result.entities.push(owner);
        }
      }
    }

    const boundNames = new Set<string>();
    const namesDeclaredInFile = new Set<string>();
    const staticCandidates: AnalyzerReference[] = [];
    const pending: ApexParserRuleContext[] = [root];
    while (pending.length) {
      const node = pending.pop()!;
      if (node instanceof TypeRefContext) {
        const name = node
          .typeName_list()
          .map((part) => part.start?.text ?? '')
          .join('.');
        const parent = node.parentCtx;
        const kind =
          parent instanceof ClassDeclarationContext
            ? 'extends'
            : parent instanceof TypeListContext &&
                parent.parentCtx instanceof ClassDeclarationContext
              ? 'implements'
              : parent instanceof TypeListContext &&
                  parent.parentCtx instanceof InterfaceDeclarationContext
                ? 'extends'
                : 'type-reference';
        reference(
          name,
          kind,
          locationOf(node),
          /__(?:c|mdt|e|b|x)$/.test(name) ? 'object' : 'apex-type',
        );
      } else if (node instanceof CreatedNameContext) {
        const name = node
          .idCreatedNamePair_list()
          .map((part) => part.anyId().getText())
          .join('.');
        reference(
          name,
          'constructs',
          locationOf(node),
          /__(?:c|mdt|e|b|x)$/.test(name) ? 'object' : 'apex-type',
        );
      } else if (
        node instanceof VariableDeclaratorContext ||
        node instanceof FormalParameterContext ||
        node instanceof CatchClauseContext ||
        node instanceof EnhancedForControlContext
      ) {
        const name = node.id()?.getText();
        if (name) boundNames.add(name.toLowerCase());
      } else if (
        node instanceof ClassDeclarationContext ||
        node instanceof InterfaceDeclarationContext ||
        node instanceof EnumDeclarationContext
      ) {
        const name = node.id()?.getText();
        if (name && name.toLowerCase() !== owner?.name.toLowerCase())
          namesDeclaredInFile.add(name.toLowerCase());
      } else if (
        node instanceof DotExpressionContext &&
        node.dotMethodCall() &&
        !node.QUESTIONDOT()
      ) {
        const receiver = node.expression();
        const identifier =
          receiver instanceof PrimaryExpressionContext
            ? receiver.primary()
            : undefined;
        if (
          identifier instanceof IdPrimaryContext &&
          safeReference(identifier.getText())
        ) {
          staticCandidates.push({
            domain: 'apex-type',
            kind: 'static-call',
            name: identifier.getText(),
            location: locationOf(identifier),
            inferred: true,
            ...(owner && {sourceEntityId: owner.id}),
          });
        }
      }

      const children = node.children ?? [];
      for (let index = children.length - 1; index >= 0; index--) {
        const child = children[index]!;
        if (ruleContext(child)) pending.push(child);
      }
    }
    result.references = [
      ...result.references.filter(
        ({name, domain}) =>
          domain !== 'apex-type' ||
          !namesDeclaredInFile.has(name.toLowerCase()),
      ),
      ...staticCandidates.filter(
        ({name}) =>
          !boundNames.has(name.toLowerCase()) &&
          !namesDeclaredInFile.has(name.toLowerCase()),
      ),
    ];
    return result;
  },
};
