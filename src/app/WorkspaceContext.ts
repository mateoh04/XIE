import { createContext, useContext } from 'react'
import type { Workspace } from '../infrastructure/vault'

export const WorkspaceContext = createContext<Workspace | null>(null)
export function useWorkspace() {
  const workspace = useContext(WorkspaceContext)
  if (!workspace) throw new Error('No hay un espacio abierto.')
  return workspace
}
export function useWorkspacePath() {
  const { scope } = useWorkspace()
  return (path: string) => (scope ? '/acceso' : '') + path
}
