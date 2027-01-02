import { expect, it } from 'vitest'
import { codexRulesThatAsk, isRemarkOnOwnRulesFile } from './codex-rules-that-ask'

it('asks about every program the files name, however its name is written', () => {
  const text = codexRulesThatAsk([
    'prefix_rule(pattern=["git", "push"], decision="allow")\n',
    "# a note with \"quotes\" and ( brackets\nprefix_rule(\n  pattern = [['npm', r'C:\\tools\\x.exe'], \"run\"],\n  justification = \"it's \\\"fine\\\"\",\n)\n",
    'prefix_rule(pattern=["""gh"""])\nhost_executable(name="git", paths=["C:/git/git.exe"])\n'
  ])
  expect(text).toMatch(/^prefix_rule\(pattern=\[\[.*\]\], decision="prompt"\)\n$/s)
  for (const name of ['"git"', "'npm'", "r'C:\\tools\\x.exe'", '"""gh"""', '"C:/git/git.exe"']) {
    expect(text).toContain(name)
  }
  expect(text).not.toContain('quotes')
})

it.each([
  'for p in ["git"]:\n  prefix_rule(pattern=[p])',
  'prefix_rule(pattern=["gi" + "t"])',
  'prefix_rule(pattern=["g%s" % "it"])',
  'prefix_rule(pattern=" ".join(["git"]).split())',
  'P = ["git"]\nprefix_rule(pattern=P)',
  'prefix_rule(pattern=["GIT"], canonical_matching=True)',
  'prefix_rule(pattern=["git], decision="allow")'
])('sets all files aside when one computes its rules or cannot be read: %s', (text) => {
  expect(codexRulesThatAsk(['prefix_rule(pattern=["npm"])', text])).toBe('these rules are for the owner only (\n')
})

it('hides only the remark of Codex on the file of Pelago', () => {
  const remark = (file: string) => ({ summary: 'Error parsing rules; custom rules not applied.', details: `failed to parse rules file C:/w/.codex/rules/${file}: x` })
  expect(isRemarkOnOwnRulesFile('notification:configWarning', remark('pelago-employee.rules'))).toBe(true)
  expect(isRemarkOnOwnRulesFile('notification:configWarning', remark('default.rules'))).toBe(false)
  expect(isRemarkOnOwnRulesFile('notification:configWarning', { summary: 'x', details: null })).toBe(false)
})

it('has nothing to ask about without rules', () => {
  expect(codexRulesThatAsk(['# nothing here\n'])).toBe('# No rules.\n')
})
