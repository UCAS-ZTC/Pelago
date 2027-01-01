// Whether a text that is cut at a height hides anything, measured on the page itself.
import { useLayoutEffect, useState, type RefObject } from 'react'

/** Remeasured when the pane narrows or the text's own height changes (an image loads), not only when the text does, so
 *  a cut never hides text without a way to see the rest. Stays as it was while the text is open. */
export function useIsCut(body: RefObject<HTMLElement | null>, text: string, isOpen: boolean): boolean {
  const [isCut, setIsCut] = useState(false)
  useLayoutEffect(() => {
    const node = body.current
    if (!node || isOpen) {
      return
    }
    const measure = (): void => setIsCut(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (node.firstElementChild) {
      observer.observe(node.firstElementChild)
    }
    return () => observer.disconnect()
  }, [body, text, isOpen])
  return isCut
}
