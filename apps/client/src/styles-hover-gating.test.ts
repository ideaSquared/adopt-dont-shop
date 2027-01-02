import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';
// The TypeScript 6 build: the `typescript` package stopped shipping this JavaScript API in version 7.
import ts from '@typescript/typescript6';
import { describe, expect, it } from 'vitest';

// On a touch screen a :hover rule applies after a tap and stays until the next tap elsewhere, so a
// card or button looks stuck in its hover state. Every :hover style in the client has to sit inside
// a (hover: hover) media query, which only matches devices whose primary pointer can hover.
// vitest stubs vanilla-extract, so scan the style sources instead.
const srcDir = __dirname;

const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      return cssFiles(full);
    }
    return name.endsWith('.css.ts') ? [full] : [];
  });

const keyName = (name: ts.PropertyName): string =>
  ts.isStringLiteralLike(name) || ts.isIdentifier(name) ? name.text : name.getText();

const insideHoverMedia = (node: ts.Node): boolean => {
  for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
    if (ts.isPropertyAssignment(current) && keyName(current.name) === '(hover: hover)') {
      return true;
    }
  }
  return false;
};

// A :hover that only restates a value inside another media query (for example a reduced-motion
// override that cancels the gated hover) cannot be wrapped again, so it is not counted.
const insideOtherMedia = (node: ts.Node): boolean => {
  for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
    if (ts.isPropertyAssignment(current) && keyName(current.name) === '@media') {
      return true;
    }
  }
  return false;
};

const ungatedHovers = (file: string): string[] => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const selectorText =
      ts.isPropertyAssignment(node) && ts.isComputedPropertyName(node.name)
        ? node.name.expression.getText()
        : ts.isPropertyAssignment(node)
          ? keyName(node.name)
          : ts.isCallExpression(node) && node.expression.getText() === 'globalStyle'
            ? (node.arguments[0]?.getText() ?? '')
            : '';
    const gatedGlobalStyle =
      ts.isCallExpression(node) && (node.arguments[1]?.getText() ?? '').includes('(hover: hover)');
    if (
      selectorText.includes(':hover') &&
      !gatedGlobalStyle &&
      !insideHoverMedia(node) &&
      !insideOtherMedia(node)
    ) {
      found.push(`${path.relative(srcDir, file)}: ${selectorText}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

describe('client hover styles', () => {
  it('only apply on devices that can hover', () => {
    expect(cssFiles(srcDir).flatMap(ungatedHovers)).toEqual([]);
  });
});
