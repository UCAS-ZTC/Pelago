// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { adaptChromeWebStoreWordingForOrca } from './browser-extension-web-store-wording'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('adaptChromeWebStoreWordingForOrca', () => {
  it('rewrites Chrome Web Store install/remove wording to Pelago while keeping Chrome Web Store intact', () => {
    document.body.innerHTML = `
      <header>Chrome Web Store</header>
      <button aria-label="Add to Chrome" title="Add to Chrome">Add to Chrome</button>
      <button aria-label="Remove from Chrome">Remove from Chrome</button>
      <div role="status">Demo Extension has been removed from Chrome.</div>
      <div id="banner">
        <span>Switch to Chrome to install extensions and themes</span>
        <button>Install Chrome</button>
      </div>
    `

    adaptChromeWebStoreWordingForOrca()

    expect(document.querySelector('header')?.textContent).toBe('Chrome Web Store')
    const [addBtn, removeBtn] = Array.from(document.querySelectorAll('button'))
    expect(addBtn?.textContent).toBe('Add to Pelago')
    expect(addBtn?.getAttribute('aria-label')).toBe('Add to Pelago')
    expect(addBtn?.getAttribute('title')).toBe('Add to Pelago')
    expect(removeBtn?.textContent).toBe('Remove from Pelago')
    expect(removeBtn?.getAttribute('aria-label')).toBe('Remove from Pelago')
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'Demo Extension has been removed from Pelago.'
    )
    const banner = document.getElementById('banner')
    expect(banner?.hasAttribute('data-orca-hidden-switch-banner')).toBe(true)
    expect(banner?.style.display).toBe('none')
    expect(document.body.textContent).not.toContain('Orca')
  })
})
