import { useState, type ReactNode } from 'react'
import type { GitChange } from '@shared/contract'
import { changeTree, folderPaths, type ChangeFolder } from '../state/changeTree'
import { Icon, Tool } from './Icons'

type Props = { staged: boolean; apply: (paths: string[]) => void; render: (change: GitChange) => ReactNode }
function Folder({ node, name, ...props }: Props & { node: ChangeFolder; name: string }) {
  const [open, setOpen] = useState(true)
  const paths = folderPaths(node.descendants, props.staged)
  return (
    <div className="change-folder">
      <div className="change">
        <button className="file-row" title={name} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'chevron'} size={12} />
          <Icon name={open ? 'folderOpen' : 'folder'} size={14} />
          <span>{name}</span>
        </button>
        <span className="row-tools">
          <Tool
            icon={props.staged ? 'minimize' : 'add'}
            title={(props.staged ? 'Unstage ' : 'Stage ') + name + ' folder'}
            disabled={!paths.length}
            onClick={() => props.apply(paths)}
          />
        </span>
      </div>
      {open && (
        <div className="change-children">
          <Contents node={node} {...props} />
        </div>
      )}
    </div>
  )
}
function Contents({ node, ...props }: Props & { node: ChangeFolder }) {
  return (
    <>
      {[...node.folders]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, child]) => (
          <Folder key={name} name={name} node={child} {...props} />
        ))}
      {node.files.map(props.render)}
    </>
  )
}
export function ChangeFolders({ changes, tree, ...props }: Props & { changes: GitChange[]; tree: boolean }) {
  return tree ? (
    <div className="changes-tree">
      <Contents node={changeTree(changes)} {...props} />
    </div>
  ) : (
    <>{changes.map(props.render)}</>
  )
}
