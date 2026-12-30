// AST type definitions for the restricted read-only Python subset.

export type PyImportItem = { name: string; alias: string }
export type PyWithItem = { context: PyExpr; varName?: string }
export type PyKwarg = { name: string; value: PyExpr }
export type PyFStrPart = { kind: 'lit'; value: string } | { kind: 'expr'; expr: PyExpr; spec: string }

export type PyStmt =
  | { kind: 'import'; items: PyImportItem[] }
  | { kind: 'from_import'; module: string; items: PyImportItem[] }
  | { kind: 'assign'; target: PyTarget; value: PyExpr }
  | { kind: 'aug_assign'; target: string; op: string; value: PyExpr }
  | { kind: 'expr'; value: PyExpr }
  | { kind: 'if'; test: PyExpr; body: PyStmt[]; orelse: PyStmt[] }
  | { kind: 'for'; target: PyTarget; iter: PyExpr; body: PyStmt[] }
  | { kind: 'while'; test: PyExpr; body: PyStmt[] }
  | { kind: 'with'; items: PyWithItem[]; body: PyStmt[] }
  | { kind: 'def'; name: string; params: string[]; body: PyStmt[] }
  | { kind: 'return'; value?: PyExpr }
  | { kind: 'assert'; test: PyExpr; msg?: PyExpr }
  | { kind: 'pass' | 'break' | 'continue' }

export type PyTarget =
  | { kind: 'name'; id: string }
  | { kind: 'tuple'; items: PyTarget[] }
  | { kind: 'subscript'; base: string; index: PyExpr }

export type PyCompClause = { target: PyTarget; iter: PyExpr; ifs: PyExpr[] }
export type PySlice = { kind: 'slice'; lower?: PyExpr; upper?: PyExpr; step?: PyExpr }

export type PyExpr =
  | { kind: 'num'; value: number; raw: string }
  | { kind: 'str'; value: string }
  | { kind: 'bytes'; value: string }
  | { kind: 'fstr'; parts: PyFStrPart[] }
  | { kind: 'bool'; value: boolean }
  | { kind: 'none' }
  | { kind: 'name'; id: string }
  | { kind: 'attr'; obj: PyExpr; attr: string }
  | { kind: 'call'; func: PyExpr; args: PyExpr[]; kwargs: PyKwarg[] }
  | { kind: 'subscript'; obj: PyExpr; index: PyExpr | PySlice }
  | { kind: 'binop'; op: string; left: PyExpr; right: PyExpr }
  | { kind: 'unary'; op: string; operand: PyExpr }
  | { kind: 'boolop'; op: 'and' | 'or'; values: PyExpr[] }
  | { kind: 'compare'; left: PyExpr; ops: string[]; comparators: PyExpr[] }
  | { kind: 'ifexpr'; body: PyExpr; test: PyExpr; orelse: PyExpr }
  | { kind: 'lambda'; params: string[]; body: PyExpr }
  | { kind: 'list' | 'tuple' | 'set'; items: PyExpr[] }
  | { kind: 'dict'; entries: { key: PyExpr; value: PyExpr }[] }
  | { kind: 'comp'; style: 'list' | 'set' | 'gen'; elt: PyExpr; clauses: PyCompClause[] }
  | { kind: 'dict_comp'; key: PyExpr; value: PyExpr; clauses: PyCompClause[] }
