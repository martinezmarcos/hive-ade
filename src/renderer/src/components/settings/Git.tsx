import { Field } from './Fields'

export function Git() {
  return (
    <>
      <Field
        section="git"
        field="worktreeDir"
        label="Worktree directory"
        help="Leave empty for .hive-worktrees next to the project."
      />
      <Field section="git" field="branchPrefix" label="Branch prefix" />
      <Field section="git" field="changesView" label="Changes view" options={['list', 'tree']} />
      <Field section="git" field="diffView" label="Diff layout" options={['inline', 'side-by-side']} />
      <Field section="git" field="showWhitespace" label="Show whitespace" />
      <Field
        section="git"
        field="commitMessageAgent"
        label="Commit message agent"
        options={['claude', 'codex', 'antigravity', 'opencode', 'none']}
      />
    </>
  )
}
