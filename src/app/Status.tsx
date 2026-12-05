import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

interface Status {
  online: boolean; ready: boolean; storage: string; workerError: boolean
  requestStorage: () => Promise<void>
}
const StatusContext = createContext<Status | null>(null)
export const useStatus = () => useContext(StatusContext)!

export function StatusProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(navigator.onLine)
  const [controlled, setControlled] = useState(Boolean(navigator.serviceWorker?.controller))
  const [workerError, setWorkerError] = useState(false)
  const [storage, setStorage] = useState('Estado sin verificar')
  const [updateActivated, setUpdateActivated] = useState(false)
  const reloadRequested = useRef(false)
  const { needRefresh: [update], updateServiceWorker } = useRegisterSW({
    onRegisterError: () => setWorkerError(true),
    // Suppress automatic reloads. The native controller event also covers updates
    // in a tab that installed its first worker during the current visit.
    onNeedReload: () => {},
  })

  useEffect(() => {
    const connectivity = () => setOnline(navigator.onLine)
    let previous = navigator.serviceWorker?.controller
    const controller = () => {
      const current = navigator.serviceWorker?.controller
      setControlled(Boolean(current))
      if (current && previous && current !== previous) {
        if (reloadRequested.current) location.reload()
        else setUpdateActivated(true)
      }
      previous = current
    }
    window.addEventListener('online', connectivity)
    window.addEventListener('offline', connectivity)
    navigator.serviceWorker?.addEventListener('controllerchange', controller)
    controller()
    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(value => setStorage(value ? 'Almacenamiento persistente concedido' : 'Almacenamiento local estándar'))
        .catch(() => setStorage('Estado de almacenamiento no disponible'))
    } else setStorage('Estado de almacenamiento no disponible')
    return () => {
      window.removeEventListener('online', connectivity)
      window.removeEventListener('offline', connectivity)
      navigator.serviceWorker?.removeEventListener('controllerchange', controller)
    }
  }, [])

  async function requestStorage() {
    try {
      const persisted = await navigator.storage?.persist?.()
      setStorage(persisted === undefined ? 'Solicitud de persistencia no disponible' :
        persisted ? 'Almacenamiento persistente concedido' : 'El navegador mantiene el almacenamiento estándar')
    } catch {
      setStorage('No fue posible solicitar almacenamiento persistente')
    }
  }
  return <StatusContext.Provider value={{ online, ready: controlled, storage, requestStorage, workerError }}>
    {(update || updateActivated) && <div className="update" role="status">
      Hay una actualización disponible. Guarda el registro o espera a que se guarde el borrador antes de actualizar.
      <button type="button" onClick={() => {
        if (window.confirm('¿Actualizar XIE y recargar la página?')) {
          if (updateActivated) location.reload()
          else {
            reloadRequested.current = true
            void updateServiceWorker(true)
          }
        }
      }}>Actualizar aplicación</button>
    </div>}
    {children}
  </StatusContext.Provider>
}

export function OfflineText() {
  const { ready, workerError } = useStatus()
  if (ready) return 'Lista para usar sin conexión'
  if (workerError) return 'No se pudo preparar el acceso sin conexión'
  if (!navigator.serviceWorker) return 'Acceso sin conexión no disponible en este navegador u origen'
  return import.meta.env.DEV ? 'Acceso sin conexión disponible en la compilación de producción' : 'Preparando acceso sin conexión'
}
